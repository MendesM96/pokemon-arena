// Co-op doubles gauntlet (challenge `arena-coop-doubles`): the entry flow, the shared run,
// both-humans-one-side choice routing, forced custom mechanics, the difficulty mapping and
// the qwen final boss (mock Ollama endpoint — never a real LLM, never real network).
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildBotTeam, calcDamage, calcStats, COOP_AI_LEVEL, COOP_BOT_LEVEL, DEX, GAUNTLET_DIFFICULTY_LIST, getChallenge, dexFor, NO_RULES,
  type BattlePayload, type ClientMessage, type SideChoice, type SlotChoice, type TeamMemberSet,
} from '@arena/shared';
import { startServer, TestClient, type TestServer } from './helpers';

const COOP_CHALLENGE_ID = 'arena-coop-doubles';
const LADDER = getChallenge(COOP_CHALLENGE_ID)!;
// The co-op battles run under the extended dex (custom mechanics forced on): foe-side
// damage estimates need the custom species too.
const BATTLE_DEX = dexFor(DEX, { ...NO_RULES, customMechanics: true });

let srv: TestServer;
let clients: TestClient[] = [];
beforeEach(async () => {
  // Short timers (a partner-slot rejection must not stall a turn for 60s) and a short
  // co-op disconnect grace window for the forfeit test.
  srv = await startServer({ hub: { session: { turnMs: 6000, reconnectMs: 9000 } } });
  clients = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  await srv.close();
  delete process.env.OLLAMA_URL; // the mock/dead endpoint must not leak into other files
  delete process.env.OLLAMA_MODEL;
});

const ITEMS = ['leftovers', 'life-orb', 'choice-scarf', 'wide-lens', 'expert-belt', 'muscle-band'];
const member = (species: string, i = 0): TeamMemberSet => ({
  species, moves: BATTLE_DEX.species[species].learnset.slice(0, 4), item: ITEMS[i % ITEMS.length],
});

/** A duo seat: 3 creatures saved straight into the store (the REST API pins 6 or 3).
 *  `strong` seats a trio cut from a bot-built hard team (these tests want WINS, not fair ones). */
async function duoSquad(username: string, species: string[], strong = false) {
  const r = await srv.api('POST', '/register', { username, password: 'secret123' });
  const token = r.body.token as string;
  const userId = (await srv.store.getUserByName(username))!.id;
  const members = strong
    ? buildBotTeam(DEX, 424242, 'cut', 'hard').members.slice(0, 3)
    : species.map((s, i) => member(s, i));
  const team = {
    id: crypto.randomUUID(), userId, name: `${username} squad`,
    members, createdAt: Date.now(), updatedAt: Date.now(),
  };
  await srv.store.putTeam(team);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId: team.id, username };
}

interface Seat { c: TestClient; teamId: string; username: string; }

/** Opens a co-op duo entry (A seats first, B joins) and waits until the run is live for both. */
async function openDuoEntry(A: Seat, B: Seat, difficulty: 'easy' | 'medium' | 'hard' = 'easy') {
  A.c.send({ t: 'createCoop', challengeId: COOP_CHALLENGE_ID, difficulty, teamId: A.teamId, mode: 'duo' });
  const entries = await A.c.next('coopEntries', (m) => m.entries.some((e) => e.owner === A.username));
  const entryId = entries.entries.find((e) => e.owner === A.username)!.id;
  expect(entries.entries[0].challengeId).toBe(COOP_CHALLENGE_ID);
  // The entry is visible to everyone (broadcast, like rooms).
  await B.c.next('coopEntries', (m) => m.entries.some((e) => e.id === entryId));
  B.c.send({ t: 'joinCoop', entryId, teamId: B.teamId });
  const closed = await A.c.next('coopClosed');
  expect(closed.reason).toBe('started');
  await B.c.next('coopClosed');
  const stA = await A.c.next('challengeState');
  const stB = await B.c.next('challengeState');
  expect(stA.gauntlet.challengeId).toBe(COOP_CHALLENGE_ID);
  expect(stA.gauntlet.coop).toEqual({ users: [A.username, B.username], solo: false });
  expect(stA.gauntlet.team).toHaveLength(6);
  expect(stB.gauntlet.coop).toEqual(stA.gauntlet.coop);
  // The entry is gone from the open list (the run took over).
  await A.c.next('coopEntries', (m) => m.entries.every((e) => e.id !== entryId));
  return { entryId, stA, stB };
}

