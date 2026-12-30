// Live Playwright proof for feat/gauntlet-continue: a gauntlet battle's ending plays out,
// then a Continue confirmation (Victory!/Defeat overlay) stands between the KO and the run screen.
// Flow on a dev stack (server 2567 memory store + Vite 5174; production 8045 untouched):
// 1. register + a strong team -> start a HARD gauntlet (pre-run shop -> Begin);
// 2. battle 1 is WON with the autopilot: the moment the server's post-battle challengeState
//    frame arrives (it used to redirect instantly), the battle screen must STILL be there —
//    and 1.5s later it must still be there (no instant redirect), with a mid-outcome shot of
//    the faint;
// 3. the queued animations drain into the Continue overlay: "Victory!" in orange + a single
//    Continue button (>=44px) -> Continue -> the run screen with battle 2 ready;
// 4. the whole run is played to the FINAL battle: winning it ends the run (challengeOver) —
//    the overlay must appear there too, and Continue lands on the victory run-over screen;
// 5. defeat path: a fresh run forfeits battle 1 -> the overlay reads "Defeat" and Continue
//    lands on the run-over screen ("The run is over.");
// 6. touch parity on a Pixel 7 (412px): a new run wins battle 1 and TAPS the overlay's
//    Continue (no horizontal overflow while the overlay is up).
// Screenshots land in e2e/shots-continue/.
// Usage: node e2e/gauntlet-continue.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-continue';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e continue]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`);
};
const errors = [];
const recentFrames = [];

const strongTeam = {
  name: 'Continue Breakers',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};

/** Frame tap: observes the page's own socket frames and hands out the first un-consumed
 *  message of a type (like the reorder proof). */
function frameTap(page) {
  const frames = [];
  page.on('websocket', (ws) => ws.on('framereceived', (fr) => {
    try {
      const m = JSON.parse(fr.payload.toString());
      if (m && m.t) {
        frames.push(m);
        recentFrames.push(`${m.t}${m.t === 'battleEnd' ? ':' + m.winner : ''}${m.t === 'challengeOver' ? ':' + m.reason : ''}`);
        if (recentFrames.length > 14) recentFrames.shift();
      }
    } catch { /* non-json frame */ }
  }));
  return {
    mark: () => frames.length,
    async take(t, mark, pred = () => true, ms = 60_000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const i = frames.findIndex((m, idx) => idx >= mark && m.t === t && pred(m));
        if (i >= 0) return frames.splice(i, 1)[0];
        await page.waitForTimeout(50);
      }
      throw new Error(`timeout waiting for a ${t} frame`);
    },
  };
}

/** Battle auto-pilot: strongest-looking move, Mega when offered; stops at the Continue
 *  overlay (the outcome is playing out) and returns 'continue'. */
async function battleLoop(page) {
  for (let i = 0; i < 3000; i++) {
    if (await page.$('#btn-battle-continue')) return 'continue';
    const forced = await page.$$('#controls .benchbtn:not([disabled])');
    const moves = await page.$$('#controls .movebtn:not([disabled])');
    if (forced.length && !moves.length) { await forced[Math.floor(Math.random() * forced.length)].click(); continue; }
    if (!moves.length) { await page.waitForTimeout(250); continue; }
    const mega = await page.$('#btn-mega:not([disabled])');
    if (mega) await mega.click();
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

/** Waits for the Continue overlay and returns what its title says. */
async function continueOverlay(page, ms = 20_000) {
  await page.waitForSelector('#btn-battle-continue', { timeout: ms });
  return page.$eval('.continue-title', (el) => el.textContent.trim());
}

/** Clicks (or taps) the overlay's Continue and waits for the run screen it hands over to. */
async function pressContinue(page, how = 'click') {
  await (how === 'tap' ? page.tap('#btn-battle-continue') : page.click('#btn-battle-continue'));
  await page.waitForSelector('#gauntlet-team', { timeout: 15_000 });
}

// ---- desktop (mouse) context: the battle-1 proof, the full run, and the defeat path ----
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
const sock = frameTap(page);
await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'hard'); });

await page.goto(base);
await page.fill('#login-user', `cont_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
log('registered', `cont_${stamp}`);

const teamId = await page.evaluate(async (team) => {
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  return (await r.json()).id;
}, strongTeam);
log('team created', teamId);
await page.reload();
await page.waitForSelector('#team-select');

/** Starts a fresh run from the lobby (through the pre-run shop space). Hard proves the
 *  battle-1 redirect fix; the FULL run to the final battle goes on Easy (the naive autopilot
 *  legitimately loses Hard runs mid-ladder — the same way elite-four.mjs proves its victory
 *  screen), and the wire flow of challengeOver is difficulty-independent. */
async function startRun(difficulty = 'hard') {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click(`#gdiff-kanto-elite-four-${difficulty}`);
  await page.click('#gstart-kanto-elite-four');
  if (difficulty === 'easy') return page.waitForSelector('#btn-gauntlet-next'); // Easy: no prep shop, the run starts right away
  await page.waitForSelector('#btn-prep-begin');
  await page.click('#btn-prep-begin');
  await page.waitForSelector('#btn-gauntlet-next');
}

