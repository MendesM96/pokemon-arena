// Live Playwright proof for the gauntlet cart's quantity counter and removal rule:
// 1. PREP shop (before the run): adding the same item twice merges into ONE cart line with
//    a ×2 counter (no duplicate rows), the committed total counts both units;
// 2. removing a unit decrements the counter (the row only goes when it reaches 0);
// 3. the run starts with the cart carried over; after winning battle 1 the between-battles
//    mart shows the cart as ADD-ONLY: no remove buttons, the removal note is shown, and
//    adding the same item again still merges into the same line (×3);
// 4. the checkout sends the quantity line and the server stocks one inventory unit per
//    counter (Stocked for battle: Potion, Potion, Potion).
// Screenshots land in e2e/shots-cart/.
// Usage: node e2e/shop-cart-qty.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-cart';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e cart]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'hard'); });

// --- register + a strong hand-built team through the REST api
const name = `cart_${stamp}`;
await page.goto(base);
await page.fill('#login-user', name);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');

const team = {
  name: 'Cart Brigade',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};
await page.evaluate(async (team) => {
  const token = localStorage.getItem('arena.token');
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
}, team);
await page.reload();
await page.waitForSelector('#team-select');

/** The cart as rendered: one row per item id, with its counter chip and the header total. */
const cart = () => page.evaluate(() => ({
  header: document.querySelector('#gauntlet-cart .row b')?.textContent ?? '',
  committed: document.querySelector('#gauntlet-cart .shopwallet')?.textContent ?? '',
  rows: [...document.querySelectorAll('#gauntlet-cart .cartitem')].map((r) => ({
    item: r.dataset.item,
    qty: r.querySelector('.cartqty')?.textContent ?? '×1',
    price: r.querySelector('.price')?.textContent ?? '',
    removable: !!r.querySelector('.cartx'),
  })),
}));

const addToCart = (item) => page.click(`.shopitem[data-item="${item}"] .buy`);
const removeOne = (item) => page.click(`.cartitem[data-item="${item}"] .cartx`);

// --- 1 + 2: the PREP shop — merging, the counter, and per-unit removal
async function openPrep() {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click('#gdiff-kanto-elite-four-hard');
  await page.click('#gstart-kanto-elite-four');
  await page.waitForSelector('#gauntlet-prep');
}

await openPrep();
await addToCart('potion');
await addToCart('potion'); // a repeated pick: merges into the same line
let c = await cart();
record('1. two picks of the same item merge into one cart line', c.rows.length === 1 && c.rows[0].item === 'potion',
  JSON.stringify(c.rows));
record('1. the line shows a ×2 counter and the doubled price', c.rows[0].qty === '×2' && c.rows[0].price === '$400',
  `${c.rows[0].qty} ${c.rows[0].price}`);
record('1. the header counts units and the committed total', c.header.includes('Cart (2)') && c.committed.includes('$400 of $4,000'),
  `${c.header} · ${c.committed}`);
await addToCart('ether');
c = await cart();
record('1. a different item gets its own line', c.rows.length === 2 && c.rows[1].item === 'ether' && c.rows[1].qty === '×1',
  JSON.stringify(c.rows.map((r) => `${r.item}${r.qty}`)));
await shot(page, '01-prep-cart-merged');

await removeOne('potion'); // one unit of the ×2 line comes out
await page.waitForTimeout(350); // the repaint after the decrement
c = await cart();
record('2. removing decrements the counter (line stays)', c.rows.length === 2 && c.rows[0].qty === '×1'
  && c.rows[0].price === '$200' && c.header.includes('Cart (2)'),
  JSON.stringify(c.rows) + ' · ' + c.header);
await removeOne('ether'); // a ×1 line goes entirely
await page.waitForTimeout(400); // the row-out animation
c = await cart();
record('2. removing the last unit of a line drops the row', c.rows.length === 1 && c.rows[0].item === 'potion',
  JSON.stringify(c.rows));