/** A fresh duo of squad-holders, registered and seated in one go. `strong` seats bot-built
 *  trios (the win-driven tests); the seat-major interleave is only asserted for named squads. */
async function duoRun(a: string, sa: string[], b: string, sb: string[], strong = false) {
  const A = await duoSquad(a, sa, strong);
  const B = await duoSquad(b, sb, strong);
  const run = await openDuoEntry(A, B);
  if (!strong) {
    // Seat-major interleave: A's squad sits at 0/2/4, B's at 1/3/5.
    expect(run.stA.gauntlet.team.filter((_, i) => i % 2 === 0).map((m) => m.species).sort()).toEqual([...sa].sort());
    expect(run.stA.gauntlet.team.filter((_, i) => i % 2 === 1).map((m) => m.species).sort()).toEqual([...sb].sort());
  }
  return { A, B, ...run };
}

/** A strong 6-team player (bot-built hard team) with a client — used for solo runs and
 *  as the ladder partner's pick when a test needs a 6-team anyway. */
async function strongPlayer(username: string) {
  const r = await srv.api('POST', '/register', { username, password: 'secret123' });
  const token = r.body.token as string;
  const team = buildBotTeam(DEX, 424242, `${username} team`, 'hard');
  const t = await srv.api('POST', '/teams', team, token);
  if (t.status !== 200 && t.status !== 201) throw new Error(`team: ${JSON.stringify(t.body)}`);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId: t.body.id as string, username };
}

/** The best-looking attacking choice for ONE slot (no hidden info used: the foe view only);
 *  partner slots go out as passes — the partner's client picks their own. The damage estimate
 *  mirrors the gauntlet test's helper (Level-50 stats, roll 92, spread in doubles). */
function bestChoiceForSlot(p: BattlePayload, slotIdx: number): SideChoice {
  const mine = p.view.sides[p.you];
  const foeSide = p.view.sides[1 - p.you];
  const foes = foeSide.active
    .flatMap((idx) => {
      const f = idx === null ? undefined : foeSide.team.find((x) => x.teamIndex === idx);
      return f && !f.fainted ? [f] : [];
    });
  const slot = p.request.slots[slotIdx];
  const pick: SlotChoice = (() => {
    if (!slot.needed) return { type: 'pass' };
    if (slot.forceSwitch) {
      const bench = p.request.switchTargets
        .map((t) => mine.team.find((x) => x.teamIndex === t)!)
        .filter((x) => !x.fainted)
        .sort((a, b) => b.hp / b.maxHp - a.hp / a.maxHp);
      // An exhausted squad cannot legally switch: pass and let the side's auto fill the slot
      // (the engine picks a healthy reserve even from the partner's half in that corner).
      return bench.length ? { type: 'switch', to: bench[0].teamIndex } : { type: 'pass' };
    }
    const me = mine.team.find((x) => x.teamIndex === slot.teamIndex)!;
    if (slot.struggle || !foes.length) return { type: 'move', move: 0 };
    let best = { score: -Infinity, idx: 0 };
    slot.moves.forEach((m, i) => {
      if (m.disabled) return;
      const md = BATTLE_DEX.moves[m.id];
      if (!md || md.category === 'status') return; // these tests: just hit things
      for (const f of foes) {
        const eff = calcDamage({
          attacker: { ...me, item: me.item ? BATTLE_DEX.items[me.item] ?? null : null } as never,
          defender: { ...f, item: null, stats: calcStats(BATTLE_DEX.species[f.species].baseStats) } as never,
          move: md, crit: false, roll: 92, spread: foes.length > 1, weather: p.view.weather?.type ?? null,
        });
        const damage = eff.damage / Math.max(1, foes.length);
        const ko = damage >= f.hp ? 0.5 : 0;
        const score = damage / f.maxHp + ko;
        if (score > best.score) best = { score, idx: i };
      }
    });
    return { type: 'move', move: best.idx };
  })();
  return p.request.slots.map((s, i): SlotChoice => (i === slotIdx ? pick : { type: 'pass' }));
}