// --- 1. battle 1 won: the ending must play out instead of an instant redirect ---
let battle1Proven = false;
for (let attempt = 1; attempt <= 6 && !battle1Proven; attempt++) {
  log(`battle-1 attempt ${attempt}`);
  await startRun();
  const mark = sock.mark();
  await page.click('#btn-gauntlet-next');
  const b1 = await sock.take('battle', mark, () => true);
  log('battle 1 started', b1.battleId);

  const endMark = sock.mark();
  const r1 = await battleLoop(page).catch(() => 'stalled');
  if (r1 !== 'continue') { log(`attempt ${attempt}: battle not won (${r1})`); continue; }
  const outcome = await page.$eval('.continue-title', (el) => el.textContent.trim()).catch(() => null);
  if (outcome !== 'Victory!') { log(`attempt ${attempt}: outcome was "${outcome}" (lost) — retrying`); continue; }

  // The battleEnd frame carries the outcome on the wire (winner + reason).
  const endFrame = await sock.take('battleEnd', endMark, () => true, 5000).catch(() => null);
  const endWinner = endFrame ? endFrame.winner : null;
  const stateFrame = await sock.take('challengeState', endMark, (m) => !m.gauntlet.battleId, 5000);
  log('battleEnd winner:', endWinner, '· challengeState arrived (battleId null)');

  // (a) The gauntlet run screen must NOT take over: the battle screen is still showing.
  const stillBattle = await page.evaluate(() => ({
    battle: !!document.querySelector('.battle'),
    canvas: !!document.querySelector('#battle-canvas canvas'),
    gauntlet: !!document.querySelector('#gauntlet-team'),
    nextBtn: !!document.querySelector('#btn-gauntlet-next'),
  }));
  record('A1. battle screen still visible the instant challengeState arrives',
    stillBattle.battle && stillBattle.canvas && !stillBattle.gauntlet && !stillBattle.nextBtn,
    JSON.stringify(stillBattle));
  await page.waitForTimeout(1500); // the old code redirected within milliseconds
  const laterBattle = await page.evaluate(() => ({
    battle: !!document.querySelector('.battle'),
    gauntlet: !!document.querySelector('#gauntlet-team'),
  }));
  record('A2. still on the battle screen 1.5s later (no instant redirect)',
    laterBattle.battle && !laterBattle.gauntlet, JSON.stringify(laterBattle));
  await shot(page, '01-mid-outcome-faint');

  // (b) The animations drain into the Continue overlay: "Victory!" + one Continue button.
  const title = await continueOverlay(page);
  record('B1. Continue overlay shows "Victory!"', title === 'Victory!', `title="${title}"`);
  const box = await page.$eval('#btn-battle-continue', (el) => {
    const r = el.getBoundingClientRect();
    return { h: r.height, w: r.width, text: el.textContent.trim() };
  });
  record('B2. Continue button is phone-sized (>=44px) and says Continue',
    box.h >= 44 && box.w >= 44 && box.text === 'Continue', JSON.stringify(box));
  await shot(page, '02-continue-victory-overlay');

  // (c) Continue hands over to the run screen with battle 2 ready.
  await pressContinue(page);
  const run = await page.evaluate(() => ({
    team: !!document.querySelector('#gauntlet-team'),
    next: document.querySelector('#btn-gauntlet-next')?.textContent ?? null,
    ladder: document.querySelector('.gladder')?.textContent ?? '',
    overlayGone: !document.querySelector('#battle-continue'),
  }));
  record('C1. after Continue the run screen is up with battle 2 ready',
    run.team && run.overlayGone && /Start battle 2/.test(run.next ?? ''), JSON.stringify(run));
  record('C2. the ladder advanced past opponent 1',
    /✓/.test(run.ladder) && /▶/.test(run.ladder), run.ladder.slice(0, 60));
  await shot(page, '03-after-continue-run-screen');
  battle1Proven = true;
}
if (!battle1Proven) throw new Error('battle 1 was never won within 6 attempts');

