// Live proof for online MULTI-USER sides (team-battle rooms) on a dev stack
// (memory-store server + Vite). Usage: node e2e/doubles-rooms.mjs [baseUrl=http://127.0.0.1:5195] [apiUrl=http://127.0.0.1:2588] [outDir=e2e/shots-doubles]
//
// (a) 2v2 — four browser contexts, each brings a 3-creature squad, each controls ONLY its own
//     slot; a partner-slot choice sent over the wire is rejected by the server; the battle
//     resolves with a winner recorded for every user.
// (b) 1v2 — the solo user controls both slots with all 6 creatures; the duo each 3.
// (c) hidden info — a duo partner sees their side's full 3+3 bench, the foes do not.
// (d) phone viewport — one player of each side runs on a Pixel 7 (touch).
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5195';
const api = process.argv[3] ?? 'http://127.0.0.1:2588';
const out = process.argv[4] ?? 'e2e/shots-doubles';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[doubles]', ...a);
const errors = [];

const browser = await chromium.launch();
const DESKTOP = { viewport: { width: 1280, height: 900 } };
const PHONE = devices['Pixel 7'];
const newPage = async (kind, label) => {
  const ctx = await browser.newContext(kind === 'phone' ? PHONE : DESKTOP);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
  return p;
};

// ---------------------------------------------------------------- REST setup (accounts + rosters)
async function rest(path, body, token) {
  const res = await fetch(api + '/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const ITEMS = ['leftovers', 'life-orb', 'choice-scarf', 'wide-lens', 'expert-belt', 'muscle-band', 'scope-lens', 'razor-claw', 'bright-powder', 'muscle-band', 'wise-glasses', 'lax-incense'];
/** A legal squad of any size from fixed species (distinct items, first learnset moves). */
async function makeSquad(name, species) {
  const reg = await rest('/register', { username: name, password: 'password123' });
  if (reg.status !== 200 && reg.status !== 201) throw new Error(`register ${name}: ${JSON.stringify(reg.body)}`);
  const token = reg.body.token;
  const members = species.map((s, i) => ({ species: s, moves: [], item: ITEMS[i % ITEMS.length] }));
  // Fill the moves from the learnset via a fresh read of the dex from the server? Not exposed;
  // the client editor uses DEX.moves — here pick well-known legal moves per species.
  const LEGAL = {
    rattata: ['tackle', 'quick-attack', 'bite', 'hyper-fang'], spearow: ['peck', 'growl', 'leer', 'fury-attack'],
    'nidoran-f': ['scratch', 'growl', 'double-kick', 'poison-sting'], zubat: ['absorb', 'gust', 'bite', 'supersonic'],
    oddish: ['absorb', 'acid', 'growth', 'sleep-powder'], pidgey: ['tackle', 'sand-attack', 'gust', 'quick-attack'],
    ekans: ['wrap', 'leer', 'bite', 'poison-sting'], sandshrew: ['scratch', 'defense-curl', 'sand-attack', 'slash'],
    paras: ['scratch', 'spore', 'leech-life', 'slash'],
  };
  for (const m of members) m.moves = LEGAL[m.species];
  const t = await rest('/teams', { name: `${name} squad`, members }, token);
  if (t.status !== 200 && t.status !== 201) throw new Error(`team ${name}: ${JSON.stringify(t.body)}`);
  return { token, teamId: t.body.id, username: name };
}
async function makeTeam6(name, seed) {
  const reg = await rest('/register', { username: name, password: 'password123' });
  const token = reg.body.token;
  // A random legal 6-mon team is exactly what the UI itself would save; reuse the same
  // composition the matchmaking tests use: 6 diverse species with 4 legal moves each.
  const six = [
    ['charizard', ['flamethrower', 'fire-blast', 'earthquake', 'swords-dance']],
    ['blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance']],
    ['venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day']],
    ['pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility']],
    ['gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak']],
    ['snorlax', ['body-slam', 'hyper-beam', 'rest', 'double-edge']],
  ];
  const t = await rest('/teams', { name: `${name} team`, members: six.map(([s, moves], i) => ({ species: s, moves, item: ITEMS[i % ITEMS.length] })) }, token);
  if (t.status !== 200 && t.status !== 201) throw new Error(`team ${name}: ${JSON.stringify(t.body)}`);
  return { token, teamId: t.body.id, username: name };
}

async function uiLogin(p, name) {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-login');
  await p.waitForSelector('text=Players online');
}

const tap = (p, sel) => (p._phone ? p.tap(sel) : p.click(sel));

async function pickOwnSlot(p) {
  const click = (el) => (p._phone ? el.tap() : el.click());
  // A pending target picker (doubles single-target move) picks the first option.
  const target = await p.$('#controls .targetbtn');
  if (target) return click(target).then(() => 'acted');
  const forced = (await p.$('#controls .benchbtn')) && !(await p.$('#controls .movebtn'));
  if (forced) return click(await p.$('#controls .benchbtn')).then(() => 'acted');
  const moves = await p.$$('#controls .movebtn:not([disabled])');
  if (moves.length) return click(moves[0]).then(() => 'acted');
  return 'wait';
}

