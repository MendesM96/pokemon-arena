// Visual check of the battle scene: two players (desktop mouse + phone touch) with weather and terrain
// setters, switching between them and saving screenshots of every field state.
// Usage (dev server + Vite running): node e2e/rebrand-shots.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-rebrand';
const frames = `${out}/frames`;
fs.mkdirSync(frames, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);

const member = (species, ability, moves, item) => ({ species, ability, moves, item });
const teamA = [
  member('politoed', 'drizzle', ['ice-beam', 'surf', 'protect', 'body-slam'], 'leftovers'),
  member('tyranitar', 'sand-stream', ['rock-slide', 'protect', 'iron-defense', 'body-slam'], 'sitrus-berry'),
  member('abomasnow', 'snow-warning', ['protect', 'ice-beam', 'swords-dance', 'wood-hammer'], 'focus-sash'),
  member('torkoal', 'drought', ['body-slam', 'flamethrower', 'protect', 'iron-defense'], 'charcoal'),
  member('snorlax', 'thick-fat', ['body-slam', 'protect', 'surf', 'psychic'], 'choice-band'),
  member('charizard', 'blaze', ['flamethrower', 'protect', 'roost', 'swords-dance'], 'life-orb'),
];
const teamB = [
  member('pincurchin', 'electric-surge', ['thunderbolt', 'protect', 'surf', 'body-slam'], 'leftovers'),
  member('rillaboom', 'grassy-surge', ['protect', 'swords-dance', 'wood-hammer', 'body-slam'], 'sitrus-berry'),
  member('tapu-fini', 'misty-surge', ['protect', 'moonblast', 'calm-mind', 'surf'], 'focus-sash'),
  member('tapu-lele', 'psychic-surge', ['psychic', 'protect', 'calm-mind', 'moonblast'], 'magnet'),
  member('blastoise', 'torrent', ['surf', 'protect', 'ice-beam', 'body-slam'], 'mystic-water'),
  member('pelipper', 'keen-eye', ['surf', 'protect', 'roost', 'ice-beam'], 'choice-band'),
];

const browser = await chromium.launch();
const A = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const B = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
const errors = [];
for (const [n, p] of [['A', A], ['B', B]]) {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && /animation|phaser|TypeError|texture/i.test(m.text()) && errors.push(`${n} console: ${m.text()}`));
}

async function setup(p, name, members) {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  const res = await p.evaluate(async (team) => {
    const r = await fetch('/api/teams', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` }, body: JSON.stringify(team) });
    return { status: r.status, body: await r.text() };
  }, { name: 'Field Setters', members });
  if (res.status >= 300) throw new Error(`team rejected: ${res.body}`);
  await p.goto(`${base}/?debug`);
  await p.waitForSelector('#team-select');
}
await setup(A, `sun_${stamp}`, teamA);
await setup(B, `terra_${stamp}`, teamB);
await A.click('#btn-queue');
await A.waitForSelector('#btn-unqueue');
await B.tap('#btn-queue');
await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);

const canvas = (p, file) => p.locator('#battle-canvas').screenshot({ path: `${out}/${file}.png` });
const field = () => A.evaluate(() => {
  const s = window.__arenaScene;
  return s ? `${s.weather.type ?? 'clear'} + ${s.terrain.type ?? 'no terrain'}` : 'loading';
});
const prompt = (p) => p.waitForSelector('#controls .movebtn:not([disabled])', { timeout: 60000 });

// The opening announcement (lead abilities set weather and terrain).
await A.waitForFunction(() => window.__arenaScene?.weather.type);
await A.waitForTimeout(500);
await canvas(A, '01-banner-downpour');
await A.waitForTimeout(1900);
await canvas(A, '02-banner-electric-terrain');
await A.waitForTimeout(2600);
await canvas(A, '03-rain-electric');
await canvas(B, '04-phone-rain-electric');
await B.screenshot({ path: `${out}/05-phone-full-screen.png` });
console.log('opening:', await field());

async function turn(a, b) {
  await Promise.all([prompt(A), prompt(B)]);
  for (const [p, choice, tap] of [[A, a, false], [B, b, true]]) {
    const click = (sel) => (tap ? p.tap(sel) : p.click(sel));
    if (choice.switch) {
      await click('#btn-switch');
      await click(`#switch-${choice.switch}`);
    } else await click(`#move-${choice.move}`);
  }
}
/** Grabs frames while a turn animates. */
async function record(tag, ms) {
  const end = Date.now() + ms;
  for (let i = 0; Date.now() < end; i++) await canvas(A, `frames/${tag}-${String(i).padStart(2, '0')}`);
}
const settle = async () => {
  await Promise.all([prompt(A), prompt(B)]);
  await A.waitForTimeout(2600);
};

await turn({ move: 'ice-beam' }, { move: 'thunderbolt' });
await record('attack-special', 6500);
await settle();

for (const [n, a, b] of [
  ['06-sandstorm-grassy', 'tyranitar', 'rillaboom'],
  ['07-snow-misty', 'abomasnow', 'tapu-fini'],
  ['08-sun-psychic', 'torkoal', 'tapu-lele'],
]) {
  await turn({ switch: a }, { switch: b });
  await record(`switch-${a}`, 7000);
  await settle();
  await canvas(A, n);
  await canvas(B, `${n}-phone`);
  console.log(n, '->', await field());
}

await turn({ move: 'body-slam' }, { move: 'calm-mind' });
await record('attack-physical', 6000);
await settle();

// Attack stills: slow the animations right down so a screenshot can catch them mid-flight.
const setSpeed = (v) => A.evaluate((s) => { window.__arenaScene.speed = s; }, v);
async function still(file, a, b, ready) {
  await turn(a, b);
  await setSpeed(0.15);
  await A.waitForFunction(ready, null, { timeout: 60000, polling: 'raf' });
  await canvas(A, file);
  await setSpeed(4);
}
// Flamethrower has its own effect (moveFx.ts): wait until its stream has had time to stretch out.
await still('09-attack-special', { move: 'flamethrower' }, { move: 'calm-mind' }, () =>
  window.__arenaScene.children.getByName('movefx:flamethrower')?.list.some((o) => o.x > 520));
await settle();
// A lunge: the attacker (depth 5) is well on its way to the target.
await still('10-attack-physical', { move: 'body-slam' }, { move: 'calm-mind' }, () =>
  window.__arenaScene.children.list.some((o) => o.depth === 5 && o.visible && o.x > 420 && o.x < 560));
await settle();

// Doubles layout, against the bot with the same weather team.
await A.click('#btn-forfeit');
await A.click('.modal button:has-text("Forfeit")');
await A.click('#btn-back-lobby');
await A.click('#fmt-doubles');
await A.click('#btn-bot');
await A.waitForSelector('#battle-canvas canvas');
await A.waitForTimeout(6500);
await canvas(A, '11-doubles');

console.log('screenshots saved to', out);
if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
