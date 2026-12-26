import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEX, randomTeam } from '@arena/shared';
import { startServer, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => (srv = await startServer()));
afterAll(async () => srv.close());

describe('accounts', () => {
  it('registers, logs in and stores only a password hash', async () => {
    const r = await srv.api('POST', '/register', { username: 'Alice', password: 'hunter22' });
    expect(r.status).toBe(201);
    expect(r.body.token).toBeTruthy();
    const stored = await srv.store.getUserByName('alice');
    expect(stored!.passwordHash).not.toContain('hunter22');
    expect(stored!.passwordHash).toMatch(/^\$2[aby]\$/);
    const l = await srv.api('POST', '/login', { username: 'alice', password: 'hunter22' });
    expect(l.status).toBe(200);
    expect(l.body.username).toBe('Alice');
    const me = await srv.api('GET', '/me', undefined, l.body.token);
    expect(me.body.username).toBe('Alice');
  });
  it('rejects bad passwords and bad tokens', async () => {
    expect((await srv.api('POST', '/login', { username: 'alice', password: 'nope' })).status).toBe(401);
    expect((await srv.api('POST', '/login', { username: 'ghost', password: 'nope' })).status).toBe(401);
    expect((await srv.api('GET', '/me', undefined, 'forged.token')).status).toBe(401);
    expect((await srv.api('GET', '/teams')).status).toBe(401);
  });
  it('keeps usernames unique (case-insensitive), even under concurrent sign-ups', async () => {
    expect((await srv.api('POST', '/register', { username: 'ALICE', password: 'whatever1' })).status).toBe(409);
    const results = await Promise.all(Array.from({ length: 6 }, () => srv.api('POST', '/register', { username: 'racer', password: 'password1' })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
  });
  it('validates usernames and passwords', async () => {
    expect((await srv.api('POST', '/register', { username: 'a', password: 'password1' })).status).toBe(400);
    expect((await srv.api('POST', '/register', { username: 'bad name!', password: 'password1' })).status).toBe(400);
    expect((await srv.api('POST', '/register', { username: 'shorty', password: '123' })).status).toBe(400);
    expect((await srv.api('POST', '/register', { username: { $ne: 1 }, password: 'password1' })).status).toBe(400);
  });
});

describe('teams', () => {
  let token = '';
  let other = '';
  beforeAll(async () => {
    token = (await srv.api('POST', '/register', { username: 'builder', password: 'password1' })).body.token;
    other = (await srv.api('POST', '/register', { username: 'snooper', password: 'password1' })).body.token;
  });

  it('creates, lists, edits and deletes teams', async () => {
    const t = randomTeam(DEX, 5, 'Alpha');
    const c = await srv.api('POST', '/teams', t, token);
    expect(c.status).toBe(201);
    const id = c.body.id;
    expect((await srv.api('GET', '/teams', undefined, token)).body.map((x: { name: string }) => x.name)).toEqual(['Alpha']);
    const edited = { ...t, name: 'Beta' };
    edited.members[0].moves = DEX.species[t.members[0].species].learnset.slice(0, 4);
    const u = await srv.api('PUT', `/teams/${id}`, edited, token);
    expect(u.status).toBe(200);
    expect(u.body.name).toBe('Beta');
    expect((await srv.api('GET', '/teams', undefined, token)).body[0].members[0].moves).toEqual(edited.members[0].moves);
    expect((await srv.api('DELETE', `/teams/${id}`, undefined, token)).status).toBe(204);
    expect((await srv.api('GET', '/teams', undefined, token)).body).toEqual([]);
  });

  it('rejects invalid teams with reasons', async () => {
    const t = randomTeam(DEX, 6);
    t.members[1].species = t.members[0].species;
    const r = await srv.api('POST', '/teams', t, token);
    expect(r.status).toBe(400);
    expect(r.body.details.join()).toMatch(/already on the team/);
  });

  it("does not expose or modify another user's teams", async () => {
    const c = await srv.api('POST', '/teams', randomTeam(DEX, 7), token);
    const id = c.body.id;
    expect((await srv.api('GET', '/teams', undefined, other)).body).toEqual([]);
    expect((await srv.api('PUT', `/teams/${id}`, randomTeam(DEX, 8), other)).status).toBe(404);
    expect((await srv.api('DELETE', `/teams/${id}`, undefined, other)).status).toBe(404);
    expect((await srv.api('GET', '/teams', undefined, token)).body).toHaveLength(1);
  });

  it('rejects malformed JSON', async () => {
    const res = await fetch(srv.base + '/api/teams', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{bad' });
    expect(res.status).toBe(400);
  });
});

describe('rate limiting', () => {
  it('throttles repeated login attempts', async () => {
    const s = await startServer({ authLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await s.api('POST', '/login', { username: 'x', password: 'wrongpass' })).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    await s.close();
  });
});

describe('team rules', () => {
  it('exposes the rules and rejects blocked creatures on save', async () => {
    const s = await startServer({ rules: { blockLegendary: true, blockMythical: false } });
    expect((await s.api('GET', '/config')).body).toEqual({ rules: { blockLegendary: true, blockMythical: false } });
    const token = (await s.api('POST', '/register', { username: 'ruler', password: 'password1' })).body.token;
    const withSpecies = (id: string) => {
      const t = randomTeam(DEX, 4, 'T');
      t.members = t.members.filter((m) => m.species !== id);
      const sp = DEX.species[id];
      t.members.unshift({ species: id, moves: sp.learnset.slice(0, 4), item: t.members[0].item });
      t.members = t.members.slice(0, 6);
      const items = new Set<string>();
      t.members.forEach((m, i) => { while (items.has(m.item)) m.item = Object.keys(DEX.items)[(i + items.size + 3) % 13]; items.add(m.item); });
      return t;
    };
    const bad = await s.api('POST', '/teams', withSpecies('zapdos'), token);
    expect(bad.status).toBe(400);
    expect(bad.body.details.join()).toMatch(/Zapdos is a legendary creature/);
    expect((await s.api('POST', '/teams', withSpecies('mewtwo'), token)).status).toBe(201); // mythical not blocked here
    await s.close();
  });
});
