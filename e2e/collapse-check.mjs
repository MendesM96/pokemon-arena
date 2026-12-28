// Headline acceptance for collapsible editor sections (portrait phone, Pixel 7).
// A. Accordion default: a fresh editor has exactly one section expanded (the creature picker).
// B. One-tap jump: with sections collapsed, tapping the "4 Held item" chip brings the item
//    picker fully into view with ZERO manual page scrolling (section box in the viewport,
//    clear of the sticky strip, immediately after the tap).
// C. State survives a pick repaint: pick a move with everything else collapsed — the
//    collapsed sections stay collapsed, the open ones stay open.
// D. Every section is reachable with a single chip tap.
// E. Desktop default: all sections expanded.
// Usage: node e2e/collapse-check.mjs [baseUrl]
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const stamp = Date.now().toString(36).slice(-6);
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};

const browser = await chromium.launch();
const errors = [];

// ---- phone (portrait) ----
const ctx = await browser.newContext(devices['Pixel 7']);
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `collapse_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
await page.click('button:has-text("My teams")');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');

const isOpen = (id) => page.evaluate((sid) => !!document.getElementById(`sec-${sid}-body`), id);
const openSec = async (id) => { if (!(await isOpen(id))) await page.tap(`#sec-${id} .sec-head`); await page.waitForTimeout(250); };
const closeSec = async (id) => { if (await isOpen(id)) await page.tap(`#sec-${id} .sec-head`); await page.waitForTimeout(250); };
const ids = ['creature', 'ability', 'moves', 'item'];

// A. accordion default: exactly one section expanded — the active one (creature, empty slot).
{
  const state = await page.evaluate(() =>
    Object.fromEntries(['creature', 'ability', 'moves', 'item'].map((id) => [id, !!document.getElementById(`sec-${id}-body`)])));
  const openCount = ids.filter((id) => state[id]).length;
  record('accordion default: exactly one section expanded', openCount === 1 && state.creature, JSON.stringify(state));
}

// Add a creature (picker lives in the expanded creature section).
await page.fill('#species-search', 'mewtwo');
await page.waitForTimeout(300);
await page.tap('#pick-mewtwo');

// Collapse everything except Moves: the "one section expanded" editing state.
await openSec('moves');
await closeSec('creature');
{
  const state = await page.evaluate(() =>
    Object.fromEntries(['creature', 'ability', 'moves', 'item'].map((id) => [id, !!document.getElementById(`sec-${id}-body`)])));
  record('setup: all sections collapsed except Moves', state.moves && !state.creature && !state.ability && !state.item, JSON.stringify(state));
}

// B. headline: ONE tap on the "4 Held item" chip brings the item picker fully into view,
//    with no manual scrolling by the user (only the tap happens, then we measure).
{
  const before = await page.evaluate(() => Math.round(window.scrollY));
  await page.tap('#sec-chip-item');
  await page.waitForTimeout(350);
  const m = await page.evaluate(() => {
    const sec = document.getElementById('sec-item');
    const strip = document.querySelector('.slots-wrap');
    const list = document.getElementById('item-list');
    if (!sec || !list) return null;
    const r = sec.getBoundingClientRect();
    return {
      stripBottom: Math.round(strip.getBoundingClientRect().bottom),
      top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
      listTop: Math.round(list.getBoundingClientRect().top),
      vh: innerHeight, scrollY: Math.round(window.scrollY),
    };
  });
  const ok = !!m
    && m.top >= m.stripBottom - 2            // header clear of the sticky strip
    && m.top < m.vh - 40                     // header inside the viewport
    && m.bottom > m.top                      // section actually rendered
    && m.listTop < m.vh                      // the picker starts on screen
    && m.height > 120;                       // real body, not a bare header
  record('one tap on jump chip brings Held item into view (no user scrolling)',
    ok, m ? `section top ${m.top} (strip bottom ${m.stripBottom}), vh ${m.vh}, listTop ${m.listTop}, scrollY ${before} -> ${m.scrollY}` : 'section missing');
}

// C. collapsed state survives a pick repaint: pick a move while the rest is collapsed.
await closeSec('item');
{
  const state0 = await page.evaluate(() =>
    Object.fromEntries(['creature', 'ability', 'moves', 'item'].map((id) => [id, !!document.getElementById(`sec-${id}-body`)])));
  const firstMove = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('#move-list button[id^="move-"]')].find((b) => !b.disabled);
    return btn?.id;
  });
  await page.tap(`#${firstMove}`);
  await page.waitForTimeout(350); // paintAll repaint (DOM replaced)
  const state1 = await page.evaluate(() =>
    Object.fromEntries(['creature', 'ability', 'moves', 'item'].map((id) => [id, !!document.getElementById(`sec-${id}-body`)])));
  const collapsed = await page.evaluate(() => ['creature', 'ability', 'item'].every((id) =>
    document.getElementById(`sec-${id}`)?.classList.contains('collapsed')));
  record('pick repaint: Moves stays expanded, collapsed sections stay collapsed',
    state0.moves && !state0.creature && !state0.ability && !state0.item
    && state1.moves && !state1.creature && !state1.ability && !state1.item
    && collapsed,
    JSON.stringify(state1));
}

// D. every section reachable with a single chip tap (collapse it again after each).
for (const id of ids) {
  await closeSec(id);
  await page.tap(`#sec-chip-${id}`);
  await page.waitForTimeout(350);
  const m = await page.evaluate((sid) => {
    const sec = document.getElementById(`sec-${sid}`);
    const strip = document.querySelector('.slots-wrap');
    if (!sec) return null;
    const r = sec.getBoundingClientRect();
    return { open: !!document.getElementById(`sec-${sid}-body`), top: Math.round(r.top), stripBottom: Math.round(strip.getBoundingClientRect().bottom), vh: innerHeight };
  }, id);
  record(`one tap reaches ${id}`, !!m && m.open && m.top >= m.stripBottom - 2 && m.top < m.vh - 40,
    m ? `top ${m.top}, strip ${m.stripBottom}` : 'missing');
  await closeSec(id);
}

await ctx.close();

// ---- desktop sanity: everything expanded by default, headers still toggle ----
const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const dpage = await dctx.newPage();
dpage.on('pageerror', (e) => errors.push(e.message));
await dpage.goto(`${base}/?debug`);
await dpage.fill('#login-user', `collapse_d_${stamp}`);
await dpage.fill('#login-pass', 'password123');
await dpage.click('#btn-register');
await dpage.waitForSelector('text=Players online');
await dpage.click('button:has-text("My teams")');
await dpage.click('#btn-new-team');
await dpage.waitForSelector('#species-search');
{
  const state = await dpage.evaluate(() =>
    Object.fromEntries(['creature', 'ability', 'moves', 'item'].map((id) => [id, !!document.getElementById(`sec-${id}-body`)])));
  record('desktop default: all four sections expanded', ids.every((id) => state[id]), JSON.stringify(state));
  await dpage.click('#sec-ability .sec-head');
  await dpage.waitForTimeout(250);
  const after = await dpage.evaluate(() => !!document.getElementById('sec-ability-body'));
  record('desktop: header tap collapses too', !after);
}

await browser.close();
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} acceptance checks passed${failed.length ? ' — FAILED: ' + failed.map((f) => f.label).join(', ') : ''}`);
if (failed.length || errors.length) process.exitCode = 1;