/** Plays one co-op battle from BOTH seats until it ends. The callers consumed the initial
 *  'battle' payloads and hand them in. Returns the outcome as seen from the co-op side. */
async function playCoopBattle(c0: TestClient, c1: TestClient, first: BattlePayload): Promise<'won' | 'lost' | 'draw'> {
  const battleId = first.battleId;
  const latest = [first, first] as [BattlePayload, BattlePayload];
  const cs = [c0, c1] as [TestClient, TestClient];
  const chosen = new Set<string>();
  for (let i = 0; i < 900; i++) {
    if (latest[0].view.phase === 'ended') {
      const end = await c0.next('battleEnd', (m) => m.battleId === battleId);
      return end.winner === null ? 'draw' : end.winner === end.you ? 'won' : 'lost';
    }
    for (let s = 0; s < 2; s++) {
      const p = latest[s];
      if (p.battleId !== battleId) continue;
      const key = `${battleId}:${p.request.turn}:${p.request.phase}:${s}`;
      if (!p.request.wait && !p.chosen && !chosen.has(key)) {
        chosen.add(key);
        const pick = bestChoiceForSlot(p, s);
        if (process.env.COOP_DEBUG) console.log(`[pick s${s}] turn=${p.request.turn} phase=${p.request.phase} slots=${JSON.stringify(p.request.slots.map((x) => ({ needed: x.needed, forceSwitch: x.forceSwitch, teamIndex: x.teamIndex })))} targets=${JSON.stringify(p.request.switchTargets)} pick=${JSON.stringify(pick)}`);
        cs[s].send({ t: 'choose', battleId, turn: p.request.turn, choice: pick });
      }
    }
    const updates = await Promise.all([
      c0.next('battleUpdate', (m) => m.battleId === battleId && (!m.chosen || m.view.phase === 'ended'), 30_000),
      c1.next('battleUpdate', (m) => m.battleId === battleId && (!m.chosen || m.view.phase === 'ended'), 30_000).catch(() => null),
    ]);
    if (updates[0]) {
      if (process.env.COOP_DEBUG) console.log(`[ev t${updates[0].view.turn}]`, updates[0].events.filter((e) => e.t === 'damage' || e.t === 'faint' || e.t === 'end').map((e) => JSON.stringify(e).slice(0, 130)).join(' ; ').slice(0, 400));
      latest[0] = updates[0];
    }
    if (updates[1]) latest[1] = updates[1];
  }
  throw new Error('co-op battle did not finish');
}

function inboxClear(c: TestClient) {
  c.inbox.length = 0;
}

// ---------------------------------------------------------------- schema + data

describe('co-op challenge data', () => {
  it('is a doubles gauntlet with a champion last and every custom content family present', () => {
    expect(LADDER.coop).toBe(true);
    expect(LADDER.format).toBe('doubles');
    expect(LADDER.opponents.length).toBeGreaterThanOrEqual(2);
    expect(LADDER.opponents.at(-1)!.champion).toBe(true);
    const species = new Set(LADDER.opponents.flatMap((o) => o.team.members.map((m) => m.species)));
    const items = new Set(LADDER.opponents.flatMap((o) => o.team.members.map((m) => m.item)));
    expect([...species].some((s) => ['bellwarden', 'silkmarten', 'parrotide', 'oathound'].includes(s))).toBe(true); // Arena Originals
    expect(species.has('moltara')).toBe(true); // Arcana species
    expect([...species].some((s) => ['umbreon', 'honchkrow', 'weavile', 'houndoom', 'sableye', 'liepard'].includes(s))).toBe(true); // Night & Fog weather room
    expect([...items].some((i) => i.startsWith('underdog-'))).toBe(true); // underdog items
  });

  it('maps the difficulty ladder onto the AI challenge (rookie/trainer/rival + bot levels)', () => {
    expect(GAUNTLET_DIFFICULTY_LIST.map((d) => COOP_AI_LEVEL[d])).toEqual(['rookie', 'trainer', 'rival']);
    // hub.ts's own rule: rookie plays the normal bot, trainer/rival play hard.
    expect(GAUNTLET_DIFFICULTY_LIST.map((d) => COOP_BOT_LEVEL[d])).toEqual(['normal', 'hard', 'hard']);
  });
});

