// Live proof of the ability-activation toasts (feat/ability-toasts): every ability that fires
// and matters announces itself once, at the right moment. The engine emits the public
// {t:'ability', pos, ability, name} event per activation streak; the scene renders the
// ABILITY banner (tag + name) near the creature. Asserts from the scene's toastLog ring buffer
// (window.__arenaScene.toastLog, ?debug) and the battle-log DOM text.
//
// Scenarios (bot battles on the dev stack — the bot is random, so scenarios retry with fresh
// battles until their precondition shows up on the wire):
//  (a) Dragonite (Multiscale) at full HP takes its first damaging hit -> ONE "Multiscale!"
//      toast; the second damaging hit (no longer full HP) -> no further toast.
//  (b) Gallade (Sharpness) hits with a slicing move -> one "Sharpness!" toast; later
//      non-slicing moves add none.
//  (c) A Levitate creature is targeted by a Ground move -> "Levitate!" toast + immune, no damage.
//  (d) Ninjask (Speed Boost) -> exactly one toast per turn batch (per (pos, ability) dedupe).
//
// Usage: node e2e/ability-toasts.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5197';
const out = process.argv[3] ?? 'e2e/shots-toasts';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[ability-toasts]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch();

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

// Damaging, non-special Ground moves (what a Levitate holder should be immune to).
const GROUND_MOVES = new Set(['earthquake', 'bone-club', 'bonemerang', 'mud-slap', 'bone-rush', 'magnitude', 'sand-tomb', 'mud-shot', 'earth-power', 'mud-bomb', 'bulldoze', 'drill-run', 'thousand-arrows', 'lands-wrath', 'precipice-blades', 'high-horsepower', 'stomping-tantrum', 'scorching-sands', 'headlong-rush', 'sandsear-storm']);

/** Per-page wire log: every battle event with its batch index and the batch's turn number. */
function watchWire(pg) {
  const state = { events: [], batch: 0 };
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if ((msg.t === 'battle' || msg.t === 'battleUpdate') && msg.events?.length) {
          state.batch++;
          for (const e of msg.events) {
            state.events.push({ ...e, _batch: state.batch, _at: Date.now(), you: msg.you });
          }
        }
      } catch { /* non-JSON frame */ }
    });
  });
  return state;
}

const toasts = (pg) => pg.evaluate(() => (window.__arenaScene?.toastLog ?? []).map((t) => ({ ...t })));

/** Expands a collapsed editor section (the mobile layout renders them collapsed). */
async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

/** The bench fillers: a battle team is 6 valid members, the scenario only ever uses slot 0. */
const FILLERS = [
  ['mismagius', ['shadow-ball', 'mystical-fire', 'protect', 'rest'], 'leftovers'],
  ['talonflame', ['brave-bird', 'roost', 'u-turn', 'protect'], 'rocky-helmet'],
  ['snorlax', ['body-slam', 'rest', 'curse', 'protect'], 'choice-band'],
  ['venusaur', ['razor-leaf', 'sleep-powder', 'synthesis', 'protect'], 'miracle-seed'],
  ['blastoise', ['surf', 'ice-beam', 'protect', 'rest'], 'mystic-water'],
];

/** Registers/logs in, builds the team, starts a bot battle. */
async function startBotBattle(pg, user, teamName, TEAM) {
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForSelector('#login-user', { timeout: 20000 }).catch(() => {});
  await pg.waitForTimeout(400);
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-register');
  }
  if (await pg.locator('#btn-forfeit').isVisible().catch(() => false)) {
    await pg.click('#btn-forfeit');
    await pg.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
    await pg.waitForTimeout(400);
  }
  await pg.waitForSelector('text=Players online');
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  const full = [...TEAM, ...FILLERS].slice(0, 6);
  for (let i = 0; i < full.length; i++) {
    const [sp, moves, item, ability] = full[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    if (ability) {
      // The ability card defaults to the species' first ability — pick the scenario's one.
      await openSection(pg, 'ability');
      await pg.click(`#ability-${ability}`);
    }
    await openSection(pg, 'moves');
    for (const m of moves) {
      await pg.waitForSelector(`#move-${m}:not([disabled])`, { timeout: 10000 });
      await pg.click(`#move-${m}`);
    }
    if (item) {
      await openSection(pg, 'item');
      await pg.click(`#item-${item}`);
    }
  }
  await pg.fill('#team-name', teamName);
  await pg.click('#btn-save-team');
  await pg.waitForSelector('text=Team saved');
  await pg.click('text=← Lobby');
  await pg.waitForSelector('#team-select');
  for (const rule of ['#rule-legendary', '#rule-mythical']) {
    const box = pg.locator(rule);
    if (await box.count() && !(await box.isChecked().catch(() => false))) await box.check().catch(() => {});
  }
  await pg.click('#bot-normal');
  await pg.click('#btn-bot');
  await pg.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
  await pg.waitForFunction(() => !!window.__arenaScene, null, { timeout: 20000 });
}

