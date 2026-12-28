// Proof for the nature + mega statbox deltas (dev stack: server 2567 + Vite 5174):
// same creature (Garchomp) with None vs Adamant, desktop + Pixel 7 phone, cropped to
// the identity card; plus the Mega forme view where BOTH sources must be visible —
// the nature chip (Adamant, green/red) and the mega chip (vs the normal forme, pink).
// Saved to e2e/shots-editor/. Usage: node e2e/nature-statbox-shots.mjs [baseUrl] [outDir]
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

const statboxText = (page) => page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) process.exitCode = 1;
};

// Garchomp: normal Lv50 neutral atk 150 / spa 100; Mega Garchomp atk 190 / spa 140 neutral.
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
  const none = await statboxText(page);
  // Adamant (after)
  await page.selectOption('#nature-select', 'adamant');
  await page.waitForTimeout(300);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-statbox-${tag}-adamant.png` });
  const adam = await statboxText(page);
  check(`${tag}: statbox reacted to the nature`, none !== adam && (adam ?? '').includes('+15') && (adam ?? '').includes('-10'), JSON.stringify({ none, adam }));
  // Mega forme view: open the item section (phone accordion), hold the stone, switch
  // to the mega tab — both delta sources shown.
  await page.click('#sec-chip-item');
  await page.waitForTimeout(300);
  await page.click('#item-garchompite');
  await page.waitForTimeout(300);
  await page.click('#forme-garchomp-mega');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-statbox-${tag}-mega-adamant.png` });
  const mega = await statboxText(page);
  // Mega chips vs the NORMAL forme: atk 190−150=+40, spa 140−100=+40 (never HP).
  // Nature chips vs the mega neutral: atk 209−190=+19, spa 126−140=−14.
  check(`${tag}: mega view shows the mega delta vs the normal forme`, (mega ?? '').includes('Mega +40'), mega);
  check(`${tag}: mega view shows the nature delta on top of it`, (mega ?? '').includes('Adamant +19') && (mega ?? '').includes('Adamant -14'), mega);
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  check(`${tag}: no horizontal overflow`, sw <= cw, `${sw}/${cw}`);
}

await shoot(await register(`nbox_${stamp}_a`, { viewport: { width: 1280, height: 900 } }), 'desktop');
await shoot(await register(`nbox_${stamp}_b`, { ...devices['Pixel 7'] }), 'phone');

if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
