// End-to-end proof for the between-battle gauntlet shop (Medium/Hard) on a dev stack.
// Flow: register -> strong team with a sacrificial frail lead (snom faints in battle 1) ->
// bank battle-1 wins on Hard until the wallet clears the $4,000 run cap -> demo run:
// win battle 1 (snom faints, the team takes damage) -> shop phase -> buy Revive + Potion +
// Ether (wallet deduction visible) -> carried state proof -> spend up to the cap -> an
// overspending buy is rejected by the server ("Run budget: only $X of $4,000 left this run")
// over a raw websocket (the UI already disables the buttons) -> start battle 2 and show the
// purchased state. Screenshots land in e2e/shots-shop/.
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

const walletText = async () => (await page.$eval('#money', (el) => el.textContent)).trim();
log('topbar wallet at start:', await walletText());
if ((await walletText()) !== '$2,000') throw new Error(`expected the $2,000 starting balance in the topbar, saw ${await walletText()}`);
await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
await shot(page, '01-lobby-wallet-2000');

// desktop pass of the same lobby (mouse parity)
const dpage = await desktop.newPage();
await dpage.goto(base);
await dpage.fill('#login-user', `shopd_${stamp}`);
await dpage.fill('#login-pass', 'password123');
await dpage.click('#btn-register');
await dpage.waitForSelector('text=Players online');
await dpage.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
await dpage.screenshot({ path: `${out}/01b-lobby-desktop.png`, fullPage: true }).then(() => log('shot 01b-lobby-desktop'));
if ((await dpage.$eval('#money', (el) => el.textContent)) !== '$2,000') throw new Error('desktop topbar wallet missing');
await dpage.close();

