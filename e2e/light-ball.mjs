// Live proof for Light Ball — the first canon species-locked item (dev stack: server 2568
// memory store + Vite 5175; the shared 5174/2567 stack belongs to other checkouts):
// 1. Pikachu + Light Ball selectable; statbox Attack and Sp. Atk rows show the doubled Lv50
//    values (150 / 140 neutral) with the neutral "LB +x" chips; the Lv50 line names the item;
// 2. switching the species to Raichu auto-clears the held item with the canon toast, and the
//    picker disables the Light Ball card with the canon tooltip (same for Garchomp);
// 3. a vs-Bot battle with the Light Ball Pikachu: the built creature's Attack (150) and
//    Sp. Atk (140) are doubled in the battle state delivered over the wire.
// Screenshots go to e2e/shots-light-ball/. Usage: node e2e/light-ball.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5175';
const out = process.argv[3] ?? 'e2e/shots-light-ball';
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

// Collect every WebSocket text frame so the battle state can be inspected offline.
const wsFrames = [];
page.on('websocket', (ws) => {
  ws.on('framereceived', (f) => {
    const p = wsFrames;
    if (typeof f.payload === 'string') p.push(f.payload);
    else try { p.push(Buffer.from(f.payload).toString('utf8')); } catch { /* binary */ }
  });
});

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `lb_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online').catch(async () => {
  // Re-run against an existing user: log in instead.
  await page.click('#btn-login');
  await page.waitForSelector('text=Players online');
});

await page.click('text=My teams');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');
await page.fill('#species-search', 'pikachu');
await page.click('#pick-pikachu');
await page.waitForTimeout(300);
await page.click('#sec-chip-moves');
for (let j = 0; j < 4; j++) {
  const mb = await page.$$('#move-list .mv:not([disabled])');
  if (mb[j]) { await mb[j].click(); await page.waitForTimeout(80); }
}
await page.click('#sec-chip-item');
await page.waitForSelector('#item-list');

// ---- 1 · The card is enabled for Pikachu and selecting it doubles the statbox rows
await page.fill('#item-search', 'light');
await page.waitForTimeout(200);
const card = page.locator('#item-light-ball');
check('Light Ball card exists and is ENABLED for Pikachu', (await card.count()) === 1 && (await card.isEnabled()),
  `count=${await card.count()}`);
const cardTitle = await card.getAttribute('title');
check('card title is the item description (not a rejection)', (cardTitle ?? '').includes('doubled'), cardTitle ?? '');
await card.click();
await page.waitForTimeout(400);
const statbox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
check('statbox Attack row shows the doubled 150 with the LB chip', (statbox ?? '').includes('150') && (statbox ?? '').includes('LB +75'), statbox ?? '');
check('statbox Sp. Atk row shows the doubled 140 with the LB chip', (statbox ?? '').includes('140') && (statbox ?? '').includes('LB +70'), statbox ?? '');
check('HP and other stats untouched (110 HP / 60 Def / 110 Spe)', (statbox ?? '').includes('110') && (statbox ?? '').includes('60'), statbox ?? '');
const idText = await page.evaluate(() => document.querySelector('.idcard')?.textContent.replace(/\s+/g, ' '));
check('Lv50 line names the item rule (canon, every battle)', /Light Ball doubles its Attack and Sp\. Atk/.test(idText ?? ''), idText ?? '');
check('no CUSTOM chip in the Light Ball preview (canon content, not the custom layer)',
  !(statbox ?? '').includes('CUSTOM'), statbox ?? '');
await page.locator('.idcard').screenshot({ path: `${out}/1-pikachu-lightball-statbox.png` });

// ---- 2 · Switch the species: Raichu CANNOT hold it — auto-clear + canon toast + disabled card
await page.click('text=Change creature');
await page.waitForTimeout(200);
await page.fill('#species-search', 'raichu');
await page.waitForTimeout(150);
await page.click('#pick-raichu');
await page.waitForTimeout(500);
const toast = await page.evaluate(() => document.getElementById('toasts')?.textContent ?? '');
check('held Light Ball auto-cleared with the canon toast',
  toast.includes('Only Pikachu can hold Light Ball') && toast.includes('Raichu'), toast);
const raichuCard = page.locator('#item-light-ball');
check('Light Ball card is DISABLED for Raichu (evolution does not inherit the lock)', !(await raichuCard.isEnabled()),
  `enabled=${await raichuCard.isEnabled()}`);
check('disabled card carries the canon tooltip', (await raichuCard.getAttribute('title'))?.includes('Only Pikachu can hold Light Ball') === true,
  (await raichuCard.getAttribute('title')) ?? '');
const raichuBox = await page.evaluate(() => document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' '));
check('Raichu statbox has no LB chips', !(raichuBox ?? '').includes('LB +'), raichuBox ?? '');
await page.screenshot({ path: `${out}/2-raichu-autoclear-toast.png`, fullPage: true });

// Same lock for an unrelated strong species.
await page.click('text=Change creature');
await page.waitForTimeout(200);
await page.fill('#species-search', 'garchomp');
await page.waitForTimeout(150);
await page.click('#pick-garchomp');
await page.waitForTimeout(400);
check('Light Ball card is DISABLED for Garchomp too', !(await page.locator('#item-light-ball').isEnabled()), '');
await page.locator('#item-light-ball').dispatchEvent('mouseenter');
await page.waitForTimeout(100);
await page.screenshot({ path: `${out}/3-garchomp-card-disabled.png`, fullPage: true });

// ---- 3 · Back to Pikachu (Change creature empties the slot), re-pick moves + item, finish the team
await page.click('text=Change creature');
await page.waitForTimeout(200);
await page.fill('#species-search', 'pikachu');
await page.waitForTimeout(150);
await page.click('#pick-pikachu');
await page.waitForTimeout(400);
await page.click('#sec-chip-moves');
await page.waitForSelector('#move-list');
/** Picks the first four learnable moves, re-querying after each repaint; verifies the count. */
const pickMoves = async () => {
  for (let j = 0; j < 4; j++) {
    const mb = await page.$$('#move-list .mv:not([disabled]):not(.on)');
    if (mb[j]) { await mb[j].click(); await page.waitForTimeout(150); }
  }
  return (await page.locator('#move-list .mv.on').count());
};
let picked = await pickMoves();
if (picked < 4) { // repaint race safety: re-open the section and try once more
  await page.click('#sec-chip-moves').catch(() => {});
  await page.waitForTimeout(300);
  picked = await pickMoves();
}
check('re-picked Pikachu has 4 moves', picked === 4, `picked=${picked}`);
await page.click('#sec-chip-item');
await page.waitForSelector('#item-list');
await page.fill('#item-search', 'light');
await page.waitForTimeout(150);
await page.click('#item-light-ball'); // enabled again for Pikachu
await page.waitForTimeout(300);
await page.fill('#item-search', '');
const fill = [['pidgey', 'oran-berry'], ['zubat', 'sitrus-berry'], ['magikarp', 'cheri-berry'], ['weedle', 'rawst-berry'], ['caterpie', 'aspear-berry']];
for (let i = 1; i <= 5; i++) {
  await page.click(`#slot-${i}`);
  await page.fill('#species-search', fill[i - 1][0]);
  await page.click(`#pick-${fill[i - 1][0]}`);
  await page.waitForTimeout(200);
  await page.click('#sec-chip-moves');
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
await page.fill('#team-name', 'Light Ball');
await page.waitForTimeout(200);
const issues = await page.evaluate(() => document.querySelector('.err')?.textContent ?? '');
check('team with Pikachu @ Light Ball validates (custom checkbox not needed)', !(issues ?? '').length, issues ?? '');
await page.click('#btn-save-team');
await page.waitForSelector('text=Team saved');

