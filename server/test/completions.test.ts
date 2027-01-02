// Completed elite challenges: the store records a row per (user, challenge, difficulty) when a
// gauntlet run is WON, and GET /api/challenges-completed serves the user's map. The memory store
// tests always run; the ClickHouse variants run against the real server when .env has credentials
// (same throwaway-prefix pattern as clickhouse.test.ts).
import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBotTeam, calcDamage, calcStats, DEX, type BattlePayload, type SideChoice, type SlotChoice,
} from '@arena/shared';
import { MemoryStore } from '../src/store/memory';
import { ClickHouseStore } from '../src/store/clickhouse';
import type { Store } from '../src/store/types';
import { startServer, TestClient, type TestServer } from './helpers';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

/** Reads the user's completion map (challengeId -> difficulties in completion order). */
async function mapOf(store: Pick<Store, 'listCompletions'>, userId: string) {
  const rows = await store.listCompletions(userId);
  const map: Record<string, string[]> = {};
  for (const r of rows) (map[r.challengeId] ??= []).push(r.difficulty);
  return map;
}

/** The store scenarios, run against any Store implementation. */
async function storeScenarios(store: MemoryStore | ClickHouseStore) {
  const uid = crypto.randomUUID();
  const other = crypto.randomUUID();
  const now = Date.now();

  // A win records one row; the read returns the map with the difficulty in it.
  await store.saveCompletion({ userId: uid, challengeId: 'kanto-elite-four', difficulty: 'easy', completedAt: now });
  expect(await mapOf(store, uid)).toEqual({ 'kanto-elite-four': ['easy'] });

  // Multiple difficulties accumulate in easy -> medium -> hard order.
  await store.saveCompletion({ userId: uid, challengeId: 'kanto-elite-four', difficulty: 'hard', completedAt: now + 2 });
  await store.saveCompletion({ userId: uid, challengeId: 'kanto-elite-four', difficulty: 'medium', completedAt: now + 1 });
  await store.saveCompletion({ userId: uid, challengeId: 'type-masters', difficulty: 'easy', completedAt: now });
  expect(await mapOf(store, uid)).toEqual({
    'kanto-elite-four': ['easy', 'medium', 'hard'],
    'type-masters': ['easy'],
  });
  const rows = await store.listCompletions(uid);
  expect(rows.map((r) => `${r.challengeId}:${r.difficulty}`)).toEqual([
    'kanto-elite-four:easy', 'kanto-elite-four:medium', 'kanto-elite-four:hard', 'type-masters:easy',
  ]);

  // Re-completing the same level is idempotent: one entry, earliest date kept.
  await store.saveCompletion({ userId: uid, challengeId: 'kanto-elite-four', difficulty: 'medium', completedAt: now + 50 });
  const again = await store.listCompletions(uid);
  expect(again.filter((r) => r.challengeId === 'kanto-elite-four' && r.difficulty === 'medium')).toHaveLength(1);
  expect(again.find((r) => r.challengeId === 'kanto-elite-four' && r.difficulty === 'medium')!.completedAt).toBe(now + 1);

  // Other users are isolated (and a stranger's read is empty).
  await store.saveCompletion({ userId: other, challengeId: 'type-masters', difficulty: 'hard', completedAt: now });
  expect(await mapOf(store, other)).toEqual({ 'type-masters': ['hard'] });
  expect(await mapOf(store, uid)).toEqual({
    'kanto-elite-four': ['easy', 'medium', 'hard'],
    'type-masters': ['easy'],
  });
  expect(await store.listCompletions(crypto.randomUUID())).toEqual([]);
}

describe('completed challenges — memory store', () => {
  it('records completions idempotently and keeps users isolated', async () => {
    await storeScenarios(new MemoryStore());
  });
});

const env = process.env;
describe.skipIf(!env.CLICKHOUSE_PASSWORD)('completed challenges — ClickHouse store', () => {
  const prefix = `test_${crypto.randomBytes(4).toString('hex')}_`;
  let store: ClickHouseStore;

  beforeEach(async () => {
    store = new ClickHouseStore({
      url: env.CLICKHOUSE_URL ?? 'http://127.0.0.1:8123', username: env.CLICKHOUSE_USER ?? 'arena',
      password: env.CLICKHOUSE_PASSWORD!, database: env.CLICKHOUSE_DB ?? 'arena', prefix,
    });
    await store.init();
  });
  afterEach(async () => {
    await store.dropAll();
    await store.close();
  });

  it('records completions idempotently and keeps users isolated', async () => {
    await storeScenarios(store);
  });
});

// ---------------------------------------------------------------- server: run flow -> REST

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

/** A player with a strong bot-built team (hard level: good coverage, items, abilities). */
async function strongPlayer(name: string) {
  const r = await srv.api('POST', '/register', { username: name, password: 'secret123' });
  const token = r.body.token as string;
  const team = buildBotTeam(DEX, 424242, `${name} team`, 'hard');
  const t = await srv.api('POST', '/teams', team, token);
  if (t.status !== 200 && t.status !== 201) throw new Error(`team: ${JSON.stringify(t.body)}`);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId: t.body.id as string };
}

