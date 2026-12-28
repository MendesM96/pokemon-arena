// Local probe (not part of the app): play a full bot session where side 1 is the REAL
// GLM brain, and count decisions per turn. Usage: npx tsx tools/llm-probe.ts [glm|qwen]
import { autoChoice, DEX, getRequest, randomTeam } from '@arena/shared';
import { createLlmOpponent } from '../server/src/llm';
import { BattleSession } from '../server/src/session';
import { Bot } from '@arena/shared';

const brain = (process.argv[2] === 'qwen' ? 'qwen' : 'glm') as 'glm' | 'qwen';
const fallback = new Bot(DEX, 11, 'hard');
let calls = 0;
const opp = createLlmOpponent({
  brain, dex: DEX, side: 1, level: 'hard', fallback,
  onDecision: (d) => { calls++; console.log(`  decision #${calls}: brain=${d.brain} ms=${d.ms} choice=${d.choiceId} fallback=${d.fallback}${d.error ? ` error="${d.error}"` : ''}`); },
});
const session = new BattleSession({
  id: 'probe', format: 'singles', seed: 42,
  players: [
    { userId: 'u0', username: 'alice', team: randomTeam(DEX, 1) },
    { userId: 'u1', username: 'bob', team: randomTeam(DEX, 2) },
  ],
  send: () => {},
  bot: { side: 1, act: (s) => autoChoice(s, DEX, 1), actAsync: opp.actAsync, thinkMs: 0 },
  onEnd: (r) => console.log(`END winner=${r.winner} reason=${r.reason} turns=${r.turns}`),
});
session.start();
let chosen = '';
const timer = setInterval(() => {
  if (session.state.phase === 'ended') { clearInterval(timer); return; }
  const key = `${session.state.turn}:${session.state.phase}`;
  if (key === chosen) return;
  const req = getRequest(session.state, DEX, 0);
  if (!req.wait) { chosen = key; void session.choose('u0', session.state.turn, autoChoice(session.state, DEX, 0)); }
}, 10);
const t0 = Date.now();
const done = new Promise<void>((resolve) => {
  const t = setInterval(() => {
    if (session.state.phase === 'ended') { clearInterval(t); clearInterval(timer); resolve(); }
    else if (Date.now() - t0 > 5 * 60_000) { console.log('STALL at turn', session.state.turn, 'phase', session.state.phase); clearInterval(t); clearInterval(timer); resolve(); }
  }, 500);
});
await done;
console.log(`SUMMARY turns=${session.state.turn} llmCalls=${calls}`);
process.exit(0);
