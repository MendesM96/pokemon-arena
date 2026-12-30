// Live Playwright proof for feat/challenge-completions: the lobby's elite-challenge cards show
// per-difficulty completion medals (E/M/H), light the earned one after a real gauntlet WIN, light
// the rest once the completions exist, dim + tick a fully completed card, and a fresh user sees
// everything unlit. Also proves the run-over screen's "already beat this" note and phone fit at
// 412px. Screenshots land in e2e/shots-completions/.
//
// Stack: this script starts its OWN dev stack — the real server (createAppServer + memory store)
// through e2e/completions-server.ts (which adds a localhost-only control endpoint to force
// completions through the store API for the Medium/Hard steps) and Vite on 5175 (5174 is another
// worktree's Vite on this machine). Production (8045) is never touched.
//   Easy run: earned legitimately — the autopilot plays and WINS the whole ladder in the browser
//   (the server records it at the challengeOver won event, exactly like a human win).
//   Medium/Hard: force-completed via the store API (stated here), to skip five hard battles.
// Usage: node e2e/completions.mjs [arenaUrl] [viteUrl] [outDir]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const ARENA = process.argv[2] ?? 'http://127.0.0.1:2567';
const BASE = process.argv[3] ?? 'http://127.0.0.1:5175';
const out = process.argv[4] ?? 'e2e/shots-completions';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e completions]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));

const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
};

const TEAM = {
  name: 'Completion Crew',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};

// ---------------------------------------------------------------- own dev stack (spawn + wait)
const kids = [];
const up = async (url, ms) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
for (const port of [2567, 2568, 5175]) {
  if (await up(`http://127.0.0.1:${port}/`, 300)) throw new Error(`port ${port} already in use — stop that process first`);
}
log('starting dev server (e2e/completions-server.ts, memory store, 2567 + control 2568)');
// detached: the whole process group dies with the script even through npx's grand-children.
kids.push(spawn('npx', ['tsx', 'e2e/completions-server.ts'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }));
log('starting Vite (5175 — 5174 is another worktree\'s Vite on this machine)');
kids.push(spawn('npx', ['vite', '--port', '5175', '--strictPort'], { cwd: 'client', detached: true, stdio: ['ignore', 'pipe', 'inherit'] }));
if (!(await up(`${ARENA}/api/health`, 30_000))) throw new Error('dev server did not come up on 2567');
if (!(await up(`${BASE}`, 60_000))) throw new Error('Vite did not come up on 5174');
log('dev stack is up');

/** Registers through the UI and returns the page. */
async function newUser(name, viewport) {
  const ctx = await browser.newContext(viewport);
  const page = await ctx.newPage();
  watch(page);
  await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'easy'); });
  await page.goto(BASE);
  await page.fill('#login-user', name);
  await page.fill('#login-pass', 'password123');
  await page.click('#btn-register');
  await page.waitForSelector('text=Players online');
  await page.evaluate(async (team) => {
    const r = await fetch('/api/teams', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
      body: JSON.stringify(team),
    });
    if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  }, TEAM);
  await page.reload();
  await page.waitForSelector('#team-select');
  log('registered', name);
  return page;
}

/** The completion state of one lobby card. */
const cardState = (page, challengeId) => page.evaluate((id) => {
  const c = document.querySelector(`#gauntlet-cards .gcard[data-challenge="${id}"]`);
  if (!c) return null;
  return {
    medals: [...c.querySelectorAll('.cmedal')].map((m) => ({ diff: m.dataset.diff, lit: m.classList.contains('done') })),
    complete: c.classList.contains('complete'),
    tick: c.querySelector('.gbadge.gdone')?.textContent ?? null,
  };
}, challengeId);

const expectMedals = (st, lit) => {
  const want = { easy: lit === 'easy' || lit === 'all', medium: lit === 'all', hard: lit === 'all' };
  for (const m of st.medals) if (m.lit !== want[m.diff]) throw new Error(`medal ${m.diff}: lit=${m.lit}, wanted ${want[m.diff]} (state ${JSON.stringify(st)})`);
};

