// Region restrictions: the lobby picker, the "(not allowed)" team problem, and a bot match
// whose roster stays inside the single allowed region.
// Usage (dev server + Vite running): node e2e/regions.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-regions';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
/** Kanto dex range (#1–151), generated from the shared generation table (tools/gen-kanto-species.ts output). */
const KANTO = new Set(JSON.parse(fs.readFileSync('e2e/kanto-species.json', 'utf8')));

// A Paldea lead (meowscarada, dex #908) plus Kanto fillers, so restricting to Gen I flags it.
const team = {
  name: 'Mixed Regions',
  members: [
    { species: 'meowscarada', moves: ['leaf-storm', 'night-slash', 'flower-trick', 'knock-off'], item: 'miracle-seed' },
    { species: 'pikachu', moves: ['thunderbolt', 'iron-tail', 'quick-attack', 'thunder-wave'], item: 'magnet' },
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'rest', 'crunch'], item: 'leftovers' },
    { species: 'gyarados', moves: ['waterfall', 'crunch', 'ice-fang', 'protect'], item: 'mystic-water' },
    { species: 'alakazam', moves: ['psychic', 'shadow-ball', 'energy-ball', 'dazzling-gleam'], item: 'twisted-spoon' },
    { species: 'machamp', moves: ['close-combat', 'stone-edge', 'knock-off', 'bullet-punch'], item: 'choice-band' },
  ],
};

const browser = await chromium.launch();
const A = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const P = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
const errors = [];
for (const [n, p] of [['A', A], ['P', P]]) {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
}

// Watch the bot's team over the websocket: only what the server reveals is counted.
const seenFoes = new Set();
let botTeamSize = 0;
A.on('websocket', (ws) => ws.on('framereceived', (f) => {
  try {
    const m = JSON.parse(f.payload);
    if (m.t !== 'battle' && m.t !== 'battleUpdate') return;
    const foeSide = m.view.sides[1 - m.you];
    botTeamSize = foeSide.teamSize;
    for (const c of foeSide.team) seenFoes.add(c.species);
  } catch { /* ignore */ }
}));

async function setup(p, name) {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  const res = await p.evaluate(async (team) => {
    const r = await fetch('/api/teams', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` }, body: JSON.stringify(team) });
    return { status: r.status, body: await r.text() };
  }, team);
  if (res.status >= 300) throw new Error(`team rejected: ${res.body}`);
  await p.goto(`${base}/?debug`);
  await p.waitForSelector('#team-select');
}

await setup(A, `reg_${stamp}`);

/** Restrict the picker until only `keep` remains allowed (chips re-render after every click). */
async function restrictTo(keep) {
  for (let i = 0; i < 12; i++) {
    const state = await A.evaluate(() => {
      const on = [...document.querySelectorAll('.rules .region.on')].map((b) => b.id);
      return { on, saved: localStorage.getItem('arena.rules') };
    });
    if (state.on.length === 1 && state.on[0] === `ruleregion-${keep}`) {
      console.log('picker state:', state.saved);
      return state;
    }
    const off = state.on.filter((id) => id !== 'ruleregion-all' && id !== `ruleregion-${keep}`)[0];
    if (!off) throw new Error(`stuck: ${state.on.join(',')}`);
    await A.click(`#${off}`);
  }
  throw new Error('picker did not settle');
}

// 1. Exclude every region but Kanto; the mixed team must be flagged.
console.log('restricting to Kanto…');
const restricted = await restrictTo('kanto');
const optionText = await A.locator('#team-select option:checked').textContent();
const problem = await A.locator('#team-problem').textContent();
console.log('selected option:', optionText);
console.log('team problem:', problem);
if (!optionText.includes('(not allowed)')) throw new Error('team option not flagged');
if (!/Gen I only|not allowed here/.test(problem)) throw new Error('problem message wrong');
await A.screenshot({ path: `${out}/01-lobby-restricted-desktop.png` });
await A.locator('.rules').screenshot({ path: `${out}/02-rules-panel-restricted.png` });

// 2. Phone width: the same panel, driven by touch.
await setup(P, `regp_${stamp}`);
await P.locator('.rules').scrollIntoViewIfNeeded();
await P.tap('#ruleregion-paldea');
await P.waitForSelector('#team-problem');
await P.screenshot({ path: `${out}/03-lobby-restricted-phone.png`, fullPage: true });
const phoneSaved = await P.evaluate(() => localStorage.getItem('arena.rules'));
console.log('phone picker state:', phoneSaved);

// 3. Flip the rule back to All; the problem clears.
await A.click('#ruleregion-all');
await A.waitForSelector('#team-problem', { state: 'detached' });
console.log('after All: problem cleared, saved =', await A.evaluate(() => localStorage.getItem('arena.rules')));
await A.screenshot({ path: `${out}/04-lobby-all-clear.png` });

// 4. Play vs Bot under a Kanto-only rule; every creature the server sends must be Kanto (#1–151).
console.log('restricting to Kanto again for the bot match…');
const kantoTeam = {
  name: 'Kanto Six',
  members: [...team.members.slice(1), { species: 'bulbasaur', moves: ['razor-leaf', 'sleep-powder', 'leech-seed', 'solar-beam'], item: 'miracle-seed' }],
};
const kt = await A.evaluate(async (t) => {
  const r = await fetch('/api/teams', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` }, body: JSON.stringify(t) });
  return { status: r.status, id: (await r.json()).id };
}, kantoTeam);
if (kt.status >= 300) throw new Error(`kanto team rejected: ${kt.status}`);
await A.reload();
await A.waitForSelector('#team-select');
await A.selectOption('#team-select', kt.id);
await restrictTo('kanto');
await A.click('#btn-bot');
await A.waitForSelector('#battle-canvas canvas', { timeout: 60000 });
// Take a few turns so the bot reveals more of its roster; collect every foe the server sends.
for (let turn = 0; turn < 8; turn++) {
  const move = A.locator('#controls .movebtn:not([disabled])').first();
  try {
    await move.waitFor({ state: 'visible', timeout: 20000 });
    await move.click();
    await A.waitForTimeout(3500);
  } catch { break; }
}
await A.waitForTimeout(1000);
await A.screenshot({ path: `${out}/05-bot-battle-kanto-only.png` });
await A.click('#btn-forfeit');
await A.click('.modal button:has-text("Forfeit")');
await A.waitForTimeout(1500);
console.log('bot teamSize:', botTeamSize);
console.log('bot revealed species:', [...seenFoes].sort());
const kantoOnly = [...seenFoes].every((id) => KANTO.has(id));
console.log('all revealed bot creatures are Gen I:', kantoOnly);
if (!botTeamSize || botTeamSize !== 6) throw new Error('unexpected bot team size');
if (!kantoOnly) throw new Error('bot roster left the allowed region');
if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
console.log('screenshots saved to', out);
await browser.close();
process.exit(0);
