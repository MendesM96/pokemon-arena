// Drive the real server with two WS clients: charge PF, then have the foe attack on T2.
import WebSocket from 'ws';
const base = 'http://127.0.0.1:2587';
const api = async (path, opts) => (await fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts?.headers ?? {}) } })).json();
const reg = async (name) => {
  let r = await api('/api/register', { method: 'POST', body: JSON.stringify({ username: name, password: 'password123' }) });
  if (!r.token) r = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: name, password: 'password123' }) });
  return r;
};
const A = await reg('ws_ann7');
const B = await reg('ws_bob7');
console.log('tokens ok:', !!A.token, !!B.token);
const connect = (tok, name) => new Promise((res) => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  const out = { ws, msgs: [] };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); out.msgs.push(m); if (m.t === 'authed') res(out); });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token: tok })));
});
const a = await connect(A.token, 'A');
const b = await connect(B.token, 'B');
// save teams via API
const team = (lead, moves, item) => ({ name: 'x', members: [ { species: lead, moves, item, ability: '' }, ...['snorlax','steelix','blastoise','zapdos','sylveon'].map((s) => ({ species: s, moves: [] , item: '', ability: '' })) ] });
await api('/api/teams', { method: 'POST', headers: { authorization: `Bearer ${A.token}` }, body: JSON.stringify({ name: 'Chargers', members: team('trevenant', ['phantom-force','giga-drain','dig','rest'], 'leftovers').members }) });
await api('/api/teams', { method: 'POST', headers: { authorization: `Bearer ${B.token}` }, body: JSON.stringify({ name: 'Foes', members: team('gengar', ['giga-drain','psychic','protect','rest'], 'spell-tag').members }) });
const teamsA = await api('/api/teams', { headers: { authorization: `Bearer ${A.token}` } });
const teamsB = await api('/api/teams', { headers: { authorization: `Bearer ${B.token}` } });
const ta = teamsA.teams?.[0] ?? teamsA[0];
const tb = teamsB.teams?.[0] ?? teamsB[0];
console.log('teams raw:', JSON.stringify(teamsA).slice(0, 200));
a.ws.send(JSON.stringify({ t: 'challenge', to: 'ws_bob7', format: 'singles', teamId: ta.id, rules: {} }));
await new Promise((r) => setTimeout(r, 400));
b.ws.send(JSON.stringify({ t: 'respond', from: 'ws_ann7', accept: true, teamId: tb.id }));
await new Promise((r) => setTimeout(r, 600));
const battleMsg = a.msgs.find((m) => m.t === 'battle');
console.log('battle id:', battleMsg?.battleId ?? battleMsg?.id);
const bid = battleMsg?.battleId ?? battleMsg?.id;
const pick = (conn, slot, moveIdx) => conn.ws.send(JSON.stringify({ t: 'choose', battleId: bid, turn: (conn.msgs.findLast((m) => m.t === 'battle' || m.t === 'battleUpdate') ?? {}).turn, choice: [{ type: 'move', move: moveIdx }] }));
// turn 1: A charges PF (index 0), B psychics (index 1)
pick(a, 0, 0);
pick(b, 0, 1);
await new Promise((r) => setTimeout(r, 800));
const updatesA = a.msgs.filter((m) => m.t === 'battleUpdate');
console.log('A updates:', updatesA.length);
for (const u of updatesA) {
  console.log('events:', JSON.stringify(u.events?.map((e) => ({ t: e.t, move: e.move, reason: e.reason }))));
  const req = u.request;
  console.log('request slot0 charging:', JSON.stringify(req?.slots?.[0]?.charging), 'trapped', req?.slots?.[0]?.trapped);
}
// turn 2: B giga-drain, A release (move 0)
pick(b, 0, 0);
pick(a, 0, 0);
await new Promise((r) => setTimeout(r, 800));
for (const u of a.msgs.filter((m) => m.t === 'battleUpdate').slice(-1)) {
  console.log('T2 events:', JSON.stringify(u.events?.map((e) => ({ t: e.t, move: e.move, reason: e.reason, amount: e.amount }))));
}
process.exit(0);