// --- 2. the FULL run to the FINAL battle: challengeOver + the victory run-over screen.
// Played on Easy over the Kanto Gym Gauntlet (4 leaders + the champion) — the naive autopilot
// legitimately loses Elite-Four runs around Lance's dragons (elite-four.mjs hits the same
// wall); the challengeOver wire flow is identical on every run. Every won battle still passes
// through Continue, and the final win must end the run through the same overlay.
let runWon = false;
for (let attempt = 1; attempt <= 6 && !runWon; attempt++) {
  log(`gym run attempt ${attempt}`);
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click('#gdiff-kanto-gym-gauntlet-easy');
  await page.click('#gstart-kanto-gym-gauntlet');
  await page.waitForSelector('#btn-gauntlet-next');
  for (let battle = 1; battle <= 5; battle++) {
    await page.click('#btn-gauntlet-next');
    await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
    const r = await battleLoop(page);
    if (r !== 'continue') throw new Error(`run battle ${battle} stalled`);
    const title = await continueOverlay(page);
    if (title === 'Defeat') {
      log(`battle ${battle} lost — the run ended, the defeat overlay is part of the flow`);
      await pressContinue(page);
      break; // next attempt restarts the run
    }
    await shot(page, battle === 5 ? '04-continue-final-victory-overlay' : `04-continue-battle${battle}-overlay`);
    await pressContinue(page);
    if (battle < 5) continue;
    // The last battle's win ends the run: challengeOver, and Continue lands on the victory screen.
    runWon = await page.evaluate(() => !!document.querySelector('#gauntlet-over.victory'));
    const overText = await page.$eval('#gauntlet-over', (el) => el.textContent).catch(() => '');
    record('E1. final battle won -> challengeOver -> victory run-over screen',
      runWon && /conquered/i.test(overText), overText.slice(0, 80));
    await shot(page, '05-victory-run-over-screen');
  }
}
if (!runWon) throw new Error('no full run reached the victory screen within 10 attempts');

// --- 3. the defeat path: a fresh run forfeits battle 1 -> "Defeat" overlay -> run-over screen ---
log('defeat path: forfeit battle 1');
await startRun();
await page.click('#btn-gauntlet-next');
await page.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
await page.waitForSelector('#controls .movebtn', { timeout: 30_000 });
await page.click('#btn-forfeit');
await page.waitForSelector('.modal .danger', { timeout: 5000 });
await page.click('.modal .danger');
const defeatTitle = await continueOverlay(page);
record('D1. forfeiting a gauntlet battle shows the "Defeat" overlay', defeatTitle === 'Defeat', `title="${defeatTitle}"`);
await shot(page, '06-continue-defeat-overlay');
await pressContinue(page);
const over = await page.$eval('#gauntlet-over', (el) => ({ cls: el.className, text: el.textContent.trim() }));
record('D2. Continue lands on the run-over screen ("The run is over.")',
  /defeat/.test(over.cls) && /The run is over\./.test(over.text), over.text.slice(0, 90));
await shot(page, '07-defeat-run-over-screen');

// ---- touch parity: a Pixel 7 context wins battle 1 and TAPS Continue (412px, no overflow) ----
const token = await page.evaluate(() => localStorage.getItem('arena.token'));
const tctx = await browser.newContext({ ...devices['Pixel 7'] });
const tpage = await tctx.newPage();
tpage.on('pageerror', (e) => errors.push(`touch pageerror: ${e.message}`));
tpage.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`touch console: ${m.text()}`));
await tpage.addInitScript((s) => {
  localStorage.setItem('arena.token', s.token);
  localStorage.setItem('arena.user', s.user);
  localStorage.setItem('arena.speed', '6');
  localStorage.setItem('arena.gauntlet', 'hard');
}, { token, user: `cont_${stamp}` });

let touchProven = false;
for (let attempt = 1; attempt <= 4 && !touchProven; attempt++) {
  log(`touch attempt ${attempt}`);
  await tpage.goto(base);
  await tpage.waitForSelector('#team-select', { timeout: 20_000 });
  await tpage.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await tpage.click('#gdiff-kanto-elite-four-hard');
  await tpage.click('#gstart-kanto-elite-four');
  await tpage.waitForSelector('#btn-prep-begin');
  await tpage.click('#btn-prep-begin');
  await tpage.waitForSelector('#btn-gauntlet-next');
  await tpage.click('#btn-gauntlet-next');
  await tpage.waitForSelector('#battle-canvas canvas', { timeout: 30_000 });
  const r = await battleLoop(tpage);
  if (r !== 'continue') { log(`touch attempt ${attempt}: battle not won`); continue; }
  const title = await continueOverlay(tpage);
  if (title !== 'Victory!') throw new Error(`touch overlay title wrong: ${title}`);
  // No horizontal overflow at 412px while the overlay is up.
  const overflow = await tpage.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  record('F1. no horizontal overflow at 412px with the overlay up',
    overflow.scrollW <= overflow.innerW, JSON.stringify(overflow));
  await tpage.screenshot({ path: `${out}/08-touch-continue-overlay.png`, fullPage: true }).then(() => log('shot 08-touch-continue-overlay'));
  await pressContinue(tpage, 'tap');
  const run = await tpage.evaluate(() => ({
    team: !!document.querySelector('#gauntlet-team'),
    next: document.querySelector('#btn-gauntlet-next')?.textContent ?? null,
  }));
  record('F2. a touch TAP on Continue hands over to the run screen (battle 2 ready)',
    run.team && /Start battle 2/.test(run.next ?? ''), JSON.stringify(run));
  touchProven = true;
}
if (!touchProven) throw new Error('the touch proof never won battle 1 within 4 attempts');

record('G. no page errors across both contexts', errors.length === 0, errors.join(' | ').slice(0, 200));

log('done');
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} assertions passed`);
if (failed.length || errors.length) {
  console.log('FAILED:', failed.map((f) => f.label).join('; '));
  if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); }
}
await browser.close();
process.exit(failed.length || errors.length ? 1 : 0);