await page.click('text=← Lobby');
await page.waitForSelector('#btn-bot');
// Canon item: works with the custom-mechanics checkbox OFF (default battles too).
const ruleCustom = await page.$('#rule-custom');
if (ruleCustom) { await page.uncheck('#rule-custom').catch(() => {}); }
await page.click('#btn-bot');
await page.waitForSelector('#battle-canvas canvas');
await page.waitForTimeout(3000);

const allFrames = wsFrames.join('\n');
check('battle state over the wire: Pikachu Attack is doubled (atk:150)', allFrames.includes('"atk":150'), 'no atk:150 in any frame');
check('battle state over the wire: Sp. Atk is doubled (spa:140)', allFrames.includes('"spa":140'), 'no spa:140 in any frame');
check('battle state over the wire: HP untouched (hp:110)', allFrames.includes('"hp":110'), 'no hp:110 in any frame');
check('battle state over the wire: Def/SpD untouched (def:60, spd:70)', allFrames.includes('"def":60') && allFrames.includes('"spd":70'), '');
const foeAtk150 = /rattata[^\n]*"atk":150/.test(allFrames) || /"species":"rattata"[^}]*"atk":150/.test(allFrames);
check('non-Pikachu creatures are not doubled (no rattata with atk:150)', !foeAtk150, 'rattata appears with atk:150');
await page.screenshot({ path: `${out}/4-battle-light-ball-pikachu.png`, fullPage: true });

// Forfeit back out cleanly.
await page.click('#btn-forfeit').catch(() => {});
await page.locator('.modal button', { hasText: 'Forfeit' }).first().click().catch(() => {});
await page.waitForTimeout(500);

if (errors.length) { console.log('pageerrors:', errors.join(' | ')); process.exitCode = 1; }
await browser.close();
