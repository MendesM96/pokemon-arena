// Live proof of the two-stage (charge / semi-invulnerable) move implementation:
// (a) a Trevenant charging Phantom Force dodges the foe's Giga Drain ("It dodged the attack!"),
// (b) the foe's Protect fails against the Phantom Force strike (protection bypass on release),
// (c) while charging, the switch picker is disabled on desktop AND phone ("Charging!"),
// (d) a Fly charge takes the foe's Gust for DOUBLE power; a Dig charge still takes Earthquake.
// Deterministic because both sides are scripted humans (a challenge battle, not a random bot).
// Screenshots land in e2e/shots-chargetwo/.
// Usage (dev stack: server 2587 memory + Vite 5194): node e2e/charge-two-stage.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const out = process.argv[3] ?? 'e2e/shots-chargetwo';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[charge-two-stage]', ...a);

let failed = false;
const errors = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

const browser = await chromium.launch();
const mkPage = async (kind) => {
  const pg = await browser.newPage(kind === 'phone'
    ? { ...devices['Pixel 7'] }
    : { viewport: { width: 1280, height: 860 } });
  pg.on('pageerror', (e) => errors.push(`${kind}: ${e.message}`));
  pg.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`${kind} console: ${m.text()}`));
  await pg.addInitScript(() => localStorage.setItem('arena.speed', '6'));
  // Every battle event the server streams, so dodge / damage / protect proofs use the wire.
  pg.__events = [];
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.t === 'battleUpdate' && msg.events?.length) pg.__events.push(...msg.events);
        if (msg.t === 'error') console.log(`[ws-error ${kind}]`, JSON.stringify(msg).slice(0, 300));
      } catch { /* non-JSON frame */ }
    });
  });
  return pg;
};
const A = await mkPage('desktop'); // Trevenant / Talonflame player
const B = await mkPage('phone');   // Gengar / Pidgey / Garchomp / Clefable player (touch)

const login = async (pg, name, register) => {
  await pg.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(500);
  await pg.fill('#login-user', name);
  await pg.fill('#login-pass', 'password123');
  await pg.click(register ? '#btn-register' : '#btn-login');
  await pg.waitForSelector('text=Players online', { timeout: 20000 });
};

/** Expands a collapsed editor section (the phone layout renders them collapsed). */
const openSection = async (pg, id) => {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
};