// ---------------------------------------------------------------- entry flow

describe('co-op entry flow', () => {
  it('challengeStart on a co-op challenge points at the entry flow', async () => {
    const { c, teamId } = await strongPlayer('direct');
    c.send({ t: 'challengeStart', challengeId: COOP_CHALLENGE_ID, difficulty: 'easy', teamId });
    expect((await c.next('error')).message).toMatch(/co-op entry/i);
  });

  it('rejects a co-op entry for a non-coop challenge, and a bad squad', async () => {
    const { c, teamId } = await strongPlayer('rejector');
    c.send({ t: 'createCoop', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId, mode: 'duo' } as unknown as ClientMessage);
    expect((await c.next('error')).message).toMatch(/no co-op mode/i);
    // A 6-team is not a duo squad: the seat validation rejects it.
    c.send({ t: 'createCoop', challengeId: COOP_CHALLENGE_ID, difficulty: 'easy', teamId, mode: 'duo' });
    expect((await c.next('error')).message).toMatch(/3 creatures|not valid/i);
  });

  it('a full duo entry starts the run for BOTH users and closes the entry', async () => {
    await duoRun(`a_${Date.now().toString(36)}`, ['rattata', 'zubat', 'pidgey'], `b_${Date.now().toString(36)}`, ['oddish', 'ekans', 'sandshrew']);
  });

  it('owner leaving cancels the entry for the waiting user; partner leaving just frees the seat', async () => {
    const A = await duoSquad(`own_${Date.now().toString(36)}`, ['rattata', 'zubat', 'pidgey']);
    A.c.send({ t: 'createCoop', challengeId: COOP_CHALLENGE_ID, difficulty: 'easy', teamId: A.teamId, mode: 'duo' });
    const entries = await A.c.next('coopEntries');
    const entryId = entries.entries[0].id;
    // The owner leaves: the entry closes (rooms' rule).
    A.c.send({ t: 'leaveCoop', entryId });
    await A.c.next('coopEntries');
    expect((await A.c.next('coopEntries')).entries).toHaveLength(0);

    // Partner leaves pre-start: the seat frees and the entry stays open.
    const B = await duoSquad(`ptn_${Date.now().toString(36)}`, ['oddish', 'ekans', 'sandshrew']);
    A.c.send({ t: 'createCoop', challengeId: COOP_CHALLENGE_ID, difficulty: 'easy', teamId: A.teamId, mode: 'duo' });
    await A.c.next('coopEntries');
    const again = await B.c.next('coopEntries', (m) => m.entries.length > 0);
    B.c.send({ t: 'joinCoop', entryId: again.entries[0].id, teamId: B.teamId });
    await A.c.next('coopClosed');
    await B.c.next('coopClosed');
    await A.c.next('challengeState');
    await B.c.next('challengeState');
  });
});

// ---------------------------------------------------------------- the ladder battle

