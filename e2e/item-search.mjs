// Proof for the held-item search bar in the team editor (feat/item-search).
// Usage: node e2e/item-search.mjs [baseUrl]
// Covers: exact-name match ("leftovers"), description-only match ("flinch"),
// gibberish empty state, tab AND query composition, scroll preservation while
// typing, no page errors, no horizontal overflow at 412px, ≥44px touch target.
// Screenshots land in e2e/shots-editor/.
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5175';
const stamp = Date.now().toString(36).slice(-6);

const browser = await chromium.launch();
const errors = [];

async function run(label, ctxOptions) {
  const ctx = await browser.newContext(ctxOptions);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  const tap = (sel) => page.click(sel);

  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', `is${label[0]}${stamp}`);
  await page.fill('#login-pass', 'password123');
  await page.click('#btn-register');
  await page.waitForSelector('text=Players online');
  await page.click('button:has-text("My teams")');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'mewtwo');
  await page.waitForTimeout(300);
  await tap('#pick-mewtwo');

  // Collapsible sections (phone accordion default): expand the item section.
  const closed = await page.evaluate(() => !document.getElementById('sec-item-body'));
  if (closed) await tap('#sec-item .sec-head');
  await page.waitForSelector('#item-search');
  await page.waitForTimeout(150);

  const results = [];
  const check = (name, pass, detail = '') => {
    results.push({ name, pass });
    console.log(`${pass ? 'PASS' : 'FAIL'} [${label}] ${name}${detail ? ` — ${detail}` : ''}`);
  };
  const count = () => page.evaluate(() => document.querySelectorAll('#item-list button[id^="item-"]').length);
  const emptyText = () => page.evaluate(() => document.querySelector('#item-list p.muted')?.textContent ?? '');
  const type = async (text) => {
    await tap('#item-search');
    await page.type('#item-search', text);
    await page.waitForTimeout(80);
  };

  // 1 · placeholder announces the item count (total, consistent); the list shows
  //     that same number of cards when the query is empty.
  const total = await count();
  const ph = await page.getAttribute('#item-search', 'placeholder');
  check(`placeholder "Filter ${total} items…"`, ph === `Filter ${total} items…`, JSON.stringify(ph));

  // 2 · exact-name match
  await type('leftovers');
  let n = await count();
  const loVisible = await page.isVisible('#item-leftovers');
  check('type "leftovers" → exact-name match visible, 1 card', n === 1 && loVisible, `count ${n}`);

  // 3 · clearing restores the unfiltered list
  await page.fill('#item-search', '');
  await page.waitForTimeout(80);
  n = await count();
  check('clearing restores all items', n === total, `count ${n}`);

  // 4 · description-only match: "flinch" appears in no item name, only in
  //     King's Rock / Razor Fang descriptions.
  await type('flinch');
  n = await count();
  const kr = await page.isVisible('#item-king-s-rock');
  const rf = await page.isVisible('#item-razor-fang');
  const loGone = (await page.locator('#item-leftovers').count()) === 0;
  check('type "flinch" → description matches only', n === 2 && kr && rf && loGone, `count ${n}, king's-rock ${kr}, razor-fang ${rf}, leftovers absent ${loGone}`);

  // 5 · gibberish → empty state
  await page.fill('#item-search', '');
  await type('zzqx');
  check('gibberish → "No item matches."', (await emptyText()) === 'No item matches.');
  await page.fill('#item-search', '');
  await page.waitForTimeout(80);

  // 6 · search composes with the category tab (tab AND query)
  await tap('#itemtab-offense');
  await page.waitForTimeout(80);
  const offAll = await count();
  await type('flinch');
  n = await count();
  check('Offense tab + "flinch" → 2 cards (tab AND query)', n === 2 && offAll > n, `offense all ${offAll}, filtered ${n}`);
  await tap('#itemtab-defense');
  await page.waitForTimeout(80);
  check('Defense tab + "flinch" → "No item matches."', (await emptyText()) === 'No item matches.');
  await tap('#itemtab-all');
  await page.fill('#item-search', '');
  await page.waitForTimeout(80);

  // 7 · typing repaints only the list: scroll position survives every keystroke.
  //     Desktop: #item-list is the inner scroller. Phone: the page is the scroller
  //     (.ed-list is uncapped), so the window scroll is the one that must hold.
  if (label === 'desktop') {
    const parked = await page.evaluate(() => {
      const list = document.getElementById('item-list');
      list.scrollTop = 400;
      return { list: list.scrollTop, win: Math.round(window.scrollY) };
    });
    const tops = [];
    await tap('#item-search');
    for (const ch of 'berry') {
      await page.type('#item-search', ch);
      await page.waitForTimeout(60);
      tops.push(await page.evaluate(() => ({ list: document.getElementById('item-list').scrollTop, win: Math.round(window.scrollY) })));
    }
    const held = tops.every((t) => t.list === parked.list && t.win === parked.win);
    check('scrollTop holds while typing (list + window)', held, `parked list ${parked.list} win ${parked.win} → ${JSON.stringify(tops)}`);
    const midCount = await count();
    check('"berry" filters by name while scrolled', midCount > 10 && midCount < total, `count ${midCount}`);
    await page.evaluate(() => { document.getElementById('item-list').scrollTop = 0; });
  } else {
    const parked = await page.evaluate(() => Math.round(window.scrollY));
    await tap('#item-search');
    for (const ch of 'berry') {
      await page.type('#item-search', ch);
      await page.waitForTimeout(60);
    }
    const now = await page.evaluate(() => Math.round(window.scrollY));
    check('window scroll holds while typing (phone)', now === parked, `scrollY ${parked} → ${now}`);
  }
  await page.fill('#item-search', '');

  // 8 · no horizontal overflow + ≥44px touch target. The strict 412px check runs
  //     in the phone context (Pixel 7 = 412 CSS px); desktop just needs its own
  //     viewport to be overflow-free.
  const box = await page.locator('#item-search').boundingBox();
  const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
  check(`no horizontal overflow at ${over.vw}px`, over.sw <= over.vw, `scrollWidth ${over.sw}`);
  if (label === 'phone') {
    check('search input ≥44px tall, full-width at 412px', box.height >= 44 && box.width >= 370, `${Math.round(box.width)}×${Math.round(box.height)}`);
  } else {
    check('search input ≥44px tall', box.height >= 44, `${Math.round(box.width)}×${Math.round(box.height)}`);
  }

  // 9 · screenshot with a live filter
  await type('flinch');
  await page.waitForTimeout(150);
  await page.screenshot({ path: `e2e/shots-editor/item-search-${label}.png`, fullPage: false });
  await page.fill('#item-search', '');
  await ctx.close();
}

await run('desktop', { viewport: { width: 1280, height: 900 } });
await run('phone', devices['Pixel 7']);

await browser.close();
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
console.log(`\npage errors: ${errors.length}`);
if (errors.length) process.exitCode = 1;
