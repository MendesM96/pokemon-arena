// End-to-end proof for the Field Mart cart and in-battle item use (Medium/Hard) on a dev stack.
// Flow: register -> strong team with a sacrificial frail lead (snom faints in battle 1) ->
// the lobby shows NO money; starting a Hard challenge enters the pre-run shop space where the
// cart can already be filled (fixed per-run budget) -> win battle 1 (snom faints, the team takes
// damage) -> the cart carried over: add an Ether, then STOCK it as the battle inventory ->
// battle 2: the Items button is blocked while nothing is stocked, then lists the stocked items;
// a creature uses the Potion instead of a move (turn action, log line, heal) -> forfeit, run
// over, the fixed budget resets. Screenshots land in e2e/shots-shop/.
// Usage: node e2e/shop-proof.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5175';
const out = process.argv[3] ?? 'e2e/shots-shop';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e shop]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));

const browser = await chromium.launch();
const phone = await browser.newContext({ ...devices['Pixel 7'] }); // phone-first: 412px
const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } }); // mouse parity
const errors = [];
for (const [n, p] of [['phone', phone], ['desktop', desktop]]) {
  p.on('pageerror', (e) => errors.push(`${n} pageerror: ${e.message}\n${e.stack ?? ''}`));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`${n} console: ${m.text()}`));
}
const page = await phone.newPage();
await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'hard'); });

// --- battle auto-pilot: click the strongest-looking move (same autopilot as the gauntlet proof)
async function playBattle() {
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  return battleLoop();
}