describe('co-op ladder battle (both humans on one side)', () => {
  it('starts battle 1 with the custom mechanics forced on and the seats routed per user', async () => {
    const stamp = Date.now().toString(36);
    const { A, B } = await duoRun(`a${stamp}`, ['rattata', 'zubat', 'pidgey'], `b${stamp}`, ['oddish', 'ekans', 'sandshrew']);
    A.c.send({ t: 'challengeNext' });
    const bA = await A.c.next('battle');
    const bB = await B.c.next('battle');
    expect(bA.battleId).toBe(bB.battleId);
    expect(bA.format).toBe('doubles');
    // Custom mechanics forced on: the joiners sent no rules at all.
    expect(bA.rules.customMechanics).toBe(true);
    // Seat ownership: A picks slot 0, B slot 1.
    expect(bA.mine).toEqual([0]);
    expect(bB.mine).toEqual([1]);
    expect(bA.owners).toEqual([A.username, B.username]);
    expect(bB.owners).toEqual([A.username, B.username]);
    // Each seat sees its own squad's switch targets only (squad-scoped, the rooms' rule).
    expect(bA.request.switchTargets.every((t) => t % 2 === 0)).toBe(true);
    expect(bB.request.switchTargets.every((t) => t % 2 === 1)).toBe(true);
    // A partner-slot choice is rejected by the server: B picks for slot 0 (not theirs).
    B.c.send({ t: 'choose', battleId: bB.battleId, turn: bB.request.turn, choice: [{ type: 'move', move: 0 }, { type: 'pass' }] });
    expect((await B.c.next('error')).message).toMatch(/partner/i);
    // A squad-crossing switch is rejected too.
    A.c.send({ t: 'choose', battleId: bA.battleId, turn: bA.request.turn, choice: [{ type: 'switch', to: bB.request.switchTargets[0] }, { type: 'pass' }] });
    expect((await A.c.next('error')).message).toMatch(/partner's squad/i);
    A.c.send({ t: 'forfeit', battleId: bA.battleId });
    await A.c.next('battleEnd');
    await B.c.next('battleEnd');
  });

  it('a won battle 1 advances BOTH users with the same carried run state', async () => {
    const stamp = Date.now().toString(36);
    const A = await duoSquad(`a${stamp}`, [], true);
    const B = await duoSquad(`b${stamp}`, [], true);
    let won = false;
    for (let attempt = 1; attempt <= 8 && !won; attempt++) {
      inboxClear(A.c); inboxClear(B.c);
      await openDuoEntry(A, B);
      A.c.send({ t: 'challengeNext' });
      const bA = await A.c.next('battle');
      await B.c.next('battle');
      const outcome = await playCoopBattle(A.c, B.c, bA);
      console.log(`[attempt ${attempt}] outcome=${outcome} errors=${A.c.inbox.filter((m) => m.t === 'error').map((m) => m.message).join(' | ')}`);
      if (outcome !== 'won') {
        // A loss ends the run for both users: retry the whole ladder.
        await A.c.next('challengeOver');
        await B.c.next('challengeOver');
        continue;
      }
      won = true;
      const stA = await A.c.next('challengeState');
      const stB = await B.c.next('challengeState');
      expect(stA.gauntlet.index).toBe(1);
      expect(stA.gauntlet.battlesWon).toBe(1);
      expect(stA.gauntlet.battleId).toBeNull();
      expect(stB.gauntlet.index).toBe(stA.gauntlet.index);
      expect(stB.gauntlet.team).toEqual(stA.gauntlet.team); // one shared run view
      // Battle 2 is the qwen boss: the ladder view marks it.
      expect(stA.gauntlet.opponents.at(-1)!.brain).toBe('qwen');
      // The run is not over yet: both users may advance.
      A.c.send({ t: 'challengeNext' });
      const b2 = await A.c.next('battle');
      A.c.send({ t: 'forfeit', battleId: b2.battleId });
      await A.c.next('battleEnd');
    }
    expect(won).toBe(true);
  }, 300_000);

  it('reordering is disabled in a duo run (the order IS the seat composition)', async () => {
    const stamp = Date.now().toString(36);
    const { A } = await duoRun(`a${stamp}`, ['rattata', 'zubat', 'pidgey'], `b${stamp}`, ['oddish', 'ekans', 'sandshrew']);
    A.c.send({ t: 'challengeReorder', order: [1, 0, 2, 3, 4, 5] });
    expect((await A.c.next('error')).message).toMatch(/reorder/i);
  });

  it('a co-op run is one shared run: the OTHER battle paths forfeit it for both', async () => {
    const stamp = Date.now().toString(36);
    const nameA = `a${stamp}`, nameB = `b${stamp}`;
    // B carries BOTH a 3-squad (the co-op seat) and a 6-team (the defection attempt).
    const A = await duoSquad(nameA, ['rattata', 'zubat', 'pidgey']);
    const B = await duoSquad(nameB, ['oddish', 'ekans', 'sandshrew']);
    const six = buildBotTeam(DEX, 424242, 'defector team', 'hard');
    const userId = (await srv.store.getUserByName(nameB))!.id;
    const sixTeam = { id: crypto.randomUUID(), userId, name: six.name, members: six.members, createdAt: Date.now(), updatedAt: Date.now() };
    await srv.store.putTeam(sixTeam);
    await openDuoEntry(A, B);
    // B starts a bot match: any other battle forfeits the SHARED run for both users.
    B.c.send({ t: 'botMatch', format: 'singles', teamId: sixTeam.id, level: 'normal' });
    const overA = await A.c.next('challengeOver');
    expect(overA.reason).toBe('forfeit');
    await B.c.next('challengeOver');
    const b = await B.c.next('battle'); // the bot match still starts
    B.c.send({ t: 'forfeit', battleId: b.battleId });
    await B.c.next('battleEnd');
  });
});

// ---------------------------------------------------------------- solo mode

describe('solo co-op run', () => {
  it('starts at once with all 6 on both slots, and reordering still works', async () => {
    const { c, teamId, username } = await strongPlayer(`solo${Date.now().toString(36)}`);
    c.send({ t: 'createCoop', challengeId: COOP_CHALLENGE_ID, difficulty: 'easy', teamId, mode: 'solo' });
    const st = await c.next('challengeState');
    expect(st.gauntlet.coop).toEqual({ users: [username], solo: true });
    expect(st.gauntlet.team).toHaveLength(6);
    c.send({ t: 'challengeReorder', order: [1, 0, 2, 3, 4, 5] });
    const st2 = await c.next('challengeState');
    expect(st2.gauntlet.team[0].species).toBe(st.gauntlet.team[1].species);
    c.send({ t: 'challengeNext' });
    const b = await c.next('battle');
    expect(b.format).toBe('doubles');
    expect(b.mine).toEqual([0, 1]);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await c.next('challengeOver');
  });
});

// ---------------------------------------------------------------- qwen final boss

function startMockOllama(): Promise<{ url: string; requests: string[]; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const requests: string[] = [];
    const sockets = new Set<import('node:net').Socket>();
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        requests.push(body);
        if (req.url === '/api/tags') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ models: [{ name: 'qwen4-35b-ctx100k:latest' }] }));
          return;
        }
        // The mock brain: read the fair-view prompt and echo the first legal action id.
        let firstId = 'm0';
        try {
          const parsed = JSON.parse(JSON.parse(body).messages.at(-1).content) as { choices?: Record<string, { id: string }[]> };
          firstId = parsed.choices?.slot0?.[0]?.id ?? 'm0';
        } catch { /* junk shapes */ }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content: JSON.stringify({ choice: firstId }) } }));
      });
    });
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      requests,
      close: () => new Promise((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
    }));
  });
}