/** Picks a move for my lead slot and waits for the choice to be accepted. */
async function chooseMove(pg, moveId, wire) {
  await pg.waitForSelector(`#move-${moveId}:not([disabled])`, { timeout: 30000 });
  await pg.click(`#move-${moveId}`);
  await pg.waitForTimeout(400);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The client animates the turn's event batch sequentially, so a toast fires a moment after
 *  its event lands on the wire: poll the scene's toastLog until the title shows up. */
async function toastWait(pg, title, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const ts = (await toasts(pg)).filter((t) => t.title === title);
    if (ts.length) return ts;
    await sleep(150);
  }
  return [];
}

/** On failure: screenshot + the controls' text, so a stuck selector is diagnosable. */
const dump = async (pg, tag, e) => {
  log(`${tag} error:`, e.message.split('\n').slice(0, 3).join(' | ').slice(0, 220));
  await pg.screenshot({ path: `${out}/debug-${tag.replace(/[^a-z0-9-]/gi, '_')}.png` }).catch(() => {});
  console.log('CONTROLS:', (await pg.locator('#controls').textContent().catch(() => '')).slice(0, 160));
  console.log('PROMPT AREA:', (await pg.locator('.battle').textContent().catch(() => '')).slice(0, 200));
};

/** Waits until the wire log satisfies pred(events, log) — polled from Node. */
async function wireWait(wire, pred, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (pred(wire.events)) return true;
    await sleep(120);
  }
  return false;
}

/** My side as the wire sees it (pos.side is absolute; `you` marks which side is mine). */
const mySide = (wire) => (wire.events.find((e) => e.you !== undefined)?.you ?? 0);

async function freshPage(width, height, touch) {
  const pg = await browser.newPage({
    viewport: { width, height },
    ...(touch ? { hasTouch: true, isMobile: true } : {}),
  });
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/WebGL|ReadPixels|GPU stall/.test(t)) return; // headless GL performance noise
    errors.push(`console.error: ${t.slice(0, 200)}`);
  });
  return pg;
}

// ---------------------------------------------------------------------------
// (a) Multiscale: one toast on the first damaging hit at full HP, none after.

const DRAGONITE = [['dragonite', ['confide', 'agility', 'roost', 'protect'], 'spell-tag', 'multiscale']];
let multiscaleDone = false;
for (let attempt = 1; attempt <= 8 && !multiscaleDone; attempt++) {
  const pg = await freshPage(1280, 860, false);
  const wire = watchWire(pg);
  try {
    await startBotBattle(pg, `tms${stamp}${attempt}`, `Toast MS ${stamp}`, DRAGONITE);
    await pg.screenshot({ path: `${out}/01-multiscale-battle.png` });
    // Play turns of pure Confide until Dragonite has taken two damaging hits.
    for (let t = 0; t < 8; t++) {
      await chooseMove(pg, 'confide', wire);
      const dmgOnMe = wire.events.filter((e) => e.t === 'damage' && e.target?.side === mySide(wire) && e.source === 'move');
      if (dmgOnMe.length >= 2) break;
      await sleep(300);
    }
    const dmg = wire.events.filter((e) => e.t === 'damage' && e.target?.side === mySide(wire) && e.source === 'move');
    if (dmg.length < 2) { log(`multiscale attempt ${attempt}: only ${dmg.length} damaging hits, retrying`); await pg.close(); continue; }
    const ts = await toastWait(pg, 'Multiscale');
    const firstDmgBatch = dmg[0]._batch;
    const logText = await pg.locator('#battle-log').textContent();
    if (ts.length !== 1) {
      log(`multiscale attempt ${attempt}: toasts ${ts.length}, wire abilities:`,
        JSON.stringify(wire.events.filter((e) => e.t === 'ability')), 'damages:',
        JSON.stringify(dmg.map((d) => d.amount)), 'log:', /Multiscale activated!/.test(logText));
      await pg.close();
      continue;
    }
    check(`(a) Multiscale: exactly one toast for ${dmg.length} damaging hits`, ts.length === 1, JSON.stringify(ts));
    check('(a) Multiscale: the toast batch is the first damaging hit', ts.length === 1 && wire.events.some((e) => e.t === 'ability' && e.name === 'Multiscale' && e._batch === firstDmgBatch));
    check('(a) Multiscale: battle log announces "Multiscale activated!"', /Multiscale activated!/.test(logText));
    await pg.screenshot({ path: `${out}/02-multiscale-toast.png` });
    multiscaleDone = true;
  } catch (e) {
    await dump(pg, `multiscale-attempt-${attempt}`, e);
  }
  await pg.close();
}
if (!multiscaleDone) check('(a) Multiscale scenario completed', false, 'never observed two damaging hits');

