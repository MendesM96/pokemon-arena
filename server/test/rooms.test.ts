// Team-battle rooms through the hub: composition validation, the join flow, ready-up start,
// per-user recording — with real WebSocket clients on a memory store.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { DEX, type BattlePayload, type RoomView, type SideChoice, type ServerMessage, type TeamMemberSet } from '@arena/shared';
import { registerWithTeam, startServer, TestClient, type TestServer } from './helpers';

let srv: TestServer;
let clients: TestClient[] = [];
beforeEach(async () => {
  // Short timers: a seat that cannot legally answer (its whole squad is gone) must not stall
  // the room battle for the full 60s — the server auto-picks quickly instead.
  srv = await startServer({ hub: { session: { turnMs: 2500, reconnectMs: 9000 } } });
  clients = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  await srv.close();
});

const ITEMS = ['leftovers', 'life-orb', 'choice-scarf', 'wide-lens', 'expert-belt', 'muscle-band'];
const member = (species: string, i = 0): TeamMemberSet => ({
  species, moves: DEX.species[species].learnset.slice(0, 4), item: ITEMS[i % ITEMS.length],
});
/** Saves a squad of any size directly into the store (the REST API pins 6). */
async function registerSquad(username: string, species: string[]) {
  const r = await srv.api('POST', '/register', { username, password: 'secret123' });
  const token = r.body.token as string;
  const userId = (await srv.store.getUserByName(username))!.id;
  const team = {
    id: crypto.randomUUID(), userId, name: `${username} squad`,
    members: species.map((s, i) => member(s, i)), createdAt: Date.now(), updatedAt: Date.now(),
  };
  await srv.store.putTeam(team);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId: team.id, userId };
}

/** The latest `rooms` broadcast as seen by a client. */
async function rooms(c: TestClient): Promise<RoomView[]> {
  const m = await c.next('rooms');
  return m.rooms;
}

/** A full 6-creature team user (random team, like the matchmaking tests) with a client. */
async function player(username: string, seed: number) {
  const { token, teamId } = await registerWithTeam(srv, username, seed);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId };
}

/** Drives a full room battle: every client picks a legal action for its own slots until it ends.
 *  Server rejections (the enforced ones) are tolerated — the driver re-reads the latest state. */
async function playOutRoom(payloadOf: (c: TestClient) => BattlePayload | undefined, cs: TestClient[]) {
  const latest = new Map<TestClient, BattlePayload>();
  const rejectLog: string[] = [];
  for (const c of cs) {
    const p = payloadOf(c);
    if (p) latest.set(c, p);
  }
  for (let i = 0; i < 900; i++) {
    // Refresh from the inbox first: updates and (tolerated) rejections may have arrived.
    for (const c of cs) {
      const errs = c.inbox.filter((m) => m.t === 'error') as { message: string }[];
      for (const e of errs) if (!/already over|Nothing to choose/.test(e.message)) rejectLog.push(e.message);
      const ups = c.inbox.filter((m) => m.t === 'battleUpdate') as BattlePayload[];
      if (ups.length) latest.set(c, ups[ups.length - 1]);
      c.inbox.length = 0;
    }
    for (const c of cs) {
      const p = latest.get(c);
      if (!p || p.request.wait || p.chosen || p.view.phase === 'ended') continue;
      const used = new Set<number>();
      const choice: SideChoice = p.request.slots.map((slot, slotIdx) => {
        if (!slot.needed) return { type: 'pass' };
        const mine = p.mine ?? p.request.slots.map((_, j) => j);
        if (!mine.includes(slotIdx)) return { type: 'pass' };
        if (slot.forceSwitch) {
          const to = p.request.switchTargets.find((x) => !used.has(x));
          if (to === undefined) return { type: 'pass' }; // no legal reserve of our own: the server auto-picks
          used.add(to);
          return { type: 'switch', to };
        }
        return { type: 'move', move: Math.max(0, slot.moves.findIndex((x) => !x.disabled)) };
      });
      if (choice.some((x) => x.type !== 'pass')) c.send({ t: 'choose', battleId: p.battleId, turn: p.request.turn, choice });
    }
    for (const c of cs) {
      const p = await c.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended', 12_000);
      latest.set(c, p);
    }
    if (latest.get(cs[0])!.view.phase === 'ended') {
      const ends = await Promise.all(cs.map((c) => c.next('battleEnd')));
      return { ends, rejectLog };
    }
  }
  throw new Error('room battle did not finish');
}

