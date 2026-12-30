// The AI opponents' shared battle memory (no real LLM).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyTurn, createBattle, DEX, type BattleState, type SideChoice, type TeamSet } from '@arena/shared';
import { BattleMemory, judge, KnowledgeBase } from '../src/knowledge';
import { legalTurn, llmChoose } from '../src/llm';
import { HAND_BUILT, FIRE_HEAVY } from './fixtures';
import { registerWithTeam, startServer, TestClient } from './helpers';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-kb-'));
const bodies: { messages: { content: string }[] }[] = [];
let mock: http.Server;

beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (!body) return res.end('{"data":[]}');
      bodies.push(JSON.parse(body));
      res.end(JSON.stringify({ choices: [{ message: { content: '{"choice": "m0"}' } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  process.env.GLM_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}/v1`;
});
afterAll(async () => {
  mock.closeAllConnections();
  await new Promise((r) => mock.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Side 1 is the AI: its Charizard faces the player's Blastoise.
const side = (order: number[]): TeamSet => ({ name: 't', members: order.map((i) => HAND_BUILT.members[i]) });
const start = () => createBattle(DEX, 'singles', [side([1, 0, 2, 3, 4, 5]), FIRE_HEAVY], ['player', 'ai'], 1).state;
const move: SideChoice = [{ type: 'move', move: 0 }];
const turn = (s: BattleState) => applyTurn(s, DEX, [[{ type: 'move', move: 1 }], move]).state;

describe('judge', () => {
  it('scores a turn by damage dealt and taken', () => {
    const before = start();
    const o = judge(before, turn(before), 1, move)!;
    expect(o).toMatchObject({ mine: 'charizard', foe: 'blastoise', action: 'move:flamethrower', ko: false });
    expect(o.net).toBeLessThan(0); // Fire into a Water type that hits back super effectively
  });

  it('learns nothing when the foe switched away unharmed', () => {
    const before = start();
    const after = applyTurn(before, DEX, [[{ type: 'switch', to: 2 }], move]).state;
    expect(judge(before, after, 1, move)).toBeNull();
  });
});

describe('KnowledgeBase', () => {
  const outcome = { mine: 'charizard', foe: 'blastoise', action: 'move:flamethrower', net: -0.4, ko: false, fainted: true };

  it('accumulates over battles, counting wins once per battle', () => {
    const kb = new KnowledgeBase();
    kb.learn([outcome, outcome], true);
    kb.learn([outcome], false);
    kb.learn([outcome], null); // forfeit
    expect(kb.get('charizard', 'blastoise', 'move:flamethrower')).toMatchObject({ n: 4, faints: 4, battles: 2, wins: 1 });
  });

  it('survives a restart and sets a damaged file aside', async () => {
    const file = path.join(dir, 'kb.json');
    const kb = new KnowledgeBase(file);
    kb.learn([outcome, outcome], false);
    await kb.save();
    expect(new KnowledgeBase(file).get('charizard', 'blastoise', 'move:flamethrower')!.n).toBe(2);
    fs.writeFileSync(file, '{broken');
    expect(new KnowledgeBase(file).size).toBe(0);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('kb.json.corrupt-'))).toBe(true);
  });

  it('puts past results into the trainer/rival prompt, not the rookie one', async () => {
    const kb = new KnowledgeBase();
    const memory = new BattleMemory(kb, 1);
    const state = start();
    await llmChoose('glm', state, DEX, 1, 5000, 'trainer', memory);
    expect(bodies.at(-1)!.messages[1].content).not.toContain('experience'); // nothing learned yet
    memory.chose(state, move);
    memory.observe(turn(state));
    memory.chose(state, move);
    await memory.finish(turn(state), 0, 'faint');
    expect(kb.lessons(DEX, state, 1, legalTurn(state, DEX, 1))[0]).toMatch(/Charizard against Blastoise, using Flamethrower: tried 2 times/);
    for (const level of ['trainer', 'rival'] as const) {
      await llmChoose('glm', state, DEX, 1, 5000, level, memory);
      const [system, user] = bodies.at(-1)!.messages.map((m) => m.content);
      expect(system).toContain('past choices');
      expect((JSON.parse(user) as { experience: string[] }).experience[0]).toContain('won 0 of 1');
    }
    await llmChoose('glm', state, DEX, 1, 5000, 'rookie', memory);
    expect(bodies.at(-1)!.messages[1].content).not.toContain('experience');
  });
});

describe('learning over the wire', () => {
  it('records an AI-level battle and writes it to disk; the default path records nothing', async () => {
    const file = path.join(dir, 'wire.json');
    const knowledge = new KnowledgeBase(file);
    const srv = await startServer({ hub: { knowledge } });
    const { token, teamId } = await registerWithTeam(srv, 'learner', 5);
    const c = new TestClient(srv.port);
    await c.login(token);
    let prevBattleId: string | undefined; // the previous battle's last battleUpdate lingers
    for (const aiLevel of [undefined, 'rookie'] as const) {
      c.send({ t: 'botMatch', format: 'singles', teamId, level: 'hard', brain: 'glm', aiLevel });
      const b = await c.next('battle', (m) => m.battleId !== prevBattleId, 20_000);
      prevBattleId = b.battleId;
      // Play one full turn: both sides choose, then give up.
      c.send({ t: 'choose', battleId: b.battleId, turn: b.view.turn, choice: [{ type: 'move', move: 0 }] });
      await c.next('battleUpdate', (m) => m.battleId === b.battleId && (m.view.turn > b.view.turn || m.view.phase !== 'choose'), 20_000);
      c.send({ t: 'forfeit', battleId: b.battleId });
      await c.next('battleEnd', (m) => m.battleId === b.battleId);
      await srv.hub.flush();
      if (!aiLevel) expect(knowledge.size).toBe(0);
    }
    // The turn that resolved judged the AI's decision on the spot, so the forfeit's
    // `memory.finish` (learn + save) already ran before `battleEnd` was sent.
    expect(knowledge.size).toBeGreaterThan(0);
    expect(new KnowledgeBase(file).size).toBe(knowledge.size);
    c.close();
    await srv.close();
  }, 60_000);
});
