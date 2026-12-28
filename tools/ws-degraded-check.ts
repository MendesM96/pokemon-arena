// Local check (dev only): register on a target server, create a random team, start an
// AI challenge and print the opponent's display name. Usage:
//   npx tsx tools/ws-degraded-check.ts <baseUrl> [glm|qwen]
import WebSocket from 'ws';
import { DEX, randomTeam } from '@arena/shared';

const base = process.argv[2] ?? 'http://127.0.0.1:2699';
const brain = process.argv[3] === 'qwen' ? 'qwen' : 'glm';
const wsBase = base.replace(/^http/, 'ws');
const name = `deg_${Date.now().toString(36).slice(-6)}`;

const res = await fetch(`${base}/api/register`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: name, password: 'password123' }),
});
const auth = (await res.json()) as { token: string };

const teamRes = await fetch(`${base}/api/teams`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth.token}` },
  body: JSON.stringify(randomTeam(DEX, 7)),
});
const team = (await teamRes.json()) as { id: string };

const ws = new WebSocket(`${wsBase}/ws`);
const msgs: { t: string; names?: string[] }[] = [];
ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
await new Promise((r) => ws.on('open', r));
ws.send(JSON.stringify({ t: 'auth', token: auth.token }));
await new Promise((r) => setTimeout(r, 500));
ws.send(JSON.stringify({ t: 'botMatch', format: 'singles', teamId: team.id, level: 'normal', brain }));
await new Promise((r) => setTimeout(r, 4000));
const battle = msgs.find((m) => m.t === 'battle');
console.log(`brain=${brain} names=`, battle?.names, 'thinkingCueSeen=', msgs.some((m) => m.t === 'opponentThinking'));
ws.close();
process.exit(0);