describe('co-op final boss (qwen brain)', () => {
  /** Drives the ladder battles to wins (retried), then starts the boss battle. Returns its payload. */
  async function reachBoss(A: Seat, B: Seat, mockRequests: string[] | null) {
    for (let attempt = 1; attempt <= 12; attempt++) {
      inboxClear(A.c); inboxClear(B.c);
      await openDuoEntry(A, B);
      let boss: BattlePayload | null = null;
      for (let battle = 0; battle < LADDER.opponents.length && !boss; battle++) {
        A.c.send({ t: 'challengeNext' });
        const b1 = await A.c.next('battle');
        await B.c.next('battle');
        if (b1.names.some((n) => n.includes('Qwen 4 35B'))) { boss = b1; break; }
        if (await playCoopBattle(A.c, B.c, b1) !== 'won') break;
        const st = await A.c.next('challengeState');
        void st;
        await B.c.next('challengeState');
      }
      if (!boss) {
        // A ladder battle was lost: the run is over for both users, retry from battle 1.
        // (Grudgin's Deep-Night room counters the test trio often enough to need retries.)
        await A.c.next('challengeOver');
        await B.c.next('challengeOver');
        continue;
      }
      void mockRequests;
      return boss;
    }
    throw new Error('the ladder was never won within 12 attempts');
  }

  it('easy run: the boss is labeled Rookie · Qwen 4 35B and the mock brain answers every turn', async () => {
    const mock = await startMockOllama();
    process.env.OLLAMA_URL = mock.url;
    process.env.OLLAMA_MODEL = 'qwen4-35b-ctx100k:latest';
    try {
      const stamp = Date.now().toString(36);
      const A = await duoSquad(`a${stamp}`, [], true);
      const B = await duoSquad(`b${stamp}`, [], true);
      const boss = await reachBoss(A, B, mock.requests);
      // The boss display name carries the AI level AND the qwen label.
      expect(boss.names.some((n) => n.includes('Rookie') && n.includes('Qwen 4 35B'))).toBe(true);
      expect(boss.rules.customMechanics).toBe(true);
      // The mock brain decided the first turn: the battle resolves with an LLM choice.
      await A.c.next('battleUpdate', (m) => m.battleId === boss.battleId && m.events.length > 0, 30_000);
      // requests[0] is the /api/tags probe (empty body); a decision prompt carries the fair
      // view's legal `choices` (the body is JSON, so the key appears escaped).
      expect(mock.requests.some((r) => r.includes('choices'))).toBe(true);
      expect(mock.requests.some((r) => r.includes('/api/chat') || r.length > 200)).toBe(true);
      A.c.send({ t: 'forfeit', battleId: boss.battleId });
      await A.c.next('battleEnd');
      await B.c.next('battleEnd');
      // A forfeited gauntlet battle is a defeat (the run rule): the run ends gracefully.
      const over = await A.c.next('challengeOver');
      expect(over.reason).toBe('defeat');
    } finally {
      await mock.close();
    }
  }, 300_000);

  it('hard run: the difficulty maps the boss to the Rival level', () => {
    // The label comes straight from the mapping tables (a hard doubles win is minutes of
    // battle for no extra signal): easy/medium/hard → rookie/trainer/rival, hard→hard bots.
    expect(COOP_AI_LEVEL.hard).toBe('rival');
    expect(COOP_BOT_LEVEL.hard).toBe('hard');
    expect(COOP_AI_LEVEL.medium).toBe('trainer');
    expect(COOP_BOT_LEVEL.medium).toBe('hard');
    expect(COOP_AI_LEVEL.easy).toBe('rookie');
    expect(COOP_BOT_LEVEL.easy).toBe('normal');
  });

  it('Ollama down at battle start: the boss still runs on offline tactics and the run does not crash', async () => {
    process.env.OLLAMA_URL = 'http://127.0.0.1:1'; // nothing listens here
    process.env.OLLAMA_MODEL = 'qwen4-35b-ctx100k:latest';
    const stamp = Date.now().toString(36);
    const A = await duoSquad(`a${stamp}`, [], true);
    const B = await duoSquad(`b${stamp}`, [], true);
    const boss = await reachBoss(A, B, null);
    // The probe failed: the label says so, but the battle still runs (heuristic fallback).
    expect(boss.names.some((n) => n.includes('Qwen 4 35B') && n.includes('offline tactics'))).toBe(true);
    await A.c.next('battleUpdate', (m) => m.battleId === boss.battleId && m.events.length > 0, 30_000);
    A.c.send({ t: 'forfeit', battleId: boss.battleId });
    await A.c.next('battleEnd');
    await B.c.next('battleEnd');
  }, 300_000);
});

