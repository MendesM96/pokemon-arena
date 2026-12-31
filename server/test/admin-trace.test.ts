// Admin damage-trace gating tests (feat/admin-damage-trace):
//   - session level: the admin sees traces on damage events, the non-admin stream is CLEAN
//     (the server is the authoritative gate), and the ring buffer fills;
//   - HTTP level: GET /api/admin/damage/:battleId — 200 + traces for mendesm96, 403 for
//     everyone else, 404 for unknown battles, 401 unauthenticated.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoChoice, DEX, randomTeam, type BattleEvent, type BattlePayload, type DamageTrace, type ServerMessage } from '@arena/shared';
import { BattleSession, type SessionPlayer } from '../src/session';
import { registerWithTeam, startServer, TestClient, type TestServer } from './helpers';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('damage trace — session wire gate', () => {
  function session(adminFirst: boolean) {
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const admin = 'mendesm96';
    const players: [SessionPlayer, SessionPlayer] = adminFirst
      ? [
          { userId: 'u0', username: admin, team: randomTeam(DEX, 1) },
          { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
        ]
      : [
          { userId: 'u0', username: 'bob', team: randomTeam(DEX, 1) },
          { userId: 'u1', username: admin, team: randomTeam(DEX, 2) },
        ];
    const s = new BattleSession({
      id: 'b1', format: 'singles', seed: 42, players,
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    return { s, sent, adminUserId: players.find((p) => p.username === admin)!.userId, foeUserId: players.find((p) => p.username !== admin)!.userId };
  }

  for (const adminFirst of [true, false]) {
    it(`admin ${adminFirst ? 'is' : 'is not'} side 0: admin stream carries traces, non-admin stream is clean`, () => {
      const { s, sent, adminUserId, foeUserId } = session(adminFirst);
      expect(s.traceEnabled).toBe(true);
      const frames = (userId: string) => sent.filter((x) => x.userId === userId).map((x) => x.msg);
      const withTrace = (msgs: ServerMessage[]) => msgs.filter((m) => 'events' in m && (m as { events: BattleEvent[] }).events.some((e) => e.t === 'damage' && e.trace));

      let tracedSeen: ServerMessage[] = [];
      for (let i = 0; i < 200 && tracedSeen.length === 0; i++) {
        sent.length = 0;
        s.choose('u0', s.state.turn, autoChoice(s.state, DEX, 0));
        s.choose('u1', s.state.turn, autoChoice(s.state, DEX, 1));
        tracedSeen = withTrace(frames(adminUserId));
      }
      // The admin really receives traces...
      expect(tracedSeen.length).toBeGreaterThan(0);
      const frame = tracedSeen[0]! as { events: BattleEvent[] };
      const ev = frame.events.find((e) => e.t === 'damage' && e.trace) as Extract<BattleEvent, { t: 'damage' }> & { trace: DamageTrace };
      expect(ev.trace!.total).toBe(ev.amount);
      expect(ev.trace!.steps.length).toBeGreaterThan(0);
      // ...and the non-admin's ENTIRE stream (every frame of the whole session) never does.
      const foeJson = frames(foeUserId).map((m) => JSON.stringify(m)).join('');
      expect(foeJson).not.toContain('"trace"');
      // The battle stored in the log may carry traces (admin-only record; never user-facing).
      expect(frames(foeUserId).length).toBeGreaterThan(0);

      // Ring buffer: turn-tagged traces, capped at 50.
      const log = s.damageTraces();
      expect(log.length).toBeGreaterThan(0);
      expect(log.length).toBeLessThanOrEqual(50);
      expect(log[0]!.turn).toBeGreaterThan(0);
      expect(log[0]!.trace.steps.length).toBeGreaterThan(0);
      expect(s.damageTraces()).not.toBe(log); // defensive copy
    });
  }

  it('a battle without an admin runs untraced (traceEnabled false, no traces anywhere)', () => {
    const sent: { userId: string; msg: ServerMessage }[] = [];
    const s = new BattleSession({
      id: 'b2', format: 'singles', seed: 42,
      players: [
        { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
        { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
      ],
      send: (userId, msg) => sent.push({ userId, msg }),
    });
    s.start();
    expect(s.traceEnabled).toBe(false);
    for (let i = 0; i < 30; i++) {
      s.choose('u0', s.state.turn, autoChoice(s.state, DEX, 0));
      s.choose('u1', s.state.turn, autoChoice(s.state, DEX, 1));
    }
    expect(s.damageTraces()).toEqual([]);
    expect(sent.map((x) => JSON.stringify(x.msg)).join()).not.toContain('"trace"');
  });
});

describe('damage trace — HTTP + WS integration', () => {
  let srv: TestServer;
  let clients: TestClient[] = [];
  beforeEach(async () => {
    srv = await startServer({ hub: { session: { turnMs: 20_000 } } });
    clients = [];
  });
  afterEach(async () => {
    for (const c of clients) c.close();
    await srv.close();
  });

  async function player(name: string, seed: number) {
    const { token, teamId } = await registerWithTeam(srv, name, seed);
    const c = new TestClient(srv.port);
    clients.push(c);
    await c.login(token);
    return { c, token, teamId };
  }

  function choiceFor(p: BattlePayload) {
    const slot = p.request.slots[0]!;
    if (slot.forceSwitch) return [{ type: 'switch' as const, to: p.request.switchTargets[0]! }];
    const m = slot.struggle ? 0 : Math.max(0, slot.moves.findIndex((x) => !x.disabled));
    return [{ type: 'move' as const, move: m }];
  }

  it('admin sees the trace breakdown; the non-admin never does; the endpoint gates', async () => {
    vi.useRealTimers();
    const admin = await player('mendesm96', 1);
    const bob = await player('regularbob', 2);
    admin.c.send({ t: 'challenge', to: 'regularbob', format: 'singles', teamId: admin.teamId });
    await admin.c.next('challengeSent');
    await bob.c.next('challengeReceived');
    bob.c.send({ t: 'respond', from: 'mendesm96', accept: true, teamId: bob.teamId });
    const startA = await admin.c.next('battle');
    const startB = await bob.c.next('battle');
    expect(startA.battleId).toBe(startB.battleId);

    let latest: [BattlePayload, BattlePayload] = [startA, startB];
    let adminTraceSeen = false;
    for (let i = 0; i < 60 && !adminTraceSeen; i++) {
      for (const [k, c] of [admin.c, bob.c].entries()) {
        const p = latest[k]!;
        if (!p.request.wait && !p.chosen && p.view.phase !== 'ended') {
          c.send({ t: 'choose', battleId: p.battleId, turn: p.request.turn, choice: choiceFor(p) });
        }
      }
      const [ua, ub] = await Promise.all([
        admin.c.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
        bob.c.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
      ]);
      latest = [ua, ub];
      adminTraceSeen = ua.events.some((e) => e.t === 'damage' && e.trace);
      if (ua.view.phase === 'ended') break;
    }
    expect(adminTraceSeen).toBe(true);

    // (b) The non-admin saw the same battle and never a single trace field.
    const bobFrames = bob.c.inbox.map((m) => JSON.stringify(m)).join('');
    expect(bobFrames).not.toContain('"trace"');
    // (a) The admin's frames do carry traces (already asserted via adminTraceSeen).

    // (c) The endpoint: traces as JSON for the admin...
    const ok = await srv.api('GET', `/admin/damage/${startA.battleId}`, undefined, admin.token);
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.traces)).toBe(true);
    expect(ok.body.traces.length).toBeGreaterThan(0);
    const first = ok.body.traces[0]!;
    expect(first.turn).toBeGreaterThan(0);
    expect(first.trace.move).toBeTypeOf('string');
    expect(first.trace.steps.length).toBeGreaterThan(0);
    // ...403 for the other user, 404 for unknown battles, 401 without auth.
    expect((await srv.api('GET', `/admin/damage/${startA.battleId}`, undefined, bob.token)).status).toBe(403);
    expect((await srv.api('GET', '/admin/damage/00000000-0000-4000-8000-000000000000', undefined, admin.token)).status).toBe(404);
    expect((await srv.api('GET', `/admin/damage/${startA.battleId}`)).status).toBe(401);

    // Clean up the live battle.
    admin.c.send({ t: 'forfeit', battleId: startA.battleId });
    await admin.c.next('battleEnd');
  });
});
