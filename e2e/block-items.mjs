// Proof for species-ineligible item blocking in the team editor (feat/block-ineligible-items):
// with the custom-content toggle ON (the default) and a STRONG species selected, the
// underdog item cards are disabled in place (still visible, CUSTOM badge, rejection
// tooltip) and a click cannot equip them; with an ELIGIBLE species the same card is
// enabled and choosing it works; changing the eligible creature's species to a strong
// one auto-clears the held charm with a toast. Screenshots land in e2e/shots-editor/.
// Usage (dev stack: server 2567 + Vite 5174): node e2e/block-items.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-editor';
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
await page.fill('#login-user', `blk_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');

await page.click('text=My teams');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');
// A STRONG holder: Slaking (BST 670, way over the 450 underdog limit).
await page.fill('#species-search', 'slaking');
await page.click('#pick-slaking');
await page.waitForTimeout(300);
const closed = await page.evaluate(() => !document.getElementById('sec-item-body'));
if (closed) await page.click('#sec-item .sec-head');
await page.waitForSelector('#item-list');
await page.click('#itemtab-custom');
await page.waitForTimeout(200);

// ---- 1 · Ineligible species: the underdog cards are disabled in place, not hidden
const charm = page.locator('#item-underdog-charm');
const ward = page.locator('#item-underdog-ward');
const charmDisabled = await charm.getAttribute('disabled');
const charmCount = await charm.count();
check('ineligible species: Underdog Charm card still rendered (not hidden)', charmCount === 1, `count=${charmCount}`);
check('ineligible species: Underdog Charm disabled', charmDisabled !== null, `disabled=${charmDisabled}`);
check('ineligible species: Underdog Ward disabled too', (await ward.getAttribute('disabled')) !== null);
const badge = await charm.locator('.custombadge', { hasText: 'CUSTOM' }).count();
check('disabled card keeps its CUSTOM badge', badge === 1, `badges=${badge}`);
const reason = (await charm.getAttribute('title')) ?? '';
check('disabled card tooltip carries the underdogRejection reason',
  reason.includes('too strong') && reason.includes('base stat total'), reason);
const style = await charm.evaluate((el) => {
  const s = getComputedStyle(el);
  return { opacity: s.opacity, cursor: s.cursor };
});
check('disabled card is grayed with cursor-not-allowed',
  Number(style.opacity) < 1 && style.cursor === 'not-allowed', JSON.stringify(style));
await page.locator('#item-list').screenshot({ path: `${out}/block-items-disabled.png` });

// ---- 2 · Clicking it is impossible: dispatch a click anyway, the held item must not change
await charm.dispatchEvent('click');
await page.waitForTimeout(300);
const status1 = await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '');
const held1 = await page.evaluate(() => document.querySelector('#slot-0 .held')?.textContent ?? '');
check('dispatched click does not equip the charm (status stays "none")', status1 === 'none', `status=${status1}`);
check('slot chip still shows no item', (held1 ?? '').includes('no item'), held1);

// ---- 3 · Eligible species: the same card is enabled and choosing it works
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'rattata');
await page.click('#pick-rattata');
await page.waitForTimeout(300);
await page.click('#itemtab-custom');
await page.waitForTimeout(200);
const charm2 = page.locator('#item-underdog-charm');
check('eligible species: Underdog Charm enabled', (await charm2.getAttribute('disabled')) === null);
await charm2.click();
await page.waitForTimeout(300);
const status2 = await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '');
check('eligible species: choosing the charm works', status2 === 'Underdog Charm', `status=${status2}`);
const statbox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' ') ?? '');
check('eligible holder gets the CUSTOM boost preview', statbox.includes('CUSTOM') && statbox.includes('×1.5'), statbox.slice(0, 160));
await page.locator('#item-list').screenshot({ path: `${out}/block-items-eligible.png` });

// ---- 4 · Species change over a held charm: the ineligible item auto-clears with a toast
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'slaking');
await page.click('#pick-slaking');
await page.waitForTimeout(400);
const toastText = await page.evaluate(() => document.querySelector('#toasts .toast')?.textContent ?? '');
check('auto-clear toast fires with the removal reason',
  toastText.includes('Underdog Charm removed') && toastText.includes('too strong'), toastText);
const status3 = await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '');
check('held charm auto-cleared on the species change', status3 === 'none', `status=${status3}`);
const held2 = await page.evaluate(() => document.querySelector('#slot-0 .held')?.textContent ?? '');
check('slot chip shows no item after the auto-clear', (held2 ?? '').includes('no item'), held2);
check('the card is disabled again for the strong species', (await page.locator('#item-underdog-charm').getAttribute('disabled')) !== null);
await page.locator('#slot-0').screenshot({ path: `${out}/block-items-cleared.png` });
await page.screenshot({ path: `${out}/block-items-editor-after-clear.png`, fullPage: false });

// ---- 5 · Same auto-clear when the custom toggle turns ON mid-edit: with the toggle OFF the
// held charm is inert and legal (it stays, even after a species change — the clear is gated
// on the toggle), then turning ON over the live draft must clear the now-ineligible item.
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'rattata');
await page.click('#pick-rattata');
await page.waitForTimeout(300);
await page.click('#itemtab-custom');
await page.click('#item-underdog-charm');
await page.waitForTimeout(300);
check('setup: Rattata holds the charm again', (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'Underdog Charm');
await page.click('#topmenu'); await page.click('#settings');
await page.waitForSelector('.set-row');
await page.locator('.set-row .seg button').nth(1).click(); // Off
await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('.modal button.ghost')?.click()); // Done
await page.waitForTimeout(300);
check('toggle OFF: the held charm stays (inert and legal while off)',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'Underdog Charm');
// While OFF, move the charm onto a strong holder: legal (inert), so nothing clears yet.
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'slaking');
await page.click('#pick-slaking');
await page.waitForTimeout(400);
check('toggle OFF: species change to a strong holder keeps the item (no clear while off)',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'Underdog Charm');
await page.click('#topmenu'); await page.click('#settings');
await page.waitForSelector('.set-row');
await page.evaluate(() => document.querySelectorAll('#toasts .toast').forEach((t) => t.remove())); // drop older toasts
await page.locator('.set-row .seg button').nth(0).click(); // On
await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('.modal button.ghost')?.click()); // Done
await page.waitForTimeout(400);
const toast2 = await page.evaluate(() => document.querySelector('#toasts .toast:last-child')?.textContent ?? '');
check('toggle ON mid-edit: auto-clear toast fires with the reason',
  toast2.includes('Underdog Charm removed') && toast2.includes('too strong'), toast2);
check('toggle ON mid-edit: the held charm is cleared',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'none');

// ---- 6 · Mega stones: a species can hold only the stones that transform IT. Mewtwo has
// two Mega stones (both enabled); a foreign stone is disabled in place and a click cannot
// equip it; changing species over a held own-stone clears it with a toast.
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'mewtwo');
await page.click('#pick-mewtwo');
await page.waitForTimeout(300);
await page.click('#itemtab-mega');
await page.waitForTimeout(200);
const megaTab = await page.locator('#item-list button[id^="item-"]').count();
const enabledStones = await page.locator('#item-list button[id^="item-"]:not([disabled])').count();
check('Mega tab lists every stone, only Mewtwo\'s two are enabled', megaTab >= 90 && enabledStones === 2, `stones=${megaTab} enabled=${enabledStones}`);
const own = page.locator('#item-mewtwonite-y');
check('own stone (Mewtwonite Y) enabled for Mewtwo', (await own.getAttribute('disabled')) === null);
const foreign = page.locator('#item-blastoisinite');
const foreignReason = (await foreign.getAttribute('title')) ?? '';
check('foreign stone disabled with the transform reason',
  (await foreign.getAttribute('disabled')) !== null
  && foreignReason.includes('Only Blastoise can transform with Blastoisinite') && foreignReason.includes('Mewtwo'), foreignReason);
await foreign.dispatchEvent('click');
await page.waitForTimeout(300);
check('dispatched click on the foreign stone does not equip it',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'none');
await page.locator('#item-list').screenshot({ path: `${out}/block-items-mega-foreign.png` });
await own.click();
await page.waitForTimeout(300);
check('own stone equips and the forme hint appears',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) !== 'none'
  && (await page.evaluate(() => document.querySelector('.idcard')?.textContent ?? '')).includes('Mega Evolve'),
  'status/idcard');
// Species change over the held own-stone: it no longer transforms the new species → auto-clear.
await page.click('button:has-text("Change creature")');
await page.waitForSelector('#species-grid');
await page.fill('#species-search', 'rattata');
await page.click('#pick-rattata');
await page.waitForTimeout(400);
const toast3 = await page.evaluate(() => document.querySelector('#toasts .toast:last-child')?.textContent ?? '');
check('species change over a held stone auto-clears it with the reason',
  /mewtwonite-y removed/i.test(toast3) && toast3.includes('Only Mewtwo can transform'), toast3);
check('held stone cleared after the species change',
  (await page.evaluate(() => document.querySelector('#sec-item .status')?.textContent ?? '')) === 'none');
check('the foreign stone is disabled for the new species too',
  (await page.locator('#item-mewtwonite-y').getAttribute('disabled')) !== null);

console.log(`\nScreenshots in ${out}/`);
await browser.close();
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
