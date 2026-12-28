// Scroll-jump proof for the team editor: pick a move / ability / item while scrolled down
// and assert the picked button stays where it was on screen (under the cursor/finger).
// Usage (dev server + Vite running): node e2e/scroll-fix.mjs [baseUrl]
//   PHONE=1   run in a Pixel 7 context with touch taps
//   SCROLL_ANCHOR=on  keep Blink's CSS scroll anchoring enabled (default: disabled, worst case)
// Exit code 0 = every pick kept its on-screen position; 1 = something jumped.
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const stamp = Date.now().toString(36).slice(-6);
const TOLERANCE = 40; // px of drift allowed (e.g. a ✓ changing text layout)
const SPECIES = process.env.SCROLL_SPECIES ?? 'mewtwo';
const PHONE = !!process.env.PHONE;

const browser = await chromium.launch();
const ctx = await browser.newContext(PHONE ? devices['Pixel 7'] : { viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const tap = (sel) => (PHONE ? page.tap(sel) : page.click(sel));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Disable Blink's CSS scroll anchoring: emulates browsers without it (older iOS Safari, some webviews)
// and is the worst case a deterministic fix must survive.
if (process.env.SCROLL_ANCHOR !== 'on') {
  await page.addInitScript(() => {
    const add = () => {
      const s = document.createElement('style');
      s.textContent = ':root { overflow-anchor: none !important; } * { overflow-anchor: none !important; }';
      document.head?.appendChild(s);
    };
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', add) : add();
  });
}

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `scroll_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
await page.click('button:has-text("My teams")');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');

// Add a creature with a big learnset.
await page.fill('#species-search', SPECIES);
await page.waitForTimeout(300);
await tap(`#pick-${SPECIES}`);

// Collapsible sections (phone accordion default): a collapsed section renders header
// only, so the section under test must be expanded before its controls exist.
async function openSec(id) {
  const closed = await page.evaluate((sid) => !document.getElementById(`sec-${sid}-body`), id);
  if (closed) await tap(`#sec-${id} .sec-head`);
  await page.waitForTimeout(150);
}
await openSec('ability');
await page.waitForSelector('[id^="ability-"]');
console.log(`added creature: ${SPECIES}\n`);

/**
 * Parks every relevant scroller so the element sits `at` px from the viewport top, then
 * returns { scrollY, top }. mode 'window': the element is in normal document flow.
 * mode 'inner': the element sits in a scrollable ancestor (grid with overflow:auto) whose
 * scrollTop must be parked too, exactly where a real user's finger would be.
 */
async function park(id, at, mode = 'window') {
  return page.evaluate(([id, at, mode]) => {
    const e = document.getElementById(id);
    if (!e) return null;
    if (mode === 'inner') {
      let sc = e.parentElement;
      while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      if (sc) {
        const er = e.getBoundingClientRect(), sr = sc.getBoundingClientRect();
        sc.scrollTop += er.top - sr.top - at;
      }
    }
    const r = e.getBoundingClientRect();
    window.scrollTo(0, window.scrollY + r.top - at);
    const r2 = e.getBoundingClientRect();
    return { scrollY: Math.round(window.scrollY), top: Math.round(r2.top) };
  }, [id, at, mode]);
}

/** Clicks the button, then re-measures the SAME element id without scrolling anything. */
async function pick(id) {
  await tap(`#${id}`);
  await page.waitForTimeout(150); // let any re-render + scroll settle
  return page.evaluate((el) => {
    const e = document.getElementById(el);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { scrollY: Math.round(window.scrollY), top: Math.round(r.top), inView: r.top < innerHeight && r.bottom > 0 };
  }, id);
}

const results = [];
async function check(label, id, at, mode = 'window') {
  const before = await park(id, at, mode);
  const after = await pick(id);
  const drift = after ? Math.abs(after.top - before.top) : Infinity;
  const pass = !!after && drift <= TOLERANCE && after.inView;
  results.push({ label, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${label} [${id}]  scrollY ${before.scrollY} -> ${after?.scrollY}  rect.top ${before.top} -> ${after?.top}  drift ${Math.round(drift)}px`);
}

// 1. Ability: scroll so the ability cards sit high in the viewport, click the second one.
await openSec('ability');
const abilities = await page.evaluate(() => [...document.querySelectorAll('button[id^="ability-"]')].map((b) => b.id));
await check('ability pick', abilities[1], 200);

// 2. Move: pick a move from far down the learnset.
await openSec('moves');
const move = await page.evaluate(() => {
  const list = [...document.querySelectorAll('button[id^="move-"]')];
  return list[Math.floor(list.length * 0.85)].id;
});
await check('move pick (far down)', move, 180, 'inner'); // the move list scrolls inside its section

// 3. Item: on the ALL tab the list is long and lives in an inner scroll container
//    (max-height + overflow:auto) — pick an item deep enough that the container had to scroll.
await openSec('item');
await tap('#itemtab-all');
await page.waitForTimeout(150);
const item = await page.evaluate(() => {
  const list = [...document.querySelectorAll('button[id^="item-"]')];
  return list[Math.min(24, list.length - 1)].id; // deep enough to be past the first rows
});
await check('item pick (deep in inner scroller)', item, 180, 'inner');

// 4. Move un-pick (toggle off) at the same deep position, for good measure.
await check('move un-pick', move, 180, 'inner');

// 5. Species change: scroll deep into the picker grid (inner scroller), pick a creature.
//    The view intentionally switches to that creature's detail — but it must be IN VIEW,
//    not stranded mid-page or scrolled away.
await openSec('creature');
await tap('button:has-text("Change creature")');
await page.waitForSelector('.picker');
await page.fill('#species-search', '');
await page.waitForTimeout(300);
const OTHER = 'snorlax';
await page.evaluate((sp) => {
  const e = document.getElementById(`pick-${sp}`);
  let sc = e.parentElement;
  while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  if (sc) {
    const er = e.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    sc.scrollTop += er.top - sr.top - 60;
  }
  window.scrollTo(0, window.scrollY + e.getBoundingClientRect().top - 80);
}, OTHER);
await tap(`#pick-${OTHER}`);
await page.waitForTimeout(150);
const speciesView = await page.evaluate((sp) => {
  const h2 = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes(sp === 'mewtwo' ? 'Snorlax' : 'Snorlax'));
  if (!h2) return { found: false };
  const r = h2.getBoundingClientRect();
  return { found: true, top: Math.round(r.top), inView: r.top >= -10 && r.top < innerHeight };
}, OTHER);
{
  const pass = speciesView.found && speciesView.inView;
  results.push({ label: 'species change lands on the new creature', pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} species change -> new creature visible  scrollY ${await page.evaluate(() => Math.round(window.scrollY))}  h2.top ${speciesView.top ?? 'n/a'}`);
}

await browser.close();
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? ' — FAILED: ' + failed.map((f) => f.label).join(', ') : ''}`);
if (failed.length || errors.length) process.exitCode = 1;
