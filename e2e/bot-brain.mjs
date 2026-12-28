// Live proof of the varied bot: plays several hard matches through the real client, then reports
// each roster and the moments the bot switched or used a status move.
// Needs e2e/bot-brain-server.ts and Vite. Usage: node e2e/bot-brain.mjs <baseUrl> [matches] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5184';
const matches = Number(process.argv[3] ?? 5);
const out = process.argv[4] ?? 'e2e/shots-bot';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
await p.goto(base);
await p.fill('#login-user', `brain_${Date.now().toString(36).slice(-6)}`);
await p.fill('#login-pass', 'password123');
await p.click('#btn-register');
await p.click('text=My teams');
// A solid hand-built team, so matches last long enough to show the bot's choices.
const picks = [
  ['dragonite', ['dragon-claw', 'earthquake', 'extreme-speed', 'dragon-dance'], 'lum-berry'],
  ['tyranitar', ['rock-slide', 'crunch', 'earthquake', 'stealth-rock'], 'sitrus-berry'],
  ['gyarados', ['waterfall', 'crunch', 'ice-fang', 'dragon-dance'], 'mystic-water'],
  ['gengar', ['shadow-ball', 'sludge-bomb', 'thunderbolt', 'protect'], 'focus-sash'],
  ['scizor', ['bullet-punch', 'u-turn', 'brick-break', 'swords-dance'], 'metal-coat'],
  ['togekiss', ['air-slash', 'dazzling-gleam', 'flamethrower', 'roost'], 'leftovers'],
];
await p.click('#btn-new-team');
for (let i = 0; i < picks.length; i++) {
  const [species, moves, item] = picks[i];
  await p.click(`#slot-${i}`);
  await p.click(`#pick-${species}`);
  for (const m of moves) await p.click(`#move-${m}`);
  await p.click(`#item-${item}`);
}
await p.fill('#team-name', 'Proof Team');
await p.click('#btn-save-team');
await p.waitForSelector('text=Team saved');
await p.click('text=← Lobby');

const rnd = (n) => Math.floor(Math.random() * n);
for (let n = 1; n <= matches; n++) {
  await p.click('#fmt-singles');
  await p.click('#bot-hard');
  await p.click('#btn-bot');
  await p.waitForSelector('#battle-canvas canvas');
  const start = Date.now();
  let shot = false;
  while (!(await p.$('#result'))) {
    if (Date.now() - start > 8 * 60_000) throw new Error('too slow');
    const t = await p.$$('#controls .targetbtn:not([disabled])');
    const b = await p.$$('#controls .benchbtn');
    const m = await p.$$('#controls .movebtn:not([disabled])');
    if (t.length) await t[rnd(t.length)].click().catch(() => {});
    else if (b.length && !m.length) await b[rnd(b.length)].click().catch(() => {});
    else if (m.length) await m[rnd(m.length)].click().catch(() => {});
    if (!shot && Date.now() - start > 5000) { shot = true; await p.screenshot({ path: `${out}/match-${n}-battle.png` }); }
    await p.waitForTimeout(200);
  }
  await p.screenshot({ path: `${out}/match-${n}-result.png` });
  const log = await p.$$eval('#battle-log > *', (x) => x.map((e) => e.textContent));
  fs.writeFileSync(`${out}/match-${n}-log.txt`, `${log.join('\n')}\n`);
  await p.click('#btn-back-lobby');
  const file = `${out}/match-${n}.json`;
  for (let i = 0; i < 50 && !fs.existsSync(file); i++) await p.waitForTimeout(100);
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const switches = r.botChoices.filter((c) => c.phase === 'choose' && c.choice?.some((x) => x.type === 'switch')).map((c) => c.turn);
  console.log(`match ${n}: ${r.bot} | ${r.botWon ? 'bot won' : 'bot lost'} in ${r.turns} turns | voluntary switches on turns [${switches}]`);
  console.log(`  roster: ${r.roster.map((x) => x.species).join(', ')}`);
  console.log(`  status moves: ${r.botStatusMoves.map((x) => `${x.move} (turn ${x.turn})`).join(', ') || 'none'}`);
}
if (errors.length) { console.log('Browser errors:', errors); process.exitCode = 1; }
await browser.close();
