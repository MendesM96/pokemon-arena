// Direct-server probe: charge PF, then the (faster) foe attacks on the release turn.
import WebSocket from 'ws';
const base = 'http://127.0.0.1:2591';
const api = async (path, opts) => (await fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts?.headers ?? {}) } })).json();
const reg = async (name) => {
  let r = await api('/api/register', { method: 'POST', body: JSON.stringify({ username: name, password: 'password123' }) });
  if (!r.token) r = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: name, password: 'password123' }) });
  return r;
};
const A = await reg('ws_ann9');
const B = await reg('ws_bob9');
const FILL = { snorlax: ['body-slam', 'rest', 'protect', 'earthquake'], steelix: ['iron-tail', 'rest', 'protect', 'dig'], blastoise: ['surf', 'ice-beam', 'protect', 'rest'], zapdos: ['thunderbolt', 'rest', 'protect', 'agility'], sylveon: ['moonblast', 'rest', 'protect', 'calm-mind'] };
const team = (lead, moves, item) => ({ name: 'x', members: [{ species: lead, moves, item, ability: '' }, ...Object.entries(FILL).map(([s, ms], idx) => ({ species: s, moves: ms, item: ['shell-bell','big-root','expert-belt','scope-lens','persim-berry'][idx], ability: '' }))] });
const tA = await api('/api/teams', { method: 'POST', headers: { authorization: `Bearer ${A.token}` }, body: JSON.stringify(team('trevenant', ['phantom-force', 'giga-drain', 'dig', 'rest'], 'leftovers')) });
const tB = await api('/api/teams', { method: 'POST', headers: { authorization: `Bearer ${B.token}` }, body: JSON.stringify(team('gengar', ['giga-drain', 'psychic', 'protect', 'rest'], 'spell-tag')) });
console.log('teamA', JSON.stringify(tA).slice(0, 120), 'teamB', JSON.stringify(tB).slice(0, 120));
const connect = (tok) => new Promise((res) => {
  const ws = new WebSocket('ws://127.0.0.1:2591/ws');
  const out = { ws, msgs: [] };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); out.msgs.push(m); if (m.t === 'authed') res(out); });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token: tok })));
});
const a = await connect(A.token);
const b = await connect(B.token);
a.ws.send(JSON.stringify({ t: 'challenge', to: 'ws_bob9', format: 'singles', teamId: tA.id, rules: {} }));
await new Promise((r) => setTimeout(r, 500));
b.ws.send(JSON.stringify({ t: 'respond', from: 'ws_ann9', accept: true, teamId: tB.id }));
await new Promise((r) => setTimeout(r, 600));
const bm = a.msgs.find((m) => m.t === 'battle');
console.log('battle msg keys:', JSON.stringify(Object.keys(bm ?? {})), bm?.turn);
const bid = bm?.battleId ?? bm?.id;
const latestTurn = (conn) => { const ms = conn.msgs.filter((m) => (m.t === 'battle' || m.t === 'battleUpdate')); return ms[ms.length - 1]?.request?.turn; };
const pick = (conn, moveIdx) => conn.ws.send(JSON.stringify({ t: 'choose', battleId: bid, turn: latestTurn(conn), choice: [{ type: 'move', move: moveIdx }] }));
pick(a, 0); pick(b, 1);
await new Promise((r) => setTimeout(r, 900));
for (const u of a.msgs.filter((m) => m.t === 'battleUpdate')) {
  console.log('T-events:', JSON.stringify(u.events?.map((e) => ({ t: e.t, move: e.move, reason: e.reason }))));
  console.log('req charging:', JSON.stringify(u.request?.slots?.[0]?.charging));
}
pick(b, 0); pick(a, 0);
await new Promise((r) => setTimeout(r, 900));
const last = a.msgs.filter((m) => m.t === 'battleUpdate').at(-1);
console.log('T2:', JSON.stringify(last?.events?.map((e) => ({ t: e.t, move: e.move, reason: e.reason, amount: e.amount }))));
process.exit(0);