record('2. prep cart rows are removable', c.rows.every((r) => r.removable));
await addToCart('potion');
c = await cart();
record('2. adding again re-merges into the existing line (×2)', c.rows.length === 1 && c.rows[0].qty === '×2',
  JSON.stringify(c.rows));
await shot(page, '02-prep-cart-after-removals');

// --- 3: the run starts with the carried cart; after battle 1 the mart cart is add-only
let between = false;
for (let attempt = 1; attempt <= 8 && !between; attempt++) {
  log(`attempt ${attempt}: winning battle 1`);
  await page.click('#btn-prep-begin'); // the run starts; the run screen shows first
  await page.waitForSelector('#btn-gauntlet-next');
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas');
  for (let i = 0; i < 2500; i++) {
    if (await page.$('#btn-gauntlet-next')) { between = true; break; }
    if (await page.$('#gauntlet-over')) break; // lost the run: retry from the prep shop
    const forced = await page.$$('#controls .benchbtn');
    const moves = await page.$$('#controls .movebtn:not([disabled])');
    if (forced.length && !moves.length) { await forced[Math.floor(Math.random() * forced.length)].click(); continue; }
    if (!moves.length) { await page.waitForTimeout(250); continue; }
    const pick = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#controls .movebtn:not([disabled])')];
      if (!btns.length) return null;
      let best = 0, bestScore = -1;
      btns.forEach((b, i) => {
        const meta = b.querySelector('.meta')?.textContent ?? '';
        const score = Number(/(\d+)\s*·/.exec(meta)?.[1] ?? 0) + Number(/(\d+)\/\d+ PP/.exec(meta)?.[1] ?? 0) * 0.01;
        if (score > bestScore) { bestScore = score; best = i; }
      });
      return best;
    });
    if (pick === null) { await page.waitForTimeout(250); continue; }
    await (await page.$$('#controls .movebtn:not([disabled])'))[pick].click();
    await page.waitForTimeout(150);
  }
  if (!between) { await openPrep(); await addToCart('potion'); await addToCart('potion'); }
}
if (!between) throw new Error('no hard run won battle 1 within 8 attempts');
await page.waitForSelector('#gauntlet-shop');
c = await cart();
record('3. the prep cart carried into the run (one potion line, ×2)', c.rows.length === 1 && c.rows[0].item === 'potion' && c.rows[0].qty === '×2',
  JSON.stringify(c.rows));
record('3. between battles the cart is add-only: no remove buttons', c.rows.length > 0 && c.rows.every((r) => !r.removable),
  JSON.stringify(c.rows.map((r) => `${r.item}${r.qty} removable=${r.removable}`)));
const note = await page.evaluate(() => [...document.querySelectorAll('#gauntlet-cart .muted.tiny')].some((n) => n.textContent.includes('add-only between battles')));
record('3. the cart explains the rule (add-only between battles)', note);
await addToCart('potion');
c = await cart();
record('3. adding between battles still merges into the same line (×3)', c.rows.length === 1 && c.rows[0].qty === '×3',
  JSON.stringify(c.rows));
await shot(page, '03-between-battles-cart-add-only');

// --- 4: checkout stocks one unit per counter
await page.click('#btn-cart-apply');
await page.waitForSelector('#stocked-items');
const stocked = await page.evaluate(() => document.getElementById('stocked-items')?.textContent ?? '');
record('4. the checkout stocks one unit per counter (3 potions)', stocked.includes('Potion, Potion, Potion'), stocked);
await page.click('#btn-gauntlet-next');
await page.waitForSelector('#battle-canvas canvas');
await page.click('#btn-forfeit');
await page.waitForSelector('.modal .danger', { timeout: 5000 });
await page.click('.modal .danger');
await page.waitForSelector('#gauntlet-over');
await ctx.close();
await browser.close();

if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
if (bad.length || errors.length) process.exit(1);
