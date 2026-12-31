// Live Playwright proof for the gauntlet cart's quantity counter and removal rule:
// 1. PREP shop (before the run): adding the same item twice merges into ONE cart line with
//    a ×2 counter (no duplicate rows), the committed total counts both units;
// 2. removing a unit decrements the counter (the row only goes when it reaches 0);
// 3. the run starts with the cart stocked for battle 1 (the Field bag lists it); after
//    winning battle 1 the between-battles mart cart is add-only: no remove buttons, the
//    removal note is shown, and adding the same item again still merges into the same line;
// 3b. a stocked item is used directly on the team between battles (the Field bag): the
//     carried HP pill improves and the unit is consumed;
// 4. the checkout sends the quantity line and the server stocks one inventory unit per
//    counter (Stocked for battle: Potion, Potion, Potion).
// Screenshots land in e2e/shots-cart/.
// Usage: node e2e/shop-cart-qty.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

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
const sockets = []; // every live WebSocket of the page (the last one is the current connection)
page.on('websocket', (ws) => sockets.push(ws));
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
  header: document.querySelector('#gauntlet-cart .carthead b')?.textContent ?? '',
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
// The cart starts FOLDED: one header line, the shelves get the focus. Open it to work with it.
const folded = await page.evaluate(() => ({
  rows: document.querySelectorAll('#gauntlet-cart .cartitem').length,
  expanded: document.querySelector('#gauntlet-cart .carthead')?.getAttribute('aria-expanded') ?? '',
  apply: !!document.querySelector('#btn-cart-apply'),
}));
record('1. the prep cart starts folded (counts on the header, body hidden)',
  folded.rows === 0 && folded.expanded === 'false' && !folded.apply, JSON.stringify(folded));
await page.click('#gauntlet-cart .carthead');
await page.waitForTimeout(200);
await addToCart('potion');
await addToCart('potion'); // a repeated pick: merges into the same line
let c = await cart();
record('1. two picks of the same item merge into one cart line', c.rows.length === 1 && c.rows[0].item === 'potion',
  JSON.stringify(c.rows));
record('1. the line shows a ×2 counter and the doubled price', c.rows[0].qty === '×2' && c.rows[0].price === '$400',
  `${c.rows[0].qty} ${c.rows[0].price}`);
