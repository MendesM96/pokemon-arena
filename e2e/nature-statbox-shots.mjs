// Proof for the nature + mega statbox deltas (dev stack: server 2567 + Vite 5174):
// same creature (Garchomp) with None vs Adamant, desktop + Pixel 7 phone, cropped to
// the identity card; plus the Mega forme view where BOTH sources must be visible —
// the nature chip (Adamant, green/red) and the mega chip (vs the normal forme, pink).
// Then a MEGA-capable creature (Charizard, two stones) where the nature chip must
// appear on its own and the Mega chip must NOT move when the nature flips — and the
// CUSTOM preview case (Rattata + Underdog Charm): nature chip + CUSTOM chip, each
// isolating its own contribution. Saved to e2e/shots-editor/.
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

// Helpers for the chip-level assertions below: one statbox row's text (labelled HP /
// Attack / Defense / Sp. Atk / Sp. Def / Speed) and every Mega chip's text in row order.
const statRow = (page, label) => page.evaluate((l) => {
  const row = [...document.querySelectorAll('.statbox .stat')].find((r) => r.querySelector('span')?.textContent === l);
  return row?.textContent.replace(/\s+/g, ' ') ?? null;
}, label);
const megaChips = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.statbox .deltas .mega')].map((c) => c.textContent.trim()));
const natureChips = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.statbox .stat:not(.total) .deltas .ok, .statbox .stat:not(.total) .deltas .err')]
    .map((c) => c.textContent.trim()));

// ---- Charizard: the nature chip shows by itself and the Mega chip never moves ----
// Charizard 78/84/78/109/85/100 → normal Lv50 neutral atk 104 / def 98 / spa 129; Adamant
// = +10 atk / −13 spa on the NORMAL forme with NO Mega chip (the old bug rendered the
// nature's ±10% inside a "Mega" chip here). Mega X 130/111/130 → Lv50 neutral atk 150 /
// def 131 / spa 150 → Mega chips +46 atk, +33 def, +21 spa — nature-free, identical for
// every nature; the nature chip on the Mega base is +15 / −15 (Adamant) and flips to
// +15 spa / −15 atk (Modest).
const megaFlow = async (page) => {
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'charizard');
  await page.click('#pick-charizard');
  await page.waitForSelector('#nature-select');
  // Hold Charizardite X first: the editor previews the Mega X forme with no nature —
  // only the nature-free Mega chips may show.
  await page.click('#sec-chip-item');
  await page.fill('#item-search', 'charizardite');
  await page.waitForTimeout(200);
  await page.click('#item-charizardite-x');
  await page.waitForTimeout(300);
  const noneChips = await megaChips(page);
  check('mega+none: only the Mega chips (+46 atk, +33 def, +21 spa)', JSON.stringify(noneChips) === JSON.stringify(['Mega +46', 'Mega +33', 'Mega +21']), JSON.stringify(noneChips));
  check('mega+none: no nature chip', (await natureChips(page)).length === 0, JSON.stringify(await natureChips(page)));
  // Adamant on the Mega forme: the nature chip appears on its own.
  await page.selectOption('#nature-select', 'adamant');
  await page.waitForTimeout(300);
  const atkRow = await statRow(page, 'Attack');
  const spaRow = await statRow(page, 'Sp. Atk');
  check('mega+adamant: nature chip on Attack (Ada +15)', (atkRow ?? '').includes('Adamant +15'), atkRow);
  check('mega+adamant: nature chip on Sp. Atk (Ada −15)', (spaRow ?? '').includes('Adamant -15'), spaRow);
  const adamChips = await megaChips(page);
  check('mega+adamant: Mega chips UNCHANGED by the nature', JSON.stringify(adamChips) === JSON.stringify(noneChips), JSON.stringify({ noneChips, adamChips }));
  await page.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-chip-mega-adamant.png` });
  // Flip to Modest: the nature chip flips sides, the Mega chips stay put.
  await page.selectOption('#nature-select', 'modest');
  await page.waitForTimeout(300);
  const atkRow2 = await statRow(page, 'Attack');
  const spaRow2 = await statRow(page, 'Sp. Atk');
  check('mega+modest: nature chip flipped on Attack (Mod −15)', (atkRow2 ?? '').includes('Modest -15'), atkRow2);
  check('mega+modest: nature chip flipped on Sp. Atk (Mod +15)', (spaRow2 ?? '').includes('Modest +15'), spaRow2);
  const modestChips = await megaChips(page);
  check('mega+modest: Mega chips STILL unchanged', JSON.stringify(modestChips) === JSON.stringify(noneChips), JSON.stringify({ noneChips, modestChips }));
  await page.locator('.idcard').screenshot({ path: `${out}/nature-chip-mega-modest.png` });
};
await megaFlow(await register(`nbox_${stamp}_c`, { viewport: { width: 1280, height: 900 } }));

// Normal forme with a nature: the nature chip shows alone — the old bug masqueraded it
// as a "Mega" addition. Charizard normal + Adamant: atk 104→114 (+10), spa 129→116 (−13).
const normalFlow = async (page) => {
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'charizard');
  await page.click('#pick-charizard');
  await page.waitForSelector('#nature-select');
  await page.selectOption('#nature-select', 'adamant');
  await page.waitForTimeout(300);
  const atkRow = await statRow(page, 'Attack');
  const spaRow = await statRow(page, 'Sp. Atk');
  check('normal+adamant: nature chip on Attack (Ada +10)', (atkRow ?? '').includes('Adamant +10'), atkRow);
  check('normal+adamant: nature chip on Sp. Atk (Ada −13)', (spaRow ?? '').includes('Adamant -13'), spaRow);
  check('normal+adamant: no Mega chip leaks onto the normal forme', (await page.locator('.statbox .mega').count()) === 0, atkRow);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-chip-normal-adamant.png` });
};
await normalFlow(await register(`nbox_${stamp}_d`, { viewport: { width: 1280, height: 900 } }));

