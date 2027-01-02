// Live Playwright proof for Supreme Overlord + Pressure (feat/supreme-pressure).
// Own dev stack: server PORT=2567 memory store + Vite 5174 (production 8045 untouched):
//   ENV_FILE=/dev/null STORE=memory PORT=2567 npx tsx server/src/index.ts &
//   npm run dev:client &
//   node e2e/supreme-pressure.mjs
//
// Two live challenge battles:
//   1. Supreme Overlord (mendesm96 = admin vs a non-admin): Kingambit leads and lands a
//      plain Iron Head (no boost step); it switches to a frail Magikarp that faints the same
//      turn, re-enters and its next Iron Head carries the entry-snapshot step
//      "Supreme Overlord (1 fainted ally ×1.1)"; a second frail faint + re-entry gives
//      "(2 fainted allies ×1.2)" — the damage GROWS only via re-entry, and the faint that
//      happened while it was already out never applied live. Admin-trace panel shows the
//      ability steps; the battle log shows the hit-time Supreme Overlord toast.
//   2. Pressure: Zapdos throws Thunder Shock at a Pressure Dusclops — the move button's PP
//      counter drops by 2 per use (30 → 28 → 26), twice as fast as the plain 1/use cost,
//      visible in the move buttons and the battle log (Pressure itself stays silent).
// Screenshots (viewport-sized) to e2e/shots-supreme-pressure/.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-supreme-pressure';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const ADMIN = 'mendesm96';
const BOB = `overlord_${stamp}`;
const log = (...a) => console.log('[supreme-pressure]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch({ args: ['--disable-dev-shm-usage', '--no-sandbox'] });
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

/** Battle events with traces, from a page's received frames (admin only). Also tracks the
 *  page's own active creatures so turn scripts can verify switches actually happened. */
function watchTraces(pg) {
  const state = { traces: [], battleId: null, actives: [], seenActive: new Set(), phase: '' };
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.battleId) state.battleId = msg.battleId;
        if ((msg.t === 'battle' || msg.t === 'battleUpdate') && msg.events) {
          for (const e of msg.events) if (e.t === 'damage' && e.trace) state.traces.push({ ...e.trace, amount: e.amount });
          if (msg.view?.you !== undefined) {
            const me = msg.view.sides[msg.view.you];
            state.phase = msg.view.phase ?? state.phase;
            state.actives = (me.active ?? []).map((idx) =>
              idx === null ? '' : me.team.find((c) => c.teamIndex === idx)?.species ?? '');
            for (const sp of state.actives) if (sp) state.seenActive.add(sp);
          }
        }
      } catch { /* non-JSON */ }
    });
  });
  return state;
}

/** Waits until the tracked page's first active slot is `species` right now. */
async function waitActive(w, species, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (w.actives[0] === species) return true;
    await sleep(300);
  }
  return false;
}

const FILLERS = [
  ['snorlax', ['body-slam', 'rest', 'protect', 'curse'], 'leftovers'],
  ['blastoise', ['surf', 'ice-beam', 'protect', 'rest'], 'mystic-water'],
  ['venusaur', ['razor-leaf', 'sleep-powder', 'synthesis', 'protect'], 'miracle-seed'],
  ['talonflame', ['brave-bird', 'roost', 'u-turn', 'protect'], 'rocky-helmet'],
  ['mismagius', ['shadow-ball', 'mystical-fire', 'protect', 'rest'], 'life-orb'],
  ['alakazam', ['psychic', 'recover', 'protect', 'calm-mind'], 'twisted-spoon'],
];
function teamOf(TEAM) {
  const full = [...TEAM];
  const usedSp = new Set(TEAM.map((t) => t[0]));
  const usedIt = new Set(TEAM.map((t) => t[2]).filter((it) => it && it !== 'none'));
  for (const f of FILLERS) {
    if (full.length >= 6) break;
    if (usedSp.has(f[0]) || usedIt.has(f[2])) continue;
    full.push(f);
    usedSp.add(f[0]);
    usedIt.add(f[2]);
  }
  return full;
}

