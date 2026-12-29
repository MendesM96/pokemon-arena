// End-to-end proof for the Field Mart cart (Medium/Hard) on a dev stack.
// Flow: register -> strong team with a sacrificial frail lead (snom faints in battle 1) ->
// the lobby shows NO money; starting a Hard challenge enters the pre-run shop space (fixed
// per-run budget + price board) -> win battle 1 (snom faints, the team takes damage) ->
// build a CART (Revive + Potion + Ether), REMOVE an entry and re-add it (cart animations) ->
// apply the cart: the carried state mutates, the budget commits -> build an over-budget cart
// (a forced add past the cap) -> the server rejects the checkout with the run-budget message
// and nothing is applied (proven by a follow-up single-item checkout) -> start battle 2 and
// show the purchased state. Screenshots land in e2e/shots-shop/.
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
const committed = async () => Number((await budgetText()).split(' of ')[0].replace(/[$,]/g, ''));
const cartSize = async () => (await page.$$('.cartitem')).length;
const prepBudget = async () => (await page.$eval('#prep-budget', (el) => el.textContent)).trim();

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
  const [hpPart, ppPart] = tiny.split('· PP ');
  const [hp, maxHp] = hpPart.trim().replace(/\s*HP\s*$/, '').split('/').map(Number);
  const pp = (ppPart ?? '').trim().split('/').map(Number);
  return { species: m.dataset.species, hp, maxHp, pp, fainted: m.className.includes('fainted'), selected: m.className.includes(' sel') };
}));

/** Waits for a checkout to land: the budget line changes and the cart empties. */
async function afterCheckout(prevBudget) {
  await page.waitForFunction(
    (old) => document.querySelector('#shop-budget')?.textContent !== old
      && !document.querySelector('.cartitem'),
    prevBudget, { timeout: 10_000 },
  );
  return budgetText();
}

/** Clicks a member card by index (the cart's target selector). */
const pickMember = (i) => page.click(`#gauntlet-team .gmember:nth-child(${i + 1})`);

// --- the lobby routes Medium/Hard through the prep space: the fixed money shows there.
await openPrep();
const prepLine = await page.$eval('#prep-budget-line', (el) => el.textContent.trim());
log('prep budget line:', prepLine, '· header:', await prepBudget());
if (prepLine !== 'You will have $4,000 to spend on this run · Hard') throw new Error(`prep budget line wrong: ${prepLine}`);
if ((await prepBudget()) !== '$4,000 for this run') throw new Error(`prep header wrong: ${await prepBudget()}`);
if (await page.$('#prep-wallet')) throw new Error('prep space still shows a wallet element');
await shot(page, '02-prep-space');
await beginRun();

// desktop pass of the same two screens (mouse parity)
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