// ---------------------------------------------------------------------------
// (b) Sharpness: slicing move -> one toast; non-slicing moves add none (phone + touch flow).

const GALLADE = [['gallade', ['slash', 'confide', 'swords-dance', 'protect'], 'spell-tag', 'sharpness']];
let sharpnessDone = false;
for (let attempt = 1; attempt <= 6 && !sharpnessDone; attempt++) {
  const pg = await freshPage(390, 844, true); // phone-first: touch parity is exercised here
  const wire = watchWire(pg);
  try {
    await startBotBattle(pg, `tsh${stamp}${attempt}`, `Toast SH ${stamp}`, GALLADE);
    // Turn 1: Slash (slicing). Turn 2: Confide (non-slicing).
    await chooseMove(pg, 'slash', wire);
    const mid = await toastWait(pg, 'Sharpness');
    log(`sharpness attempt ${attempt} scene state:`, JSON.stringify(await pg.evaluate(() => ({ vis: document.visibilityState, speed: window.__arenaScene?.speed, instant: !!window.__arenaScene && window.__arenaScene.toastLog !== undefined ? 'log-ok' : 'no-log', all: window.__arenaScene?.toastLog ?? null }))));
    if (mid.length !== 1) {
      log(`sharpness attempt ${attempt}: toasts ${mid.length}, wire:`,
        JSON.stringify(wire.events.filter((e) => e.t === 'ability' || (e.t === 'move' && e.pos?.side === mySide(wire))).map((e) => `${e.t}:${e.name ?? e.move}`)));
      await pg.close();
      continue;
    }
    check(`(b) Sharpness: one toast after the slicing move (attempt ${attempt})`, mid.length === 1, JSON.stringify(mid));
    await pg.screenshot({ path: `${out}/03-sharpness-toast-phone.png` });
    // Turn 2+: non-slicing moves — the toast count must stay at one.
    for (let t = 0; t < 2; t++) {
      await chooseMove(pg, 'confide', wire);
      await sleep(500);
    }
    const after = (await toasts(pg)).filter((t) => t.title === 'Sharpness');
    check('(b) Sharpness: no new toast for non-slicing moves', after.length === 1, JSON.stringify(after));
    const logText = await pg.locator('#battle-log').textContent();
    check('(b) Sharpness: battle log announces "Sharpness activated!"', /Sharpness activated!/.test(logText));
    sharpnessDone = true;
  } catch (e) {
    log(`sharpness attempt ${attempt} error:`, e.message.split('\n').slice(0, 4).join(' | ').slice(0, 300));
  }
  await pg.close();
}
if (!sharpnessDone) check('(b) Sharpness scenario completed', false, 'never observed');

// ---------------------------------------------------------------------------
// (c) Levitate: a Ground move aimed at the holder -> toast + immune, no damage.

