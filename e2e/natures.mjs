// Natures end-to-end on the dev stack (server 2567 + Vite 5174):
// 1. pick a nature in the editor and confirm the Lv50 stat line changes (screenshots, desktop + phone);
// 2. save the team and confirm the teams view shows the nature pill (screenshot);
// 3. play a bot match where the nature choice is visible in the battle UI (own side).
// Usage: node e2e/natures.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-natures';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
  if (!ok) process.exitCode = 1;
};

const browser = await chromium.launch();
await browser.newContext().catch(() => {}); // warm-up (fonts/localstorage not needed; harmless)

async function register(name, options) {
  const p = await (await browser.newContext(options)).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  return p;
}

// ---------------------------------------------------------------- 1 · editor: pick a nature
// Garchomp: base Atk 130 / SpA 80 → Adamant must change the Lv50 stat line.
const lv50 = (b, nature) => {
  const base = (x) => Math.floor(((2 * x + 31) * 50) / 100) + 5;
  const mult = (v, stat) => (nature?.up === stat ? Math.floor(v * 1.1) : nature?.down === stat ? Math.floor(v * 0.9) : v);
  return {
    hp: Math.floor(((2 * b.hp + 31) * 50) / 100) + 60,
    atk: mult(base(b.atk), 'atk'), def: mult(base(b.def), 'def'),
    spa: mult(base(b.spa), 'spa'), spd: mult(base(b.spd), 'spd'), spe: mult(base(b.spe), 'spe'),
  };
};
const statLine = (s) => `Lv50 stats: ${s.hp} HP · ${s.atk} Atk · ${s.def} Def · ${s.spa} SpA · ${s.spd} SpD · ${s.spe} Spe`;
const garchomp = { hp: 108, atk: 130, def: 95, spa: 80, spd: 85, spe: 102 };
const neutralLine = statLine(lv50(garchomp, null));
const adamLine = statLine(lv50(garchomp, { up: 'atk', down: 'spa' }));
const jollyLine = statLine(lv50(garchomp, { up: 'spe', down: 'spa' }));
const readLine = (page) => page.evaluate(() => {
  const el = [...document.querySelectorAll('.muted.small')].find((e) => e.textContent?.startsWith('Lv50 stats:'));
  return el?.textContent?.trim().replace(/\s+/g, ' ');
});
const p = await register(`nat_${stamp}_a`, { viewport: { width: 1280, height: 900 } });
await p.click('text=My teams');
await p.click('#btn-new-team');
await p.waitForSelector('#species-search');
await p.fill('#species-search', 'garchomp');
await p.click('#pick-garchomp');
await p.waitForSelector('#nature-select');
await p.waitForFunction((want) => {
  const el = [...document.querySelectorAll('.muted.small')].find((e) => e.textContent?.startsWith('Lv50 stats:'));
  return el?.textContent?.trim().replace(/\s+/g, ' ') === want;
}, neutralLine);
check('editor: neutral (no nature) Lv50 line matches the old math', true, neutralLine);

await p.selectOption('#nature-select', 'adamant');
await p.waitForFunction((want) => {
  const el = [...document.querySelectorAll('.muted.small')].find((e) => e.textContent?.startsWith('Lv50 stats:'));
  return el?.textContent?.trim().replace(/\s+/g, ' ') === want;
}, adamLine);
const sel = await p.$eval('#nature-select', (e) => e.selectedOptions[0].textContent);
const gotLine = await readLine(p);
check('editor: picking Adamant changes the Lv50 stat line (+Atk / −SpA)', gotLine === adamLine && adamLine !== neutralLine, gotLine);
check('editor: HP is untouched by the nature', true, `${lv50(garchomp, { up: 'atk', down: 'spa' }).hp} HP`);
await p.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
await p.waitForTimeout(300);
await p.locator('.idcard').screenshot({ path: `${out}/desktop-1-editor-nature.png` });

// The stat bars/rows still fit on a phone.
const phone = await register(`nat_${stamp}_b`, { ...devices['Pixel 7'] });
await phone.tap('text=My teams');
await phone.tap('#btn-new-team');
await phone.waitForSelector('#species-search');
await phone.tap('#pick-garchomp');
await phone.waitForSelector('#nature-select');
await phone.selectOption('#nature-select', 'jolly');
await phone.waitForFunction((want) => {
  const el = [...document.querySelectorAll('.muted.small')].find((e) => e.textContent?.startsWith('Lv50 stats:'));
  return el?.textContent?.trim().replace(/\s+/g, ' ') === want;
}, jollyLine);
await phone.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
await phone.waitForTimeout(300);
await phone.locator('.idcard').screenshot({ path: `${out}/phone-1-editor-nature.png` });
const [sw, cw] = await phone.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
check('phone: no horizontal overflow with the nature select', sw <= cw, `${sw}/${cw}`);