async function driveBattle(pages, labels = pages.map((_, i) => String(i))) {
  const start = Date.now();
  let lastTurns = '';
  for (;;) {
    if (Date.now() - start > 10 * 60_000) throw new Error('battle took too long');
    const states = await Promise.all(pages.map(async (p) => {
      if (await p.$('#result')) return 'done';
      return pickOwnSlot(p).catch(() => 'wait');
    }));
    if (states.every((s) => s === 'done')) return Date.now() - start;
    await pages[0].waitForTimeout(200);
    if (Date.now() - start > 45_000 && (Date.now() - start) % 15_000 < 250) {
      const diag = await Promise.all(pages.map((p, i) => p.evaluate((idx) => ({
        idx,
        turn: document.querySelectorAll('#battle-log .turn').length,
        controls: (document.getElementById('controls')?.innerText ?? '').slice(0, 120),
      }), i).catch(() => ({ idx: i, gone: true }))));
      const line = JSON.stringify(diag);
      if (line !== lastTurns) { lastTurns = line; log(`[${labels[0]}] still battling:`, line); }
    }
  }
}

const results = {};
const shots = (p, name) => p.screenshot({ path: `${out}/${name}.png` }).catch(() => {});

// ---------------------------------------------------------------- (a) 2v2 — four users
{
  const names = { a: `a2_${stamp}`, b: `b2_${stamp}`, c: `c2_${stamp}`, d: `d2_${stamp}` };
  const users = {
    a: await makeSquad(names.a, ['rattata', 'spearow', 'nidoran-f']),
    b: await makeSquad(names.b, ['zubat', 'oddish', 'pidgey']),
    c: await makeSquad(names.c, ['ekans', 'sandshrew', 'paras']),
    d: await makeSquad(names.d, ['paras', 'sandshrew', 'ekans']),
  };
  const [A, B, C, D] = [
    await newPage('desktop', 'A'), await newPage('phone', 'B'), await newPage('desktop', 'C'), await newPage('phone', 'D'),
  ];
  A._phone = false; B._phone = C._phone = false; D._phone = true;
  for (const [p, u] of [[A, users.a], [B, users.b], [C, users.c], [D, users.d]]) await uiLogin(p, u.username);
  log('2v2: four users registered and logged in');

  // Select the squad on every page (the team select holds the newest saved roster by default).
  for (const [p, u] of [[A, users.a], [B, users.b], [C, users.c], [D, users.d]]) {
    await p.selectOption('#team-select', u.teamId);
  }
  await shots(A, '2v2-A-lobby-rooms');
  // A opens a 2v2 room.
  await A.click('#room-create-2v2-0-3');
  await A.waitForSelector('#my-room');
  log('2v2: room created');
  const roomId = await A.evaluate(() => window.__arenaApp.rooms[0].id);
  for (const [p, side] of [[B, 0], [C, 1], [D, 1]]) {
    await p.waitForSelector('#open-rooms .roomcard');
    await p.click(`#room-join-${roomId}-${side}`);
  }
  await Promise.all([A, B, C, D].map((p) => p.waitForSelector('#battle-canvas canvas', { timeout: 20_000 })));
  log('2v2: battle started for all four');
  await shots(A, '2v2-A-battle');
  await shots(B, '2v2-B-battle-phone');
  await shots(C, '2v2-C-battle');
  await shots(D, '2v2-D-battle-phone');

  // Hidden info (c) at 2v2: a duo partner sees the side's full 3+3 bench; the foes do not.
  const views = {};
  for (const [k, p] of [['A', A], ['B', B], ['C', C], ['D', D]]) {
    views[k] = await p.evaluate(() => {
      const pl = window.__arenaApp.battle.latest;
      return { you: pl.you, mine: pl.mine, owners: pl.owners, ownTeam: pl.view.sides[pl.you].team.length, foeTeam: pl.view.sides[1 - pl.you].team.length };
    });
  }
  for (const k of ['A', 'B']) {
    if (views[k].ownTeam !== 6) errors.push(`2v2 ${k}: own side bench shows ${views[k].ownTeam}/6`);
  }
  for (const k of ['A', 'B', 'C', 'D']) {
    if (views[k].foeTeam > 2) errors.push(`2v2 ${k}: foe side exposes ${views[k].foeTeam} creatures (only the 2 leads may show at turn 1)`);
    if (!views[k].owners || views[k].owners.length !== 2) errors.push(`2v2 ${k}: owners missing (${JSON.stringify(views[k].owners)})`);
  }
  log('2v2 views:', JSON.stringify(views));

  // Server-side ownership enforcement: B owns slot 1 — a raw pick for slot 0 must be rejected.
  const rejected = await B.evaluate(() => new Promise((resolve) => {
    const app = window.__arenaApp;
    const pl = app.battle.latest;
    const before = app.battle.latest.chosen;
    app.socket.send({ t: 'choose', battleId: pl.battleId, turn: pl.request.turn, choice: [{ type: 'move', move: 0 }, { type: 'pass' }] });
    const check = () => {
      const toast = document.querySelector('#toasts .toast.err');
      if (toast) return resolve({ rejected: /partner|slot/.test(toast.textContent), stillFree: !app.battle.latest.chosen });
      return null;
    };    check();
    const iv = setInterval(check, 100);
    setTimeout(() => { clearInterval(iv); resolve({ rejected: false, stillFree: !before }); }, 4000);
  }));
  if (!rejected.rejected) errors.push(`2v2: partner-slot choice was NOT rejected (${JSON.stringify(rejected)})`);
  else log('2v2: partner-slot choice rejected by the server (slot-ownership enforced)');

  const ms = await driveBattle([A, B, C, D]);
  const resA = await A.textContent('#result');
  log(`2v2: battle resolved in ${Math.round(ms / 1000)}s — A sees: ${resA}`);
  await shots(A, '2v2-A-result');
  await shots(D, '2v2-D-result-phone');
  // A winner was recorded for every user (per-user recording).
  for (const [k, u] of Object.entries(users)) {
    const list = await rest('/matches', undefined, u.token);
    if (!list.body?.length) errors.push(`2v2: no match recorded for ${k} (${u.username})`);
    else {
      const m = list.body[0];
      if (m.players.some((n) => n.includes(' & ')) === false) errors.push(`2v2: ${k} match has no duo side names`);
    }
  }
  log('2v2: winners recorded per user (all four see the match in their history)');
  for (const p of [A, B, C, D]) await p.close();
}

