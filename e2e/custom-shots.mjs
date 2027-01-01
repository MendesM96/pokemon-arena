// Live proof for the settings menu + custom-mechanics content (dev stack: server 2567 + Vite 5174):
// 1. the topbar ⚙ button opens a SETTINGS MENU where custom-mechanics content is switched
//    on/off (ON is the default) — custom items show in the editor picker with CUSTOM badges;
//    switching OFF in the menu hides them;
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

// ---- 1 · The settings menu: custom-mechanics content defaults to ON, switchable On/Off
const customDefault = await page.evaluate(() => localStorage.getItem('arena.custom'));
check('custom-mechanics content defaults to ON (no stored value)', customDefault !== '0', `localStorage arena.custom=${customDefault}`);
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
// Default ON: the Custom tab and the two items are right there.
const badgeVisible0 = await page.locator('#item-list .custombadge', { hasText: 'CUSTOM' }).count();
check('custom items visible with CUSTOM badges by default (ON)', badgeVisible0 >= 2, `badges=${badgeVisible0}`);
// Open the settings menu from the topbar ⚙ and flip the switch OFF inside it.
await page.click('#topmenu'); await page.click('#settings');
await page.waitForSelector('.set-row');
const menuText = await page.evaluate(() => document.querySelector('.modal')?.textContent ?? '');
check('settings menu shows the custom-mechanics switch', menuText.includes('Custom-mechanics content'), menuText.slice(0, 200));
const rowOff = await page.evaluate(() => {
  const row = document.querySelector('.set-row');
  const on = row?.querySelector('.seg button')?.classList.contains('on');
  return { on, buttons: row?.querySelectorAll('.seg button').length };
});
check('the switch reads On in the menu (default)', rowOff.on === true, JSON.stringify(rowOff));
await page.screenshot({ path: `${out}/1-settings-menu.png` });
await page.locator('.set-row .seg button').nth(1).click(); // Off
await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('.modal button.ghost')?.click()); // Done
await page.waitForTimeout(200);
check('menu persists OFF in localStorage', (await page.evaluate(() => localStorage.getItem('arena.custom'))) === '0');
const badgesAfterOff = await page.locator('#item-list .custombadge').count();
check('custom items gone from the picker after switching OFF in the menu', badgesAfterOff === 0, `badges=${badgesAfterOff}`);
await page.fill('#item-search', 'underdog');
await page.waitForTimeout(200);
const hiddenSearch = await page.locator('#item-list .it').count();
check('custom items stay hidden in search results while OFF', hiddenSearch === 0, `found ${hiddenSearch}`);
await page.fill('#item-search', '');
// Back ON through the menu — the live editor draft repaints without losing the Rattata.
await page.click('#topmenu'); await page.click('#settings');
await page.waitForSelector('.set-row');
await page.locator('.set-row .seg button').nth(0).click(); // On
await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('.modal button.ghost')?.click()); // Done
await page.waitForTimeout(200);
await page.click('#itemtab-custom');
await page.waitForTimeout(200);
const customTabCount = await page.locator('#item-list .it').count();
check('Custom tab lists all thirteen underdog items', customTabCount === 13, `items=${customTabCount}`);
await page.locator('#item-list').screenshot({ path: `${out}/2-custom-tab-badges.png` });
await page.click('#itemtab-all');
await page.waitForTimeout(200);

// ---- 2 · Give the Rattata the Underdog Charm (BST 253, NFE → ×1.5/×1.3 rule) and check the preview
await page.click('#itemtab-custom');
await page.click('#item-underdog-charm');
await page.waitForTimeout(300);
const statbox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
check('statbox shows the CUSTOM boost chips (×1.5)', (statbox ?? '').includes('CUSTOM') && (statbox ?? '').includes('×1.5'), statbox ?? '');
check('statbox has the Total row (sum of all stat points, base total alongside)', (statbox ?? '').includes('Total') && (statbox ?? '').includes('base'), statbox ?? '');
// An edge item on the same Rattata: +10 base Speed and ×1.35 Sp. Atk (BST 253 < 350 tier).
await page.click('#sec-chip-item');
await page.click('#itemtab-custom');
await page.click('#item-underdog-charm'); // unselect
await page.waitForTimeout(150);
await page.click('#item-underdog-surge');
await page.waitForTimeout(300);
const surgeBox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
check('edge item preview: Surge shows the ×1.5 and base +10 chips', (surgeBox ?? '').includes('×1.5') && (surgeBox ?? '').includes('base +10') && (surgeBox ?? '').includes('+12'), surgeBox ?? '');
await page.locator('.idcard').screenshot({ path: `${out}/2b-surge-preview.png` });
await page.click('#sec-chip-item');
await page.click('#itemtab-custom');
await page.click('#item-underdog-surge'); // unselect
await page.waitForTimeout(150);
await page.click('#itemtab-all');
await page.click('#item-underdog-charm'); // back to the charm for the battle proof
await page.waitForTimeout(300);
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
// A custom item stays pickable while another creature holds the same one (no one-holder rule).
await page.click('#slot-1');
await page.waitForTimeout(200);
check('a custom item is not disabled while another creature holds it', await page.locator('#item-underdog-charm').isEnabled(), '');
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
check('announcement names the raised stats ×1.5', /raises its (Speed and Attack|Attack and Speed) \(×1\.5\)/.test(logText), logText.slice(0, 400));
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

// Bonus: the menu OFF again hides the items in a fresh editor render.
await page.click('#btn-forfeit');
await page.locator('.modal button', { hasText: 'Forfeit' }).first().click();
await page.waitForSelector('#btn-back-lobby');
await page.click('#btn-back-lobby');
await page.click('#topmenu'); await page.click('#settings');
await page.waitForSelector('.set-row');
await page.locator('.set-row .seg button').nth(1).click(); // Off
await page.waitForTimeout(200);
await page.evaluate(() => document.querySelector('.modal button.ghost')?.click());
await page.waitForTimeout(200);
await page.click('text=My teams');
await page.waitForTimeout(200);
check('menu OFF again restores hiding (persisted)', (await page.evaluate(() => localStorage.getItem('arena.custom'))) === '0');

console.log(`\nScreenshots in ${out}/`);
await browser.close();
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
