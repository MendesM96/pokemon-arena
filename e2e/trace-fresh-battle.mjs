// Live Playwright probe for the stale-damage-traces bug report: "New battle I started and
// the image of last registered damage of last battle persists in the new battle."
//
// Own dev stack: server PORT=2607 memory store + Vite 5214 (production 8045 untouched):
//   ENV_FILE=/dev/null STORE=memory PORT=2607 npx tsx server/src/index.ts &
//   (cd client && ARENA_SERVER=http://127.0.0.1:2607 npx vite --port 5214 --strictPort) &
//   node e2e/trace-fresh-battle.mjs
//
// Two CONSECUTIVE battles as the admin (mendesm96):
//   battle 1: Charizard Flamethrower lands a traced hit → the panel lists it;
//   forfeit → battle 2: the panel must start EMPTY (no Flamethrower entry),
//   then a Fire Punch lands and ONLY battle-2 entries render.
//
// Screenshots to e2e/shots-trace-bug/: battle1-traces.png, battle2-empty.png, battle2-new-trace.png.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5214';
const out = process.argv[3] ?? 'e2e/shots-trace-bug';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const ADMIN = 'mendesm96';
const FOE = `tfr_${stamp}`;
const log = (...a) => console.log('[trace-fresh]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch();
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

/** Battle events with traces + current battleId + the last full update payload, from a page's
 *  received frames. The last update payload feeds the stale-play injection (the shared scene). */
function watchTraces(pg) {
  const state = { traces: [], battleId: null, lastUpdate: null };
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.battleId) state.battleId = msg.battleId;
        if ((msg.t === 'battle' || msg.t === 'battleUpdate') && msg.events) {
          for (const e of msg.events) if (e.t === 'damage' && e.trace) state.traces.push({ battleId: msg.battleId, move: e.trace.move, total: e.trace.total });
          if (msg.t === 'battleUpdate' && msg.view) state.lastUpdate = msg;
        }
      } catch { /* non-JSON */ }
    });
  });
  return state;
}

const FILLERS = [
  ['snorlax', ['body-slam', 'rest', 'protect', 'curse'], 'leftovers'],
  ['blastoise', ['surf', 'ice-beam', 'protect', 'rest'], 'mystic-water'],
  ['venusaur', ['razor-leaf', 'sleep-powder', 'synthesis', 'protect'], 'miracle-seed'],
  ['mismagius', ['shadow-ball', 'mystical-fire', 'protect', 'rest'], 'life-orb'],
  ['talonflame', ['brave-bird', 'roost', 'u-turn', 'protect'], 'rocky-helmet'],
  ['alakazam', ['psychic', 'recover', 'protect', 'calm-mind'], 'twisted-spoon'],
];
function teamOf(TEAM) {
  const full = [...TEAM];
  const usedSp = new Set(TEAM.map((t) => t[0]));
  const usedIt = new Set(TEAM.map((t) => t[2]).filter(Boolean));
  for (const f of FILLERS) {
    if (full.length >= 6) break;
    if (usedSp.has(f[0]) || usedIt.has(f[2])) continue;
    full.push(f);
    usedSp.add(f[0]);
    usedIt.add(f[2]);
  }
  return full;
}

// Battle 1 uses Flamethrower; battle 2 uses Fire Punch — distinct move names make a
// cross-battle bleed identifiable in the panel by name alone.
const ADMIN_TEAM = [['charizard', ['flamethrower', 'fire-punch', 'rest', 'protect'], 'charcoal']];
const FOE_TEAM = [['snorlax', ['body-slam', 'rest', 'protect', 'curse'], 'leftovers']];

