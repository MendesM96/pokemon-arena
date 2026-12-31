// Live Playwright proof for the admin damage-calculation breakdown (feat/admin-damage-trace).
// Own dev stack: server PORT=2587 memory store + Vite 5194 (production 8045 untouched):
//   PORT=2587 npm run dev -w server   &
//   (cd client && ARENA_SERVER=http://127.0.0.1:2587 npx vite --port 5194 --strictPort) &
//   node e2e/admin-trace.mjs
//
// Two human contexts share one battle:
//   - mendesm96 (the ADMIN user): Charizard (Charcoal; Flamethrower) → Machamp (Flame Orb +
//     no-guard; Fire Punch while burned, Storm Throw) — item boost, STAB, burn halving,
//     rolls, types, and an always-crit Storm Throw for the crit step.
//   - regularbob_* (NON-admin): a plain Snorlax tank.
//
// Asserts:
//   (a) the admin sees the "Damage detail (admin)" panel; its entries match the wire traces
//       (move, total) and the wire traces contain the item / STAB / burn / crit / roll / type
//       steps with the right multipliers;
//   (b) the non-admin sees NOTHING: no panel element, and NOT A SINGLE WebSocket frame of
//       theirs contains a trace field;
//   (c) GET /api/admin/damage/:battleId → 200 + trace JSON for mendesm96, 403 for the other
//       user, 404 for an unknown battle, 401 unauthenticated.
// Screenshots to e2e/shots-trace/.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const out = process.argv[3] ?? 'e2e/shots-trace';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const ADMIN = 'mendesm96';
const BOB = `tracebob_${stamp}`;
const log = (...a) => console.log('[admin-trace]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch();
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

/** Collects a page's raw WS frames (for the non-admin "no trace on the wire" assertion). */
function watchFrames(pg) {
  const frames = [];
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => frames.push(f.payload.toString()));
    ws.on('framesent', (f) => frames.push(f.payload.toString()));
  });
  return frames;
}

