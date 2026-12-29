// AI challenge levels: prompt per level (mock LLM, never a real one) and level gating over the wire.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildBotTeam, DEX, randomTeam, type AiLevel, type ClientMessage } from '@arena/shared';
import { buildLlmPrompt, legalTurn, llmChoose, opponentName } from '../src/llm';
import { buildCounterTeam } from '../src/counterpick';
import { BattleSession } from '../src/session';
import { HAND_BUILT } from './fixtures';
import { registerWithTeam, startServer, TestClient, type TestServer } from './helpers';

const bodies: { max_tokens: number; messages: { content: string }[] }[] = [];
let mock: http.Server;

beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (!body) return res.end('{"data":[]}'); // GET /models probe
      bodies.push(JSON.parse(body));
      res.end(JSON.stringify({ choices: [{ message: { content: '{"plan": "attack", "choice": "m0"}' } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  process.env.GLM_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}/v1`;
});
afterAll(async () => {
  mock.closeAllConnections();
  await new Promise((r) => mock.close(r));
});

function battle() {
  const s = new BattleSession({
    id: 'b', format: 'singles', seed: 42,
    players: [
      { userId: 'u0', username: 'alice', team: HAND_BUILT },
      { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
    ],
    send: () => {},
  });
  s.start();
  return s;
}

describe('prompt per level', () => {
  it('keeps the classic prompt without a level and at rookie', () => {
    const s = battle();
    const turn = legalTurn(s.state, DEX, 1);
    const classic = buildLlmPrompt(turn, 1);
    expect(buildLlmPrompt(turn, 1, { level: 'rookie', dex: DEX })).toEqual(classic);
    expect(classic.user).not.toContain('matchupBrief');
    expect(classic.system).not.toContain('plan');
  });

  it.each(['trainer', 'rival'] as const)('adds the matchup brief and a short plan at %s', async (level) => {
    const s = battle();
    bodies.length = 0;
    const d = await llmChoose('glm', s.state, DEX, 1, 5000, level);
    expect(d.choice).toEqual([{ type: 'move', move: 0 }]); // parser reads the choice next to the plan
    expect(bodies[0].max_tokens).toBe(1024);
    const [system, user] = bodies[0].messages.map((m) => m.content);
    expect(system).toContain('"plan"');
    const brief = (JSON.parse(user) as { matchupBrief: string[] }).matchupBrief;
    expect(brief.join(' ')).toContain('their Charizard');
    expect(system.includes('picked to counter')).toBe(level === 'rival');
  });

  it('builds the brief from the fair view only (no hidden bench or unrevealed moves)', () => {
    const s = battle();
    const brief = buildLlmPrompt(legalTurn(s.state, DEX, 1), 1, { level: 'rival', dex: DEX }).user;
    for (const hidden of ['Blastoise', 'Venusaur', 'Pikachu', 'Gengar', 'Snorlax', 'earthquake', 'charizardite']) {
      expect(brief).not.toContain(hidden);
    }
  });

  it('names the opponent after the level', () => {
    expect(opponentName('glm')).toBe('Arena AI · GLM 5.3 Flash');
    expect(opponentName('glm', 'rival')).toBe('Arena AI · Rival · GLM 5.3 Flash');
  });
});

describe('level gating over the wire', () => {
  let srv: TestServer;
  let n = 0;
  beforeAll(async () => { srv = await startServer(); });
  afterAll(async () => { await srv.close(); });

  /** Starts an AI battle, forfeits, and returns the stored match plus the opponent's name. */
  async function play(extra: Partial<Extract<ClientMessage, { t: 'botMatch' }>>) {
    const user = `lvl${++n}`;
    const { token, teamId } = await registerWithTeam(srv, user, 5);
    const c = new TestClient(srv.port);
    await c.login(token);
    const save = vi.spyOn(srv.store, 'saveMatch');
    c.send({ t: 'botMatch', format: 'singles', teamId, level: 'normal', brain: 'glm', ...extra });
    const b = await c.next('battle', () => true, 20_000);
    c.send({ t: 'forfeit', battleId: b.battleId });
    await c.next('battleEnd');
    await srv.hub.flush();
    const m = save.mock.calls.at(-1)![0];
    save.mockRestore();
    c.close();
    const mine = m.players[0].username === user ? 0 : 1;
    return { name: m.players[1 - mine].username, seed: m.seed, player: m.teams[mine], ai: m.teams[1 - mine] };
  }

  it('gives the team that matches the level; only the rival reads the player', async () => {
    // Fix the random seed so the expected teams can be rebuilt.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const seed = (0.25 * 0x100000000) >>> 0;
    try {
      const species = (t: { members: { species: string }[] }) => t.members.map((m) => m.species);
      const bot = (level: 'normal' | 'hard') => species(buildBotTeam(DEX, seed, 'Arena AI', level));
      const cases: [AiLevel | undefined, 'normal' | 'hard', string][] = [
        [undefined, 'normal', 'Arena AI · GLM 5.3 Flash'],
        ['rookie', 'normal', 'Arena AI · Rookie · GLM 5.3 Flash'],
        ['trainer', 'hard', 'Arena AI · Trainer · GLM 5.3 Flash'],
        ['rival', 'hard', 'Arena AI · Rival · GLM 5.3 Flash'],
      ];
      for (const [aiLevel, teamLevel, name] of cases) {
        const r = await play(aiLevel ? { aiLevel } : {});
        expect(r.name).toBe(name);
        const expected = aiLevel === 'rival' ? species(buildCounterTeam(DEX, r.player, seed)) : bot(teamLevel);
        expect(species(r.ai)).toEqual(expected);
      }
    } finally {
      random.mockRestore();
    }
  }, 60_000);

  it('ignores aiLevel without a brain (heuristic bot unchanged)', async () => {
    const r = await play({ brain: undefined, aiLevel: 'rival' });
    expect(r.name).toBe('Arena Bot');
  }, 30_000);
});