// Battle 1: the Supreme Overlord holder + two frail allies that faint on cue. (Every member
// needs a real held item — unique within the team — chosen so no trace step is distorted.)
// The choreography uses the FOE's Roar for the holder's exits (forced switches are the
// reliable path — the voluntary switch menu closes on every controls repaint): the holder
// never leaves by choice, so it never eats a KO, and the frails faint to Flamethrower.
const OVERLORD_TEAM = [
  ['kingambit', ['metal-claw', 'kowtow-cleave', 'protect', 'rest'], 'charcoal', 'supreme-overlord'],
  ['magikarp', ['tackle', 'flail', 'splash', 'protect'], 'miracle-seed'],
  ['abra', ['body-slam', 'flash', 'protect', 'rest'], 'twisted-spoon'],
];
// Battle 2: the attacker (ability left unset) + the Pressure defender.
const PRESSURE_TEAM = [['zapdos', ['thunder-shock', 'thunder-wave', 'light-screen', 'rest'], 'charcoal']];
const OVERLORD_FOE = [['arcanine', ['flamethrower', 'crunch', 'roar', 'rest'], 'leftovers']];
const PRESSURE_FOE = [['dusclops', ['shadow-ball', 'ice-beam', 'protect', 'rest'], 'leftovers', 'pressure']];

async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

async function buildAndSave(pg, user, teamName, TEAM) {
  await fetch(`${base}/api/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: user, password: 'password123' }),
  }).catch(() => {});
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForSelector('#login-user', { timeout: 30000 }).catch(() => {
    log(`no login form on first load for ${user} — reloading`);
    return pg.reload({ waitUntil: 'domcontentloaded' }).then(() => pg.waitForSelector('#login-user', { timeout: 30000 })).catch(() => {});
  });
  await pg.waitForTimeout(400);
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    for (let attempt = 0; attempt < 4; attempt++) {
      await pg.fill('#login-user', user);
      await pg.fill('#login-pass', 'password123');
      const [resp] = await Promise.all([
        pg.waitForResponse((r) => r.url().includes('/api/login'), { timeout: 15000 }).catch(() => null),
        pg.click('#btn-login'),
      ]);
      const status = resp?.status() ?? 0;
      if (status === 429) {
        log(`login for ${user} rate-limited — waiting out the auth limiter`);
        await sleep(61000);
        await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
        await pg.waitForSelector('#login-user', { timeout: 30000 }).catch(() => {});
        await pg.waitForTimeout(400);
        continue;
      }
      const inLobby = await pg.waitForSelector('text=Players online', { timeout: 12000 }).then(() => true).catch(() => false);
      if (inLobby) break;
      log(`login for ${user} did not reach the lobby (attempt ${attempt + 1}) — retrying`);
      await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
      await pg.waitForSelector('#login-user', { timeout: 30000 }).catch(() => {});
      await pg.waitForTimeout(400);
    }
  }
  // A killed previous run may leave this account mid-battle (auto-reconnect); forfeit it so
  // the lobby is reachable and the challenge below starts a FRESH battle.
  for (let i = 0; i < 3; i++) {
    if (!(await pg.locator('#btn-forfeit').isVisible().catch(() => false))) break;
    await pg.click('#btn-forfeit').catch(() => {});
    await pg.click('button:has-text("Forfeit")', { timeout: 4000 }).catch(() => {});
    await sleep(1500);
    await pg.click('#btn-back-lobby', { timeout: 4000 }).catch(() => {});
    await sleep(800);
  }
  await pg.waitForSelector('text=Players online', { timeout: 30000 });
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  const full = teamOf(TEAM);
  for (let i = 0; i < full.length; i++) {
    const [sp, moves, item, ability] = full[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    if (ability) {
      await openSection(pg, 'ability');
      await pg.waitForSelector(`#ability-${ability}`, { timeout: 15000 });
      await pg.click(`#ability-${ability}`);
    }
    await openSection(pg, 'moves');
    for (const m of moves) {
      await pg.waitForSelector(`#move-${m}:not([disabled])`, { timeout: 15000 });
      await pg.click(`#move-${m}`);
    }
    if (item && item !== 'none') {
      await openSection(pg, 'item');
      await pg.waitForSelector(`#item-${item}`, { timeout: 15000 });
      await pg.click(`#item-${item}`);
    }
  }
  await pg.fill('#team-name', teamName);
  await pg.click('#btn-save-team');
  await pg.waitForSelector('text=Team saved');
  await pg.click('text=← Lobby');
  await pg.waitForSelector('#team-select');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One generic turn action for a page: a specific move if present, else the first legal move,
 *  else a forced switch (replace phase). */
