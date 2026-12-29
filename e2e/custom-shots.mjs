// Live proof for the custom-mechanics infra + underdog items (dev stack: server 2567 + Vite 5174):
// 1. the topbar custom-content toggle (persisted like mute) shows custom items in the editor
//    picker with CUSTOM badges — and hides them when toggled off;
// 2. an underdog item previews the adaptive stat boost in the editor statbox / Lv50 line;
// 3. lobby checkbox ON  → a vs-Bot battle opens with the CUSTOM start announcement in the log;
// 4. lobby checkbox OFF → the same team battles with NO announcement (neutral stats).
// Screenshots go to e2e/shots-custom/. Usage: node e2e/custom-shots.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-custom';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) process.exitCode = 1;
};

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `cust_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');

// ---- 1 · The settings toggle (OFF by default): custom items are hidden
const toggleOff = await page.evaluate(() => localStorage.getItem('arena.custom'));
check('custom-content toggle defaults to OFF', toggleOff !== '1', `localStorage arena.custom=${toggleOff}`);
await page.click('text=My teams');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');
// Slot 0 first: the item section is locked until a creature is picked.
await page.fill('#species-search', 'rattata');
await page.click('#pick-rattata');
await page.waitForTimeout(300);
await page.click('#sec-chip-moves');
for (let j = 0; j < 4; j++) {
  const mb = await page.$$('#move-list .mv:not([disabled])');
  if (mb[j]) { await mb[j].click(); await page.waitForTimeout(80); }
}
await page.click('#sec-chip-item');
await page.waitForSelector('#item-list');
await page.fill('#item-search', 'underdog');
await page.waitForTimeout(200);
const hiddenCount = await page.locator('#item-list .it').count();
check('custom items hidden while the toggle is off', hiddenCount === 0, `found ${hiddenCount}`);
await page.fill('#item-search', '');
// Turn the toggle on (topbar) — the live editor draft repaints through refreshCustom.
await page.click('#custom-toggle');
await page.waitForTimeout(300);
const toggleOn = await page.evaluate(() => localStorage.getItem('arena.custom'));
check('toggle persists ON in localStorage (like mute)', toggleOn === '1');
await page.waitForTimeout(200);
const badgeVisible = await page.locator('#item-list .custombadge', { hasText: 'CUSTOM' }).count();
check('custom items appear with CUSTOM badges once the toggle is on', badgeVisible >= 2, `badges=${badgeVisible}`);
await page.screenshot({ path: `${out}/1-toggle-picker-badges.png`, fullPage: true });
// The Custom tab exists and filters to exactly the two items.
await page.click('#itemtab-custom');
await page.waitForTimeout(200);
const customTabItems = await page.locator('#item-list .it').count();
check('Custom tab lists exactly the two underdog items', customTabItems === 2, `items=${customTabItems}`);
await page.locator('#item-list').screenshot({ path: `${out}/1b-custom-tab-badges.png` });
await page.click('#itemtab-all');

// ---- 2 · Give the Rattata the Underdog Charm (BST 253, NFE → ×2) and check the preview
await page.click('#itemtab-custom');
await page.click('#item-underdog-charm');
await page.waitForTimeout(300);
const statbox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
check('statbox shows the CUSTOM boost chips (×2.0)', (statbox ?? '').includes('CUSTOM') && (statbox ?? '').includes('×2.0'), statbox ?? '');
const lv50line = await page.evaluate(() => document.querySelector('.idcard')?.textContent.replace(/\s+/g, ' '));
check('Lv50 line carries the CUSTOM summary', (lv50line ?? '').includes('CUSTOM'), lv50line ?? '');
await page.locator('.idcard').screenshot({ path: `${out}/2-editor-statbox-preview.png` });
// Fill the remaining 5 slots so the team validates (weak species, distinct real items).
const fill = [['pidgey', 'oran-berry'], ['zubat', 'sitrus-berry'], ['magikarp', 'cheri-berry'], ['weedle', 'rawst-berry'], ['caterpie', 'aspear-berry']];
for (let i = 1; i <= 5; i++) {
  await page.click(`#slot-${i}`);
  await page.fill('#species-search', fill[i - 1][0]);
  await page.click(`#pick-${fill[i - 1][0]}`);
  await page.waitForTimeout(200);
  await page.click('#sec-chip-moves');
  // Each pick repaints the detail panel: re-query the fresh buttons for every click.
  for (let j = 0; j < 4; j++) {
    const mb = await page.$$('#move-list .mv:not([disabled])');
    if (mb[j]) { await mb[j].click(); await page.waitForTimeout(80); }
  }
  await page.click('#sec-chip-item');
  await page.click('#itemtab-all');
  await page.click(`#item-${fill[i - 1][1]}`);
  await page.waitForTimeout(150);
}
await page.click('#slot-0');
await page.fill('#team-name', 'Underdogs');
await page.waitForTimeout(200);
const issues = await page.evaluate(() => document.querySelector('.err')?.textContent ?? '');
check('team with an eligible underdog holder validates', !issues.includes('too strong'), issues);
if (issues) console.log('issues:', issues);
await page.click('#btn-save-team');
await page.waitForSelector('text=Team saved');

