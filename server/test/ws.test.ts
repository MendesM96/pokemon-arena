import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { CREATURE_LIST, DEX, randomTeam, type BattlePayload, ServerMessage, SideChoice } from '@arena/shared';
import { registerWithTeam, startServer, TestClient, type TestServer } from './helpers';

let srv: TestServer;
let clients: TestClient[] = [];
beforeEach(async () => {
  srv = await startServer();
  clients = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  await srv.close();
});

async function userIdOf(token: string) {
  const me = await srv.store.getUserByName((await srv.api('GET', '/me', undefined, token)).body.username);
  return me!.id;
}

async function player(name: string, seed: number) {
  const { token, teamId } = await registerWithTeam(srv, name, seed);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId };
}

/** Picks the first legal option from a request. */
function choiceFor(p: BattlePayload): SideChoice {
  const used = new Set<number>();
  return p.request.slots.map((slot) => {
    if (!slot.needed) return { type: 'pass' };
    if (slot.forceSwitch) {
      const to = p.request.switchTargets.find((x) => !used.has(x))!;
      used.add(to);
      return { type: 'switch', to };
    }
    const m = slot.moves.findIndex((x) => !x.disabled);
    return { type: 'move', move: Math.max(0, m) };
  });
}

async function playOut(a: TestClient, b: TestClient, first: [BattlePayload, BattlePayload]) {
  const latest: [BattlePayload, BattlePayload] = first;
  const ends: ServerMessage[] = [];
  for (let i = 0; i < 600; i++) {
    for (const [k, c] of [a, b].entries()) {
      const p = latest[k];
      if (!p.request.wait && !p.chosen && p.view.phase !== 'ended') c.send({ t: 'choose', battleId: p.battleId, turn: p.request.turn, choice: choiceFor(p) });
    }
    const [ua, ub] = await Promise.all([
      a.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
      b.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
    ]);
    latest[0] = ua;
    latest[1] = ub;
    if (ua.view.phase === 'ended') {
      ends.push(await a.next('battleEnd'), await b.next('battleEnd'));
      return { ends, last: latest };
    }
  }
  throw new Error('battle did not finish');
}