async function battleLoop() {
  for (let i = 0; i < 2000; i++) {
    if (await page.$('#gauntlet-over')) return 'over';
    if (await page.$('#btn-gauntlet-next')) return 'gauntlet';
    // feat/gauntlet-continue: the outcome plays out first; the Continue overlay stands
    // between the KO and the run screen — press it, then judge from the run screen.
    if (await page.$('#btn-battle-continue')) {
      await page.click('#btn-battle-continue');
      await page.waitForSelector('#gauntlet-team');
      return (await page.$('#gauntlet-over')) ? 'over' : 'gauntlet';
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
        const power = Number(/(\d+)\s*·/.exec(meta)?.[1] ?? 0);
        const pp = Number(/(\d+)\/\d+ PP/.exec(meta)?.[1] ?? 0);
        const score = power + pp * 0.01;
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

const team = {
  name: 'Shop Breakers',
  members: [
    { species: 'snom', moves: ['facade', 'round', 'protect', 'endure'], item: 'cheri-berry', nature: 'hardy' },
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};

// --- register + team
await page.goto(base);
await page.fill('#login-user', `shop_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
log('registered shop_' + stamp);
const teamId = await page.evaluate(async (team) => {
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  return (await r.json()).id;
}, team);
log('team created', teamId);
await page.reload();
await page.waitForSelector('#team-select');

// The lobby itself shows no money anywhere: the budget lives in the shop spaces only.
if (await page.$('#money')) throw new Error('the lobby still shows a topbar money element');
log('lobby clean: no money display outside the shop spaces');

const budgetText = async () => (await page.$eval('#shop-budget', (el) => el.textContent)).trim();
const cartSize = async () => (await page.$$('.cartitem')).length;

/** Opens the pre-run shop space for the Kanto Elite Four on Hard (from the lobby). */
async function openPrep() {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click('#gdiff-kanto-elite-four-hard');
  await page.click('#gstart-kanto-elite-four');
  await page.waitForSelector('#btn-prep-begin');
}

/** Starts the run from the prep space. */
async function beginRun() {
  await page.click('#btn-prep-begin');
  await page.waitForSelector('#btn-gauntlet-next');
}

/** Reads the run screen's team pills with parsed numbers ("hp/max HP · PP cur/cur/..."). */
const teamPills = () => page.$$eval('#gauntlet-team .gmember', (ms) => ms.map((m) => {
  const tiny = m.querySelector('.tiny')?.textContent ?? '';
  const [hpPart] = tiny.split('· PP ');
  const [hp, maxHp] = hpPart.trim().replace(/\s*HP\s*$/, '').split('/').map(Number);
  return { species: m.dataset.species, hp, maxHp, fainted: m.className.includes('fainted') };
}));

// --- the prep space: the fixed money AND a working cart before the run starts.
// (The cart is stocked for battle 1 when the run begins — proved by shop-cart-qty.mjs; this
// proof's demo run keeps the prep cart EMPTY so the "stock between battles" path stays the
// one under test: the Items button must be blocked in battle 1 here.)
await openPrep();
const prepLine = await page.$eval('#prep-budget-line', (el) => el.textContent.trim());
log('prep budget line:', prepLine);
if (prepLine !== 'You will have $6,000 to spend on this run ($1,200 per opponent) · Hard') throw new Error(`prep budget line wrong: ${prepLine}`);
// The cart starts folded (shelves get the focus); open it to work with the lines.
if ((await page.$eval('#gauntlet-cart .carthead', (el) => el.getAttribute('aria-expanded'))) !== 'false') {
  throw new Error('the prep cart should start folded');
}
log('prep cart starts folded — opening it for the demo');
await page.click('#gauntlet-cart .carthead');
await page.waitForTimeout(200);
// The cart works before the run: revive + potion, with a removal in between, then cleared.
await page.click('.shopitem[data-item="revive"] .sibuy button:not([disabled])');
if ((await cartSize()) !== 1) throw new Error('the prep cart did not take the revive');
await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
if ((await cartSize()) !== 2) throw new Error('the prep cart did not take the potion');
await page.click('.cartitem[data-item="potion"] .cartx');
await page.waitForFunction(() => document.querySelectorAll('.cartitem').length === 1, {}, { timeout: 5000 });
log('removed the potion in the prep cart; re-adding it');
await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
if ((await cartSize()) !== 2) throw new Error('the re-added potion did not land');
await shot(page, '02-prep-space-with-cart');
await page.click('.cartitem[data-item="revive"] .cartx');
await page.waitForFunction(() => document.querySelectorAll('.cartitem').length === 1, {}, { timeout: 5000 });
await page.click('.cartitem[data-item="potion"] .cartx');
await page.waitForFunction(() => document.querySelectorAll('.cartitem').length === 0, {}, { timeout: 5000 });
log('prep cart cleared: the demo run starts with nothing stocked');
await beginRun();

// desktop pass of the same screens (mouse parity)
const dpage = await desktop.newPage();
await dpage.goto(base);
await dpage.fill('#login-user', `shopd_${stamp}`);
await dpage.fill('#login-pass', 'password123');
await dpage.click('#btn-register');
await dpage.waitForSelector('text=Players online');
await dpage.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
await dpage.screenshot({ path: `${out}/01-lobby-desktop.png`, fullPage: true }).then(() => log('shot 01-lobby-desktop'));
if (await dpage.$('#money')) throw new Error('desktop lobby shows money');
await dpage.evaluate(async (team) => {
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`desktop team create ${r.status}`);
}, team);
await dpage.reload();
await dpage.waitForSelector('#team-select');
await dpage.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
await dpage.click('#gdiff-kanto-elite-four-hard');
await dpage.click('#gstart-kanto-elite-four');
await dpage.waitForSelector('#btn-prep-begin');
await dpage.screenshot({ path: `${out}/03-prep-desktop.png`, fullPage: true }).then(() => log('shot 03-prep-desktop'));
await dpage.close();

// --- the demo run. Battle 1 first: the Items button is BLOCKED while nothing is stocked.
for (let attempt = 1; attempt <= 8; attempt++) {
  if (attempt > 1) { await openPrep(); await beginRun(); } // a lost run retries from battle 1 (the in-memory cart restarts too)
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  await page.waitForSelector('#controls .movebtn', { timeout: 30_000 });
  const btn1 = await page.$eval('#btn-items', (el) => ({ text: el.textContent ?? '', disabled: el.disabled }));
  log('battle 1 items button:', JSON.stringify(btn1));
  if (btn1.text !== 'Items (0)' || !btn1.disabled) throw new Error('the Items button should be blocked while nothing is stocked');
  const r = await battleLoop();
  log(`demo attempt ${attempt} battle 1: ${r}`);
  if (r !== 'gauntlet') { await page.waitForSelector('#gauntlet-over'); continue; }
  await page.waitForSelector('#gauntlet-shop');
  // The mart cart starts folded too (a confirmed stocking begins the next round closed).
  if ((await page.$eval('#gauntlet-cart .carthead', (el) => el.getAttribute('aria-expanded'))) !== 'false') {
    throw new Error('the mart cart should start folded between battles');
  }
  log('mart cart starts folded — opening it to stock the cart');
  await page.click('#gauntlet-cart .carthead');
  await page.waitForTimeout(200);
  const pills = await teamPills();
  log('team after battle 1:', JSON.stringify(pills));
  if (!pills.some((m) => m.fainted) || !pills.some((m) => !m.fainted && m.hp < m.maxHp)) {
    log('need a faint and a damaged survivor; retrying');
    continue;
  }

  // The prep cart (or a rebuilt one) carries into the run; make sure all three items are in it.
  const have = new Set(await page.$$eval('.cartitem', (rows) => rows.map((r) => r.dataset.item)));
  for (const item of ['revive', 'potion', 'ether']) {
    if (have.has(item)) continue;
    await page.click(`.shopitem[data-item="${item}"] .sibuy button:not([disabled])`);
    have.add(item);
    await page.waitForFunction((n) => document.querySelectorAll('.cartitem').length >= n, have.size, { timeout: 5000 });
  }
  if ((await cartSize()) !== 3) throw new Error(`the cart should hold revive + potion + ether (size ${await cartSize()})`);
  const budget0 = await budgetText();
  log('budget before stocking:', budget0);
  if (!/^\$2,000 of \$6,000 committed this run · \$4,000 left$/.test(budget0)) throw new Error(`unexpected budget line: ${budget0}`);
  await page.locator('#gauntlet-shop').screenshot({ path: `${out}/04-mart-cart.png` }).then(() => log('shot 04-mart-cart'));

  // --- stock the cart: it becomes the run's battle inventory.
  await page.click('#btn-cart-apply');
  await page.waitForFunction(() => !!document.querySelector('#stocked-items'), {}, { timeout: 10_000 });
  const budget1 = await budgetText();
  if (!/^\$2,000 of \$6,000 committed this run/.test(budget1)) throw new Error(`stocking did not commit: ${budget1}`);
  if ((await cartSize()) !== 0) throw new Error('the cart did not clear after stocking');
  log('stocked: ', await page.$eval('#stocked-items', (el) => el.textContent.trim()));

  // --- battle 2: the Items button lists the stock; a creature uses the Potion instead of a move.
  await shot(page, '05-carried-state-before-battle-2');
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  await page.waitForSelector('#controls .movebtn', { timeout: 30_000 });
  const itemsBtnText = await page.$eval('#btn-items', (el) => el.textContent);
  log('items button:', itemsBtnText);
  if (!/Items \(3\)/.test(itemsBtnText ?? '')) throw new Error(`expected the Items button to show 3 stocked items, saw ${itemsBtnText}`);
  await page.click('#btn-items');
  await page.waitForSelector('.itembtn');
  await shot(page, '06-item-picker');
  // pick the Potion, then its target: the neediest standing creature
  await page.click('.itembtn:has-text("Potion")');
  await page.waitForSelector('#controls .benchbtn[id^="itemtarget-"]');
  const targetIdx = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#controls .benchbtn[id^="itemtarget-"]:not([disabled])')];
    return btns.length ? btns[0].id.replace('itemtarget-', '') : null;
  });
  if (targetIdx === null) throw new Error('no valid potion target offered');
  log('potion target:', targetIdx);
  await page.click(`#itemtarget-${targetIdx}`);
  // the turn resolves with the item use; the log shows it
  await page.waitForFunction(() => /used the Potion/.test(document.querySelector('#battle-log')?.textContent ?? ''), {}, { timeout: 30_000 });
  log('in-battle item use confirmed in the battle log');
  await shot(page, '07-item-used-in-battle');
  // the stock shrank: the button now shows 2 (answering forced switches along the way)
  let shown = false;
  for (let i = 0; i < 6 && !shown; i++) {
    try {
      await page.waitForFunction(() => /Items \(2\)/.test(document.querySelector('#btn-items')?.textContent ?? ''), {}, { timeout: 5000 });
      shown = true;
    } catch {
      const forced = await page.$$('#controls .benchbtn');
      if (forced.length) { await forced[Math.floor(Math.random() * forced.length)].click(); await page.waitForTimeout(1200); }
    }
  }
  if (!shown) throw new Error('the Items button never showed the reduced stock');

  // --- end the run (forfeit through the modal)
  await page.click('#btn-forfeit');
  await page.waitForSelector('.modal .danger', { timeout: 5000 });
  await page.click('.modal .danger');
  await page.waitForSelector('#btn-battle-continue'); // the outcome overlay (feat/gauntlet-continue)
  await page.click('#btn-battle-continue');
  await page.waitForSelector('#gauntlet-over');
  await shot(page, '08-run-over');

  // --- back to the prep space: the money is fixed per challenge, the cart is gone.
  await page.click('#btn-gauntlet-lobby');
  await page.waitForSelector('#gauntlet-cards');
  await openPrep();
  if ((await page.$eval('#prep-budget', (el) => el.textContent.trim())) !== '$6,000 for this run') {
    throw new Error('prep budget changed after a run (money should be fixed per challenge)');
  }
  if ((await cartSize()) !== 0) throw new Error('the cart survived the run (it should have been stocked)');
  await shot(page, '09-prep-after-run');

  log('ALL SHOP PROOF STEPS PASSED');
  if (errors.length) { console.log('Browser errors:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log('screenshots saved to', out);
  await browser.close();
  process.exit(process.exitCode ?? 0);
}
throw new Error('no demo run with a faint and a damaged survivor within 8 attempts');