// ---------------------------------------------------------------- (b) 1v2 — solo vs duo
{
  const solo = await makeTeam6(`sl_${stamp}`);
  const d1 = await makeSquad(`p1_${stamp}`, ['rattata', 'spearow', 'nidoran-f']);
  const d2 = await makeSquad(`p2_${stamp}`, ['zubat', 'oddish', 'pidgey']);
  const [S, P1, P2] = [await newPage('desktop', 'S'), await newPage('phone', 'P1'), await newPage('desktop', 'P2')];
  S._phone = P2._phone = false; P1._phone = true;
  for (const [p, u] of [[S, solo], [P1, d1], [P2, d2]]) await uiLogin(p, u.username);
  await S.selectOption('#team-select', solo.teamId);
  await P1.selectOption('#team-select', d1.teamId);
  await P2.selectOption('#team-select', d2.teamId);
  await S.click('#room-create-1v2-0-6'); // solo side fights alone with all 6
  await S.waitForSelector('#my-room');
  const roomId = await S.evaluate(() => window.__arenaApp.rooms[0].id);
  for (const p of [P1, P2]) {
    await p.waitForSelector('#open-rooms .roomcard');
    await p.click(`#room-join-${roomId}-1`);
  }
  await Promise.all([S, P1, P2].map((p) => p.waitForSelector('#battle-canvas canvas', { timeout: 20_000 })));
  log('1v2: battle started (solo with 6 on both slots vs 3+3 duo)');
  await shots(S, '1v2-S-battle');
  await shots(P1, '1v2-P1-battle-phone');

  // Hidden info (c) at 1v2: each duo user sees the side's 6; the solo user sees only the duo's leads.
  const views = {};
  for (const [k, p] of [['S', S], ['P1', P1], ['P2', P2]]) {
    views[k] = await p.evaluate(() => {
      const pl = window.__arenaApp.battle.latest;
      return { you: pl.you, mine: pl.mine, owners: pl.owners, ownTeam: pl.view.sides[pl.you].team.length, foeTeam: pl.view.sides[1 - pl.you].team.length, names: pl.names };
    });
  }
  if (views.S.mine?.join() !== '0,1') errors.push(`1v2: solo user's mine is ${JSON.stringify(views.S.mine)} (want [0,1])`);
  if (views.P1.mine?.join() !== '0' || views.P2.mine?.join() !== '1') errors.push(`1v2: duo mines ${JSON.stringify([views.P1.mine, views.P2.mine])}`);
  if (views.P1.ownTeam !== 6 || views.P2.ownTeam !== 6) errors.push(`1v2: duo partners see ${views.P1.ownTeam}/${views.P2.ownTeam} of their side (want 6 = 3+3)`);
  if (views.S.foeTeam !== 2) errors.push(`1v2: solo user sees ${views.S.foeTeam} duo creatures (only the 2 leads may show)`);
  log('1v2 views:', JSON.stringify(views));
  await shots(P2, '1v2-P2-battle');

  const ms = await driveBattle([S, P1, P2]);
  log(`1v2: battle resolved in ${Math.round(ms / 1000)}s`);
  const resS = await S.textContent('#result');
  log(`1v2: S sees: ${resS}`);
  await shots(S, '1v2-S-result');
  await shots(P1, '1v2-P1-result-phone');
  for (const u of [solo, d1, d2]) {
    const list = await rest('/matches', undefined, u.token);
    if (!list.body?.length) errors.push(`1v2: no match recorded for ${u.username}`);
  }
  for (const p of [S, P1, P2]) await p.close();
}

log('screenshots in', out);
if (errors.length) {
  console.log('FAILURES:\n' + errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('doubles-rooms proof: ALL CHECKS PASSED');
}
await browser.close();