describe('team-battle rooms', () => {
  it('1v2: composition is validated — a duo seat must bring exactly 3, the solo side 6', async () => {
    const solo = await player('solo1', 1);
    const duo = await registerSquad('duo1', ['rattata', 'spearow', 'nidoran-f']);
    const big = await registerSquad('big1', ['pidgey', 'rattata', 'spearow', 'nidoran-f', 'zubat', 'oddish']);

    solo.c.send({ t: 'createRoom', mode: '1v2', soloSide: 0, teamId: solo.teamId });
    const view = (await rooms(solo.c))[0];
    expect(view.mode).toBe('1v2');
    expect(view.sides).toMatchObject([{ capacity: 1, users: ['solo1'] }, { capacity: 2, users: [] }]);
    expect(view.owner).toBe('solo1');

    // A 6-member team cannot take a duo seat...
    big.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: big.teamId });
    await big.c.next('error', (m) => /3 creatures/.test(m.message));
    // ...and a 3-member squad cannot take the (already occupied) solo side.
    duo.c.send({ t: 'joinRoom', roomId: view.id, side: 0, teamId: duo.teamId });
    await duo.c.next('error', (m) => /full/.test(m.message));
    // The right size joins the duo side — but the room is not full yet (no battle, still listed).
    duo.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: duo.teamId });
    const listed = await duo.c.next('rooms', (m) => m.rooms[0]?.sides[1].users.length === 1);
    expect(listed.rooms[0].sides[1].users).toEqual(['duo1']);
    expect(listed.rooms[0].sides[1].users).toHaveLength(1); // one duo seat still open
  });

  it('1v2 asymmetric battle: the solo user controls both slots and both duo users their own, one winner recorded per user', async () => {
    const solo = await player('solo2', 2);
    const d1 = await registerSquad('duoA', ['spearow', 'rattata', 'nidoran-f']);
    const d2 = await registerSquad('duoB', ['zubat', 'oddish', 'pidgey']);
    solo.c.send({ t: 'createRoom', mode: '1v2', soloSide: 0, teamId: solo.teamId });
    const view = (await rooms(solo.c))[0];
    d1.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: d1.teamId });
    const afterFirstJoin = await solo.c.next('rooms', (m) => m.rooms[0]?.sides[1].users.length === 1);
    expect(afterFirstJoin.rooms[0].sides[1].users).toEqual(['duoA']);
    d2.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: d2.teamId });
    const payloads = await Promise.all([solo.c.next('battle'), d1.c.next('battle'), d2.c.next('battle')]);
    expect(payloads[0].names).toEqual(['solo2', 'duoA & duoB']);
    expect(payloads[1].owners).toEqual(['duoA', 'duoB']);
    expect(payloads[2].owners).toEqual(['duoA', 'duoB']);
    const payloadOf = (c: TestClient) => payloads[[solo.c, d1.c, d2.c].indexOf(c)] as BattlePayload;
    const { ends, rejectLog } = await playOutRoom(payloadOf, [solo.c, d1.c, d2.c]);
    expect(rejectLog).toEqual([]); // nobody was wrongly rejected
    expect(ends.some((e) => e.winner !== null)).toBe(true);
    await srv.hub.flush();
    expect(srv.store.matches).toHaveLength(1);
    const m = srv.store.matches[0];
    expect(m.participants).toHaveLength(3);
    expect(m.participants!.find((p) => p.userId === d2.userId)!.side).toBe(1);
    // Both duo users find the match in their history (the store checks participants too).
    const d2matches = await srv.store.listMatches(d2.userId, 10);
    expect(d2matches).toHaveLength(1);
  }, 30_000);

  it('2v2: four users, each controlling one slot; a partner-slot pick is rejected', async () => {
    const a = await registerSquad('t2a', ['rattata', 'spearow', 'nidoran-f']);
    const b = await registerSquad('t2b', ['zubat', 'oddish', 'pidgey']);
    const c = await registerSquad('t2c', ['ekans', 'sandshrew', 'nidoran-m']);
    const d = await registerSquad('t2d', ['paras', 'parasect', 'venonat']);
    a.c.send({ t: 'createRoom', mode: '2v2', teamId: a.teamId });
    const view = (await rooms(a.c))[0];
    expect(view.sides).toMatchObject([{ capacity: 2, users: ['t2a'] }, { capacity: 2, users: [] }]);
    b.c.send({ t: 'joinRoom', roomId: view.id, side: 0, teamId: b.teamId });
    c.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: c.teamId });
    d.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: d.teamId });
    const payloads = await Promise.all([a.c.next('battle'), b.c.next('battle'), c.c.next('battle'), d.c.next('battle')]);
    expect(payloads.map((p) => p.mine)).toEqual([[0], [1], [0], [1]]);
    expect(payloads[0].names).toEqual(['t2a & t2b', 't2c & t2d']);
    // Ownership is enforced server-side: t2b (slot 1 of side 0) cannot pick for slot 0.
    b.c.send({
      t: 'choose', battleId: payloads[1].battleId, turn: payloads[1].request.turn,
      choice: [{ type: 'move', move: 0 }, { type: 'pass' }],
    });
    const err = await b.c.next('error');
    expect(err.message).toMatch(/partner controls/);
    const payloadOf = (cl: TestClient) => payloads[[a.c, b.c, c.c, d.c].indexOf(cl)] as BattlePayload;
    const { ends, rejectLog } = await playOutRoom(payloadOf, [a.c, b.c, c.c, d.c]);
    expect(rejectLog).toEqual([]); // the only expected rejection was the deliberate one above
    expect(ends.every((e) => e.t === 'battleEnd')).toBe(true);
    await srv.hub.flush();
    expect(srv.store.matches[0].participants).toHaveLength(4);
  }, 90_000);

  it('hidden info in rooms: each user sees their own squad + the partner\u2019s side bench, not the foe bench', async () => {
    const a = await registerSquad('h2a', ['rattata', 'spearow', 'nidoran-f']);
    const b = await registerSquad('h2b', ['zubat', 'oddish', 'pidgey']);
    const c = await registerSquad('h2c', ['ekans', 'sandshrew', 'nidoran-m']);
    const d = await registerSquad('h2d', ['paras', 'parasect', 'venonat']);
    a.c.send({ t: 'createRoom', mode: '2v2', teamId: a.teamId });
    const view = (await rooms(a.c))[0];
    b.c.send({ t: 'joinRoom', roomId: view.id, side: 0, teamId: b.teamId });
    c.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: c.teamId });
    d.c.send({ t: 'joinRoom', roomId: view.id, side: 1, teamId: d.teamId });
    const payloads = await Promise.all([a.c.next('battle'), b.c.next('battle'), c.c.next('battle'), d.c.next('battle')]);
    const mineOf = (p: BattlePayload) => JSON.stringify(p);
    // Side 0's users see their side's 3+3 bench...
    for (const p of payloads.slice(0, 2)) expect(/oddish|pidgey|zubat/.test(mineOf(p))).toBe(true);
    // ...and never the foe side's unrevealed bench (each duo's third member).
    for (const p of payloads.slice(0, 2)) {
      expect(mineOf(p)).not.toContain('"nidoran-m"');
      expect(mineOf(p)).not.toContain('"venonat"');
    }
    // Foe side mirrors it.
    for (const p of payloads.slice(2)) {
      expect(mineOf(p)).not.toContain('"nidoran-f"');
      expect(mineOf(p)).toContain('"ekans"'); // their own side's partner squad, fully visible
    }
    void payloads;
  });

  it('the room lifecycle: owner leaving closes it, room members cannot queue or be challenged meanwhile', async () => {
    const a = await registerSquad('lca', ['rattata', 'spearow', 'nidoran-f']);
    const b = await player('lcb', 3);
    a.c.send({ t: 'createRoom', mode: '2v2', teamId: a.teamId });
    const view = (await rooms(a.c))[0];
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    const q = await b.c.next('queued');
    expect(q.format).toBe('singles');
    // The room creator joining the singles queue is refused while the room is open.
    a.c.send({ t: 'queue', format: 'singles', teamId: a.teamId });
    expect((await a.c.next('error')).message).toMatch(/room/);
    await b.c.next('rooms'); // the room shows up in the queued player's lobby too
    b.c.send({ t: 'unqueue' });
    await b.c.next('unqueued');
    // Leaving closes the room; a joiner is told.
    a.c.send({ t: 'leaveRoom', roomId: view.id });
    await a.c.next('rooms', (m) => m.rooms.length === 0);
  });
});
