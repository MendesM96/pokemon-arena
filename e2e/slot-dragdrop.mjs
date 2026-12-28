// Headline acceptance for slot drag & drop in the team editor.
// A. Mouse drag slot 1 onto slot 3 → the two creatures swap (strip order changes).
// B. Drag a creature onto an EMPTY slot → it moves (source empties, nothing lost).
// C. Drag outside any slot → cancel, order unchanged, no stray drag classes.
// D. Touch-mode (Pixel 7): the same gesture via touch pointer events swaps two slots.
// E. Save the team, reopen it → the dragged order persisted.
// Usage: node e2e/slot-dragdrop.mjs [baseUrl]   (dev server + Vite running)
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const stamp = Date.now().toString(36).slice(-6);
const user = `drag_${stamp}`;
const SHOTS = 'e2e/shots-editor';
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};
const errors = [];

const browser = await chromium.launch();

// ---- shared helpers ----
async function enter(page, mode) {
  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', user);
  await page.fill('#login-pass', 'password123');
  await page.click(mode === 'register' ? '#btn-register' : '#btn-login');
  await page.waitForSelector('text=Players online');
  await page.click('button:has-text("My teams")');
}
/** Creature names in strip order ('' for empty slots). */
const stripOrder = (page) => page.evaluate(() =>
  [...document.querySelectorAll('.slot')].map((s) => s.querySelector('.name')?.textContent ?? ''));
const swapped = (arr, a, b) => { const c = [...arr]; [c[a], c[b]] = [c[b], c[a]]; return c; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function mouseDrag(page, from, to, shot) {
  const a = await page.locator(`#slot-${from}`).boundingBox();
  const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.waitForTimeout(400); // long-press pickup (250ms hold)
  let bx, by;
  if (typeof to === 'number') {
    const b = await page.locator(`#slot-${to}`).boundingBox();
    bx = b.x + b.width / 2; by = b.y + b.height / 2;
  } else { [bx, by] = to; }
  for (let k = 1; k <= 8; k++) {
    await page.mouse.move(ax + (bx - ax) * k / 8, ay + (by - ay) * k / 8);
    await page.waitForTimeout(30);
  }
  if (shot) await page.screenshot({ path: `${SHOTS}/${shot}` });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
/** Real touch drag via CDP (Playwright's touchscreen only taps): hold 400ms, then move, then release. */
async function touchDrag(page, from, to, shot) {
  const cdp = await page.context().newCDPSession(page);
  const a = await page.locator(`#slot-${from}`).boundingBox();
  const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
  const pt = (x, y) => ({ x: Math.round(x), y: Math.round(y) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(ax, ay)] });
  await page.waitForTimeout(400); // long-press pickup
  const b = await page.locator(`#slot-${to}`).boundingBox();
  const bx = b.x + b.width / 2, by = b.y + b.height / 2;
  for (let k = 1; k <= 8; k++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(ax + (bx - ax) * k / 8, ay + (by - ay) * k / 8)] });
    await page.waitForTimeout(40);
  }
  if (shot) await page.screenshot({ path: `${SHOTS}/${shot}` });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(250);
}

