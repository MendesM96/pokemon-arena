// Before/after proof for the nature statbox fix (dev stack: server 2567 + Vite 5174):
// same creature (Garchomp) with None vs Adamant, desktop + Pixel 7 phone, cropped to
// the identity card (sprite + nature select + statbox). Saved to e2e/shots-editor/.
// Usage: node e2e/nature-statbox-shots.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-editor';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];

const browser = await chromium.launch();

async function register(name, options) {
  const p = await (await browser.newContext(options)).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  return p;
}

// Garchomp: base Atk 130 / SpA 80 → Adamant must move the statbox, not just the text line.
async function shoot(page, tag) {
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'garchomp');
  await page.click('#pick-garchomp');
  await page.waitForSelector('#nature-select');
  // None (before)
  await page.selectOption('#nature-select', '');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-statbox-${tag}-none.png` });
  const none = await page.evaluate(() => document.querySelector('.statbox')?.textContent);
  // Adamant (after)
  await page.selectOption('#nature-select', 'adamant');
  await page.waitForTimeout(300);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-statbox-${tag}-adamant.png` });
  const adam = await page.evaluate(() => document.querySelector('.statbox')?.textContent);
  const moved = none !== adam && (adam ?? '').includes('+15') && (adam ?? '').includes('-10');
  // Garchomp Lv50: atk 150 → adamant 165 (+15), spa 100 → adamant 90 (−10).
  console.log(`${moved ? 'PASS' : 'FAIL'} ${tag}: statbox reacted to the nature`, moved ? '' : JSON.stringify({ none, adam }));
  if (!moved) process.exitCode = 1;
}

await shoot(await register(`nbox_${stamp}_a`, { viewport: { width: 1280, height: 900 } }), 'desktop');
await shoot(await register(`nbox_${stamp}_b`, { ...devices['Pixel 7'] }), 'phone');
// Phone overflow check: delta chips must not push the page wide at Pixel 7 width.
const phone = await register(`nbox_${stamp}_c`, { ...devices['Pixel 7'] });
await phone.click('text=My teams');
await phone.click('#btn-new-team');
await phone.waitForSelector('#species-search');
await phone.fill('#species-search', 'garchomp');
await phone.tap('#pick-garchomp');
await phone.waitForSelector('#nature-select');
await phone.selectOption('#nature-select', 'adamant');
await phone.waitForTimeout(300);
const [sw, cw] = await phone.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
console.log(`${sw <= cw ? 'PASS' : 'FAIL'} phone: no horizontal overflow with delta chips (${sw}/${cw})`);
if (sw > cw) process.exitCode = 1;

if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