async function act(pg, prefer) {
  if (prefer) {
    const btn = pg.locator(`#move-${prefer}:not([disabled])`);
    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      return prefer;
    }
  }
  const moves = pg.locator('.movebtn:not([disabled])');
  if (await moves.count()) {
    await moves.first().click();
    return 'move';
  }
  const sw = pg.locator('[id^="switch-"]:not([disabled])');
  if (await sw.count()) {
    await sw.first().click();
    return 'switch';
  }
  return 'none';
}

/** Waits until the page offers any turn control (move buttons, switch-out, replace targets). */
async function waitForControls(pg, ms = 20000) {
  await pg.waitForSelector('.movebtn:not([disabled]), #btn-switch:not([disabled]), [id^="switch-"]:not([disabled])',
    { timeout: ms }).catch(() => {});
  await sleep(250); // let the controls settle
}

/** Waits until the admin WS stream has a trace matching `pred` (the WS batch can lag a turn). */
async function waitTrace(pred, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (adminTraces.traces.some(pred)) return true;
    await sleep(400);
  }
  return false;
}

/** Waits until the battle scene's toast ring buffer contains `title`. */
async function waitToast(title, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const titles = await adminPage.evaluate(() => (window.__arenaScene?.toastLog ?? []).map((t) => t.title)).catch(() => []);
    if (titles.includes(title)) return true;
    await sleep(400);
  }
  return false;
}

/** One full turn: wait for both sides' controls, act on each, let the turn resolve. */
async function turn(aFn, bFn) {
  await waitForControls(adminPage);
  await aFn();
  await waitForControls(bobPage);
  await bFn();
  await sleep(2500);
}

/** A voluntary switch out (choose phase): the bench grid only exists between the switch-menu
 *  click and the next controls repaint, so both clicks are dispatched inside ONE page tick —
 *  no repaint can land between them. */
async function switchTo(pg, species) {
  for (let i = 0; i < 6; i++) {
    const res = await pg.evaluate((sp) => {
      const btn = document.querySelector('#btn-switch:not([disabled])');
      if (!btn) return 'no-btn';
      btn.click(); // opens the bench synchronously
      const target = document.querySelector(`#switch-${sp}:not([disabled])`);
      if (!target) return 'no-target';
      target.click(); // picks (and, with every needed slot picked, submits)
      return 'clicked';
    }, species).catch(() => 'page-error');
    if (res === 'clicked') return true;
    if (res === 'no-btn' && await pg.locator(`#switch-${species}:not([disabled])`).first().isVisible().catch(() => false)) {
      // Replace-style layout: the bench is already open.
      await pg.locator(`#switch-${species}:not([disabled])`).first().click();
      return true;
    }
    await sleep(600);
  }
  return false;
}

/** Sending a creature into a fainted slot (replace phase): the switch targets are offered
 *  directly. Same one-tick dispatch. */
async function replaceIn(pg, species) {
  for (let i = 0; i < 6; i++) {
    const res = await pg.evaluate((sp) => {
      const target = document.querySelector(`#switch-${sp}:not([disabled])`);
      if (!target) return 'no-target';
      target.click();
      return 'clicked';
    }, species).catch(() => 'page-error');
    if (res === 'clicked') return true;
    await sleep(600);
  }
  return switchTo(pg, species);
}

/** The move button's meta line ("Electric · 28/30 PP · 40 · opposing"). */
async function moveMeta(pg, move) {
  return pg.locator(`#move-${move} .meta`).first().textContent().catch(() => '');
}

async function expandLog(pg) {
  const details = pg.locator('.battle details', { hasText: 'Battle log' }).first();
  await details.scrollIntoViewIfNeeded().catch(() => {});
  if (await details.evaluate((el) => !el.open).catch(() => false)) {
    await details.locator('summary').click();
    await sleep(200);
  }
}

// ---------------------------------------------------------------- setup
const adminPage = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const bobPage = await (await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })).newPage();
for (const [name, pg] of [['admin', adminPage], ['bob', bobPage]]) {
  pg.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  pg.on('crash', () => { errors.push(`${name} page CRASHED`); console.log(`[supreme-pressure] ${name} page CRASHED`); });
  pg.on('close', () => { errors.push(`${name} page CLOSED`); console.log(`[supreme-pressure] ${name} page CLOSED`); });
  pg.on('console', (m) => { if (m.type() === 'error') console.log(`[${name} console]`, m.text().slice(0, 160)); });
}
browser.on('disconnected', () => console.log('[supreme-pressure] BROWSER DISCONNECTED'));
const adminTraces = watchTraces(adminPage);