// ---- desktop (mouse) ----
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, 'register');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');

  // Fill all six slots: select each slot (an empty slot opens the creature picker directly).
  const SPECIES = ['bulbasaur', 'charmander', 'squirtle', 'pidgey', 'rattata', 'pikachu'];
  for (let i = 0; i < SPECIES.length; i++) {
    await page.click(`#slot-${i}`);
    await page.fill('#species-search', SPECIES[i]);
    await page.waitForTimeout(300);
    await page.click(`#pick-${SPECIES[i]}`);
    await page.waitForTimeout(150);
  }
  const before = await stripOrder(page);
  record('setup: 6 slots filled', before.length === 6 && before.every((n) => n), JSON.stringify(before));

  // A. mouse drag slot 1 onto slot 3 → swap
  await mouseDrag(page, 0, 2, 'drag-ghost-mid.png');
  const afterA = await stripOrder(page);
  record('A. mouse drag 1→3 swaps the two slots', eq(afterA, swapped(before, 0, 2)),
    JSON.stringify(before) + ' -> ' + JSON.stringify(afterA));
  await page.screenshot({ path: `${SHOTS}/drag-swap-after.png` });

  // B. empty the last slot, then drag a creature into it → move, nothing lost
  await page.click('#slot-5');
  await page.click('button:has-text("Remove")');
  await page.waitForTimeout(200);
  const withEmpty = await stripOrder(page);
  record('B0. slot 6 emptied (drag source prepared)', withEmpty[5] === '' && withEmpty.slice(0, 5).every((n) => n),
    JSON.stringify(withEmpty));
  await mouseDrag(page, 3, 5, null);
  const afterB = await stripOrder(page);
  record('B. drag onto the empty slot moves (no creature lost)',
    afterB[3] === '' && afterB[5] === withEmpty[3] && afterB[4] === withEmpty[4],
    JSON.stringify(withEmpty) + ' -> ' + JSON.stringify(afterB));

  // C. drag outside any slot → cancel, order unchanged
  const outside = await page.locator('#sec-creature').boundingBox();
  await mouseDrag(page, 1, [outside.x + outside.width / 2, outside.y + outside.height / 2], null);
  const afterC = await stripOrder(page);
  const stray = await page.evaluate(() =>
    [...document.querySelectorAll('.slot')].some((s) => s.classList.contains('lifted') || s.classList.contains('drop-target'))
    || !!document.querySelector('.drag-ghost'));
  record('C. drop outside cancels, order unchanged, no stray drag classes',
    eq(afterC, afterB) && !stray, JSON.stringify(afterC));

  // refill the emptied slot so the team is complete again (needed for the save in E)
  await page.click('#slot-3');
  await page.fill('#species-search', 'raticate');
  await page.waitForTimeout(300);
  await page.click('#pick-raticate');
  await page.waitForTimeout(200);
  const refill = await stripOrder(page);
  record('setup: slot 4 refilled, team complete', refill[3] === 'Raticate' && refill.every((n) => n),
    JSON.stringify(refill));

  // give every creature 4 moves + a held item (validation requires both) so the team can be saved
  for (let i = 0; i < 6; i++) {
    await page.click(`#slot-${i}`);
    await page.waitForTimeout(120);
    for (let k = 0; k < 4; k++) {
      await page.click('#move-list button.mv:not([disabled]):not(.on)');
      await page.waitForTimeout(80);
    }
    // items already held by another creature are disabled, so "first enabled" stays unique
    await page.click('#item-list button.it:not([disabled])');
    await page.waitForTimeout(80);
  }

  // save so the phone context can reopen the same team
  const issues = await page.evaluate(() => document.querySelector('.err')?.textContent ?? document.querySelector('.ok')?.textContent ?? '');
  if (!issues.includes('ready to battle')) console.log('validation issues:', issues);
  await page.click('#btn-save-team');
  await page.waitForSelector('text=Team saved', { timeout: 10000 });
  await ctx.close();
}

// ---- phone (touch, Pixel 7) ----
{
  const ctx = await browser.newContext(devices['Pixel 7']);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, 'login');
  await page.click('.team-card:first-child .tact-edit'); // the team just built
  await page.waitForSelector('.slots .slot');
  const beforeD = await stripOrder(page);

  // D. touch drag slot 1 onto slot 3 → swap
  await touchDrag(page, 0, 2, 'drag-touch-mid.png');
  const afterD = await stripOrder(page);
  record('D. touch drag 1→3 swaps (Pixel 7)', eq(afterD, swapped(beforeD, 0, 2)),
    JSON.stringify(beforeD) + ' -> ' + JSON.stringify(afterD));
  await page.screenshot({ path: `${SHOTS}/drag-touch-after.png` });

  // E. save, reopen → order persisted
  let saved = null;
  page.on('request', (r) => {
    if ((r.method() === 'POST' || r.method() === 'PUT') && r.url().includes('/teams')) {
      try { saved = r.postDataJSON(); } catch { /* ignore */ }
    }
  });
  await page.click('#btn-save-team');
  await page.waitForSelector('text=Team saved', { timeout: 10000 });
  await page.waitForTimeout(300);
  const payloadOrder = saved?.members?.map((m) => (DEXname(m) ?? '')) ?? null;
  await page.click('.team-card:first-child .tact-edit');
  await page.waitForSelector('.slots .slot');
  const afterE = await stripOrder(page);
  record('E. save payload carries the swapped order', eq(payloadOrder, afterD),
    JSON.stringify(payloadOrder));
  record('E. reopened editor shows the persisted order', eq(afterE, afterD), JSON.stringify(afterE));
  await ctx.close();
}

await browser.close();
if (errors.length) { console.log('PAGE ERRORS:', errors); process.exit(1); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
process.exit(bad.length ? 1 : 0);

/** Resolve a saved member's display name the way the strip renders it (empty member → ''). */
function DEXname(m) {
  return m?.species ? m.species[0].toUpperCase() + m.species.slice(1) : '';
}
