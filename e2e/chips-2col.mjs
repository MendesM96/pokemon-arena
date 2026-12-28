// Proof for the member-chip fixes: the held item's icon renders once per chip, and the
// team of six lays out 2 x 3 on a phone / 6 across on desktop, on both the lobby Battle
// preview and the My Teams expanded detail.
// Usage (dev server + Vite running): node e2e/chips-2col.mjs [baseUrl] [before|after]
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const mode = process.argv[3] ?? 'after';
const SHOTS = 'e2e/shots-teams';
const user = `chips_${Date.now().toString(36).slice(-6)}`;
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};
const errors = [];
const browser = await chromium.launch();

async function open(options, button) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', user);
  await page.fill('#login-pass', 'password123');
  await page.click(button);
  await page.waitForSelector('text=Players online');
  return { ctx, page };
}

/** Geometry and item-icon facts for the six chips of one grid. */
async function measure(page, grid) {
  await page.waitForSelector(`${grid} .member`);
  // lazy images only load near the viewport: bring each into view and let it decode
  for (const img of await page.locator(`${grid} img`).all()) await img.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForFunction(() => [...document.querySelectorAll('img')].every((i) => i.complete || i.loading === 'lazy'));
  await page.waitForTimeout(300);
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const chips = [...el.querySelectorAll('.member')];
    const rects = chips.map((c) => c.getBoundingClientRect());
    const distinct = (key) => new Set(rects.map((r) => Math.round(r[key]))).size;
    const shown = (n) => n.getClientRects().length > 0;
    return {
      chips: chips.length,
      cols: distinct('x'),
      rows: distinct('y'),
      heights: [...new Set(rects.map((r) => Math.round(r.height)))],
      widths: [...new Set(rects.map((r) => Math.round(r.width)))],
      icons: chips.map((c) => [...c.querySelectorAll('.mheld img, .mline img')].filter(shown).length),
      abilityShown: chips.filter((c) => shown(c.querySelectorAll('.mline')[1])).length,
      broken: [...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth === 0).length,
      scrollWidth: document.documentElement.scrollWidth,
    };
  }, grid);
}

/** Six items that all have an icon, so "one icon per chip" is deterministic. */
const ITEMS = ['leftovers', 'life-orb', 'choice-band', 'focus-sash', 'sitrus-berry', 'choice-scarf'];

function assertGrid(where, m, cols, rows, width) {
  console.log(`  [${where}] ${JSON.stringify(m)}`);
  record(`${where}: item icon exactly once on each of 6 chips`, m.chips === 6 && m.icons.every((n) => n === 1), `icons=${JSON.stringify(m.icons)}`);
  record(`${where}: ${cols} columns x ${rows} rows`, m.cols === cols && m.rows === rows, `cols=${m.cols} rows=${m.rows}`);
  record(`${where}: equal tile sizes`, m.heights.length === 1 && m.widths.length === 1, `w=${m.widths} h=${m.heights}`);
  record(`${where}: ability name shown on every chip`, m.abilityShown === 6, `${m.abilityShown}/6`);
  record(`${where}: no horizontal overflow, no broken images`, m.scrollWidth === width && m.broken === 0, `scrollWidth=${m.scrollWidth} broken=${m.broken}`);
}

async function surfaces(page, label, cols, rows, width) {
  const lobby = await measure(page, '.members.preview');
  await page.locator('.grid2 > .panel').first().screenshot({ path: `${SHOTS}/chips2col-${mode}-${label}-lobby.png` });
  assertGrid(`${label} lobby preview`, lobby, cols, rows, width);
  await page.click('button:has-text("My teams")');
  await page.waitForSelector('.team-card');
  if (label === 'phone') await page.tap('.team-card:first-child .team-head');
  const teams = await measure(page, '.team-card:first-child .team-detail .members');
  await page.locator('.team-card:first-child').screenshot({ path: `${SHOTS}/chips2col-${mode}-${label}-teams.png` });
  assertGrid(`${label} My Teams detail`, teams, cols, rows, width);
}

// ---- desktop 1280: register, seed one team, check both surfaces ----
{
  const { ctx, page } = await open({ viewport: { width: 1280, height: 900 } }, '#btn-register');
  await page.click('button:has-text("My teams")');
  await page.click('#btn-random-team');
  await page.waitForSelector('text=Random team saved');
  const status = await page.evaluate(async (items) => {
    const auth = { authorization: `Bearer ${localStorage.getItem('arena.token')}`, 'content-type': 'application/json' };
    const [team] = await (await fetch('/api/teams', { headers: auth })).json();
    team.members.forEach((m, i) => { m.item = items[i]; });
    return (await fetch(`/api/teams/${team.id}`, { method: 'PUT', headers: auth, body: JSON.stringify(team) })).status;
  }, ITEMS);
  if (status !== 200) throw new Error(`seeding items failed: ${status}`);
  await page.reload();
  await page.waitForSelector('text=Players online');
  await surfaces(page, 'desktop', 6, 1, 1280);
  await ctx.close();
}

// ---- phone: Pixel 7 portrait ----
{
  const { ctx, page } = await open(devices['Pixel 7'], '#btn-login');
  await surfaces(page, 'phone', 2, 3, 412);
  // narrower than a Pixel 7, and mid-size (half-width lobby panel): still 2 x 3
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.click('button:has-text("← Lobby")').catch(() => {});
    const m = await measure(page, '.members.preview');
    record(`${width}px lobby preview: 2 columns x 3 rows, no overflow`, m.cols === 2 && m.rows === 3 && m.scrollWidth === width,
      `cols=${m.cols} rows=${m.rows} scrollWidth=${m.scrollWidth}`);
  }
  await ctx.close();
}

await browser.close();
if (errors.length) { console.log('PAGE ERRORS:', errors); process.exit(1); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
process.exit(bad.length ? 1 : 0);