// ---- CUSTOM preview case (underdog item held, custom content toggle on, never a mega) ----
// Rattata 30/56/35/25/35/72 (BST 253, NFE → ×1.8) holding the Underdog Charm: the line
// final (Raticate) guides the targeting to Speed and Attack. Lv50 neutral atk 76 / spa 45 /
// spe 92; the boost lifts the base stats first (atk 100, spe 129 → both capped at 120):
// shown = nature + boost on top. Adamant: Attack row = "Adamant +7" (nature isolating its
// own ±10%) + "CUSTOM +37" (boost isolating its own share, 120−83 — the raw 132 hits the
// 120 cap, so the nature's share is absorbed by the cap); Speed row = "CUSTOM
// +28" (capped 120 − 92) with no nature chip; Sp. Atk row = "Adamant −5".
const customFlow = async (page) => {
  const customOn = await page.evaluate(() => localStorage.getItem('arena.custom')) !== '0';
  check('custom preview: custom-mechanics content is ON by default', customOn, '');
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'rattata');
  await page.click('#pick-rattata');
  await page.waitForSelector('#nature-select');
  await page.click('#sec-chip-item');
  await page.waitForSelector('#item-list');
  await page.click('#itemtab-custom');
  await page.waitForTimeout(200);
  await page.click('#item-underdog-charm');
  await page.waitForTimeout(300);
  // No nature: only the CUSTOM chips (boost alone): atk 120−76 = +44, spe 120−92 = +28.
  const atkRow0 = await statRow(page, 'Attack');
  const speRow0 = await statRow(page, 'Speed');
  check('custom+none: CUSTOM chip on Attack (×1.8, +44)', (atkRow0 ?? '').includes('CUSTOM +44') && (atkRow0 ?? '').includes('×1.8'), atkRow0);
  check('custom+none: CUSTOM chip on Speed (capped +28)', (speRow0 ?? '').includes('CUSTOM +28'), speRow0);
  check('custom+none: no nature chip', (await natureChips(page)).length === 0, JSON.stringify(await natureChips(page)));
  // Adamant: BOTH chips on the boosted stat, each isolating its own contribution.
  await page.selectOption('#nature-select', 'adamant');
  await page.waitForTimeout(300);
  const atkRow = await statRow(page, 'Attack');
  const speRow = await statRow(page, 'Speed');
  const spaRow = await statRow(page, 'Sp. Atk');
  check('custom+adamant: nature chip isolates the ±10% on Attack (Ada +7)', (atkRow ?? '').includes('Adamant +7'), atkRow);
  check('custom+adamant: CUSTOM chip isolates the boost on Attack (120−83 = +37, cap absorbs the nature)', (atkRow ?? '').includes('CUSTOM +37'), atkRow);
  check('custom+adamant: Speed keeps its CUSTOM chip, no nature chip (capped)', (speRow ?? '').includes('CUSTOM +28') && !(speRow ?? '').includes('Adamant'), speRow);
  check('custom+adamant: nature chip on Sp. Atk (Ada −5)', (spaRow ?? '').includes('Adamant -5'), spaRow);
  check('custom+adamant: no Mega chip in the custom preview', (await page.locator('.statbox .mega').count()) === 0, '');
  await page.evaluate(() => document.querySelector('.idcard').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  await page.locator('.idcard').screenshot({ path: `${out}/nature-chip-custom-adamant.png` });
};
await customFlow(await register(`nbox_${stamp}_e`, { viewport: { width: 1280, height: 900 } }));


if (errors.length) {
  console.log('Browser errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
await browser.close();