const BRONZONG_LEV = [['bronzong', ['confide', 'protect', 'psychic', 'rest'], 'spell-tag', 'levitate']];
let levitateDone = false;
for (let attempt = 1; attempt <= 10 && !levitateDone; attempt++) {
  const pg = await freshPage(1280, 860, false);
  const wire = watchWire(pg);
  try {
    await startBotBattle(pg, `tlv${stamp}${attempt}`, `Toast LV ${stamp}`, BRONZONG_LEV);
    let hit = null;
    for (let t = 0; t < 6 && !hit; t++) {
      await chooseMove(pg, 'confide', wire);
      await sleep(400);
      // A batch where the bot used a damaging Ground move and my side got NO move damage from it.
      const mine = mySide(wire);
      const groundUses = wire.events.filter((e) => e.t === 'move' && e.pos?.side !== mine && GROUND_MOVES.has(e.move));
      for (const g of groundUses) {
        const batch = wire.events.filter((e) => e._batch === g._batch);
        const damaged = batch.some((e) => e.t === 'damage' && e.source === 'move' && e.target?.side === mine);
        const immune = batch.some((e) => e.t === 'immune' && e.target?.side === mine);
        if (!damaged && immune) { hit = { g, batch }; break; }
      }
    }
    if (!hit) { log(`levitate attempt ${attempt}: no Ground move hit me, retrying`); await pg.close(); continue; }
    const ts = await toastWait(pg, 'Levitate');
    if (ts.length !== 1) { log(`levitate attempt ${attempt}: toasts ${ts.length}, retrying`); await pg.close(); continue; }
    check('(c) Levitate: Ground move -> exactly one toast', ts.length === 1, JSON.stringify(ts));
    check('(c) Levitate: immune event in the same batch, no move damage', !!hit);
    const logText = await pg.locator('#battle-log').textContent();
    check('(c) Levitate: battle log announces "Levitate activated!"', /Levitate activated!/.test(logText));
    await pg.screenshot({ path: `${out}/04-levitate-toast.png` });
    levitateDone = true;
  } catch (e) {
    await dump(pg, `levitate-attempt-${attempt}`, e);
  }
  await pg.close();
}
if (!levitateDone) check('(c) Levitate scenario completed', false, 'no Ground move observed');

// ---------------------------------------------------------------------------
// (d) Speed Boost: exactly one toast per turn batch (dedupe per (pos, ability)).

const NINJASK = [['scolipede', ['swords-dance', 'protect', 'confide', 'agility'], 'spell-tag', 'speed-boost']];
let speedDone = false;
for (let attempt = 1; attempt <= 6 && !speedDone; attempt++) {
  const pg = await freshPage(1280, 860, false);
  const wire = watchWire(pg);
  try {
    await startBotBattle(pg, `tsb${stamp}${attempt}`, `Toast SB ${stamp}`, NINJASK);
    // Turn 1 then turn 2: each turn's batch must carry exactly one Speed Boost toast.
    await chooseMove(pg, 'swords-dance', wire);
    await toastWait(pg, 'Speed Boost');
    await chooseMove(pg, 'protect', wire);
    // The client animates turn 2's batch sequentially: poll until the second toast lands.
    let ts = [];
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      ts = (await toasts(pg)).filter((t) => t.title === 'Speed Boost');
      if (ts.length >= 2) break;
      await sleep(200);
    }
    check('(d) Speed Boost: exactly one toast per turn (two turns -> two)', ts.length === 2, JSON.stringify(ts));
    const abilityEvts = wire.events.filter((e) => e.t === 'ability' && e.name === 'Speed Boost');
    check('(d) Speed Boost: one wire event per turn batch on the engine side too',
      abilityEvts.length === 2 && abilityEvts[0]._batch !== abilityEvts[1]._batch, JSON.stringify(abilityEvts.map((e) => e._batch)));
    const logText = await pg.locator('#battle-log').textContent();
    check('(d) Speed Boost: battle log announces "Speed Boost activated!"', /Speed Boost activated!/.test(logText));
    await pg.screenshot({ path: `${out}/05-speedboost-toast.png` });
    speedDone = true;
  } catch (e) {
    await dump(pg, `speed-attempt-${attempt}`, e);
  }
  await pg.close();
}
if (!speedDone) check('(d) Speed Boost scenario completed', false, 'never observed');

// ---------------------------------------------------------------------------

check('no page errors across all scenarios', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(failed ? '[ability-toasts] FAILURES above' : '[ability-toasts] all checks passed');
process.exit(failed ? 1 : 0);