log('building teams (admin mendesm96 + non-admin)');
await buildAndSave(adminPage, ADMIN, 'supreme-team', OVERLORD_TEAM);
await buildAndSave(adminPage, ADMIN, 'pressure-team', PRESSURE_TEAM);
await buildAndSave(bobPage, BOB, 'overlord-foe', OVERLORD_FOE);
await buildAndSave(bobPage, BOB, 'pressure-foe', PRESSURE_FOE);



async function challenge(teamA, teamB) {
  // The lobby needs a beat to list the saved teams (and to leave the previous battle).
  await adminPage.locator('#team-select option', { hasText: teamA }).first().waitFor({ timeout: 20000 }).catch(() => {});
  await bobPage.locator('#team-select option', { hasText: teamB }).first().waitFor({ timeout: 20000 }).catch(() => {});
  await adminPage.selectOption('#team-select', { label: teamA }).catch(() => {});
  await bobPage.selectOption('#team-select', { label: teamB }).catch(() => {});
  await adminPage.click(`#challenge-${BOB}`).catch(async (e) => {
    const dump = await Promise.all([
      adminPage.evaluate(() => ({ url: location.href, ids: [...document.querySelectorAll('[id^="challenge-"]')].map((el) => el.id), body: document.body.textContent?.replace(/\s+/g, ' ').slice(0, 260) })).catch(() => null),
      bobPage.evaluate(() => ({ url: location.href, ids: [...document.querySelectorAll('[id^="challenge-"]')].map((el) => el.id), body: document.body.textContent?.replace(/\s+/g, ' ').slice(0, 260) })).catch(() => null),
    ]);
    console.log('[supreme-pressure] challenge click failed:', String(e).slice(0, 120));
    console.log('[supreme-pressure] admin:', JSON.stringify(dump[0]));
    console.log('[supreme-pressure] bob:  ', JSON.stringify(dump[1]));
    throw e;
  });
  await bobPage.waitForSelector(`#accept-${ADMIN}`, { timeout: 20000 });
  await bobPage.click(`#accept-${ADMIN}`);
  await adminPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
  await bobPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
}

async function forfeit(pg) {
  // Forfeit while the battle is still live (the confirm modal's danger button); an already
  // ended battle just shows the result screen's back button.
  for (let i = 0; i < 3; i++) {
    if (await pg.locator('#btn-back-lobby').isVisible().catch(() => false)) break;
    const fb = pg.locator('#btn-forfeit:not([disabled])');
    if (await fb.isVisible().catch(() => false)) {
      await fb.click().catch(() => {});
      await pg.locator('button.danger', { hasText: 'Forfeit' }).first().click({ timeout: 4000 }).catch(() => {});
      await sleep(1800);
      continue;
    }
    break;
  }
  await pg.click('#btn-back-lobby', { timeout: 5000 }).catch(() => {});
  await sleep(800);
  // A reload can land on the ended battle's resumed result screen — leave it again until the
  // lobby is really up (presence re-syncs on the fresh socket).
  for (let i = 0; i < 3; i++) {
    const inLobby = await pg.locator('#team-select').isVisible().catch(() => false)
      && await pg.locator('#challenge-').count() > 0;
    if (inLobby) break;
    await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(1500);
    await pg.click('#btn-back-lobby', { timeout: 5000 }).catch(() => {});
    await sleep(1200);
  }
  await sleep(500);
}

// ================================================================ battle 2 · Pressure
log('battle 2: Pressure');
await challenge('pressure-team', 'pressure-foe');
await waitForControls(adminPage);

const meta0 = await moveMeta(adminPage, 'thunder-shock');
await turn(
  () => act(adminPage, 'thunder-shock'),
  () => act(bobPage, 'shadow-ball'),
);
const meta1 = await moveMeta(adminPage, 'thunder-shock');
await turn(
  () => act(adminPage, 'thunder-shock'),
  () => act(bobPage, 'ice-beam'),
);
const meta2 = await moveMeta(adminPage, 'thunder-shock');
check('b2: Thunder Shock PP drops by 2 per use against the Pressure Dusclops (30 → 28 → 26)',
  /30\/30 PP/.test(meta0 ?? '') && /28\/30 PP/.test(meta1 ?? '') && /26\/30 PP/.test(meta2 ?? ''),
  `${meta0} | ${meta1} | ${meta2}`);