/** Battle events with traces, from a page's received frames. */
function watchTraces(pg) {
  const state = { traces: [], battleId: null };
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.battleId) state.battleId = msg.battleId;
        if ((msg.t === 'battle' || msg.t === 'battleUpdate') && msg.events) {
          for (const e of msg.events) if (e.t === 'damage' && e.trace) state.traces.push({ ...e.trace, turn: msg.view?.turn ?? null, amount: e.amount, crit: e.crit });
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
/** Fillers that do not collide with the scenario's own members (species or item). */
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

const ADMIN_TEAM = [
  // Charcoal: Fire boost ×1.2 → the Flamethrower item step (+ STAB: Fire on Fire).
  ['charizard', ['flamethrower', 'fire-punch', 'will-o-wisp', 'rest'], 'charcoal'],
  // Flame Orb burns the holder at the end of its first active turn; the next PHYSICAL hit
  // (Fire Punch) carries the burn ×0.5 step. Fire types cannot be burned, so the burned
  // attacker is a Fighting creature — and no-guard (NOT guts: guts cancels the burn drop).
  ['machamp', ['fire-punch', 'storm-throw', 'bulk-up', 'rest'], 'flame-orb', 'no-guard'],
];
const BOB_TEAM = [
  // A plain tank: the always-crit step comes from the ADMIN's own Machamp (Storm Throw,
  // critStage 3) so the crit step is deterministic without gambling on the opponent.
  ['snorlax', ['body-slam', 'rest', 'protect', 'curse'], 'leftovers'],
];

async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

async function buildAndSave(pg, user, teamName, TEAM) {
  // Pre-provision the account over the API (register is idempotent-ish: an existing user is
  // left as-is) so the UI flow can always plain log in — no limiter/register dance in the UI.
  await fetch(`${base}/api/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: user, password: 'password123' }),
  }).catch(() => {});
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForSelector('#login-user', { timeout: 30000 }).catch(() => {});
  await pg.waitForTimeout(400);
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-login');
    const inLobby = await pg.waitForSelector('text=Players online', { timeout: 12000 }).then(() => true).catch(() => false);
    if (!inLobby) {
      // One retry over a fresh reload (the auth limiter and the dev server are shared).
      log(`first login for ${user} did not reach the lobby — retrying`);
      await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
      await pg.waitForSelector('#login-user', { timeout: 30000 }).catch(() => {});
      await pg.fill('#login-user', user);
      await pg.fill('#login-pass', 'password123');
      await pg.click('#btn-login');
    }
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
    if (item) {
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
 *  else a forced switch. Returns the action taken. */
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

// ---------------------------------------------------------------- setup
const adminPage = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const bobPage = await (await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })).newPage();
adminPage.on('pageerror', (e) => errors.push(e.message));
bobPage.on('pageerror', (e) => errors.push(e.message));
const adminFrames = watchFrames(adminPage);
const bobFrames = watchFrames(bobPage);
const adminTraces = watchTraces(adminPage);

log('building teams (admin mendesm96 + non-admin)');
await buildAndSave(adminPage, ADMIN, 'trace-admin', ADMIN_TEAM);
await buildAndSave(bobPage, BOB, 'trace-bob', BOB_TEAM);

// Admin challenges the non-admin; the non-admin accepts.
await adminPage.selectOption('#team-select', { label: 'trace-admin' }).catch(async () => {
  await adminPage.locator('#team-select option', { hasText: 'trace-admin' }).first().waitFor({ timeout: 5000 });
});
await adminPage.click(`#challenge-${BOB}`);
await bobPage.waitForSelector(`#accept-${ADMIN}`, { timeout: 20000 });
await bobPage.click(`#accept-${ADMIN}`);
await adminPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
await bobPage.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
log('battle started', adminTraces.battleId);

// ---------------------------------------------------------------- the battle
// Admin's script: Flamethrower (Charcoal ×1.2 + STAB + roll + type), switch to Machamp
// (Flame Orb burns it at that turn's end), Fire Punch while burned (burn ×0.5), Storm Throw
// (always crits → crit ×1.5). The non-admin tanks with Snorlax.
const GOALS = ['Charcoal', 'STAB ×1.5', 'Burn (physical ×0.5)', 'Critical hit ×1.5'];
const has = (needle) => adminTraces.traces.some((t) => t.steps.some((s) => s.label.includes(needle)));
let switches = 0;
for (let i = 0; i < 40 && !GOALS.every(has); i++) {
  if (!has('STAB ×1.5')) await act(adminPage, 'flamethrower');
  else if (!has('Burn (physical ×0.5)')) {
    if (switches === 0) {
      const sw = adminPage.locator('#btn-switch:not([disabled])');
      if (await sw.isVisible().catch(() => false)) {
        await sw.click();
        await adminPage.click('#switch-machamp');
        switches++;
        await sleep(1500);
        continue;
      }
      await act(adminPage, 'flamethrower'); // switch not offered yet — keep the momentum
    } else {
      await act(adminPage, 'fire-punch');
    }
  } else if (!has('Critical hit ×1.5')) {
    await act(adminPage, 'storm-throw');
  } else {
    await act(adminPage, 'flamethrower');
  }
  await act(bobPage, 'body-slam');
  await sleep(1800); // let the turn resolve and both animations start
}
await sleep(2500); // drain the last batch

// ---------------------------------------------------------------- (a) admin panel + wire steps
check('(a) admin WS frames carry trace fields', adminFrames.some((f) => f.includes('"trace"')));
const ft = adminTraces.traces;
check('(a) the wire carries traces with the five required step kinds', !!ft.length
  && ft.some((t) => t.steps.some((s) => s.label.includes('Charcoal') && s.multiplier === 1.2))
  && ft.some((t) => t.steps.some((s) => s.label.includes('STAB ×1.5')))
  && ft.some((t) => t.steps.some((s) => s.label.includes('Burn (physical ×0.5)')))
  && ft.some((t) => t.steps.some((s) => s.label.includes('Critical hit ×1.5')))
  && ft.every((t) => t.steps.some((s) => s.kind === 'roll') && t.steps.some((s) => s.kind === 'type')),
  `traces=${ft.length} charcoal=${has('Charcoal')} stab=${has('STAB')} burn=${has('Burn')} crit=${has('Critical hit')}`);

// Every trace's total equals the real dealt damage (wire-level fidelity).
check('(a) every trace totals exactly its damage event', ft.length > 0 && ft.every((t) => t.total === t.amount));
// Roll values stay in the official 85..100 range.
const rolls = ft.flatMap((t) => t.steps.filter((s) => s.kind === 'roll').map((s) => Math.round((s.multiplier ?? 0) * 100)));
check('(a) all random rolls are in the 85..100 range', rolls.length > 0 && rolls.every((r) => r >= 85 && r <= 100), JSON.stringify(rolls));
// Flamethrower with Charcoal: the base-power chain 90 → ×1.2 → STAB … recomputed independently.
const ftHit = ft.find((t) => t.move === 'flamethrower' && t.steps.some((s) => s.label.includes('Charcoal')));
if (ftHit) {
  const step = (label) => ftHit.steps.find((s) => s.label.includes(label));
  const bp = step('Charcoal');
  const after = bp.to; // 90 -> 108
  check('(a) Charcoal scales Flamethrower 90 → 108 BP', bp.from === 90 && after === Math.floor(90 * 1.2), JSON.stringify(bp));
  const stab = step('STAB');
  check('(a) the STAB step multiplies by exactly 1.5', stab.multiplier === 1.5, JSON.stringify(stab));
}

// The DOM panel: only the admin has it, and it renders the entries.
const panelCount = await adminPage.locator('#admin-trace').count();
check('(a) the admin battle screen has the damage-detail panel', panelCount === 1);
const entries = await adminPage.locator('#admin-trace .trace-entry').count();
check('(a) the panel lists the traced hits', entries > 0, `entries=${entries}`);
// Expand the panel and open the first Flamethrower entry for the screenshot.
await adminPage.locator('#admin-trace > summary').click().catch(() => {});
const flareEntry = adminPage.locator('#admin-trace .trace-entry', { hasText: 'Flamethrower' }).first();
if (await flareEntry.count()) {
  await flareEntry.locator('> summary').click().catch(() => {});
  await flareEntry.scrollIntoViewIfNeeded().catch(() => {});
}
await adminPage.waitForTimeout(300);
const panelText = await adminPage.locator('#admin-trace').textContent().catch(() => '');
check('(a) the panel shows the move name and the total damage', /Flamethrower/.test(panelText ?? '') && /\d+ dmg/.test(panelText ?? ''), (panelText ?? '').slice(0, 160));
// Cross-check the DOM totals against the wire traces (at least one exact match).
const domTotals = await adminPage.locator('#admin-trace .trace-entry > summary').allTextContents().catch(() => []);
const domHasWireTotal = ft.some((t) => domTotals.some((s) => s.includes(`${t.total} dmg`)));
check('(a) the panel totals match the wire trace totals', domHasWireTotal, `wire=${ft.slice(0, 3).map((t) => t.total)} dom=${domTotals.slice(0, 3)}`);
await adminPage.screenshot({ path: `${out}/01-admin-panel-expanded.png` });
await adminPage.screenshot({ path: `${out}/02-admin-battle.png` });

// ---------------------------------------------------------------- (b) the non-admin sees nothing
const bobPanel = await bobPage.locator('#admin-trace').count();
check('(b) the non-admin battle screen has NO panel and no affordance', bobPanel === 0);
const bobText = await bobPage.locator('.battle').textContent().catch(() => '');
check('(b) the non-admin DOM never mentions the panel or a trace', !/Damage detail|trace-step/.test(bobText ?? ''));
const badFrame = bobFrames.findIndex((f) => f.includes('"trace"'));
check('(b) NOT A SINGLE non-admin WS frame contains a trace field', badFrame < 0,
  badFrame >= 0 ? bobFrames[badFrame].slice(0, 200) : '');

// ---------------------------------------------------------------- (c) the endpoint
const adminToken = await adminPage.evaluate(() => localStorage.getItem('arena.token'));
const bobToken = await bobPage.evaluate(() => localStorage.getItem('arena.token'));
const battleId = adminTraces.battleId;
const ok = await fetch(`${base}/api/admin/damage/${battleId}`, { headers: { authorization: `Bearer ${adminToken}` } });
const okBody = await ok.json().catch(() => null);
check('(c) the endpoint returns 200 + JSON traces for mendesm96', ok.status === 200 && Array.isArray(okBody?.traces) && okBody.traces.length > 0, `status=${ok.status}`);
check('(c) the endpoint data matches the wire (move ids + steps present)',
  okBody?.traces?.some((r) => r.trace.move === 'flamethrower' && r.trace.steps.length > 0));
const denied = await fetch(`${base}/api/admin/damage/${battleId}`, { headers: { authorization: `Bearer ${bobToken}` } });
check('(c) the endpoint is 403 for the non-admin', denied.status === 403, `status=${denied.status}`);
const missing = await fetch(`${base}/api/admin/damage/00000000-0000-4000-8000-000000000000`, { headers: { authorization: `Bearer ${adminToken}` } });
check('(c) the endpoint is 404 for an unknown battle', missing.status === 404, `status=${missing.status}`);
const anon = await fetch(`${base}/api/admin/damage/${battleId}`);
check('(c) the endpoint is 401 without auth', anon.status === 401, `status=${anon.status}`);

// The admin keeps playing; the panel keeps filling (a couple more turns), final shot.
await act(adminPage, 'flamethrower');
await act(bobPage, 'body-slam');
await sleep(2200);
await adminPage.screenshot({ path: `${out}/03-admin-after-more-turns.png` });

check('no page errors on either context', errors.length === 0, errors.join(' | '));

// Forfeit to leave the dev server clean.
await adminPage.click('#btn-forfeit').catch(() => {});
await adminPage.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
await sleep(800);

await browser.close();
log(failed ? 'FAILED' : 'done — all admin-trace proof checks passed');
process.exit(failed ? 1 : 0);