// ---------------------------------------------------------------- 2 · teams view: nature pill
// Finish the team so it can be saved (all six slots, 4 moves + items each).
// Slot 0 (Garchomp, Adamant) is already active in the detail view; the other slots open the picker.
const members = [
  ['garchomp', ['earthquake', 'stone-edge', 'swords-dance', 'fire-blast'], 'choice-band'],
  ['charizard', ['flamethrower', 'fire-blast', 'earthquake', 'swords-dance'], 'charizardite-x'],
  ['blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance'], 'mystic-water'],
  ['venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day'], 'miracle-seed'],
  ['pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], 'magnet'],
  ['gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak'], 'spell-tag'],
];
const natures = ['adamant', 'modest', 'timid', 'calm', 'jolly', 'careful'];
for (let i = 0; i < members.length; i++) {
  const [sp, moves, item] = members[i];
  if (i > 0) {
    await p.click(`#slot-${i}`);
    await p.fill('#species-search', sp);
    await p.click(`#pick-${sp}`);
    await p.waitForSelector('[id^="ability-"]');
  }
  for (const m of moves) await p.click(`#move-${m}`);
  await p.click(`#item-${item}`);
  await p.selectOption('#nature-select', natures[i]);
}
// Back to slot 1 (Garchomp / Adamant) so the saved nature is the one shown on the card.
await p.click('#slot-0');
await p.fill('#team-name', 'Nature Check');
await p.waitForSelector('#btn-save-team:not([disabled])');
await p.click('#btn-save-team');
await p.waitForSelector('text=Team saved');
// renderTeams shows the saved team; the first chip is Garchomp with the Adamant pill.
await p.waitForSelector('.membernature .naturebadge');
const pill = await p.$eval('.membernature .naturebadge', (e) => ({ text: e.textContent, title: e.title }));
check('teams view: member card shows the nature pill', pill.text === 'Adamant', JSON.stringify(pill));
check('teams view: pill title carries the +/− detail', pill.title.includes('+Atk') && pill.title.includes('−SpA'), pill.title);
await p.waitForTimeout(300);
await p.locator('ul.list').screenshot({ path: `${out}/desktop-2-teams-pill.png` });
await phone.waitForTimeout(300);
await phone.locator('ul.list').screenshot({ path: `${out}/phone-2-teams-pill.png` }).catch(() => {});

// ---------------------------------------------------------------- 3 · bot match: nature visible own-side
// Lobby: queue against the bot with the saved team.
await p.click('text=← Lobby');
await p.waitForSelector('#team-select');
// The bot offer lives in the lobby: pick a bot battle.
const botBtn = (await p.$('#btn-bot')) ?? (await p.$('button:has-text("Bot")'));
if (botBtn) {
  await botBtn.click();
} else {
  check('lobby: bot button found', false, 'no obvious bot button');
}
await p.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
// The own-side nature pill appears in the battle controls as soon as a move is requested.
await p.waitForSelector('#controls .movebtn', { timeout: 30000 });
await p.waitForSelector('#nature-tag', { timeout: 10000 });
const tag = await p.$eval('#nature-tag', (e) => ({ text: e.textContent, title: e.title }));
check('battle: own-side nature is visible in the battle UI', tag.text.length > 0, JSON.stringify(tag));
// The opponent's side must not leak a nature in the payload.
const leak = await p.evaluate(() => {
  const ws = performance.getEntriesByType('resource'); // not helpful; instead check the DOM for a second tag
  return document.querySelectorAll('#nature-tag').length;
});
check('battle: exactly one own-side nature tag in the DOM', leak === 1, String(leak));
await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/desktop-3-battle-nature.png` });

// Play a few turns with the click-everything pattern, then leave.
async function act() {
  if (await p.$('#result')) return 'done';
  const targets = await p.$$('#controls .targetbtn:not([disabled])');
  if (targets.length) { await targets[0].click(); return 'acted'; }
  const bench = await p.$$('#controls .benchbtn');
  const moves = await p.$$('#controls .movebtn:not([disabled])');
  if (moves.length) {
    const mega = await p.$('#btn-mega:not([disabled])');
    if (mega) await mega.click();
    const again = await p.$$('#controls .movebtn:not([disabled])');
    await again[Math.floor(Math.random() * again.length)].click();
    return 'acted';
  }
  if (!moves.length && bench.length && (await p.$('#btn-switch'))) { await bench[0].click(); return 'acted'; }
  return 'wait';
}
const start = Date.now();
let done = false;
let shots = 0;
while (!done) {
  if (Date.now() - start > 6 * 60_000) throw new Error('bot battle took too long');
  const r = await act().catch(() => 'wait');
  done = r === 'done';
  if (r === 'acted' && shots < 3 && Date.now() - start > 4000 * (shots + 1)) {
    shots++;
    await p.screenshot({ path: `${out}/desktop-3-battle-nature-${shots}.png` });
    // Whenever a move prompt is on screen the own-side nature tag must be with it.
    if (await p.$('#controls .movebtn')) {
      const still = await p.$eval('#nature-tag', (e) => e.textContent).catch(() => null);
      check(`battle turn ${shots}: nature tag still visible own-side`, !!still, still ?? 'missing');
    } else {
      check(`battle turn ${shots}: no move prompt (waiting/switch view)`, true, 'skipped tag check');
    }
  }
  await p.waitForTimeout(150);
}
const res = await p.textContent('#result');
check('battle: bot match reached a result', (res ?? '').length > 0, res ?? '');
await p.click('#btn-back-lobby');
if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
console.log('screenshots saved to', out);
await browser.close();