/** Starts (or replaces) a gauntlet run from the lobby. */
async function startRun() {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click('#gdiff-kanto-elite-four-hard');
  await page.click('#gstart-kanto-elite-four');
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

const budgetText = async () => (await page.$eval('#shop-budget', (el) => el.textContent)).trim();

/** Waits for a challengeState-driven re-render of the budget line. */
async function afterBuy(prev) {
  await page.waitForFunction(
    (old) => document.querySelector('#shop-budget')?.textContent !== old,
    prev, { timeout: 10_000 },
  );
  return budgetText();
}

/** Clicks a member card by index (the shop's target selector). */
const pickMember = (i) => page.click(`#gauntlet-team .gmember:nth-child(${i + 1})`);

// --- Phase 1: bank battle-1 wins (no spending) until the wallet clears the $4,000 run cap.
let wins = 0;
while (wins < 7) {
  await startRun();
  const r = await playBattle();
  if (r !== 'gauntlet') { log('banking run lost; retrying'); continue; }
  wins++;
  log(`banked battle-1 win #${wins}, wallet now ${await walletText()}`);
}
// wallet: $2,000 + 7 × $500 = $5,500

// --- Phase 2: the demo run. Win battle 1 (snom faints, others take damage), then the shop.
for (let attempt = 1; attempt <= 8; attempt++) {
  await startRun();
  const r = await playBattle();
  log(`demo attempt ${attempt} battle 1: ${r}`);
  if (r !== 'gauntlet') continue;
  await page.waitForSelector('#gauntlet-shop');
  const pills = await teamPills();
  log('team after battle 1:', JSON.stringify(pills));
  if (!pills.some((m) => m.fainted)) { log('no faint this win; retrying (the Revive demo needs one)'); continue; }
  const faintedCount = pills.filter((m) => m.fainted).length;
  const damaged = pills.filter((m) => !m.fainted && m.hp < m.maxHp).length;
  if (faintedCount < 2 || damaged < 1) {
    log(`need ≥2 fainted (Revives to fill the cap) and ≥1 damaged survivor, got ${faintedCount}/${damaged}; retrying`);
    continue;
  }

  // Shop phase open: budget meter at $0 of $4,000; wallet $6,000 ($5,500 + $500 battle win).
  const budget0 = await budgetText();
  log('budget at shop open:', budget0, '· topbar wallet:', await walletText());
  if (!/^\$0 of \$4,000 spent this run/.test(budget0)) throw new Error(`unexpected budget line: ${budget0}`);
  if ((await walletText()) !== '$6,000') throw new Error(`expected $6,000 in the topbar ($5,500 + $500 battle win), saw ${await walletText()}`);
  await shot(page, '02-shop-panel-open');
  await page.locator('#gauntlet-shop').screenshot({ path: `${out}/03-budget-meter-zero.png` }).then(() => log('shot 03-budget-meter-zero'));

  // --- buy the Revive for the fainted lead (snom)
  const faintedIdx = pills.findIndex((m) => m.fainted);
  await pickMember(faintedIdx);
  await page.waitForSelector('#gauntlet-team .gmember.sel');
  await page.click('.shopitem[data-item="revive"] .sibuy button:not([disabled])');
  const budget1 = await afterBuy(budget0);
  const afterRevive = await teamPills();
  log('after revive:', JSON.stringify(afterRevive[faintedIdx]));
  if (afterRevive[faintedIdx].fainted) throw new Error('revive did not unfaint the member');
  if (afterRevive[faintedIdx].hp !== Math.floor(afterRevive[faintedIdx].maxHp / 2)) {
    throw new Error(`revive did not bring the member back at half max HP (${afterRevive[faintedIdx].hp}/${afterRevive[faintedIdx].maxHp})`);
  }
  log('budget after revive:', budget1);
  if (!/^\$1,500 of \$4,000 spent this run/.test(budget1)) throw new Error(`revive not reflected in the budget meter: ${budget1}`);
  if ((await walletText()) !== '$4,500') throw new Error(`wallet after revive should be $4,500, saw ${await walletText()}`);

  // --- buy a Potion for the most damaged non-fainted member (heals exactly 50 HP)
  const hurtIdx = afterRevive.findIndex((m) => !m.fainted && m.hp < m.maxHp);
  await pickMember(hurtIdx);
  const hpBefore = afterRevive[hurtIdx].hp;
  await page.click('.shopitem[data-item="potion"] .sibuy button:not([disabled])');
  const budget2 = await afterBuy(budget1);
  const afterPotion = await teamPills();
  const hpAfter = afterPotion[hurtIdx].hp;
  log(`potion on #${hurtIdx}: ${hpBefore} -> ${hpAfter}`);
  if (hpAfter !== Math.min(afterPotion[hurtIdx].maxHp, hpBefore + 50)) {
    throw new Error(`potion did not heal exactly 50 HP (${hpBefore} -> ${hpAfter})`);
  }
  if (!/^\$1,900 of \$4,000 spent this run/.test(budget2)) throw new Error(`potion not reflected in the budget meter: ${budget2}`);

  // --- buy an Ether for a depleted move slot (restores one move's PP fully): the card lists
  //     the selected member's moves with their live PP, so scan members until one has a slot.
  let etherPick = null;
  let dryMember = -1;
  for (const [i, m] of afterPotion.entries()) {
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
  const budget3 = await afterBuy(budget2);
  const afterEther = await teamPills();
  if (afterEther[dryMember].pp[etherPick.j] !== etherPick.max) {
    throw new Error(`ether did not fill the move slot (${afterEther[dryMember].pp[etherPick.j]} != ${etherPick.max})`);
  }
  log('after ether: PP now', JSON.stringify(afterEther[dryMember].pp));
  if (!/^\$2,200 of \$4,000 spent this run/.test(budget3)) throw new Error(`ether not reflected in the budget meter: ${budget3}`);
  if ((await walletText()) !== '$3,800') throw new Error(`wallet after the three buys should be $3,800, saw ${await walletText()}`);
  await shot(page, '04-after-revive-potion-ether');
  await page.locator('#gauntlet-shop').screenshot({ path: `${out}/05-budget-meter-2200.png` }).then(() => log('shot 05-budget-meter-2200'));

  // --- spend up to the $4,000 cap (adaptive: rotate the member selection, buy whatever is
  //     valid and affordable — extra Revives on the other fainted members fill the cap fast)
  let budget = budget3;
  for (let round = 0; round < 12; round++) {
    await pickMember(round % pills.length);
    for (let k = 0; k < 8; k++) {
      const plan = await page.evaluate(() => {
        const card = [...document.querySelectorAll('.shopitem')].find((c) => c.querySelector('.sibuy button:not([disabled])'));
        if (!card) return null;
        const btns = [...card.querySelectorAll('.sibuy button')];
        return { item: card.dataset.item, idx: btns.findIndex((b) => !b.disabled) };
      });
      if (!plan) break;
      await page.click(`.shopitem[data-item="${plan.item}"] .sibuy button:nth-child(${plan.idx + 1})`);
      budget = await afterBuy(budget);
      log(`top-up buy ${plan.item} -> ${budget}`);
    }
  }
  log('budget after top-ups:', budget, '· wallet', await walletText());
  const spent = Number(budget.split(' of ')[0].replace(/[$,]/g, ''));
  const left = 4000 - spent;
  if (spent < 2501) throw new Error(`expected the run to be spent deep enough that a Revive ($1,500) overshoots the cap, spent $${spent}`);

  // every buy button is now disabled with the over-budget reason…
  await page.locator('#gauntlet-shop').screenshot({ path: `${out}/06-budget-cap-reached.png` }).then(() => log('shot 06-budget-cap-reached'));
  const enabled = await page.$$eval('.shopitem .sibuy button:not([disabled])', (bs) => bs.length);
  if (enabled !== 0) throw new Error(`expected every buy button disabled at the cap, ${enabled} still enabled`);

  // …but the server has the final say: force a blocked buy through the app's own socket
  // (re-enable the button in the DOM, click it) and the run-budget rejection comes back as a
  // toast, with the carried state and budget left untouched.
  const spendBefore = await budgetText();
  await page.evaluate(() => {
    const btn = document.querySelector('.shopitem[data-item="revive"] .sibuy button');
    if (!btn) throw new Error('revive card missing');
    btn.disabled = false; // undo the client-side cap guard; the server still validates
  });
  await page.click('.shopitem[data-item="revive"] .sibuy button');
  const toast = await page.waitForSelector('#toasts .toast.err', { timeout: 10_000 });
  const rejection = (await toast.textContent()) ?? '';
  log('overspend rejection toast:', rejection);
  if (!rejection.includes(`Run budget: only $${left.toLocaleString('en-US')} of $4,000 left this run`)) {
    throw new Error(`unexpected overspend rejection: ${rejection}`);
  }
  await shot(page, '07-overspend-rejected-server');
  if ((await budgetText()) !== spendBefore) throw new Error('the rejected buy changed the budget');
  if ((await walletText()) !== `$${(6000 - spent).toLocaleString('en-US')}`) throw new Error('the rejected buy changed the wallet');

  // --- start battle 2: the purchased state is what the battle receives.
  await shot(page, '08-carried-state-before-battle-2');
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  await page.waitForTimeout(2500);
  await shot(page, '09-battle-2-started');
  // end the run (forfeit through the modal) and check the wallet kept every spend
  await page.click('#btn-forfeit');
  await page.waitForSelector('.modal .danger', { timeout: 5000 });
  await page.click('.modal .danger');
  await page.waitForSelector('#gauntlet-over');
  await shot(page, '10-run-over');
  const expectedWallet = 6000 - spent;
  await page.waitForFunction(
    (want) => document.querySelector('#money')?.textContent === want,
    `$${expectedWallet.toLocaleString('en-US')}`, { timeout: 10_000 },
  ).catch(async () => log('NOTE: topbar wallet refresh after challengeOver was slow, saw', await walletText()));
  log('final topbar wallet:', await walletText(), `(expected $${expectedWallet.toLocaleString('en-US')})`);
  if ((await walletText()) !== `$${expectedWallet.toLocaleString('en-US')}`) throw new Error('wallet after the run does not match the spends');

  log('ALL SHOP PROOF STEPS PASSED');
  if (errors.length) { console.log('Browser errors:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log('screenshots saved to', out);
  await browser.close();
  process.exit(process.exitCode ?? 0);
}
throw new Error('no demo run with a faint and enough damage within 8 attempts');