// --- the demo run. Win battle 1 (snom faints, others take damage), then the mart cart.
for (let attempt = 1; attempt <= 8; attempt++) {
  await openPrep();
  await beginRun();
  const r = await playBattle();
  log(`demo attempt ${attempt} battle 1: ${r}`);
  if (r !== 'gauntlet') continue;
  await page.waitForSelector('#gauntlet-shop');
  const pills = await teamPills();
  log('team after battle 1:', JSON.stringify(pills));
  const faintedIdx = pills.findIndex((m) => m.fainted);
  const hurtIdx = pills.findIndex((m) => !m.fainted && m.hp < m.maxHp);
  if (faintedIdx < 0 || hurtIdx < 0) {
    log(`need a faint and a damaged survivor, got ${faintedIdx}/${hurtIdx}; retrying`);
    continue;
  }

  // Shop open: the fixed budget, nothing committed yet.
  const budget0 = await budgetText();
  log('budget at shop open:', budget0);
  if (!/^\$0 of \$4,000 committed this run · \$4,000 left$/.test(budget0)) throw new Error(`unexpected budget line: ${budget0}`);

  // --- add a Revive for the fainted lead to the cart
  await pickMember(faintedIdx);
  await page.waitForSelector('#gauntlet-team .gmember.sel');
  await page.click('.shopitem[data-item="revive"] .sibuy button:not([disabled])');
  if ((await cartSize()) !== 1) throw new Error('revive did not land in the cart');
  if ((await committed()) !== 1500) throw new Error(`cart total wrong after revive: ${await budgetText()}`);
  const afterRevive = await teamPills();
  if (!afterRevive[faintedIdx].fainted) throw new Error('the cart applied the revive immediately (it must wait for checkout)');

  // --- add a Potion for the most damaged non-fainted member
  await pickMember(hurtIdx);
  const hpBefore = afterRevive[hurtIdx].hp;
  await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
  if ((await cartSize()) !== 2) throw new Error('potion did not land in the cart');
  if ((await committed()) !== 1900) throw new Error(`cart total wrong after potion: ${await budgetText()}`);
  await shot(page, '04-cart-with-items');

  // --- REMOVE the potion from the cart (the ✕), watch the total drop, then re-add it
  await page.click('.cartitem[data-item="potion"] .cartx');
  await page.waitForFunction(() => document.querySelectorAll('.cartitem').length === 1, {}, { timeout: 5000 });
  if ((await committed()) !== 1500) throw new Error(`cart total did not drop after removal: ${await budgetText()}`);
  log('removed the potion from the cart; total back to $1,500');
  await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
  if ((await cartSize()) !== 2) throw new Error('re-added potion did not land in the cart');

  // --- add an Ether for a depleted move slot (the card lists the selected member's moves)
  let etherPick = null;
  let dryMember = -1;
  for (const [i, m] of pills.entries()) {
    if (m.fainted) continue;
    await pickMember(i);
    etherPick = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.shopitem[data-item="ether"] .sibuy button')];
      for (const [j, b] of btns.entries()) {
        const mm = /· (\d+)\/(\d+) PP/.exec(b.textContent ?? '');
        if (mm && Number(mm[1]) < Number(mm[2]) && !b.disabled) return { j, cur: Number(mm[1]), max: Number(mm[2]) };
      }
      return null;
    });
    if (etherPick) { dryMember = i; break; }
  }
  if (!etherPick) throw new Error('no depleted move slot for the ether demo');
  log('ether target:', JSON.stringify({ member: dryMember, ...etherPick }));
  await page.click(`.shopitem[data-item="ether"] .sibuy button:nth-child(${etherPick.j + 1})`);
  if ((await cartSize()) !== 3) throw new Error('ether did not land in the cart');
  if ((await committed()) !== 2200) throw new Error(`cart total wrong after ether: ${await budgetText()}`);
  await page.locator('#gauntlet-cart').screenshot({ path: `${out}/05-cart-ready.png` }).then(() => log('shot 05-cart-ready'));

  // --- apply the cart: all-or-nothing, the carried state mutates, the budget commits
  const spentExpected = 2200;
  await page.click('#btn-cart-apply');
  const budget1 = await afterCheckout(budget0);
  if (!/^\$2,200 of \$4,000 committed this run · \$1,800 left$/.test(budget1)) throw new Error(`checkout did not commit the cart: ${budget1}`);
  const afterApply = await teamPills();
  log('after apply:', JSON.stringify(afterApply[faintedIdx]));
  if (afterApply[faintedIdx].fainted) throw new Error('checkout did not revive the member');
  if (afterApply[faintedIdx].hp !== Math.floor(afterApply[faintedIdx].maxHp / 2)) {
    throw new Error(`checkout did not bring the member back at half max HP (${afterApply[faintedIdx].hp}/${afterApply[faintedIdx].maxHp})`);
  }
  if (afterApply[hurtIdx].hp !== Math.min(afterApply[hurtIdx].maxHp, hpBefore + 50)) {
    throw new Error(`checkout did not heal the potion target exactly 50 HP (${hpBefore} -> ${afterApply[hurtIdx].hp})`);
  }
  await shot(page, '06-after-apply');

  // --- build an over-budget cart: the second add is client-disabled; force it through and the
  //     server rejects the checkout (all-or-nothing), leaving the budget untouched.
  await pickMember(faintedIdx);
  await page.click('.shopitem[data-item="full-restore"] .sibuy button:not([disabled])'); // $1,200 -> $3,400 committed
  if ((await committed()) !== 3400) throw new Error(`cart total wrong after full restore: ${await budgetText()}`);
  await page.evaluate(() => { // elixir $900 would push to $4,300: undo the client guard
    const btn = document.querySelector('.shopitem[data-item="elixir"] .sibuy button');
    if (!btn) throw new Error('elixir card missing');
    btn.disabled = false;
  });
  await page.click('.shopitem[data-item="elixir"] .sibuy button');
  if ((await cartSize()) !== 2) throw new Error('the forced elixir did not land in the cart');
  if ((await committed()) !== 4300) throw new Error(`cart total wrong after forced elixir: ${await budgetText()}`);
  await page.locator('#gauntlet-shop').screenshot({ path: `${out}/07-cart-over-budget.png` }).then(() => log('shot 07-cart-over-budget'));
  const spendBefore = await budgetText();
  await page.click('#btn-cart-apply');
  const toast = await page.waitForSelector('#toasts .toast.err', { timeout: 10_000 });
  const rejection = (await toast.textContent()) ?? '';
  log('over-budget checkout rejection:', rejection);
  const leftAtReject = 4000 - 2200 - 1200; // the first entry validated fine; the second hit the cap
  if (!rejection.includes(`Run budget: only $${leftAtReject.toLocaleString('en-US')} of $4,000 left this run`)) {
    throw new Error(`unexpected rejection: ${rejection}`);
  }
  await shot(page, '08-overspend-rejected-server');
  if ((await budgetText()) !== spendBefore) throw new Error('the rejected checkout changed the budget');
  if ((await cartSize()) !== 2) throw new Error('the rejected checkout cleared the cart');

  // --- empty the over-budget cart, then one honest entry: the budget math proves the rejected
  //     cart applied NOTHING (the potion succeeds, so the full restore never landed).
  await page.click('.cartitem[data-item="full-restore"] .cartx');
  await page.waitForFunction(() => document.querySelectorAll('.cartitem').length === 1, {}, { timeout: 5000 });
  await page.click('.cartitem[data-item="elixir"] .cartx');
  await page.waitForFunction(() => !document.querySelector('.cartitem'), {}, { timeout: 5000 });
  await pickMember(faintedIdx);
  await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
  await page.click('#btn-cart-apply');
  const budget2 = await afterCheckout(spendBefore);
  if (!/^\$2,600 of \$4,000 committed this run/.test(budget2)) throw new Error(`follow-up checkout wrong: ${budget2}`);
  const afterHonest = await teamPills();
  if (afterHonest[faintedIdx].hp !== Math.min(afterHonest[faintedIdx].maxHp, 52 + 50)) {
    throw new Error(`the rejected cart leaked into the state (${afterHonest[faintedIdx].hp})`);
  }
  log('all-or-nothing proven: rejected cart applied nothing, honest cart applied');

  // --- start battle 2: the purchased state is what the battle receives.
  await shot(page, '09-carried-state-before-battle-2');
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await shot(page, '10-battle-2-started');
  // end the run (forfeit through the modal)
  await page.click('#btn-forfeit');
  await page.waitForSelector('.modal .danger', { timeout: 5000 });
  await page.click('.modal .danger');
  await page.waitForSelector('#gauntlet-over');
  await shot(page, '11-run-over');

  // --- back to the prep space: the money is fixed per challenge, nothing persisted.
  await page.click('#btn-gauntlet-lobby');
  await page.waitForSelector('#gauntlet-cards');
  await openPrep();
  if ((await prepBudget()) !== '$4,000 for this run') throw new Error('prep budget changed after a run (money should be fixed per challenge)');
  await shot(page, '12-prep-after-run');

  log('ALL SHOP PROOF STEPS PASSED');
  if (errors.length) { console.log('Browser errors:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log('screenshots saved to', out);
  await browser.close();
  process.exit(process.exitCode ?? 0);
}
throw new Error('no demo run with a faint and a damaged survivor within 8 attempts');