async function loginAndBuild(pg, user, teamName, TEAM) {
  // Pre-provision the account over the API. The dev server's fixed-window auth limiter
  // (10 attempts/min/IP) can 429 bursts from probe re-runs: retry ONLY on 429, and treat
  // 409 (already exists — same password in every run) as done.
  for (let i = 0; i < 6; i++) {
    const res = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: user, password: 'password123' }),
    }).catch(() => null);
    if (res?.ok || res?.status === 409) break;
    if (res?.status === 429 || !res) { log(`register ${user} → ${res?.status ?? 'network'}; retrying in 15s`); await sleep(15000); }
  }
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(400);
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-login');
    const inLobby = await pg.waitForSelector('text=Players online', { timeout: 12000 }).then(() => true).catch(() => false);
    if (!inLobby) {
      // One retry over a fresh reload (the auth limiter and the dev server are shared). The
      // reload may auto-login with the token the first attempt already stored.
      log(`first login for ${user} did not reach the lobby — retrying`);
      await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
      await pg.waitForTimeout(400);
      if (await pg.locator('#login-user').isVisible().catch(() => false)) {
        await pg.fill('#login-user', user);
        await pg.fill('#login-pass', 'password123');
        await pg.click('#btn-login');
      }
    }
  }
  // Reach the lobby — or a resumed live battle from a previous run on this dev stack, which
  // must be forfeited first (a fresh page auto-resumes the server's battle for this user).
  const reached = await Promise.race([
    pg.waitForSelector('text=Players online', { timeout: 30000 }).then(() => 'lobby').catch(() => null),
    pg.waitForSelector('#btn-forfeit', { timeout: 30000 }).then(() => 'battle').catch(() => null),
  ]);
  if (!reached) {
    await pg.screenshot({ path: `/tmp/opencode/login-fail-${user}.png` });
    throw new Error(`login never reached the lobby for ${user}: ${(await pg.locator('body').textContent().catch(() => ''))?.slice(0, 300)}`);
  }
  if (reached === 'battle') {
    log(`resumed a live battle for ${user} — forfeiting it`);
    await pg.click('#btn-forfeit');
    await pg.locator('button:has-text("Forfeit")').last().click();
    await sleep(1200);
    await pg.click('#btn-back-lobby', { timeout: 10000 }).catch(() => {});
    await pg.waitForSelector('text=Players online', { timeout: 20000 }).catch(() => {});
  }
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  const full = teamOf(TEAM);
  for (let i = 0; i < full.length; i++) {
    const [sp, moves, item] = full[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    await pg.waitForSelector('#sec-moves .sec-head', { timeout: 15000 });
    if (await pg.locator('#sec-moves.collapsed').count()) { await pg.click('#sec-moves .sec-head'); await pg.waitForTimeout(150); }
    for (const m of moves) {
      await pg.waitForSelector(`#move-${m}:not([disabled])`, { timeout: 15000 });
      await pg.click(`#move-${m}`);
    }
    if (item) {
      if (await pg.locator('#sec-item.collapsed').count()) { await pg.click('#sec-item .sec-head'); await pg.waitForTimeout(150); }
      await pg.waitForSelector(`#item-${item}:not([disabled])`, { timeout: 15000 }).catch(() => {});
      await pg.click(`#item-${item}`).catch(() => {});
    }
  }
  await pg.fill('#team-name', teamName);
  await pg.click('#btn-save-team');
  await pg.waitForSelector('text=Team saved');
  await pg.click('text=← Lobby');
  await pg.waitForSelector('#team-select');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One generic turn action: a specific move if present, else the first legal move. */
async function act(pg, prefer) {
  if (prefer) {
    const btn = pg.locator(`#move-${prefer}:not([disabled])`);
    if (await btn.isVisible().catch(() => false)) { await btn.click(); return prefer; }
  }
  const moves = pg.locator('.movebtn:not([disabled])');
  if (await moves.count()) { await moves.first().click(); return 'move'; }
  return 'none';
}

async function startBattle(pg, foe) {
  await pg.selectOption('#team-select', { label: 'trace-admin' });
  await pg.click(`#challenge-${foe}`);
}
async function accept(pg, admin) {
  await pg.waitForSelector(`#accept-${admin}`, { timeout: 20000 });
  await pg.click(`#accept-${admin}`);
}

// ---------------------------------------------------------------- setup
const adminPage = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const foePage = await (await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })).newPage();
adminPage.on('pageerror', (e) => errors.push(`admin: ${e.message}`));
foePage.on('pageerror', (e) => errors.push(`foe: ${e.message}`));
const adminTraces = watchTraces(adminPage);

log('building teams (admin mendesm96 + foe)');
await loginAndBuild(adminPage, ADMIN, 'trace-admin', ADMIN_TEAM);
await loginAndBuild(foePage, FOE, 'trace-foe', FOE_TEAM);

// ---------------------------------------------------------------- battle 1
await startBattle(adminPage, FOE);
await accept(foePage, ADMIN);
await adminPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
await foePage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
const b1 = adminTraces.battleId;
log('battle 1 started', b1);

// Land one Flamethrower hit (the foe tanks with Body Slam).
await act(adminPage, 'flamethrower');
await act(foePage, 'body-slam');
await sleep(3000);
// Open the admin panel and wait for the traced hit.
await adminPage.locator('#admin-trace > summary').click().catch(() => {});
await adminPage.waitForSelector('#admin-trace .trace-entry', { timeout: 15000 }).catch(() => {});
const b1Entries = await adminPage.locator('#admin-trace .trace-entry').count();
check('battle 1: the panel lists the traced hit', b1Entries > 0, `entries=${b1Entries}`);
check('battle 1: the wire carried a Flamethrower trace', adminTraces.traces.some((t) => t.battleId === b1 && t.move === 'flamethrower'), JSON.stringify(adminTraces.traces));
// Keep battle 1's last full update for the stale-play injection on battle 2's shared scene.
const b1LastUpdate = adminTraces.lastUpdate;
await adminPage.screenshot({ path: `${out}/repro-before.png` });
await adminPage.screenshot({ path: `${out}/battle1-traces.png` });

