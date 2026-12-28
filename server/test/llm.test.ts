// Tests for the LLM opponent: prompt builder (fair view), reply parser, choice
// validation, retry/timeout/endpoint-down fallbacks, and a scripted full battle
// against a local mock HTTP server (NO real LLM in unit tests).
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  autoChoice, Bot, DEX, getRequest, randomTeam, validateChoice, viewFor,
  type BattleState, type SideChoice,
} from '@arena/shared';
import {
  BRAIN_LABELS, buildLlmPrompt, createLlmOpponent, idsToChoice, legalTurn, llmChoose, parseLlmIds, probeBrain,
} from '../src/llm';
import { BattleSession } from '../src/session';

// ------------------------------------------------------------------ mock LLM server

type Mode = 'ok' | 'junk-then-ok' | 'junk' | 'hang';

function startMockLlm(): Promise<{
  url: (path: string) => string;
  requests: string[];
  setMode: (m: Mode) => void;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const requests: string[] = [];
    let mode: Mode = 'ok';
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
        if (mode === 'hang') return; // never respond: the caller aborts
        // The mock brain: read the fair-view prompt and pick the first legal action id.
        let firstId = 'm0';
        try {
          const parsed = JSON.parse(JSON.parse(body).messages.at(-1).content) as { choices?: Record<string, { id: string }[]> };
          firstId = parsed.choices?.slot0?.[0]?.id ?? 'm0';
        } catch { /* junk prompt shapes */ }
        const junk = mode === 'junk' || (mode === 'junk-then-ok' && requests.length === 1);
        const content = junk ? 'I like turtles.' : JSON.stringify({ choice: firstId });
        if (req.url === '/api/chat') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ message: { role: 'assistant', content } }));
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
        }
      });
    });
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        requests,
        url: (path) => `http://127.0.0.1:${port}${path}`,
        setMode: (m) => (mode = m),
        close: () => new Promise((r) => {
          for (const s of sockets) s.destroy(); // abort any hung request sockets
          server.close(() => r());
        }),
      });
    });
  });
}

let mock: Awaited<ReturnType<typeof startMockLlm>>;

beforeEach(async () => {
  mock = await startMockLlm();
  process.env.GLM_BASE_URL = mock.url('/v1');
  process.env.GLM_MODEL = 'go/glm-5.3-flash';
  delete process.env.GLM_API_KEY;
  process.env.OLLAMA_URL = mock.url('');
  process.env.OLLAMA_MODEL = 'qwen4-35b-ctx100k:latest';
});
afterEach(async () => {
  await mock.close();
});