// ---------------------------------------------------------------- disconnects

describe('co-op disconnects', () => {
  it('a partner dropping between battles pauses the run; the grace window forfeits it for both', async () => {
    const stamp = Date.now().toString(36);
    const { A, B } = await duoRun(`a${stamp}`, ['rattata', 'zubat', 'pidgey'], `b${stamp}`, ['oddish', 'ekans', 'sandshrew']);
    B.c.close(); // the partner's window closes mid-run (no battle live)
    // The run survives the drop: A's run-scoped actions still resolve (not "no gauntlet").
    A.c.send({ t: 'challengeUseItem', uid: 'nope', member: 0 });
    expect((await A.c.next('error')).message).toMatch(/not stocked/i);
    // ... but the reconnect window (9s in this suite) forfeits the whole run.
    const overA = await A.c.next('challengeOver', () => true, 20_000);
    expect(overA.reason).toBe('forfeit');
  }, 60_000);

  it('the partner RETURNING within the window resumes the run (no forfeit)', async () => {
    const stamp = Date.now().toString(36);
    const { A, B } = await duoRun(`a${stamp}`, ['rattata', 'zubat', 'pidgey'], `b${stamp}`, ['oddish', 'ekans', 'sandshrew']);
    B.c.close();
    // B returns quickly (a fresh connection re-auths with the same token).
    const back = new TestClient(srv.port);
    clients.push(back);
    await back.open();
    back.send({ t: 'auth', token: (await srv.api('POST', '/login', { username: B.username, password: 'secret123' })).body.token });
    await back.next('authed');
    await back.next('challengeState'); // the run's state is re-pushed
    // The run is alive: A can start the battle within the window.
    A.c.send({ t: 'challengeNext' });
    const b = await A.c.next('battle');
    A.c.send({ t: 'forfeit', battleId: b.battleId });
    await A.c.next('battleEnd');
    const over = await A.c.next('challengeOver');
    expect(over.reason).toBe('defeat'); // a forfeited BATTLE, not a vanished run
  }, 60_000);
});