// ---------------------------------------------------------------- battle auto-pilot
async function battleLoop(page) {
  for (let i = 0; i < 2000; i++) {
    if (await page.$('#gauntlet-over')) return 'over';
    if (await page.$('#btn-gauntlet-next')) return 'gauntlet';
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

const browser = await chromium.launch();
try {
  // --- 1. fresh user: every kanto card shows three unlit medals, nothing complete
  const pageA = await newUser(`comp_${stamp}_a`, { viewport: { width: 1280, height: 900 } });
  let st = await cardState(pageA, 'kanto-elite-four');
  expectMedals(st, 'none');
  if (st.complete || st.tick) throw new Error(`fresh user card already complete: ${JSON.stringify(st)}`);
  log('fresh user: all kanto medals unlit');
  await pageA.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await shot(pageA, '01-fresh-user-all-unlit');

  // --- 2. earn Easy legitimately: autopilot wins the whole kanto-elite-four ladder
  let won = false;
  for (let attempt = 1; attempt <= 8 && !won; attempt++) {
    await pageA.goto(BASE);
    await pageA.waitForSelector('#team-select');
    await pageA.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
    await pageA.click('#gdiff-kanto-elite-four-easy');
    await pageA.click('#gstart-kanto-elite-four');
    await pageA.waitForSelector('#btn-gauntlet-next');
    let result = 'gauntlet';
    for (let battle = 1; battle <= 5 && result === 'gauntlet'; battle++) {
      await pageA.click('#btn-gauntlet-next'); // start this battle from the run screen
      await pageA.waitForSelector('#battle-canvas canvas');
      result = await battleLoop(pageA);
      log(`easy attempt ${attempt} battle ${battle}: ${result}`);
    }
    if (result !== 'over') throw new Error('easy run did not end');
    won = (await pageA.$eval('#gauntlet-over', (el) => el.className.includes('victory')));
    log(`easy attempt ${attempt}: ${won ? 'VICTORY' : 'lost the run, retrying'}`);
  }
  if (!won) throw new Error('no easy run reached the victory screen within 8 attempts');
  await shot(pageA, '02-victory-run-over');

  // --- 3. victory flow updates the badges WITHOUT a manual reload: Continue -> Back to lobby
  await pageA.click('#btn-gauntlet-lobby');
  await pageA.waitForSelector('#cmedal-kanto-elite-four-easy.done');
  st = await cardState(pageA, 'kanto-elite-four');
  expectMedals(st, 'easy');
  if (st.complete || st.tick) throw new Error(`only Easy earned but card says complete: ${JSON.stringify(st)}`);
  log('lobby after the won run: Easy lit, Medium/Hard unlit (no reload)');
  await pageA.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await shot(pageA, '03-card-easy-lit');

  // --- 4. Medium + Hard force-completed via the store API (stated: dev control endpoint).
  // The POST is made from Node (the control port allows only localhost, and a cross-origin
  // fetch from the page would be blocked by CORS); the token comes from the page's localStorage.
  const tokenA = await pageA.evaluate(() => localStorage.getItem('arena.token'));
  const forceComplete = async (difficulty) => {
    const r = await fetch('http://127.0.0.1:2568/complete', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokenA, challengeId: 'kanto-elite-four', difficulty }),
    });
    if (!r.ok) throw new Error(`force-complete ${difficulty}: ${r.status} ${await r.text()}`);
  };
  await forceComplete('medium');
  await forceComplete('hard');
  await pageA.reload();
  await pageA.waitForSelector('#gauntlet-cards .gcard[data-challenge="kanto-elite-four"].complete');
  st = await cardState(pageA, 'kanto-elite-four');
  expectMedals(st, 'all');
  if (!st.complete || st.tick !== '✓ Complete') throw new Error(`completed card state wrong: ${JSON.stringify(st)}`);
  log('all three medals lit; card dimmed + "✓ Complete" tick');
  await pageA.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await shot(pageA, '04-card-completed-all-lit');

  // --- 5. run-over screen marks already-beaten difficulties: a fresh easy run forfeited at battle 1
  await pageA.goto(BASE);
  await pageA.waitForSelector('#team-select');
  await pageA.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await pageA.click('#gdiff-kanto-elite-four-easy');
  await pageA.click('#gstart-kanto-elite-four');
  await pageA.waitForSelector('#btn-gauntlet-next');
  await pageA.click('#btn-gauntlet-next');
  await pageA.waitForSelector('#battle-canvas canvas');
  await pageA.click('#btn-forfeit');
  await pageA.waitForSelector('.modal .danger', { timeout: 5000 });
  await pageA.click('.modal .danger');
  await pageA.waitForSelector('#btn-battle-continue');
  await pageA.click('#btn-battle-continue');
  await pageA.waitForSelector('#gauntlet-over');
  const beatenNote = await pageA.$eval('#gauntlet-beaten', (el) => el.textContent).catch(() => null);
  if (!beatenNote || !/already beat this at Easy \/ Medium \/ Hard/.test(beatenNote)) {
    throw new Error(`run-over "already beat" note missing: ${JSON.stringify(beatenNote)}`);
  }
  log('run-over screen:', beatenNote);
  await shot(pageA, '05-run-over-already-beaten');

  // --- 6. a fresh user sees all medals unlit
  const pageB = await newUser(`comp_${stamp}_b`, { viewport: { width: 1280, height: 900 } });
  st = await cardState(pageB, 'kanto-elite-four');
  expectMedals(st, 'none');
  log('fresh user B: all unlit');

  // --- 7. phone-first (Pixel 7, 412px): medals fit the card head, no overflow
  const pageP = await newUser(`comp_${stamp}_p`, { ...devices['Pixel 7'] });
  const overflow = await pageP.evaluate(() => ({
    scrollWidth: document.scrollingElement.scrollWidth,
    innerWidth: window.innerWidth,
    cardOverflow: [...document.querySelectorAll('#gauntlet-cards .gcard')].some((c) => c.scrollWidth > c.clientWidth + 1),
  }));
  if (overflow.scrollWidth > overflow.innerWidth) throw new Error(`horizontal overflow at 412px: ${JSON.stringify(overflow)}`);
  if (overflow.cardOverflow) throw new Error(`a challenge card overflows at 412px: ${JSON.stringify(overflow)}`);
  log('no overflow at 412px (medals inside the card head)');
  await pageP.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await shot(pageP, '06-phone-card-medals');

  log('done');
  if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); process.exitCode = 1; }
} finally {
  await browser.close();
  for (const k of kids) { try { process.kill(-k.pid, 'SIGTERM'); } catch { /* already gone */ } }
  await new Promise((r) => setTimeout(r, 3000));
  for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch { /* already gone */ }
}
