// End-to-end: two browser windows (desktop mouse + phone touch) register, build teams,
// and play a full match. Usage: node e2e/play.mjs <baseUrl> <singles|doubles> [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:2567';
const format = process.argv[3] ?? 'singles';
const out = process.argv[4] ?? 'test-results/e2e';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log(`[e2e ${format}]`, ...a);

const browser = await chromium.launch();
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
const [A, B] = [await ctxA.newPage(), await ctxB.newPage()];
const errors = [];
for (const [n, p] of [['A', A], ['B', B]]) {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`${n} console: ${m.text()}`));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
}
// Missing art must not break the game: window B never gets these sprites.
await B.route(/\/assets\/creatures\/(charizard|blastoise)-(front|back)\.png(\?.*)?$/, (r) => r.fulfill({ status: 404, body: '' }));

async function register(p, name) {
  await p.goto(base);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
}

const nameA = `ann_${stamp}`;
const nameB = `bob_${stamp}`;
await register(A, nameA);
await register(B, nameB);
log('registered', nameA, nameB);

// A builds a team by hand in the editor (mouse).
await A.click('text=My teams');
await A.click('#btn-new-team');
const picks = [
  ['charizard', ['flamethrower', 'fire-blast', 'earthquake', 'swords-dance'], 'charizardite-x'],
  ['blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance'], 'mystic-water'],
  ['venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day'], 'miracle-seed'],
  ['pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], 'magnet'],
  ['gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak'], 'spell-tag'],
  ['snorlax', ['body-slam', 'hyper-beam', 'rest', 'double-edge'], 'choice-band'],
];
for (let i = 0; i < picks.length; i++) {
  const [sp, moves, item] = picks[i];
  await A.click(`#slot-${i}`);
  await A.click(`#pick-${sp}`);
  for (const m of moves) await A.click(`#move-${m}`);
  await A.click(`#item-${item}`);
}
await A.fill('#team-name', 'Hand Built');
await A.screenshot({ path: `${out}/${format}-A-editor.png`, fullPage: true });
await A.click('#btn-save-team');
await A.waitForSelector('text=Team saved');
log('A saved a hand-built team');

// B creates a random team (touch).
await B.tap('text=My teams');
await B.tap('#btn-random-team');
await B.waitForSelector('text=Random team saved');
log('B saved a random team');

for (const p of [A, B]) {
  await p.click('text=← Lobby');
  await p.waitForSelector('#team-select');
}
await B.screenshot({ path: `${out}/${format}-B-lobby.png`, fullPage: true });
if (format === 'doubles') {
  for (const p of [A, B]) await p.click('#fmt-doubles');
  // Doubles uses a challenge: A challenges B, B accepts.
  await A.waitForSelector(`#challenge-${nameB}:not([disabled])`);
  await A.click(`#challenge-${nameB}`);
  await B.waitForSelector(`#accept-${nameA}`);
  await B.screenshot({ path: `${out}/${format}-B-challenge.png` });
  await B.tap(`#accept-${nameA}`);
} else {
  await A.click('#btn-queue');
  await A.waitForSelector('#btn-unqueue');
  await B.tap('#btn-queue');
}
await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);
log('battle started');

const rnd = (n) => Math.floor(Math.random() * n);
let megaClicks = 0;
async function act(p, tap) {
  if (await p.$('#result')) return 'done';
  const click = (el) => (tap ? el.tap() : el.click());
  const targets = await p.$$('#controls .targetbtn:not([disabled])');
  if (targets.length) return click(targets[rnd(targets.length)]).then(() => 'acted');
  const forced = (await p.$('#controls .benchbtn')) && !(await p.$('#controls .movebtn'));
  if (forced) {
    const b = await p.$$('#controls .benchbtn');
    return click(b[rnd(b.length)]).then(() => 'acted');
  }
  const moves = await p.$$('#controls .movebtn:not([disabled])');
  if (moves.length) {
    const sw = await p.$('#btn-switch:not([disabled])');
    if (sw && Math.random() < 0.1) {
      await click(sw);
      const b = await p.$$('#controls .benchbtn');
      if (b.length) return click(b[rnd(b.length)]).then(() => 'acted');
    }
    // Mega Evolve whenever the control is offered (mouse and touch alike), then pick the move.
    const mega = await p.$('#btn-mega:not([disabled])');
    if (mega) {
      await click(mega);
      megaClicks++;
    }
    const again = await p.$$('#controls .movebtn:not([disabled])');
    return click(again[rnd(again.length)]).then(() => 'acted');
  }
  return 'wait';
}

let shots = 0;
const start = Date.now();
let doneA = false;
let doneB = false;
while (!(doneA && doneB)) {
  if (Date.now() - start > 12 * 60_000) throw new Error('battle took too long');
  const [ra, rb] = await Promise.all([act(A, false).catch(() => 'wait'), act(B, true).catch(() => 'wait')]);
  doneA = ra === 'done';
  doneB = rb === 'done';
  if (shots < 2 && (ra === 'acted' || rb === 'acted') && Date.now() - start > 5000 * (shots + 1)) {
    shots++;
    await A.screenshot({ path: `${out}/${format}-A-battle-${shots}.png` });
    await B.screenshot({ path: `${out}/${format}-B-battle-${shots}.png` });
  }
  await A.waitForTimeout(150);
}
const resA = await A.textContent('#result');
const resB = await B.textContent('#result');
const turns = await A.$$eval('#battle-log .turn', (x) => x.length);
await A.screenshot({ path: `${out}/${format}-A-result.png` });
await B.screenshot({ path: `${out}/${format}-B-result.png` });
const megaLines = await A.$$eval('#battle-log div', (x) => x.map((d) => d.textContent).filter((t) => /Mega Evolved into/.test(t)));
log(`mega evolve clicks: ${megaClicks}; log announcements: ${JSON.stringify(megaLines)}`);
if (megaClicks && !megaLines.length) errors.push('Mega Evolve was chosen but never announced in the log');
log(`finished after ${turns} turns in ${Math.round((Date.now() - start) / 1000)}s — A: "${resA}" | B: "${resB}"`);
await A.click('#btn-back-lobby');
await A.waitForSelector(`text=vs ${nameB}`);
log("match shows in A's recent matches");
if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