function battle() {
  const s = new BattleSession({
    id: 'b1', format: 'singles', seed: 42,
    players: [
      { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
      { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
    ],
    send: () => {},
  });
  s.start();
  return s;
}

// ------------------------------------------------------------------ prompt builder

describe('prompt builder (fair view)', () => {
  it('offers only legal actions and names their ids', () => {
    const s = battle();
    const turn = legalTurn(s.state, DEX, 0);
    expect(turn.slots).toHaveLength(1); // singles: one needed slot
    const ids = turn.slots[0].map((a) => a.id);
    expect(ids[0]).toBe('m0');
    expect(ids.some((id) => id.startsWith('s'))).toBe(true); // switch options present
    const req = getRequest(s.state, DEX, 0);
    for (const a of turn.slots[0]) {
      expect(validateChoice(s.state, DEX, 0, [a.choice])).toBeNull(); // every offered action is legal
    }
    expect(req.switchTargets.length).toBeGreaterThan(0);
  });

  it('sends the full own side but only the redacted foe view (snapshot of fields)', () => {
    const s = battle();
    const turn = legalTurn(s.state, DEX, 0);
    const prompt = buildLlmPrompt(turn, 0);
    const payload = JSON.parse(prompt.user) as Record<string, never>;

    expect(Object.keys(payload).sort()).toEqual(
      ['choices', 'field', 'format', 'opponent', 'phase', 'terrain', 'turn', 'weather', 'you'].sort(),
    );

    const own = (payload['you'] as { active: Record<string, unknown>[] }).active[0];
    // Own privilege: full move list with PP, stats, item, ability.
    expect(Object.keys(own)).toEqual(expect.arrayContaining(['species', 'name', 'hp', 'maxHp', 'moves', 'stats', 'item']));
    expect(Object.keys(own)).not.toContain('nature');
    const ownMoves = (own['moves'] as { pp?: number }[]).filter((m) => m.pp !== undefined);
    expect(ownMoves.length).toBeGreaterThan(0); // own moves carry PP

    const foe = (payload['opponent'] as { active: Record<string, unknown>[] }).active[0];
    const foeKeys = Object.keys(foe);
    expect(foeKeys).toEqual(expect.arrayContaining(['species', 'name', 'hp', 'maxHp', 'moves', 'boosts']));
    expect(foeKeys).not.toContain('stats'); // exact foe stats stay hidden
    expect(foeKeys).not.toContain('nature');
    const foeMoves = foe['moves'] as string[];
    expect(foeMoves.every((m) => typeof m === 'string')).toBe(true); // revealed ids only, no PP
  });

  it('never leaks the player\u2019s hidden info into the prompt', () => {    const s = battle();
    const turn = legalTurn(s.state, DEX, 0);
    const raw = buildLlmPrompt(turn, 0).user;
    const mine = randomTeam(DEX, 1); // same seed → same team as side 0
    const theirs = randomTeam(DEX, 2);
    const mineMoves = new Set(mine.members.flatMap((m) => m.moves));
    const mineItems = new Set(mine.members.map((m) => m.item));
    for (const m of theirs.members) {
      for (const mv of m.moves) {
        if (mineMoves.has(mv)) continue;
        // Unrevealed foe moves may appear only if the engine revealed them (none at turn 1).
        expect(raw).not.toContain(`"${mv}"`);
      }
      if (!mineItems.has(m.item)) expect(raw).not.toContain(`"${m.item}"`);
    }
  });

  it('labels the system rule and the expected reply shape', () => {
    const s = battle();
    const prompt = buildLlmPrompt(legalTurn(s.state, DEX, 0), 0);
    expect(prompt.system).toContain('You are the opponent in a creature battle');
    expect(prompt.system).toContain('{"choice": "<id>"}');
  });

  it('resolves foe actives correctly when the seen set has gaps (post-switch regression)', { timeout: 30_000 }, async () => {
    const s = battle();
    const initialActive = s.state.sides[1].active[0];
    // Bot: always switch to the highest bench index (guarantees a non-contiguous seen set).
    const session = new BattleSession({
      id: 'bgap', format: 'singles', seed: 42,
      players: [
        { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
        { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
      ],
      send: () => {},
      bot: {
        side: 1, act: (st) => autoChoice(st, DEX, 1),
        actAsync: async (st) => {
          const t = legalTurn(st, DEX, 1);
          const sw = t.slots[0].find((a) => a.choice.type === 'switch');
          return [sw ? sw.choice : { type: 'move', move: 0 }];
        },
        thinkMs: 0,
      },
      onEnd: () => {},
    });
    session.start();
    let key = '';
    await new Promise<void>((resolve) => {
      const t = setInterval(() => {
        if (session.state.phase === 'ended' || (session.state.sides[1].active[0] !== initialActive && session.state.turn >= 2)) {
          clearInterval(t); resolve(); return;
        }
        const k = `${session.state.turn}:${session.state.phase}`;
        if (k !== key) {
          const req = getRequest(session.state, DEX, 0);
          if (!req.wait) { key = k; void session.choose('u0', session.state.turn, autoChoice(session.state, DEX, 0)); }
        }
      }, 10);
      setTimeout(() => { clearInterval(t); resolve(); }, 20_000);
    });
    expect(session.state.sides[1].active[0]).not.toBe(initialActive); // the gap actually happened
    // The old code indexed the filtered foe view by raw team index and threw here.
    const prompt = buildLlmPrompt(legalTurn(session.state, DEX, 0), 0);
    const payload = JSON.parse(prompt.user) as { opponent: { active: ({ species: string } | null)[] } };
    for (const idx of session.state.sides[1].active) {
      if (idx === null) continue;
      expect(payload.opponent.active).not.toContain(null);
      expect(payload.opponent.active.map((a) => a?.species)).toContain(session.state.sides[1].team[idx].species);
    }
  });
});

// ------------------------------------------------------------------ response parser

describe('response parser', () => {
  it('accepts clean JSON, fenced JSON and a bare id', () => {
    const s = battle();
    const legal = legalTurn(s.state, DEX, 0);
    const id = legal.slots[0][0].id;
    expect(parseLlmIds(JSON.stringify({ choice: id }), legal)).toEqual([id]);
    expect(parseLlmIds('```json\n{"choice": "' + id + '"}\n```', legal)).toEqual([id]);
    expect(parseLlmIds(`Sure! ${JSON.stringify({ choice: id })} — good luck`, legal)).toEqual([id]);
    expect(parseLlmIds(id, legal)).toEqual([id]);
  });

  it('rejects junk, unknown ids and wrong shape', () => {
    const s = battle();
    const legal = legalTurn(s.state, DEX, 0);
    expect(parseLlmIds('I like turtles.', legal)).toBeNull();
    expect(parseLlmIds('{"choice": "m99"}', legal)).toBeNull();
    expect(parseLlmIds('{"choice": []}', legal)).toBeNull();
    expect(parseLlmIds('{"choice": "pass"}', legal)).toBeNull(); // not offered in a normal choose turn
  });

  it('maps validated ids to a legal SideChoice', () => {
    const s = battle();
    const legal = legalTurn(s.state, DEX, 0);
    const ids = [legal.slots[0][0].id];
    const choice = idsToChoice(ids, legal);
    expect(validateChoice(s.state, DEX, 0, choice)).toBeNull();
  });
});

// ------------------------------------------------------------------ decision loop

describe('llmChoose against the mock endpoint', () => {
  it('plays a legal choice on a clean reply (glm brain)', async () => {
    const s = battle();
    const d = await llmChoose('glm', s.state, DEX, 0, 5000);
    expect(d.error).toBeUndefined();
    expect(d.choice).not.toBeNull();
    expect(validateChoice(s.state, DEX, 0, d.choice)).toBeNull();
    expect(mock.requests).toHaveLength(1);
  });

  it('plays a legal choice on a clean reply (qwen brain)', async () => {
    const s = battle();
    const d = await llmChoose('qwen', s.state, DEX, 0, 5000);
    expect(d.choice).not.toBeNull();
    expect(validateChoice(s.state, DEX, 0, d.choice)).toBeNull();
  });

  it('retries once with a corrective nudge after junk, then succeeds', async () => {
    mock.setMode('junk-then-ok');
    const s = battle();
    const d = await llmChoose('glm', s.state, DEX, 0, 5000);
    expect(mock.requests).toHaveLength(2); // one retry, not a storm
    expect(d.choice).not.toBeNull();
    expect(d.ms).toBeGreaterThanOrEqual(0);
  });

  it('gives up after two bad replies and returns null for the fallback', async () => {
    mock.setMode('junk');
    const s = battle();
    const d = await llmChoose('glm', s.state, DEX, 0, 5000);
    expect(mock.requests).toHaveLength(2);
    expect(d.choice).toBeNull();
    expect(d.error).toContain('unparseable');
  });

  it('falls back when the endpoint is down', async () => {
    process.env.GLM_BASE_URL = 'http://127.0.0.1:1/v1'; // nothing listens here
    const s = battle();
    const d = await llmChoose('glm', s.state, DEX, 0, 5000);
    expect(d.choice).toBeNull();
    expect(d.error).toBeTruthy();
  });

  it('falls back on timeout (hung endpoint)', async () => {
    mock.setMode('hang');
    const s = battle();
    const t0 = Date.now();
    const d = await llmChoose('qwen', s.state, DEX, 0, 200);
    expect(d.choice).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000); // aborted, not waited out forever
  });
});

// ------------------------------------------------------------------ session glue

describe('createLlmOpponent (fallback glue)', () => {
  it('falls back to the heuristic Bot when the endpoint is down, and reports it', async () => {
    process.env.GLM_BASE_URL = 'http://127.0.0.1:1/v1';
    const s = battle();
    const fallback = new Bot(DEX, 7, 'hard');
    const thinking: boolean[] = [];
    const decisions: { fallback: boolean; error?: string }[] = [];
    const opp = createLlmOpponent({
      brain: 'glm', dex: DEX, side: 0, level: 'hard', fallback,
      onThinking: (t) => thinking.push(t),
      onDecision: (d) => decisions.push(d),
    });
    expect(opp.name).toBe(`Arena AI · ${BRAIN_LABELS.glm}`);
    const choice = await opp.actAsync(s.state);
    expect(validateChoice(s.state, DEX, 0, choice)).toBeNull(); // fallback choice is legal
    expect(decisions[0].fallback).toBe(true);
    expect(decisions[0].error).toBeTruthy();
    expect(thinking).toEqual([true, false]);
  });

  it('probes brains: alive endpoint true, dead endpoint false', async () => {
    expect(await probeBrain('qwen')).toBe(true); // mock serves /api/tags with the model
    process.env.OLLAMA_URL = 'http://127.0.0.1:1';
    expect(await probeBrain('qwen')).toBe(false);
    process.env.GLM_BASE_URL = 'http://127.0.0.1:1/v1';
    expect(await probeBrain('glm')).toBe(false);
  });
});

// ------------------------------------------------------------------ scripted session

describe('BattleSession with an async LLM bot', () => {
  interface Ctl { session: BattleSession; done: Promise<'ended' | 'stalled'>; }

  /** Starts a singles session whose side-1 bot decides via `actAsync`; the human
   *  side (u0) keeps choosing auto choices until the battle ends or stalls. */
  function scripted(actAsync: (state: BattleState) => Promise<SideChoice>): Ctl {
    let chosen = ''; // "turn:phase" — replacement decisions reuse the turn number
    const session = new BattleSession({
      id: 'b2', format: 'singles', seed: 42,
      players: [
        { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
        { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
      ],
      send: () => {},
      bot: { side: 1, act: (state) => autoChoice(state, DEX, 1), actAsync, thinkMs: 0 },
      onEnd: () => {},
    });
    session.start();
    const timer = setInterval(() => {
      if (session.state.phase === 'ended') return;
      const key = `${session.state.turn}:${session.state.phase}`;
      if (key === chosen) return;
      const req = getRequest(session.state, DEX, 0);
      if (!req.wait) {
        chosen = key;
        void session.choose('u0', session.state.turn, autoChoice(session.state, DEX, 0));
      }
    }, 10);
    const done = new Promise<'ended' | 'stalled'>((resolve) => {
      const t = setInterval(() => {
        if (session.state.phase === 'ended') { clearInterval(t); clearInterval(timer); resolve('ended'); }
      }, 25);
      setTimeout(() => { clearInterval(t); clearInterval(timer); resolve('stalled'); }, 30_000);
    });
    return { session, done };
  }

  it("plays a full battle to completion with the mock brain deciding every turn", { timeout: 60_000 }, async () => {
    const fallback = new Bot(DEX, 11, 'hard');
    const opp = createLlmOpponent({
      brain: 'glm', dex: DEX, side: 1, level: 'hard', fallback,
      onDecision: () => {},
    });
    const { session, done } = scripted(opp.actAsync);
    const outcome = await done;
    expect(outcome).toBe('ended');
    expect(mock.requests.length).toBeGreaterThanOrEqual(session.state.turn); // the brain decided every turn
  });

  it('still plays to completion when the brain always fails (fallback path)', { timeout: 60_000 }, async () => {
    const { done } = scripted(async () => { throw new Error('brain exploded'); });
    const outcome = await done;
    expect(outcome).toBe('ended'); // session-level catch turned the brain failure into an auto choice
  });

  it('fires the thinking cue around each async decision', { timeout: 60_000 }, async () => {
    const fallback = new Bot(DEX, 11, 'hard');
    const thinking: boolean[] = [];
    const opp = createLlmOpponent({
      brain: 'glm', dex: DEX, side: 1, level: 'hard', fallback,
      onThinking: (t) => thinking.push(t),
      onDecision: () => {},
    });
    const { session, done } = scripted(opp.actAsync);
    await done;
    expect(session.state.phase).toBe('ended');
    expect(thinking[0]).toBe(true); // cue fired at least for the first decision
  });
});

// ------------------------------------------------------------------ view sanity

describe('fair view plumbing', () => {
  it('viewFor keeps hiding what the prompt must hide (regression guard)', () => {
    const s = battle();
    const v = viewFor(s.state, 0);
    const mine = randomTeam(DEX, 1);
    const theirs = randomTeam(DEX, 2);
    const mineMoves = new Set(mine.members.flatMap((m) => m.moves));
    for (const m of theirs.members.slice(2)) expect(v.sides[1].team.some((c) => c.species === m.species)).toBe(false);
    const raw = JSON.stringify(v.sides[1]);
    for (const m of theirs.members) {
      for (const mv of m.moves) {
        if (mineMoves.has(mv)) continue;
        expect(raw).not.toContain(mv);
      }
    }
    expect(v.sides[0].team.length).toBe(6);
    expect(v.sides[1].team.length).toBeLessThanOrEqual(2); // only sent-out creatures
  });
});

describe('brain labels', () => {
  it('names the brains for the opponent display name', () => {
    expect(BRAIN_LABELS.glm).toBe('GLM 5.3 Flash');
    expect(BRAIN_LABELS.qwen).toBe('Qwen 4 35B');
  });
});
