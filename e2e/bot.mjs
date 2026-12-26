// End-to-end: one browser window registers, makes a random team and plays a full match against the bot.
// Usage: node e2e/bot.mjs <baseUrl> <singles|doubles> [normal|hard] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:8045';
const format = process.argv[3] ?? 'singles';
const level = process.argv[4] ?? 'hard';
const out = process.argv[5] ?? 'test-results/bot';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
await p.goto(base);
await p.fill('#login-user', `solo_${Date.now().toString(36).slice(-6)}`);
await p.fill('#login-pass', 'password123');
await p.click('#btn-register');
await p.click('text=My teams');
await p.click('#btn-random-team');
await p.waitForSelector('text=Random team saved');
await p.click('text=← Lobby');
await p.click(`#fmt-${format}`);
await p.click(`#bot-${level}`);
await p.click('#btn-bot');
await p.waitForSelector('#battle-canvas canvas');
console.log(`[bot e2e ${format}/${level}] battle started`);
const rnd = (n) => Math.floor(Math.random() * n);
const start = Date.now();
let shot = false;
while (!(await p.$('#result'))) {
  if (Date.now() - start > 10 * 60_000) throw new Error('too slow');
  const t = await p.$$('#controls .targetbtn:not([disabled])');
  const b = await p.$$('#controls .benchbtn');
  const m = await p.$$('#controls .movebtn:not([disabled])');
  if (t.length) await t[rnd(t.length)].click().catch(() => {});
  else if (b.length && !m.length) await b[rnd(b.length)].click().catch(() => {});
  else if (m.length) await m[rnd(m.length)].click().catch(() => {});
  if (!shot && Date.now() - start > 6000) { shot = true; await p.screenshot({ path: `${out}/${format}-battle.png` }); }
  await p.waitForTimeout(200);
}
console.log(`[bot e2e ${format}/${level}]`, await p.textContent('#result'), `after ${await p.$$eval('#battle-log .turn', (x) => x.length)} turns`);
await p.screenshot({ path: `${out}/${format}-result.png` });
if (errors.length) { console.log('Browser errors:', errors); process.exitCode = 1; }
await browser.close();