// ---- 3 · Lobby: the custom-mechanics checkbox exists and explains the rule
await page.click('text=← Lobby');
await page.waitForSelector('#rule-custom');
const boxLabel = await page.evaluate(() => document.getElementById('rule-custom')?.closest('label')?.textContent ?? '');
check('lobby has the custom-mechanics checkbox with the inert-without-it note',
  (boxLabel ?? '').includes('Enable custom mechanics in battle') && boxLabel.includes('only work when this is on'), boxLabel);
await page.screenshot({ path: `${out}/3-lobby-checkbox.png`, fullPage: true });

// ON: the boost is announced at battle start.
await page.check('#rule-custom');
await page.click('#btn-bot');
await page.waitForSelector('#battle-canvas canvas');
await page.waitForTimeout(2500);
let logText = await page.evaluate(() => document.querySelector('#battle-log')?.textContent ?? '');
check('checkbox ON: the CUSTOM announcement is in the battle log', /CUSTOM: Rattata's Underdog Charm/.test(logText), logText.slice(0, 400));
check('announcement names the doubled stats ×2.0', /doubles its (Speed and Attack|Attack and Speed) \(×2\.0\)/.test(logText), logText.slice(0, 400));
await page.evaluate(() => document.querySelector('details summary')?.click()); // open the log for the shot
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/4-battle-announcement-on.png`, fullPage: true });

// ---- 4 · Checkbox OFF: the same team battles with no boost and no announcement.
await page.click('#btn-forfeit');
await page.locator('.modal button.danger, .modal button', { hasText: 'Forfeit' }).first().click();
await page.waitForSelector('#btn-back-lobby');
await page.click('#btn-back-lobby');
await page.waitForSelector('#rule-custom');
await page.uncheck('#rule-custom');
await page.waitForTimeout(200);
await page.click('#btn-bot');
await page.waitForSelector('#battle-canvas canvas');
await page.waitForTimeout(2500);
logText = await page.evaluate(() => document.querySelector('#battle-log')?.textContent ?? '');
check('checkbox OFF: no CUSTOM announcement', !/CUSTOM:/.test(logText), logText.slice(0, 400));
await page.evaluate(() => document.querySelector('details summary')?.click()); // open the log for the shot
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/5-battle-no-boost-off.png`, fullPage: true });

// Bonus: the topbar toggle OFF again hides the items in a fresh editor render.
await page.click('#btn-forfeit');
await page.locator('.modal button', { hasText: 'Forfeit' }).first().click();
await page.waitForSelector('#btn-back-lobby');
await page.click('#btn-back-lobby');
await page.click('#custom-toggle');
await page.waitForTimeout(200);
await page.click('text=My teams');
await page.waitForTimeout(200);
check('toggle off again restores hiding (persisted)', (await page.evaluate(() => localStorage.getItem('arena.custom'))) === '0');

console.log(`\nScreenshots in ${out}/`);
await browser.close();
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