/** The best-looking attacking move per slot (no hidden info used: the foe view only). */
function bestChoice(p: BattlePayload): SideChoice {
  const mine = p.view.sides[p.you];
  const foeSide = p.view.sides[1 - p.you];
  const foes = foeSide.active
    .flatMap((idx) => {
      const f = idx === null ? undefined : foeSide.team.find((x) => x.teamIndex === idx);
      return f && !f.fainted ? [f] : [];
    });
  const bench = p.request.switchTargets
    .map((t) => mine.team.find((x) => x.teamIndex === t)!)
    .sort((a, b) => b.hp / b.maxHp - a.hp / a.maxHp);
  return p.request.slots.map((slot): SlotChoice => {
    if (!slot.needed) return { type: 'pass' };
    if (slot.forceSwitch) return { type: 'switch', to: bench[0]?.teamIndex ?? 0 };
    const me = mine.team.find((x) => x.teamIndex === slot.teamIndex)!;
    if (slot.struggle || !foes.length) return { type: 'move', move: 0 };
    let best = { score: -Infinity, idx: 0 };
    slot.moves.forEach((m, i) => {
      if (m.disabled) return;
      const md = DEX.moves[m.id];
      if (md.category === 'status') return; // gauntlet test: just hit things
      for (const f of foes) {
        const eff = calcDamage({
          attacker: { ...me, item: me.item ? DEX.items[me.item] ?? null : null } as never,
          // The foe's exact stats are hidden info; the test estimates with the species' Level-50 stats.
          defender: { ...f, item: null, stats: calcStats(DEX.species[f.species].baseStats) } as never,
          move: md, crit: false, roll: 92, spread: foes.length > 1, weather: p.view.weather?.type ?? null,
        });
        const ko = eff.damage >= f.hp ? 0.5 : 0;
        const score = eff.damage / f.maxHp + ko;
        if (score > best.score) best = { score, idx: i };
      }
    });
    return { type: 'move', move: best.idx };
  });
}

/** Plays one gauntlet battle from the human side, returning its outcome. The caller consumed the
 *  initial 'battle' payload and hands it in here. */
async function playBattle(c: TestClient, first: BattlePayload): Promise<'won' | 'lost' | 'draw'> {
  const battleId = first.battleId;
  let latest: BattlePayload = first;
  for (let i = 0; i < 600; i++) {
    if (latest.view.phase === 'ended') {
      const end = await c.next('battleEnd', (m) => m.battleId === battleId);
      return end.winner === null ? 'draw' : end.winner === end.you ? 'won' : 'lost';
    }
    if (!latest.request.wait && !latest.chosen) {
      c.send({ t: 'choose', battleId, turn: latest.request.turn, choice: bestChoice(latest) });
    }
    latest = await c.next('battleUpdate', (m) => m.battleId === battleId && (!m.chosen || m.view.phase === 'ended'), 30_000);
  }
  throw new Error('battle did not finish');
}

function inboxClear(c: TestClient) {
  c.inbox.length = 0;
}

describe('completed challenges — server', () => {
  it('the map endpoint is auth-gated (401 without a token)', async () => {
    expect((await srv.api('GET', '/challenges-completed')).status).toBe(401);
  });

  it('a loss does not record a completion', async () => {
    const { c, token, teamId } = await strongPlayer('loser');
    c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
    await c.next('challengeState');
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    const over = await c.next('challengeOver');
    expect(over.won).toBe(false);
    await srv.hub.flush();
    expect((await srv.api('GET', '/challenges-completed', undefined, token)).body).toEqual({});
  });

  it('a scripted gauntlet win records the completion; the endpoint serves the user\'s map', async () => {
    const { c, token, teamId } = await strongPlayer('champion');
    for (let attempt = 1; attempt <= 10; attempt++) {
      inboxClear(c);
      c.send({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId });
      await c.next('challengeState');
      let alive = true;
      for (let battle = 0; battle < 5 && alive; battle++) {
        c.send({ t: 'challengeNext' });
        const b = await c.next('battle');
        alive = (await playBattle(c, b)) === 'won';
        if (alive && battle < 4) await c.next('challengeState');
      }
      if (!alive) continue; // a legitimate loss ends the run; retry from battle 1
      const over = await c.next('challengeOver');
      expect(over.won).toBe(true);
      expect(over.reason).toBe('victory');
      await srv.hub.flush();
      const r = await srv.api('GET', '/challenges-completed', undefined, token);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ 'kanto-elite-four': ['easy'] });
      // Another user sees none of it.
      const { token: otherToken } = await strongPlayer('bystander');
      expect((await srv.api('GET', '/challenges-completed', undefined, otherToken)).body).toEqual({});
      return;
    }
    throw new Error('no easy run completed within 10 attempts');
  }, 300_000);
});
