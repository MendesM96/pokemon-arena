// The team-copy flow (feat/teamcopy): the client composes the copy (read team → POST as a
// new one), so the proof is that the plain POST path accepts an already-valid team as-is
// with a fresh id and identical members, still validates, and counts against MAX_TEAMS.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEX, randomTeam } from '@arena/shared';
import { startServer, type TestServer } from './helpers';

let srv: TestServer;
beforeAll(async () => (srv = await startServer()));
afterAll(async () => srv.close());

describe('team copy', () => {
  let token = '';
  let teamId = '';
  beforeAll(async () => {
    token = (await srv.api('POST', '/register', { username: 'copier', password: 'password1' })).body.token;
    const t = randomTeam(DEX, 11, 'Originals');
    // A gendered Basculegion ♀ member: the copy must carry the gender through.
    t.members[0] = { species: 'basculegion-male', moves: DEX.species['basculegion-male'].learnset.slice(0, 4), item: t.members[0].item, gender: 'F' };
    const r = await srv.api('POST', '/teams', t, token);
    expect(r.status).toBe(201);
    teamId = r.body.id;
  });

  it('accepts a copy as-is: fresh id, identical members, gender copied', async () => {
    const list = await srv.api('GET', '/teams', undefined, token);
    const orig = list.body.find((t: { id: string }) => t.id === teamId);
    const r = await srv.api('POST', '/teams', { name: 'Copy of Originals', members: structuredClone(orig.members) }, token);
    expect(r.status).toBe(201);
    expect(r.body.id).not.toBe(teamId);
    expect(r.body.name).toBe('Copy of Originals');
    expect(r.body.members).toEqual(orig.members);
    expect(r.body.members[0].gender).toBe('F');
    expect(r.body.members[0].species).toBe('basculegion-male');
  });

  it('still validates: a doctored copy is rejected with the same reasons', async () => {
    const list = await srv.api('GET', '/teams', undefined, token);
    const orig = list.body.find((t: { id: string }) => t.id === teamId);
    const bad = structuredClone(orig);
    bad.name = 'Copy of Broken';
    bad.members[1].moves[0] = bad.members[0].moves[0]; // an illegal move for that creature
    const r = await srv.api('POST', '/teams', bad, token);
    expect(r.status).toBe(400);
    expect(r.body.details.join()).toMatch(/cannot learn/);
  });

  it('respects the teams limit: copying counts as creating a team', async () => {
    const t = randomTeam(DEX, 12, 'Filler');
    // Fill the account up to the limit (the describe's teams are already in it).
    const have = (await srv.api('GET', '/teams', undefined, token)).body.length as number;
    for (let i = 0; i < 50 - have; i++) {
      t.name = `Filler ${i}`;
      const r = await srv.api('POST', '/teams', t, token);
      expect(r.status).toBe(201);
    }
    const copy = await srv.api('POST', '/teams', { name: 'Copy of Filler 0', members: t.members }, token);
    expect(copy.status).toBe(400);
    expect(copy.body.error).toMatch(/up to 50 teams/);
  });
});