record('1. the header counts units and the committed total', c.header.includes('Cart (2)') && c.committed.includes('$400 of $6,000'),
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
// The page must stay where the user was: adding/removing repaints the panel in place.
// Scroll deep (to the last shelf), then click via an in-page dispatch so Playwright's own
// actionability scrolling cannot mask the app's behavior.
await page.locator('.shopitem[data-item="revive"]').scrollIntoViewIfNeeded();
await page.waitForTimeout(150);
const scrollBefore = await page.evaluate(() => window.scrollY);
await page.$eval('.shopitem[data-item="potion"] .buy', (b) => b.click());
await page.waitForTimeout(250);
const scrollAfter = await page.evaluate(() => window.scrollY);
record('2. adding to the cart does NOT scroll the page (stays in place)',
  scrollBefore > 200 && scrollAfter > scrollBefore - 60 && scrollAfter > 100, `scrollY ${scrollBefore} -> ${scrollAfter}`);
await page.$eval('.cartitem[data-item="potion"] .cartx', (b) => b.click());
await page.waitForTimeout(400);
const scrollAfterRemove = await page.evaluate(() => window.scrollY);
record('2. removing from the cart does NOT scroll the page either',
  scrollAfterRemove > 100, `scrollY ${scrollAfterRemove}`);
c = await cart(); // the scroll-test add + remove net out: the cart is back to ×2
record('2. the cart is back to ×2 for battle 1', c.rows.length === 1 && c.rows[0].qty === '×2', JSON.stringify(c.rows));

// 2b. the cart folds away so the user can focus on the shelves (and unfolds again).
await page.click('#gauntlet-cart .carthead');
await page.waitForTimeout(200);
const collapsed = await page.evaluate(() => ({
  rows: document.querySelectorAll('#gauntlet-cart .cartitem').length,
  apply: !!document.querySelector('#btn-cart-apply'),
  head: document.querySelector('#gauntlet-cart .carthead')?.textContent ?? '',
  expanded: document.querySelector('#gauntlet-cart .carthead')?.getAttribute('aria-expanded') ?? '',
}));
record('2b. the cart collapses to its header (rows and buttons hidden, counts kept)',
  collapsed.rows === 0 && !collapsed.apply && /Cart \(2\)/.test(collapsed.head) && collapsed.expanded === 'false',
  JSON.stringify(collapsed));
await shot(page, '05-cart-collapsed');
await addToCart('ether'); // adding while collapsed: the header updates, nothing forces it open
await page.waitForTimeout(250);
const stillCollapsed = await cart();
record('2b. adding while collapsed updates the header count only', stillCollapsed.rows.length === 0
  && stillCollapsed.header.includes('Cart (3)'), JSON.stringify(stillCollapsed));
await page.click('#gauntlet-cart .carthead');
await page.waitForTimeout(200);
const reopened = await cart();
record('2b. reopening shows the lines again (ether merged in while folded)',
  reopened.rows.length === 2 && reopened.header.includes('Cart (3)'), JSON.stringify(reopened));
await removeOne('ether'); // back to just the ×2 potions for the rest of the proof
await page.waitForTimeout(400);
await shot(page, '02-prep-cart-after-removals');

// --- 3: the run starts with the cart stocked for battle 1; after battle 1 the mart cart is add-only
/** Plays the current battle with the autopilot; true when the run screen (a win) came back. */
async function winBattle1() {
  for (let i = 0; i < 2500; i++) {
    if (await page.$('#btn-gauntlet-next')) return true;
    if (await page.$('#gauntlet-over')) return false; // lost the run
    // feat/gauntlet-continue: the outcome plays out first; the Continue overlay stands
    // between the KO and the run screen — press it, then judge from the run screen.
    if (await page.$('#btn-battle-continue')) {
      await page.click('#btn-battle-continue');
      await page.waitForSelector('#gauntlet-team');
      return !(await page.$('#gauntlet-over'));
    }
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
  throw new Error('battle loop stalled');
}

let between = false;
for (let attempt = 1; attempt <= 8 && !between; attempt++) {
  log(`attempt ${attempt}: winning battle 1`);
  await page.click('#btn-prep-begin'); // the run starts; the run screen shows first
  await page.waitForSelector('#btn-gauntlet-next');
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas');
  await page.waitForSelector('#controls .movebtn', { timeout: 30_000 });
  const items1 = await page.$eval('#btn-items', (el) => el.textContent).catch(() => null);
  record(`3. battle 1 is fought with the stocked prep cart (attempt ${attempt})`,
    !!items1 && items1.includes('Items (2)'), items1 ?? 'no Items button');
  between = await winBattle1();
  if (!between) { await openPrep(); await addToCart('potion'); await addToCart('potion'); }
}
if (!between) throw new Error('no hard run won battle 1 within 8 attempts');

// --- 3 … 4: the between-battles proof. Needs a hurt member after the win (the bag heal has to
// move a real number) — a pristine win replays the whole run instead of failing.
let bagDone = false;
for (let proofAttempt = 1; proofAttempt <= 8 && !bagDone; proofAttempt++) {
  if (proofAttempt > 1) {
    log(`proof attempt ${proofAttempt}: the last win left nobody hurt; replaying`);
    await openPrep();
    await addToCart('potion');
    await addToCart('potion');
    let won = false;
    for (let attempt = 1; attempt <= 8 && !won; attempt++) {
      await page.click('#btn-prep-begin');
      await page.waitForSelector('#btn-gauntlet-next');
      await page.click('#btn-gauntlet-next');
      await page.waitForSelector('#battle-canvas canvas');
      won = await winBattle1();
      if (!won) { await openPrep(); await addToCart('potion'); await addToCart('potion'); }
    }
    if (!won) throw new Error('no hard run won battle 1 within 8 attempts (replay)');
  }  await page.waitForSelector('#gauntlet-shop');
  // The mart cart starts folded too (every confirmed stocking begins a closed round).
  const martFolded = await page.evaluate(() => ({
    rows: document.querySelectorAll('#gauntlet-cart .cartitem').length,
    expanded: document.querySelector('#gauntlet-cart .carthead')?.getAttribute('aria-expanded') ?? '',
  }));
  record('3. the mart cart starts folded as well', martFolded.rows === 0 && martFolded.expanded === 'false',
    JSON.stringify(martFolded));
  await page.click('#gauntlet-cart .carthead');
  await page.waitForTimeout(200);
  // The prep cart was stocked at run start: the Field bag lists it for battle 1.
  const bag = () => page.evaluate(() => ({
    panel: !!document.querySelector('#gauntlet-bag .gbag'),
    buttons: [...document.querySelectorAll('#gauntlet-bag .itembtn')].map((b) => ({ text: b.textContent, disabled: b.disabled })),
  }));
  const bag0 = await bag();
  record('3. the run screen shows the stocked prep cart in the Field bag',
    bag0.panel && bag0.buttons.some((b) => b.text.includes('Potion') && b.text.includes('×2')),
    JSON.stringify(bag0));
  c = await cart();
  record('3. the mart cart itself starts empty (the prep cart was stocked, not carried)', c.rows.length === 0,
    JSON.stringify(c.rows));
  const note = await page.evaluate(() => [...document.querySelectorAll('#gauntlet-cart .muted.tiny')].some((n) => n.textContent.includes('add-only between battles')));
  record('3. the cart explains the rule (add-only between battles)', note);
  await addToCart('potion');
  c = await cart();
  record('3. adding between battles merges into its own line (×1, add-only)', c.rows.length === 1 && c.rows[0].qty === '×1' && !c.rows[0].removable,
    JSON.stringify(c.rows));
  await shot(page, '03-between-battles-cart-add-only');

  // 3b. the Field bag: use one of the stocked potions on a hurt member between battles.
  const pill = () => page.evaluate(() => [...document.querySelectorAll('#gauntlet-team .gmember')].map((m) => ({
    idx: Number(m.dataset.idx), species: m.dataset.species,
    tiny: m.querySelector('.muted.tiny')?.textContent ?? '',
    fainted: m.className.includes('fainted'),
  })));
  const hpOf = (t) => Number(/(\d+)\/(\d+)/.exec(t)?.[1]);
  const hurt = (await pill()).find((m) => !m.fainted && hpOf(m.tiny) < Number(/(\d+)\/(\d+)/.exec(m.tiny)?.[2]));
  if (!hurt) continue; // a pristine win: replay the run with a fresh attempt
  const beforeHp = hpOf(hurt.tiny);
  await page.click('#gauntlet-bag .itembtn:not([disabled])'); // the Potion ×2 button
  const pickable = await page.evaluate(() => [...document.querySelectorAll('#gauntlet-team .gmember')].every((m) => m.className.includes('pickable')));
  record('3b. picking a bag item makes the team rows pickable', pickable);
  await page.click(`#gauntlet-team .gmember[data-idx="${hurt.idx}"]`);
  // The echo re-renders the run screen: wait for the healed pill, then check the bag.
  const deadline = Date.now() + 6000;
  let after = null;
  while (Date.now() < deadline) {
    after = await pill();
    const healed = after.find((m) => m.idx === hurt.idx);
    if (hpOf(healed.tiny) !== beforeHp) break;
    await page.waitForTimeout(150);
  }
  const healed = after.find((m) => m.idx === hurt.idx);
  const afterHp = hpOf(healed.tiny);
  record('3b. the used potion healed the picked member (+50, capped)', afterHp === Math.min(Number(/(\d+)\/(\d+)/.exec(healed.tiny)?.[2]), beforeHp + 50),
    `${hurt.species} ${beforeHp} -> ${afterHp}`);
  const bag1 = await bag();
  record('3b. the used unit left the bag (one Potion left, no ×2)', bag1.buttons.some((b) => b.text.includes('Potion') && !b.text.includes('×2')),
    JSON.stringify(bag1.buttons));
  await shot(page, '04-field-bag-used');

  // --- 4: checkout stocks one unit per counter
  await page.click('#btn-cart-apply');
  const stockedDeadline = Date.now() + 8000;
  let stocked = '';
  while (Date.now() < stockedDeadline) {
    stocked = await page.evaluate(() => document.getElementById('stocked-items')?.textContent ?? '');
    if (stocked.includes('Potion, Potion')) break; // 1 in the bag + 1 newly stocked
    await page.waitForTimeout(150);
  }
  record('4. the checkout stocks one unit per counter (2 potions total)', stocked.includes('Potion, Potion'), stocked);
  bagDone = true;
}
if (!bagDone) throw new Error('no run with a hurt member after battle 1 within 8 attempts');
await page.click('#btn-gauntlet-next');
await page.waitForSelector('#battle-canvas canvas');
await page.click('#btn-forfeit');
await page.waitForSelector('.modal .danger', { timeout: 5000 });
await page.click('.modal .danger');
await page.waitForSelector('#btn-battle-continue'); // the outcome overlay (feat/gauntlet-continue)
await page.click('#btn-battle-continue');
await page.waitForSelector('#gauntlet-over');

// --- 5: a dead connection + wiped memory runs (server restart) must NOT leave a stale run
// screen. Restart the dev server (tsx watch): the socket dies and the memory run is lost —
// the exact scenario behind "No gauntlet is running" errors on a still-open run screen.
await openPrep();
await addToCart('potion');
await addToCart('potion');
await page.click('#btn-prep-begin');
await page.waitForSelector('#gauntlet-bag .gbag');
const sockCount = sockets.length;
execSync('touch server/src/index.ts'); // tsx watch restarts the server
let sawReconnect = false;
const staleDeadline = Date.now() + 25_000;
let stale = null;
while (Date.now() < staleDeadline) {
  const now = await page.evaluate(() => ({
    runScreen: !!document.querySelector('#gauntlet-team'),
    lobby: !!document.querySelector('#gauntlet-cards'),
    login: !!document.querySelector('#login-user'),
  }));
  if (sockets.length > sockCount) sawReconnect = true;
  if (sawReconnect) { stale = now; if (!now.runScreen) break; }
  await page.waitForTimeout(250);
}
// The dev server rotates its token secret on restart, so the client may come back logged
// out (login screen) — in production the token survives and the lobby is shown. Either way
// the stale run screen must be gone.
record('5. a dead connection abandons the run and leaves NO stale run screen',
  sawReconnect && !!stale && !stale.runScreen && (stale.lobby || stale.login),
  `reconnected=${sawReconnect} screen=${JSON.stringify(stale)}`);
await ctx.close();
await browser.close();
if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
if (bad.length || errors.length) process.exit(1);