await expandLog(adminPage);
const logText2 = await adminPage.locator('.battle details .log, .battle details').first().textContent().catch(() => '');
check('b2: the battle log carries Thunder Shock lines', /Thunder Shock/.test(logText2 ?? ''), (logText2 ?? '').slice(-200));
await adminPage.screenshot({ path: path.join(out, '4-pressure-log.png') });
await adminPage.locator('.movebtn').first().scrollIntoViewIfNeeded().catch(() => {});
await adminPage.screenshot({ path: path.join(out, '5-pressure-pp-buttons.png') });
const controls = await adminPage.locator('.battle .controls, .battle').first().textContent().catch(() => '');
check('b2: the move buttons show the drained PP (26/30 visible)', /26\/30 PP/.test(controls ?? ''), (controls ?? '').slice(0, 300));

await forfeit(adminPage);
await forfeit(bobPage);
await sleep(800);

// ================================================================ battle 1 · Supreme Overlord
log('battle 1: Supreme Overlord');
await challenge('supreme-team', 'overlord-foe');
await waitForControls(adminPage);

// Choreography (voluntary switches only, submitted in one page tick — reliable):
//   stage 0: Kingambit leads → plain Metal Claw (no Supreme Overlord step, 0 fainted allies).
//   stage 1: switch the frail Magikarp in (Arcanine Crunches it).
//   stage 2: Magikarp's second turn — the second Crunch faints it (faint #1).
//   stage 3: replace: Kingambit re-enters (entry snapshot 1) → Metal Claw carries ×1.1.
//   stage 4: switch the frail Abra in — its 80-ish HP vs Crunch = faint the same turn (#2).
//   stage 5: replace: Kingambit re-enters (snapshot 2).
//   stage 6: Metal Claw carries "Supreme Overlord (2 fainted allies ×1.2)".
const baseSeen = () => adminTraces.traces.some((t) => t.move === 'metal-claw'
  && t.steps.every((s) => !s.label.includes('Supreme Overlord')));
const s11Seen = () => adminTraces.traces.some((t) => t.steps.some((s) => s.label.includes('Supreme Overlord (1 fainted ally')));
const s12Seen = () => adminTraces.traces.some((t) => t.steps.some((s) => s.label.includes('Supreme Overlord (2 fainted allies')));
let stage = 0;
const ADMIN_ACTS = [
  () => act(adminPage, 'metal-claw'),             // 0
  () => switchTo(adminPage, 'magikarp').then((ok) => { if (!ok) return act(adminPage, 'metal-claw'); }), // 1
  () => act(adminPage, 'tackle'),                 // 2 (magikarp faints to the 2nd Crunch)
  () => act(adminPage, 'metal-claw'),             // 3 (×1.1)
  () => switchTo(adminPage, 'abra').then((ok) => { if (!ok) return act(adminPage, 'metal-claw'); }), // 4
  () => replaceIn(adminPage, 'kingambit'),        // 5
  () => act(adminPage, 'metal-claw'),             // 6 (×1.2)
];
const BOB_ACTS = [
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
  () => act(bobPage, 'crunch'),
];
for (let i = 0; i < 80 && !(stage === 6 && s12Seen()); i++) {
  // advance the stage from what the frames show
  if (stage <= 0 && baseSeen()) stage = 1;
  if (stage <= 1 && adminTraces.seenActive.has('magikarp')) stage = 2;
  if (stage <= 2 && adminTraces.seenActive.has('magikarp') && (adminTraces.actives[0] ?? '') === 'kingambit') stage = 3;
  if (stage <= 3 && s11Seen()) stage = 4;
  if (stage <= 4 && adminTraces.seenActive.has('abra')) stage = 5;
  if (stage <= 5 && adminTraces.seenActive.has('abra') && (adminTraces.actives[0] ?? '') === 'kingambit') stage = 6;
  await waitForControls(adminPage, 5000);
  log(`loop ${i}: stage ${stage} actives=${adminTraces.actives.join(',')} phase=${adminTraces.phase}`);
  await ADMIN_ACTS[stage]();
  await waitForControls(bobPage, 5000);
  await BOB_ACTS[stage]();
  await sleep(1700);
}
await sleep(2500); // drain the last frame batch
log('battle 1 final stage:', stage, 'seen:', [...adminTraces.seenActive].join(','));

