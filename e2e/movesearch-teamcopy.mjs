// Live Playwright proof for the move-picker filters (type chips / category / sort) and the
// per-team copy action (feat/movesearch-teamcopy). Own dev stack: server PORT=2597 memory
// store + Vite 5195 (the 2567/5174 stack and the production 8045 belong to other checkouts).
// Phone viewport (Pixel 7, 412px) for BOTH parts:
//   1. editor on Blastoise (121-move mixed learnset): the 19 type chips filter to the 25 Water
//      moves, adding Physical leaves the 7 Water physicals, sort by base power orders them
//      120→40, an illegal move (flamethrower) never appears, gibberish shows the empty state
//      with a one-tap clear-filters action, chip toggles do not jump the scroll, chips are
//      ≥44px targets with no horizontal overflow;
//   2. a real 6-member team (gendered Basculegion ♀ lead) is copied: fresh id, identical
//      members (gender included), "Copy of <name>" then " 2" suffix on a second copy.
// Screenshots to e2e/shots-movesearch/. Usage: node e2e/movesearch-teamcopy.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5195';
const out = process.argv[3] ?? 'e2e/shots-movesearch';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];
const browser = await chromium.launch();

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) process.exitCode = 1;
};

// ---- Part 1 · the editor's move picker (phone) ----
{
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[moves] ${e.message}`));

  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', `mvsearch_${stamp}`);
  await page.fill('#login-pass', 'password123');
  await page.click('#btn-register');
  await page.waitForSelector('text=Players online');
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'blastoise');
  await page.waitForTimeout(300);
  await page.click('#pick-blastoise');
  await page.waitForTimeout(300);
  await page.click('#sec-chip-moves');
  await page.waitForSelector('#move-search');
  await page.waitForTimeout(200);

  const cards = () => page.evaluate(() => [...document.querySelectorAll('#move-list button[id^="move-"]')].map((b) => b.id.slice(5)));
  const chipCount = () => page.locator('#move-type-chips button').count();

  // 1 · the filter row: All + the 18 types (game's standard order)
  check('type chips: All + 18 types', (await chipCount()) === 19, String(await chipCount()));
  check('All chip starts selected', await page.locator('#mvtype-all.on').count(), '');
  const chipBox = await page.locator('#move-type-chips button').first().boundingBox();
  check('type chips are ≥44px targets', chipBox && chipBox.height >= 44, JSON.stringify(chipBox));
  const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
  check(`no horizontal overflow at ${over.vw}px`, over.sw <= over.vw, `scrollWidth ${over.sw}`);

  // 2 · Water chip → exactly the 25 Water moves, every card badged Water
  // (DOM click: Playwright's own click would auto-scroll the chip into view first)
  const parked = await page.evaluate(() => {
    document.getElementById('move-type-chips').scrollIntoView({ block: 'center' });
    return Math.round(window.scrollY);
  });
  await page.evaluate(() => document.getElementById('mvtype-water').click());
  await page.waitForTimeout(150);
  check('toggling a type chip does not jump the scroll', Math.round(await page.evaluate(() => window.scrollY)) === parked,
    `scrollY ${parked} → ${await page.evaluate(() => window.scrollY)}`);
  let list = await cards();
  check('Water chip → 25 Water moves', list.length === 25, `count ${list.length}`);
  const badges = await page.evaluate(() => [...document.querySelectorAll('#move-list .mv .badge')].map((b) => b.textContent));
  check('every listed move badged Water', badges.length && badges.every((t) => t === 'Water'), JSON.stringify([...new Set(badges)]));
  check('chip selected state', await page.locator('#mvtype-water.on').count() === 1, '');

  // 3 · + Physical → the 7 Water physicals (AND), sorted by power gives 120→40
  await page.click('#mvcat-physical');
  await page.waitForTimeout(150);
  list = await cards();
  const expected = ['wave-crash', 'aqua-tail', 'liquidation', 'dive', 'waterfall', 'flip-turn', 'aqua-jet'];
  check('Water + Physical → the 7 Water physicals (learnset order)', JSON.stringify(list) === JSON.stringify(expected), JSON.stringify(list));
  const cats = await page.evaluate(() => [...document.querySelectorAll('#move-list .mv-cat')].map((b) => b.className));
  check('every card a Physical move', cats.length === 7 && cats.every((c) => c.includes('physical')), JSON.stringify(cats));

  await page.selectOption('#move-sort', 'power');
  await page.waitForTimeout(150);
  const powers = await page.evaluate(() => [...document.querySelectorAll('#move-list .mv')].map((b) => Number(/(\d+) pow/.exec(b.querySelector('.meta')?.textContent ?? '')?.[1] ?? 0)));
  check('base-power sort: 120 90 85 80 80 60 40 (desc)', JSON.stringify(powers) === JSON.stringify([120, 90, 85, 80, 80, 60, 40]), JSON.stringify(powers));
  list = await cards();
  check('base-power sort: wave-crash first, aqua-jet last', list[0] === 'wave-crash' && list.at(-1) === 'aqua-jet', JSON.stringify(list));

  await page.selectOption('#move-sort', 'name');
  await page.waitForTimeout(150);
  list = await cards();
  check('name sort: alphabetical', JSON.stringify(list) === JSON.stringify([...expected].sort((a, b) => a.localeCompare(b))), JSON.stringify(list));

  // 4 · an illegal move never appears (search never offers off-learnset moves)
  await page.fill('#move-search', 'flamethrower');
  await page.waitForTimeout(120);
  check('illegal move (flamethrower) never offered',
    (await page.locator('#move-flamethrower').count()) === 0 && (await page.evaluate(() => document.querySelector('#move-list .move-empty'))) !== null,
    'empty-state expected');
  await page.fill('#move-search', '');

  // 5 · nonsense filter → empty state + one-tap clear-filters
  await page.click('#mvtype-all');
  await page.click('#mvcat-all');
  await page.selectOption('#move-sort', '');
  await page.fill('#move-search', 'zzqx');
  await page.waitForTimeout(120);
  const emptyText = await page.evaluate(() => document.querySelector('#move-list .move-empty')?.textContent ?? '');
  check('gibberish → "No moves match your filters."', emptyText.includes('No moves match your filters.'), JSON.stringify(emptyText));
  await page.screenshot({ path: path.join(out, '01-empty-state-phone.png') });
  await page.click('#move-clear-filters');
  await page.waitForTimeout(150);
  check('Clear filters: chips, search and list reset', (await cards()).length === 121
    && (await page.inputValue('#move-search')) === ''
    && (await page.locator('#mvtype-all.on').count()) === 1
    && (await page.locator('#mvcat-all.on').count()) === 1, `count ${await cards()}`);

  await page.click('#mvtype-water');
  await page.click('#mvcat-physical');
  await page.selectOption('#move-sort', 'power');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, '02-moves-filtered-phone.png') });
  await ctx.close();
}

// ---- Part 2 · copy an existing team (phone) ----
{
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[copy] ${e.message}`));

  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', `tcopy_${stamp}`);
  await page.fill('#login-pass', 'password123');
  await page.click('#btn-register');
  await page.waitForSelector('text=Players online');

  // Build a real 6-member team through the editor: gendered Basculegion ♀ lead.
  await page.click('text=My teams');
  await page.click('#btn-new-team');
  await page.waitForSelector('#species-search');
  await page.fill('#species-search', 'basculegion');
  await page.click('#pick-basculegion-male');
  await page.waitForTimeout(300);
  await page.click('#gender-f');
  await page.waitForTimeout(200);
  await page.click('#sec-chip-moves');
  for (const mv of ['aqua-jet', 'waterfall', 'hydro-pump', 'ice-beam']) {
    await page.click(`#move-${mv}`);
    await page.waitForTimeout(80);
  }
  await page.click('#sec-chip-item');
  await page.waitForSelector('#item-list');
  await page.click('#item-leftovers');
  await page.waitForTimeout(120);
  for (let i = 1; i <= 5; i++) {
    await page.click(`#slot-${i}`);
    await page.fill('#species-search', ['pikachu', 'snorlax', 'alakazam', 'gengar', 'dodrio'][i - 1]);
    await page.click(`#pick-${['pikachu', 'snorlax', 'alakazam', 'gengar', 'dodrio'][i - 1]}`);
    await page.waitForTimeout(150);
    await page.click('#sec-chip-moves');
    for (let j = 0; j < 4; j++) {
      // Re-query every time: each pick repaints the move list (fresh DOM nodes).
      const next = await page.$('#move-list .mv:not([disabled]):not(.on)');
      if (next) { await next.click(); await page.waitForTimeout(60); }
    }
    await page.click('#sec-chip-item');
    await page.waitForSelector('#item-list');
    await page.click(`#item-${['oran-berry', 'sitrus-berry', 'cheri-berry', 'aspear-berry', 'leppa-berry'][i - 1]}`);
    await page.waitForTimeout(120);
  }
  await page.click('#slot-0');
  await page.fill('#team-name', 'Originals');
  await page.click('#btn-save-team');
  await page.waitForSelector('text=Team saved');

  const apiTeams = () => page.evaluate(async () => {
    const r = await fetch('/api/teams', { headers: { authorization: `Bearer ${localStorage.getItem('arena.token')}` } });
    return r.json();
  });

  const copyBtn = (name) => page.locator(`.team-card:has(.team-top b:text-is("${name}")) .tact-copy`);
  await copyBtn('Originals').click();
  await page.waitForSelector('text=Team copied as');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, '03-team-copied-phone.png') });

  const teams = await apiTeams();
  check('copy lists immediately with a fresh id', teams.length === 2 && teams[0].id !== teams[1].id, JSON.stringify(teams.map((t) => t.name)));
  check('copy named "Copy of Originals"', teams.some((t) => t.name === 'Copy of Originals'), JSON.stringify(teams.map((t) => t.name)));
  const orig = teams.find((t) => t.name === 'Originals');
  const copy = teams.find((t) => t.name === 'Copy of Originals');
  check('copy has identical members (gender included)', JSON.stringify(copy.members) === JSON.stringify(orig.members), '');
  check('gendered Basculegion ♀ carried over',
    copy.members[0].species === 'basculegion-male' && copy.members[0].gender === 'F', JSON.stringify(copy.members[0]));
  check('the copy is the newly selected team', await page.evaluate(() => localStorage.getItem('arena.team')) === copy.id, '');

  // Second copy: the name would clash → numeric suffix.
  await copyBtn('Originals').click();
  await page.waitForSelector('text=Team copied as');
  await page.waitForTimeout(200);
  const teams2 = await apiTeams();
  check('second copy suffixed "Copy of Originals 2"', teams2.some((t) => t.name === 'Copy of Originals 2'), JSON.stringify(teams2.map((t) => t.name)));
  check('three teams listed', teams2.length === 3, String(teams2.length));

  // The copied card expands with the same six member tiles as the original.
  const mini = (name) => page.locator(`.team-card:has(.team-top b:text-is("${name}")) .team-mini`).innerHTML();
  check('copy shows the same member tiles as the original', (await mini('Copy of Originals')) === (await mini('Originals')), '');
  await page.screenshot({ path: path.join(out, '04-team-list-phone.png') });
  await ctx.close();
}

await browser.close();
if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
console.log(`\nchecks: ${results.filter((r) => r.ok).length}/${results.length} passed · page errors: ${errors.length}`);
if (errors.length || results.some((r) => !r.ok)) process.exitCode = 1;