// ---------------------------------------------------------------- custom content in player squads

describe('co-op squads with custom content', () => {
  it('a squad of Arena Originals gets a run screen, a battle and a usable Field bag', async () => {
    const stamp = Date.now().toString(36);
    const custom = (username: string, species: string[]) => duoSquad(username, species);
    const A = await custom(`ca${stamp}`, ['oathound', 'bellwarden', 'silkmarten']);
    const B = await custom(`cb${stamp}`, ['parrotide', 'moltara', 'rattata']);
    const { stA } = await openDuoEntry(A, B);
    for (const m of stA.gauntlet.team) {
      expect(m.name).toBe(BATTLE_DEX.species[m.species].name);
      expect(m.maxHp).toBeGreaterThan(0);
      expect(m.pp).toEqual(m.moves.map((id) => BATTLE_DEX.moves[id].pp));
    }
    // The shared Field bag on a custom creature: hurt the first one, then potion it.
    const run = (srv.hub as unknown as { gauntlets: Map<string, { carry: unknown[]; inventory: unknown[] }> }).gauntlets
      .get((await srv.store.getUserByName(A.username))!.id)!;
    run.carry[0] = { hp: 1 };
    run.inventory = [{ uid: 'u1', item: 'potion' }];
    A.c.send({ t: 'challengeUseItem', uid: 'u1', member: 0 });
    const healed = await A.c.next('challengeState');
    expect(healed.gauntlet.team[0].hp).toBeGreaterThan(1);
    expect(healed.gauntlet.inventory).toHaveLength(0);
    A.c.send({ t: 'challengeNext' });
    const bA = await A.c.next('battle');
    await B.c.next('battle');
    A.c.send({ t: 'forfeit', battleId: bA.battleId });
    await A.c.next('battleEnd');
    await B.c.next('battleEnd');
  });
});