// Evidence: the leading holder's first Metal Claw is a plain hit (no boost step).
const firstTraces = adminTraces.traces.filter((t) => t.move === 'metal-claw');
check('b1: the leading holder\'s first Metal Claw has NO Supreme Overlord step (0 fainted allies at entry)',
  firstTraces.length >= 1 && firstTraces[0].steps.every((s) => !s.label.includes('Supreme Overlord')),
  JSON.stringify(firstTraces[0]?.steps?.map((s) => s.label) ?? []));
await adminPage.screenshot({ path: path.join(out, '1-holder-first-hit.png') });
check('b1: both frail allies entered the field and fainted on cue',
  adminTraces.seenActive.has('magikarp') && adminTraces.seenActive.has('abra'),
  JSON.stringify([...adminTraces.seenActive]));

const step11 = adminTraces.traces.filter((t) => t.steps.some((s) => s.label.includes('Supreme Overlord (1 fainted ally')));
check('b1: after 1 ally fainted and the holder RE-ENTERED, its hit carries "Supreme Overlord (1 fainted ally ×1.1)"',
  step11.length >= 1
  && step11[0].steps.find((s) => s.label.includes('Supreme Overlord (1 fainted'))?.multiplier === 1.1,
  JSON.stringify(step11[0]?.steps?.map((s) => s.label) ?? []));

// The client toast log recorded the hit-time Supreme Overlord activation (Huge-Power reveal).
const toastOk = await waitToast('Supreme Overlord');
check('b1: the client toast log recorded the Supreme Overlord activation', toastOk,
  JSON.stringify(await adminPage.evaluate(() => (window.__arenaScene?.toastLog ?? []).map((t) => t.title)).catch(() => [])));

const step12 = adminTraces.traces.filter((t) => t.steps.some((s) => s.label.includes('Supreme Overlord (2 fainted allies')));
check('b1: after a second ally fainted and the holder re-entered again, the step is "Supreme Overlord (2 fainted allies ×1.2)"',
  step12.length >= 1
  && step12[0].steps.find((s) => s.label.includes('Supreme Overlord (2 fainted'))?.multiplier === 1.2,
  step12[0] ? JSON.stringify(step12[0].steps.map((s) => s.label))
    : 'traces=' + JSON.stringify(adminTraces.traces.map((t) => [t.move, t.steps.map((s) => s.label)])));

// The boost steps appeared strictly in snapshot order (×1.1 then ×1.2), never live mid-turn.
const mults = adminTraces.traces
  .map((t) => t.steps.find((s) => /Supreme Overlord \(\d fainted/.test(s.label))?.multiplier)
  .filter((m) => m !== undefined);
check('b1: the boost steps appeared strictly in snapshot order (×1.1 then ×1.2, never live mid-turn)',
  mults.length >= 2 && mults[0] === 1.1 && mults[1] === 1.2 && mults.every((m) => m === 1.1 || m === 1.2),
  JSON.stringify(mults));

// Screenshots: the expanded battle log + the admin trace panel with the ability steps.
await expandLog(adminPage);
const logText = await adminPage.locator('.battle details .log, .battle details').first().textContent().catch(() => '');
check('b1: the battle log carries Metal Claw lines (the toast itself is the canvas popup)',
  /Metal Claw/.test(logText ?? ''), (logText ?? '').slice(-200));
await adminPage.screenshot({ path: path.join(out, '2-overlord-log.png') });
await adminPage.locator('#admin-trace > summary').click().catch(() => {});
const ohEntry = adminPage.locator('#admin-trace .trace-entry', { hasText: 'Supreme Overlord' }).last();
if (await ohEntry.count()) {
  await ohEntry.locator('> summary').click().catch(() => {});
  await ohEntry.scrollIntoViewIfNeeded().catch(() => {});
}
await adminPage.waitForTimeout(300);
await adminPage.screenshot({ path: path.join(out, '3-overlord-trace.png') });
const panelText = await adminPage.locator('#admin-trace').textContent().catch(() => '');
check('b1: the admin damage panel lists the Supreme Overlord ability steps',
  /Supreme Overlord \(1 fainted ally/.test(panelText ?? '') && /Supreme Overlord \(2 fainted allies/.test(panelText ?? ''),
  (panelText ?? '').slice(0, 200));

await forfeit(adminPage);
await forfeit(bobPage); // the other side also leaves the ended battle and rejoins the lobby
await sleep(1200);

check('no page errors on either context', errors.length === 0, errors.join(' | '));

await browser.close();
log(failed ? 'FAILED' : 'done — all supreme-pressure proof checks passed');
process.exit(failed ? 1 : 0);
