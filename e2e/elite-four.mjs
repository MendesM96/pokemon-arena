// End-to-end proof for the Elite-Four-style challenge gauntlet.
// Runs the full Kanto gauntlet on EASY to the victory screen (retrying whole runs when a battle is
// lost — a loss legitimately ends a run), then a HARD run that wins battle 1 (showing carried
// HP/PP) and loses battle 2. Screenshots land in e2e/shots-elite-four/.
// Usage: node e2e/elite-four.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-elite-four';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e gauntlet]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));

const browser = await chromium.launch({ args: ['--disable-gpu'] }); // host GPU crashes abort long runs; software rendering is enough
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'easy'); });

// --- register + a strong hand-built team through the REST api (the editor path is covered by play.mjs)
const name = `gaunt_${stamp}`;
await page.goto(base);
await page.fill('#login-user', name);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
log('registered', name);

const team = {
  name: 'Gauntlet Breakers',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};
const teamId = await page.evaluate(async (team) => {
  const token = localStorage.getItem('arena.token');
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  return (await r.json()).id;
}, team);
log('team created', teamId);
await page.reload();
await page.waitForSelector('#team-select');

// --- lobby cards screenshot (the Challenges panel)
await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
await shot(page, '01-lobby-challenge-cards');

// --- battle auto-pilot: click the strongest-looking move, Mega when offered
async function battleLoop(page) {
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
    const mega = await page.$('#btn-mega:not([disabled])');
    if (mega) await mega.click();
    // Re-query (the Mega click re-rendered the controls) and pick the highest-power move.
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

/** Starts a fresh gauntlet from the lobby. */
async function startRun(difficulty) {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click(`#gdiff-kanto-elite-four-${difficulty}`);
  await page.click('#gstart-kanto-elite-four');
  // Medium/Hard open in the Field Mart prep shop (feat/prep-shop): stock nothing and begin.
  await page.waitForSelector('#btn-gauntlet-next, #btn-prep-begin');
  if (await page.$('#btn-prep-begin')) await page.click('#btn-prep-begin');
  await page.waitForSelector('#btn-gauntlet-next');
}

/** Plays one battle; returns 'gauntlet' after a win, 'over' when the run ended. */
async function playBattle() {
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas');
  return battleLoop(page);
}

const runOutcome = async () => (await page.$eval('#gauntlet-over', (el) => (el.className.includes('victory') ? 'victory' : 'defeat')));

// --- run the full Kanto gauntlet on easy, to the victory screen
let easyWon = false;
for (let attempt = 1; attempt <= 8 && !easyWon; attempt++) {
  await startRun('easy');
  let result = 'gauntlet';
  const shots = { 2: '03-gauntlet-ladder-midrun', 3: '04-restore-summary' };
  for (let battle = 1; battle <= 5 && result === 'gauntlet'; battle++) {
    result = await playBattle();
    log(`easy attempt ${attempt} battle ${battle}: ${result}`);
    if (result === 'gauntlet' && shots[battle] && battle < 5) await shot(page, shots[battle]);
  }
  if (result === 'over') {
    const o = await runOutcome();
    if (o === 'victory') { easyWon = true; await shot(page, '05-victory-screen'); }
    else log(`easy attempt ${attempt} lost the run; retrying`);
  } else throw new Error('easy run did not end');
}
if (!easyWon) throw new Error('no easy run reached the victory screen within 8 attempts');

// --- HARD run: win battle 1, screenshot the carried state, then lose battle 2
let hardStep = 0; // 0 = trying to win battle 1, 1 = losing battle 2
for (let attempt = 1; attempt <= 8 && hardStep < 2; attempt++) {
  await startRun('hard');
  const r1 = await playBattle();
  log(`hard attempt ${attempt} battle 1: ${r1}`);
  if (r1 === 'over') continue; // lost battle 1; a fresh run needs to win it first
  await page.waitForSelector('#gauntlet-team');
  const pills = await page.$$eval('#gauntlet-team .gmember', (ms) => ms.map((m) => ({
    species: m.dataset.species,
    bar: m.querySelector('.hpbar i')?.getAttribute('style') ?? '',
    text: m.querySelector('.tiny')?.textContent ?? '',
    fainted: m.className.includes('fainted'),
  })));
  log('carried team state:', JSON.stringify(pills));
  await shot(page, '06-hard-carried-team-state');
  // Battle 2: forfeit to end the run in a loss.
  await page.click('#btn-gauntlet-next');
  await page.waitForSelector('#battle-canvas canvas');
  await page.click('#btn-forfeit');
  await page.waitForSelector('.modal .danger', { timeout: 5000 });
  await page.click('.modal .danger');
  await page.waitForSelector('#btn-battle-continue'); // the outcome overlay (feat/gauntlet-continue)
  await page.click('#btn-battle-continue');
  await page.waitForSelector('#gauntlet-over');
  await shot(page, '07-hard-defeat-screen');
  hardStep = 2;
}
if (hardStep < 2) throw new Error('hard run proof did not complete within 8 attempts');

log('done');
if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); process.exitCode = 1; }
await browser.close();