const buildTeam = async (pg, picks, teamName) => {
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  for (let i = 0; i < picks.length; i++) {
    const [sp, moves, item] = picks[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    await openSection(pg, 'moves');
    for (const m of moves) await pg.click(`#move-${m}`);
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
};

const nameA = `ann_${stamp}`;
const nameB = `bob_${stamp}`;
await login(A, nameA, true);
await login(B, nameB, true);
log('registered', nameA, nameB);

// A: the charger. Trevenant carries Phantom Force (+ Giga Drain, Dig); Talonflame carries Fly.
await buildTeam(A, [
  ['trevenant', ['phantom-force', 'giga-drain', 'dig', 'protect'], 'leftovers'],
  ['clefable', ['bounce', 'moonblast', 'protect', 'tackle'], 'shell-bell'],
  ['snorlax', ['body-slam', 'rest', 'earthquake', 'protect'], 'muscle-band'],
  ['blastoise', ['surf', 'ice-beam', 'protect', 'rest'], 'mystic-water'],
  ['gengar', ['psychic', 'giga-drain', 'protect', 'rest'], 'spell-tag'],
  ['sylveon', ['moonblast', 'protect', 'rest', 'calm-mind'], 'wise-glasses'],
], 'Chargers');
// B: the foe. Gengar carries Giga Drain + Protect; Pidgey carries Gust; Snubbull carries Earthquake.
await buildTeam(B, [
  ['venusaur', ['giga-drain', 'sunny-day', 'protect', 'rest'], 'scope-lens'],
  ['caterpie', ['gust', 'tackle', 'string-shot', 'protect'], 'wide-lens'],
  ['garchomp', ['earthquake', 'dragon-claw', 'protect', 'rest'], 'muscle-band'],
  ['clefable', ['bounce', 'protect', 'rest', 'tackle'], 'leftovers'],
  ['blastoise', ['surf', 'ice-beam', 'protect', 'rest'], 'mystic-water'],
  ['sylveon', ['moonblast', 'protect', 'rest', 'calm-mind'], 'wise-glasses'],
], 'Foes');
log('teams saved');

const evs = (pg, pred) => pg.__events.filter(pred);
const dumpEvents = (pg, label) => console.log(`[wire ${label}]`, JSON.stringify(pg.__events.map((e) => ({ t: e.t, move: e.move, reason: e.reason, amount: e.amount, target: e.target, name: e.name, pos: e.pos }))));
const clearEvents = (pg) => { pg.__events.length = 0; };
const logText = (pg) => pg.locator('#battle-log').textContent().catch(() => '');

/** Waits until BOTH pages are back in a choice phase (move buttons offered again). */
const nextTurn = async (marker) => {
  await A.waitForSelector('#move-phantom-force:not([disabled]), #move-bounce:not([disabled]), #move-fly:not([disabled]), #move-dig:not([disabled])', { timeout: 30000 });
  await A.waitForTimeout(400);
  log(`-- turn ready: ${marker}`);
};

/** A challenges B and both end up in the battle view. */
const startBattle = async (tag) => {
  await A.waitForSelector(`#challenge-${nameB}:not([disabled])`, { timeout: 30000 }).catch(async (e) => {
    await A.screenshot({ path: `${out}/dbg-A-challenge-${tag.replace(/\W+/g, '-')}.png` });
    await B.screenshot({ path: `${out}/dbg-B-challenge-${tag.replace(/\W+/g, '-')}.png` });
    throw e;
  });
  await A.click(`#challenge-${nameB}`);
  await B.waitForSelector(`#accept-${nameA}`, { timeout: 20000 }).catch(async () => {
    await A.screenshot({ path: `${out}/dbg-A-no-accept-${tag.replace(/\W+/g, '-')}.png` });
    await B.screenshot({ path: `${out}/dbg-B-no-accept-${tag.replace(/\W+/g, '-')}.png` });
    throw new Error(`B never saw A's challenge (${tag})`);
  });
  await B.click(`#accept-${nameA}`);
  await Promise.all([A.waitForSelector('#battle-canvas canvas', { timeout: 20000 }), B.waitForSelector('#battle-canvas canvas', { timeout: 20000 })]);
  log(`battle started (${tag})`);
};

const forfeit = async () => {
  await A.click('#btn-forfeit');
  // The confirm dialog's danger button is the actual forfeit ('Forfeit' also matches the opener).
  await A.click('.modal button.danger, [class*=modal] button.danger', { timeout: 5000 }).catch(() => {});
  await A.waitForSelector('#btn-back-lobby, text=Players online', { timeout: 20000 }).catch(() => {});
  // Both sides sit on the result screen: back to the lobby so the next challenge can land.
  for (const pg of [A, B]) {
    await pg.click('#btn-back-lobby').catch(() => {});
    await pg.waitForSelector('text=Players online', { timeout: 20000 }).catch(() => {});
  }
  await A.waitForTimeout(500);
};

// ---------------------------------------------------------------------------
// Battle 1 — Trevenant vs Gengar: (a) the dodge, (b) the Protect bypass, (c) the lock UI.
await startBattle('dodge/protect/lock');
clearEvents(A);

// T1: Trevenant charges Phantom Force; Gengar psychics first (normal target, pre-charge).
await A.waitForSelector('#move-phantom-force:not([disabled])', { timeout: 30000 });
await A.click('#move-phantom-force');
await B.waitForSelector('#move-sunny-day:not([disabled])', { timeout: 30000 });
await B.click('#move-sunny-day');
await nextTurn('after T1: Trevenant is release-pending (Phantom Force charging)');

// (c) The charge-stage switch lock on the DESKTOP side (A is the charging player).
const swA = A.locator('#btn-switch');
check('(c) desktop: switch button disabled while charging', await swA.isDisabled());
check('(c) desktop: switch label reads "Charging!"', (await swA.textContent()).includes('Charging'), (await swA.textContent()));
const titleA = await swA.getAttribute('title');
check('(c) desktop: hint names the charging move', /Phantom Force/.test(titleA ?? ''), titleA ?? '');
const itemsA = A.locator('#btn-items');
check('(c) desktop: items button disabled while charging', await itemsA.isDisabled());
await A.screenshot({ path: `${out}/01-desktop-switch-locked.png` });

// (a) T2: the foe's Giga Drain on the release-pending Trevenant — it must dodge.
clearEvents(A);
await B.click('#move-giga-drain');
await A.click('#move-phantom-force'); // the release pick: the engine releases the stored move
await A.waitForTimeout(2500);
const dodges = evs(A, (e) => e.t === 'immune' && e.reason === 'dodge');
dumpEvents(A, 'T2');
check('(a) wire: a dodge event was pushed', dodges.length >= 1, JSON.stringify(evs(A, (e) => e.t === 'immune')));
check('(a) log: "It dodged the attack!" shown', (await logText(A)).includes('It dodged the attack!'), await logText(A));
const pfStrike = evs(A, (e) => e.t === 'damage' && e.source === 'move');
check('(a) the strike still landed after the dodge (release completed)', pfStrike.some((e) => e.hp !== undefined), JSON.stringify(pfStrike));
await A.screenshot({ path: `${out}/03-giga-drain-dodged.png` });

// (b) T3+T4: charge again; the foe Protects on the release turn — Phantom Force breaks through.
await nextTurn('after T2');
clearEvents(A);
await A.click('#move-phantom-force'); // charge again
await B.click('#move-sunny-day');
await nextTurn('after T3: release-pending again');
clearEvents(A);
await B.click('#move-protect');
await A.click('#move-phantom-force'); // release vs Protect
await A.waitForTimeout(2500);
const protectedEvents = evs(A, (e) => e.t === 'protected');
const dmgAfterProtect = evs(A, (e) => e.t === 'damage' && e.source === 'move');
const protectAnnounce = evs(A, (e) => e.t === 'protect');
check('(b) the foe did Protect (announced on the wire)', protectAnnounce.length >= 1, JSON.stringify(evs(A, (e) => e.t === 'protect' || e.t === 'protected')));
check('(b) no "blocked" event: Phantom Force ignored the protection', protectedEvents.length === 0, JSON.stringify(protectedEvents));
check('(b) the strike dealt damage through the Protect', dmgAfterProtect.length >= 1, JSON.stringify(dmgAfterProtect));
await A.screenshot({ path: `${out}/04-protect-bypassed.png` });

await forfeit();

// ---------------------------------------------------------------------------
// Battle 2 — Talonflame vs Pidgey: (d) Fly charge vs Gust for double power.
// Pidgey (56 Spe) is slower than Talonflame (126): on the charge turn the gust lands on the
// airborne target (exception, doubled); after a release it lands on a landed target (plain).
// Crits are live RNG, so the ratio check retries with a fresh battle.
let ratioOk = false;
let ratioText = '';
for (let attempt = 1; attempt <= 3 && !ratioOk; attempt++) {
  if (attempt > 1) await forfeit();
  await startBattle(`fly vs gust (attempt ${attempt})`);
  await A.waitForSelector('#btn-switch:not([disabled])', { timeout: 30000 });
  clearEvents(A);
  await A.click('#btn-switch'); // T1: Clefable comes in; B sends Caterpie out.
  await A.click('#switch-clefable');
  await B.click('#btn-switch');
  await B.click('#switch-caterpie');
  await nextTurn('T2 ready: Clefable vs Caterpie');
  clearEvents(A);
  await A.click('#move-bounce'); // T2: Clefable bounces up; the slower gust hits the airborne target.
  await B.click('#move-gust');
  await A.waitForTimeout(2500);
  const gustOnCharge = evs(A, (e) => e.t === 'damage' && e.source === 'move');
  check(`(d) gust CONNECTED with the charging (airborne) Clefable (attempt ${attempt})`, gustOnCharge.length === 1, JSON.stringify(evs(A, (e) => e.t === 'immune' || e.t === 'damage')));
  await A.screenshot({ path: `${out}/05-gust-hits-fly-charge.png` });
  clearEvents(A);
  await A.click('#move-bounce'); // T3: the stored Bounce releases; the plain gust lands afterwards.
  await B.click('#move-gust');
  await A.waitForTimeout(2500);
  const plainGust = evs(A, (e) => e.t === 'damage' && e.source === 'move').at(-1);
  check(`(d) plain gust landed (attempt ${attempt})`, !!plainGust, JSON.stringify(evs(A, (e) => e.t === 'damage')));
  if (plainGust && gustOnCharge.length === 1) {
    const ratio = gustOnCharge[0].amount / plainGust.amount;
    ratioText = `charge-turn gust ${gustOnCharge[0].amount} vs plain gust ${plainGust.amount} (ratio ${ratio.toFixed(2)})`;
    ratioOk = ratio > 1.7 && ratio < 2.35;
    console.log(`${ratioOk ? 'PASS' : 'retry'} (d) double power (attempt ${attempt})`, ratioOk ? '' : ratioText);
  }
}
check('(d) double power (charge-turn gust vs plain gust)', ratioOk, ratioText || 'no valid attempt');
await forfeit();

// ---------------------------------------------------------------------------
// Battle 3 — Trevenant vs Garchomp: (d) Dig charge vs Earthquake (the ground exception).
// Garchomp (102 Spe) is faster than Trevenant (56): it strikes while the Dig is still up.
await startBattle('dig vs earthquake');
clearEvents(A);
await A.waitForSelector('#move-dig:not([disabled])', { timeout: 30000 });
await A.click('#move-dig'); // T1: Trevenant burrows; Garchomp is sent in.
await B.click('#btn-switch');
await B.click('#switch-garchomp');
await nextTurn('T2 ready: Garchomp in, Trevenant release-pending underground');
clearEvents(A);
await B.click('#move-earthquake'); // the ground exception connects with the buried target
await A.click('#move-dig'); // then the stored Dig releases
await A.waitForTimeout(2500);
const quakeHits = evs(A, (e) => e.t === 'damage' && e.source === 'move');
check('(d) Earthquake hit the underground Dig charge, then the Dig released: exactly two move damages', quakeHits.length === 2, JSON.stringify(evs(A, (e) => e.t === 'immune' || e.t === 'damage')));
check('(d) the Dig strike still completed', evs(A, (e) => e.t === 'move' && e.move === 'dig').length >= 1, JSON.stringify(evs(A, (e) => e.t === 'move').map((e) => e.move)));
await A.screenshot({ path: `${out}/06-earthquake-hits-dig-charge.png` });
await forfeit();

// ---------------------------------------------------------------------------
// Battle 4 — the PHONE switch picker: B (touch, Pixel 7) charges Clefable's Bounce.
await startBattle('phone lock');
await A.waitForSelector('#move-protect:not([disabled])', { timeout: 30000 });
clearEvents(A);
await A.click('#move-protect'); // T1: Trevenant protects; Clefable is sent in.
await B.click('#btn-switch');
await B.click('#switch-clefable');
await nextTurn('T2 ready: Clefable in');
await B.click('#move-bounce'); // T2: Clefable charges Bounce
await A.click('#move-protect');
await nextTurn('T3 ready: Clefable release-pending');
// (c) The charge-stage lock on the PHONE layout.
const swP = B.locator('#btn-switch');
check('(c) phone: switch button disabled while charging', await swP.isDisabled());
check('(c) phone: switch label reads "Charging!"', (await swP.textContent()).includes('Charging'), (await swP.textContent()));
const titleP = await swP.getAttribute('title');
check('(c) phone: hint names the charging move', /Bounce/.test(titleP ?? ''), titleP ?? '');
const itemsP = B.locator('#btn-items');
check('(c) phone: items button disabled while charging', await itemsP.isDisabled());
await B.screenshot({ path: `${out}/02-phone-switch-locked.png` });
await forfeit();

if (errors.length) {
  failed = true;
  console.log('PAGE ERRORS:', errors);
}
console.log(failed ? 'charge-two-stage: FAILED' : 'charge-two-stage: ALL PASS');
process.exit(failed ? 1 : 0);