describe('online play', () => {
  it('rejects unauthenticated sockets', async () => {
    const c = new TestClient(srv.port);
    clients.push(c);
    await c.open();
    c.send({ t: 'queue', format: 'singles', teamId: 'x' });
    expect((await c.next('authError')).message).toMatch(/log in/);
    c.send({ t: 'auth', token: 'bad.token' });
    await c.next('authError');
  });

  it('shows who is online and their status', async () => {
    const a = await player('ann', 1);
    await player('ben', 2);
    const online = await a.c.next('online', (m) => m.users.length === 2);
    expect(online.users.map((u) => u.username)).toEqual(['ann', 'ben']);
    a.c.send({ t: 'queue', format: 'doubles', teamId: a.teamId });
    await a.c.next('queued');
    const o2 = await a.c.next('online', (m) => m.users.some((u) => u.status === 'queue'));
    expect(o2.users.find((u) => u.username === 'ann')!.status).toBe('queue');
  });

  it('random match: two players in the singles queue play a full battle', async () => {
    const a = await player('alpha', 3);
    const b = await player('bravo', 4);
    a.c.send({ t: 'queue', format: 'singles', teamId: a.teamId });
    await a.c.next('queued');
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    const [sa, sb] = await Promise.all([a.c.next('battle'), b.c.next('battle')]);
    expect(sa.battleId).toBe(sb.battleId);
    expect(sa.you).not.toBe(sb.you);
    expect(sa.view.sides[sb.you].team).toHaveLength(1); // only the opponent's lead
    const { ends } = await playOut(a.c, b.c, [sa, sb]);
    expect(ends.every((e) => e.t === 'battleEnd')).toBe(true);
    await srv.hub.flush();
    expect(srv.store.matches).toHaveLength(1);
    expect(srv.store.matches[0].format).toBe('singles');
    expect(srv.store.turns.length).toBeGreaterThan(2);
    expect(srv.store.turns[0].phase).toBe('start');
  }, 30_000);

  it('challenge: accept starts a doubles battle; decline notifies', async () => {
    const a = await player('cara', 5);
    const b = await player('dave', 6);
    a.c.send({ t: 'challenge', to: 'DAVE', format: 'doubles', teamId: a.teamId });
    await a.c.next('challengeSent');
    const inc = await b.c.next('challengeReceived');
    expect(inc).toMatchObject({ from: 'cara', format: 'doubles' });
    b.c.send({ t: 'respond', from: 'cara', accept: false });
    expect((await a.c.next('challengeClosed')).reason).toBe('declined');

    a.c.send({ t: 'challenge', to: 'dave', format: 'doubles', teamId: a.teamId });
    await b.c.next('challengeReceived');
    b.c.send({ t: 'respond', from: 'cara', accept: true, teamId: b.teamId });
    const [sa, sb] = await Promise.all([a.c.next('battle'), b.c.next('battle')]);
    expect(sa.format).toBe('doubles');
    expect(sa.view.sides[sa.you].active).toEqual([0, 1]);
    expect(sa.request.slots).toHaveLength(2);
    const { last } = await playOut(a.c, b.c, [sa, sb]);
    expect(last[0].view.phase).toBe('ended');
  }, 30_000);

  it('random match: the doubles queue only pairs doubles players', async () => {
    const a = await player('ivy', 11);
    const b = await player('jon', 12);
    const c = await player('kim', 13);
    a.c.send({ t: 'queue', format: 'doubles', teamId: a.teamId });
    await a.c.next('queued');
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    await b.c.next('queued');
    c.c.send({ t: 'queue', format: 'doubles', teamId: c.teamId });
    const [sa, sc] = await Promise.all([a.c.next('battle'), c.c.next('battle')]);
    expect(sa.format).toBe('doubles');
    expect(sa.battleId).toBe(sc.battleId);
    // Doubles: two active creatures per side, and only the opponent's two leads are visible.
    expect(sa.view.sides[sc.you].team).toHaveLength(2);
    expect(sa.view.sides[sc.you].active).toEqual([0, 1]);
    expect(b.c.inbox.some((m) => m.t === 'battle')).toBe(false);
    const { last } = await playOut(a.c, c.c, [sa, sc]);
    expect(last[0].view.phase).toBe('ended');
  }, 30_000);

  it('bot match: a player can play a whole battle against the computer', async () => {
    const a = await player('lone', 14);
    a.c.send({ t: 'botMatch', format: 'doubles', teamId: a.teamId, level: 'hard' });
    const sa = await a.c.next('battle');
    expect(sa.names.some((n) => n.startsWith('Arena Bot'))).toBe(true);
    expect(sa.format).toBe('doubles');
    expect(sa.view.sides[1 - sa.you].team).toHaveLength(2); // only the bot's two leads are visible
    a.c.send({ t: 'botMatch', format: 'singles', teamId: a.teamId, level: 'hard' });
    expect((await a.c.next('error')).message).toMatch(/already in a battle/);
    // The bot answers by itself; we only need to choose for ourselves.
    let p: BattlePayload = sa;
    for (let i = 0; i < 400 && p.view.phase !== 'ended'; i++) {
      if (!p.request.wait && !p.chosen) a.c.send({ t: 'choose', battleId: p.battleId, turn: p.request.turn, choice: choiceFor(p) });
      p = await a.c.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended');
    }
    expect(p.view.phase).toBe('ended');
    await a.c.next('battleEnd');
    await srv.hub.flush();
    expect(srv.store.matches).toHaveLength(1);
    expect(srv.store.matches[0].players.some((x) => x.username.startsWith('Arena Bot'))).toBe(true);
    expect(srv.hub.battleOf(await userIdOf(a.token))).toBeNull();
  }, 60_000);

  it('rules are chosen per battle request and enforced on the team', async () => {
    const token = (await srv.api('POST', '/register', { username: 'picky', password: 'password1' })).body.token;
    const user = (await srv.store.getUserByName('picky'))!;
    const team = randomTeam(DEX, 8, 'Old', { blockLegendary: true, blockMythical: true });
    team.members[0] = { species: 'mewtwo', moves: DEX.species.mewtwo.learnset.slice(0, 4), item: team.members[0].item };
    team.members = team.members.filter((m, i) => i === 0 || m.species !== 'mewtwo');
    const now = Date.now();
    await srv.store.putTeam({ id: crypto.randomUUID(), userId: user.id, name: 'Old', members: team.members, createdAt: now, updatedAt: now });
    const teamId = (await srv.store.listTeams(user.id))[0].id;
    const c = new TestClient(srv.port);
    clients.push(c);
    await c.login(token);
    const mythBlocked = { blockLegendary: false, blockMythical: true, customMechanics: false };
    c.send({ t: 'queue', format: 'singles', teamId, rules: mythBlocked });
    expect((await c.next('error')).message).toMatch(/not valid.*not allowed/);
    c.send({ t: 'botMatch', format: 'singles', teamId, level: 'hard', rules: mythBlocked });
    expect((await c.next('error')).message).toMatch(/not valid/);
    // The same team is fine when the player does not block mythical creatures.
    c.send({ t: 'queue', format: 'singles', teamId, rules: { blockLegendary: true, blockMythical: false } });
    expect((await c.next('queued')).rules).toEqual({ blockLegendary: true, blockMythical: false, customMechanics: false });
    c.send({ t: 'unqueue' });
    c.send({ t: 'botMatch', format: 'singles', teamId, level: 'normal' });
    const b = await c.next('battle');
    expect(b.rules).toEqual({ blockLegendary: false, blockMythical: false, customMechanics: false });
    // The bot's visible lead respects rules when asked: covered by shared tests.
  });

  it('bot match: the bot roster respects region rules', async () => {
    const token = (await srv.api('POST', '/register', { username: 'regio', password: 'password1' })).body.token;
    const user = (await srv.store.getUserByName('regio'))!;
    const team = randomTeam(DEX, 21, 'R', { blockLegendary: false, blockMythical: false, regions: ['kanto'] });
    const now = Date.now();
    await srv.store.putTeam({ id: crypto.randomUUID(), userId: user.id, name: 'R', members: team.members, createdAt: now, updatedAt: now });
    const teamId = (await srv.store.listTeams(user.id))[0].id;
    const c = new TestClient(srv.port);
    clients.push(c);
    await c.login(token);
    const rules = { blockLegendary: false, blockMythical: false, regions: ['kanto'], customMechanics: false };
    c.send({ t: 'botMatch', format: 'singles', teamId, level: 'hard', rules });
    const b = await c.next('battle');
    expect(b.rules).toEqual(rules);
    // Only what a human could see: the bot's revealed lead is from Kanto too.
    for (const f of b.view.sides[1 - b.you].team) {
      const i = CREATURE_LIST.findIndex((s) => s.id === f.species);
      expect(i, f.species).toBeGreaterThanOrEqual(0);
      expect(i, f.species).toBeLessThanOrEqual(150);
    }
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await srv.hub.flush();
    // The stored record shows the bot's full roster: every creature from the single allowed region.
    const rec = srv.store.matches[0];
    const bot = rec.players.findIndex((p) => p.username.startsWith('Arena Bot'));
    const roster = rec.teams[bot].members.map((m) => m.species);
    expect(roster).toHaveLength(6);
    for (const id of roster) {
      const i = CREATURE_LIST.findIndex((s) => s.id === id);
      expect(i, id).toBeGreaterThanOrEqual(0);
      expect(i, id).toBeLessThanOrEqual(150);
    }
  });

  it('players with different regions are not paired; matching regions are', async () => {
    const mk = async (name: string, seed: number, regions: string[]) => {
      const r = await srv.api('POST', '/register', { username: name, password: 'secret123' });
      const team = randomTeam(DEX, seed, `${name} team`, { blockLegendary: false, blockMythical: false, regions });
      const tr = await srv.api('POST', '/teams', team, r.body.token as string);
      const c = new TestClient(srv.port);
      clients.push(c);
      await c.login(r.body.token as string);
      return { c, teamId: tr.body.id as string };
    };
    const a = await mk('rega', 41, ['kanto']);
    const b = await mk('regb', 42, ['johto']);
    a.c.send({ t: 'queue', format: 'singles', teamId: a.teamId, rules: { blockLegendary: false, blockMythical: false, regions: ['kanto'] } });
    await a.c.next('queued');
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId, rules: { blockLegendary: false, blockMythical: false, regions: ['johto'] } });
    await b.c.next('queued');
    await new Promise((r) => setTimeout(r, 100));
    expect(a.c.inbox.some((m) => m.t === 'battle')).toBe(false);
    const c = await mk('regc', 43, ['kanto']);
    c.c.send({ t: 'queue', format: 'singles', teamId: c.teamId, rules: { blockLegendary: false, blockMythical: false, regions: ['kanto'] } });
    const [sa] = await Promise.all([a.c.next('battle'), c.c.next('battle')]);
    expect(sa.rules).toEqual({ blockLegendary: false, blockMythical: false, regions: ['kanto'], customMechanics: false });
    expect(b.c.inbox.some((m) => m.t === 'battle')).toBe(false);
  });

  it('players with different rules are not paired; matching rules are', async () => {
    const a = await player('rula', 31);
    const b = await player('rulb', 32);
    const c = await player('rulc', 33);
    a.c.send({ t: 'queue', format: 'singles', teamId: a.teamId, rules: { blockLegendary: true, blockMythical: false } });
    await a.c.next('queued');
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId, rules: { blockLegendary: false, blockMythical: false } });
    await b.c.next('queued');
    expect(a.c.inbox.some((m) => m.t === 'battle')).toBe(false);
    expect(b.c.inbox.some((m) => m.t === 'battle')).toBe(false);
    c.c.send({ t: 'queue', format: 'singles', teamId: c.teamId, rules: { blockLegendary: true, blockMythical: false } });
    const [sa, sc] = await Promise.all([a.c.next('battle'), c.c.next('battle')]);
    expect(sa.rules).toEqual({ blockLegendary: true, blockMythical: false, customMechanics: false });
    expect(sa.battleId).toBe(sc.battleId);
    expect(b.c.inbox.some((m) => m.t === 'battle')).toBe(false);
  });

  it('a challenge carries its rules and the accepting team must satisfy them', async () => {
    const a = await player('chla', 34);
    const b = await player('chlb', 35);
    const rules = { blockLegendary: true, blockMythical: true, customMechanics: false };
    a.c.send({ t: 'challenge', to: 'chlb', format: 'singles', teamId: a.teamId, rules });
    expect((await a.c.next('challengeSent')).rules).toEqual(rules);
    expect((await b.c.next('challengeReceived')).rules).toEqual(rules);
    b.c.send({ t: 'respond', from: 'chla', accept: true, teamId: b.teamId });
    const [sa] = await Promise.all([a.c.next('battle'), b.c.next('battle')]);
    expect(sa.rules).toEqual(rules);
  });

  it('cannot queue with a team that is not yours', async () => {
    const a = await player('erin', 7);
    const b = await player('finn', 8);
    a.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    expect((await a.c.next('error')).message).toMatch(/Team not found/);
  });

  it('reconnecting resumes the battle; forfeit ends it', async () => {
    const a = await player('gwen', 9);
    const b = await player('hank', 10);
    a.c.send({ t: 'queue', format: 'singles', teamId: a.teamId });
    await a.c.next('queued');
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    const [sa] = await Promise.all([a.c.next('battle'), b.c.next('battle')]);
    b.c.close();
    const st = await a.c.next('opponentStatus');
    expect(st.connected).toBe(false);
    expect(st.reconnectDeadline! - Date.now()).toBeGreaterThan(85_000);
    const b2 = new TestClient(srv.port);
    clients.push(b2);
    await b2.login(b.token);
    const resumed = await b2.next('battle');
    expect(resumed.resumed).toBe(true);
    expect(resumed.battleId).toBe(sa.battleId);
    expect((await a.c.next('opponentStatus')).connected).toBe(true);
    a.c.send({ t: 'forfeit', battleId: sa.battleId });
    const end = await b2.next('battleEnd');
    expect(end.winner).toBe(resumed.you);
    expect(end.reason).toBe('forfeit');
  }, 30_000);
});
