// Integration tests against the real ClickHouse server (arena database, throwaway test_* tables).
// Skipped when .env has no ClickHouse credentials.
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyTurn, createBattle, DEX, randomTeam, type BattleEvent, type BattlePayload, type SideChoice } from '@arena/shared';
import { ClickHouseStore } from '../src/store/clickhouse';
import { UserService } from '../src/users';
import { registerWithTeam, startServer, TestClient } from './helpers';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });
const env = process.env;
const enabled = !!env.CLICKHOUSE_PASSWORD;

describe.skipIf(!enabled)('ClickHouse store', () => {
  const prefix = `test_${crypto.randomBytes(4).toString('hex')}_`;
  let store: ClickHouseStore;

  beforeAll(async () => {
    store = new ClickHouseStore({
      url: env.CLICKHOUSE_URL ?? 'http://127.0.0.1:8123', username: env.CLICKHOUSE_USER ?? 'arena',
      password: env.CLICKHOUSE_PASSWORD!, database: env.CLICKHOUSE_DB ?? 'arena', prefix,
    });
    await store.init();
  });
  afterAll(async () => {
    await store.dropAll();
    await store.close();
  });

  it('stores users and keeps usernames unique under concurrent sign-ups', async () => {
    const users = new UserService(store);
    const results = await Promise.all(Array.from({ length: 5 }, () => users.register('Racer', 'password1')));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await users.register('RACER', 'password1')).ok).toBe(false);
    const u = await store.getUserByName('racer');
    expect(u?.username).toBe('Racer');
    expect(u?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect((await store.getUser(u!.id))?.username).toBe('Racer');
    expect(await users.login('racer', 'password1')).not.toBeNull();
    expect(await users.login('racer', 'wrong')).toBeNull();
  });

  it('edits and deletes teams (ReplacingMergeTree read with FINAL)', async () => {
    const uid = crypto.randomUUID();
    const other = crypto.randomUUID();
    const now = Date.now();
    const t = { id: crypto.randomUUID(), userId: uid, name: 'One', members: randomTeam(DEX, 1).members, createdAt: now, updatedAt: now };
    await store.putTeam(t);
    await store.putTeam({ ...t, name: 'Two', updatedAt: now + 1 });
    await store.putTeam({ ...t, name: 'Three', updatedAt: now + 2 });
    const list = await store.listTeams(uid);
    expect(list.map((x) => x.name)).toEqual(['Three']);
    expect(list[0].members).toEqual(t.members);
    expect(await store.getTeam(other, t.id)).toBeNull();
    await store.deleteTeam(uid, t.id);
    expect(await store.listTeams(uid)).toEqual([]);
    expect(await store.getTeam(uid, t.id)).toBeNull();
    expect(await store.getTeam(uid, 'not-a-uuid')).toBeNull();
  });

  it('logs a full online match turn by turn, and the log replays exactly', async () => {
    const srv = await startServer({ store });
    const clients: TestClient[] = [];
    try {
      const a = await registerWithTeam(srv, `ch_a_${prefix.slice(5, 9)}`, 21);
      const b = await registerWithTeam(srv, `ch_b_${prefix.slice(5, 9)}`, 22);
      const ca = new TestClient(srv.port);
      const cb = new TestClient(srv.port);
      clients.push(ca, cb);
      await ca.login(a.token);
      await cb.login(b.token);
      ca.send({ t: 'queue', format: 'doubles', teamId: a.teamId });
      await ca.next('queued');
      cb.send({ t: 'queue', format: 'doubles', teamId: b.teamId });
      const [sa, sb] = await Promise.all([ca.next('battle'), cb.next('battle')]);
      // Play quickly: first legal option each turn.
      let pa: BattlePayload = sa;
      let pb: BattlePayload = sb;
      for (let i = 0; i < 500 && pa.view.phase !== 'ended'; i++) {
        for (const [c, p] of [[ca, pa], [cb, pb]] as const) {
          if (p.request.wait || p.chosen) continue;
          const used = new Set<number>();
          const choice: SideChoice = p.request.slots.map((s) => {
            if (!s.needed) return { type: 'pass' };
            if (s.forceSwitch) {
              const to = p.request.switchTargets.find((x) => !used.has(x))!;
              used.add(to);
              return { type: 'switch', to };
            }
            return { type: 'move', move: Math.max(0, s.moves.findIndex((m) => !m.disabled)) };
          });
          c.send({ t: 'choose', battleId: p.battleId, turn: p.request.turn, choice });
        }
        [pa, pb] = await Promise.all([
          ca.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
          cb.next('battleUpdate', (m) => !m.chosen || m.view.phase === 'ended'),
        ]);
      }
      expect(pa.view.phase).toBe('ended');
      await srv.hub.flush();

      const userA = await store.getUserByName(`ch_a_${prefix.slice(5, 9)}`);
      const matches = await store.listMatches(userA!.id, 5);
      expect(matches).toHaveLength(1);
      const m = matches[0];
      expect(m.id).toBe(sa.battleId);
      expect(m.format).toBe('doubles');
      const turns = await store.getTurns(m.id);
      expect(turns[0].phase).toBe('start');
      expect(turns.length).toBeGreaterThan(3);
      expect(turns.at(-1)!.events.some((e) => e.t === 'end')).toBe(true);

      // Replay from the stored seed, teams and choices: identical events.
      let { state, events } = createBattle(DEX, m.format, m.teams, [m.players[0].username, m.players[1].username], m.seed);
      const replayed: BattleEvent[][] = [events];
      for (const t of turns.slice(1)) {
        const r = applyTurn(state, DEX, t.choices as [SideChoice, SideChoice]);
        state = r.state;
        replayed.push(r.events);
      }
      expect(replayed).toEqual(turns.map((t) => t.events));
      expect(state.winner).toBe(m.winner);
    } finally {
      for (const c of clients) c.close();
      await srv.close();
    }
  }, 60_000);
});