// ---------------------------------------------------------------- leave battle 1 (forfeit)
await adminPage.click('#btn-forfeit');
await adminPage.waitForSelector('button:has-text("Forfeit")', { timeout: 5000 });
await adminPage.locator('.modal button:has-text("Forfeit"), button:has-text("Forfeit")').last().click();
await sleep(1200);
await adminPage.click('#btn-back-lobby', { timeout: 8000 }).catch(() => {});
await adminPage.waitForSelector('#team-select', { timeout: 15000 }).catch(() => {});
// The foe saw the win screen: back to the lobby too, or the next challenge can't be accepted.
await foePage.click('#btn-back-lobby', { timeout: 8000 }).catch(() => {});
await foePage.waitForSelector('#team-select', { timeout: 15000 }).catch(() => {});

// ---------------------------------------------------------------- battle 2
adminTraces.traces.length = 0; // reset the wire watcher between battles
await startBattle(adminPage, FOE);
await accept(foePage, ADMIN);
await adminPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
const b2 = adminTraces.battleId;
log('battle 2 started', b2);
check('battle 2 got a fresh battle id', !!b2 && b2 !== b1, `${b1} vs ${b2}`);

// THE BUG CHECK: before any new hit, the trace panel must be EMPTY.
await sleep(2500); // let onStart (+ any stale backfill) settle
const staleCount = await adminPage.locator('#admin-trace .trace-entry').count();
check('battle 2: the trace panel starts EMPTY before any new hit', staleCount === 0, `stale entries=${staleCount}`);
const staleText = await adminPage.locator('#admin-trace').textContent().catch(() => '');
check('battle 2: no battle-1 move (Flamethrower) in the panel', !/Flamethrower/.test(staleText ?? ''), (staleText ?? '').slice(0, 200));
await adminPage.locator('#admin-trace > summary').click().catch(() => {});
await adminPage.screenshot({ path: `${out}/repro-after.png` });
await adminPage.screenshot({ path: `${out}/battle2-empty.png` });

// Land a battle-2 hit and assert ONLY battle-2 traces render.
await act(adminPage, 'fire-punch');
await act(foePage, 'body-slam');
await sleep(3000);
const b2Entries = await adminPage.locator('#admin-trace .trace-entry').count();
const b2Text = await adminPage.locator('#admin-trace').textContent().catch(() => '');
check('battle 2: a new hit adds trace entries', b2Entries > 0, `entries=${b2Entries}`);
check('battle 2: the panel shows Fire Punch', /Fire Punch/.test(b2Text ?? ''), (b2Text ?? '').slice(0, 200));
check('battle 2: no Flamethrower entry bleeds from battle 1', !/Flamethrower/.test(b2Text ?? ''), (b2Text ?? '').slice(0, 200));
check('battle 2: the wire carried only battle-2 Fire Punch traces',
  adminTraces.traces.length > 0 && adminTraces.traces.every((t) => t.battleId === b2 && t.move !== 'flamethrower'),
  JSON.stringify(adminTraces.traces));
await adminPage.screenshot({ path: `${out}/battle2-new-trace.png` });

// ---------------------------------------------------------------- the canvas: a stale play must not repaint battle 2
// The Phaser scene is one long-lived instance shared by every battle. An orphaned animation of
// battle 1 (its controller destroyed mid-play — e.g. the app was backgrounded on a phone while
// the turn animated) used to keep stepping and end with sync(oldView): battle 1's creatures, HP
// bars and last damage floats landed on battle 2's field. Inject battle 1's last update into the
// scene the same way that orphaned play would run (same call, same captured battle id) and assert
// the field is untouched.
const b1Update = b1LastUpdate;
if (b1Update) {
  const fieldOf = () => adminPage.evaluate(() => ({
    names: window.__arenaScene?.names?.join(' vs '),
    slots: [...(window.__arenaScene?.slots?.values() ?? [])].map((s) => ({ uid: s.uid, species: s.species, hp: s.hp, maxHp: s.maxHp })),
    msg: window.__arenaScene?.message?.text,
  }));
  // No choice is submitted after the Fire Punch turn, so once its animation drains the field is
  // stable until the next choice: any change during the injection window is a stale-play leak.
  await sleep(5000);
  const before = await fieldOf();
  await adminPage.evaluate((p) => window.__arenaScene.play(p.events, p.view, p.battleId), b1Update);
  await sleep(4000); // a stale play runs for seconds before its closing sync
  const after = await fieldOf();
  check('battle 2: a stale battle-1 play does NOT repaint the field', JSON.stringify(before) === JSON.stringify(after),
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  await adminPage.screenshot({ path: `${out}/battle2-stale-play-dropped.png` });
} else {
  check('battle 2: a stale battle-1 play does NOT repaint the field (capture)', false, 'no battle-1 update captured');
}

// Forfeit to leave the dev server clean.
await adminPage.click('#btn-forfeit').catch(() => {});
await adminPage.locator('button:has-text("Forfeit")').last().click().catch(() => {});
await sleep(800);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
log(failed ? 'FAILED' : 'done — trace-fresh-battle probe finished');
process.exit(failed ? 1 : 0);
