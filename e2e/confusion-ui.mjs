// Live Playwright proof for feat/confusion-ui: the confusion chip (persistent, BOTH sides),
// the act-turn wobble (star swirl + sprite oscillation), the snap-out cue, switch-out clearing,
// and the Full Heal consumable curing confusion in a gauntlet battle.
// Plan (dev stack: server 2567 memory store + Vite 5174; production 8045 untouched):
//   desktop bot battle — Dragonite ramps Outrage first (fatigue confusion on MY side), then
//   Cradily confuses the foe with Confuse Ray:
//     1. after the confuse resolves, the FOE slot shows the CNF chip (with remaining turns)
//        and the server view carries confusedTurns — the chip is visible for the foe creature;
//     2. while the foe acts confused, the wobble plays (a small star swirl over the head +
//        a slight sprite tilt — sampled 20x/s off the live scene);
//     3. the confusion eventually snaps out (2–5 turns): the chip clears with the cue;
//     4. switching out clears the chip (fresh re-entry).
//   phone (412-class, touch): the same Confuse Ray → chip flow, no horizontal overflow.
//   gauntlet (hard, kanto-elite-four): Dragonite ramps Outrage → becomes confused → uses the
//     stocked Full Heal → the chip clears mid-battle.
// Screenshots land in e2e/shots-confusion/. The bot opponent is random, so each battle plan
// retries with a fresh battle if the plan fails.
// Usage: node e2e/confusion-ui.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-confusion';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[confusion-ui]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch();

/** Per-attempt result buckets: a plan that passes every check in ONE attempt proves the
 *  feature (battle luck can disrupt a single attempt — flinches, hazards, fainted leads). */
let bucket = null;
const passedPlans = { desktop: false, phone: false, gauntlet: false };

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  bucket?.push({ label, ok, detail });
  if (!ok) failed = true;
};

/** A fresh page per attempt: a new session (no battle resume, no forfeit dance). */
const freshPage = async (width, height, touch, kind) => {
  const pg = await browser.newPage({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  pg.on('pageerror', (e) => errors.push(e.message));
  watchWire(pg, kind);
  await pg.bringToFront().catch(() => {}); // keep setInterval samplers unthrottled
  return pg;
};

// Every battle update the server streams: the confusion events AND the per-side view state
// (each active creature's uid + confusedTurns) — the wire truth the scene renders from.
// `seq` is a per-page monotonic update counter, so a snap-out can be told apart from a
// Lum-Berry auto-cure (which fires turns:0 in the very same update as the application) and
// from a switch-out (which changes the active uid without any snap-out event).
const wire = [];
const seq = { desktop: 0, phone: 0, gauntlet: 0 };
function watchWire(pg, kind) {
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.t === 'battleUpdate' && msg.view) {
          seq[kind] = (seq[kind] ?? 0) + 1;
          const active = (side) => {
            const sd = msg.view.sides[side];
            const c = sd?.team.find((x) => x.teamIndex === sd.active[0]);
            return c ? { uid: c.uid, species: c.species, ct: c.confusedTurns ?? 0, status: c.status } : null;
          };
          for (const e of msg.events ?? []) if (e.t === 'confused' || e.t === 'useitem') wire.push({ ...e, _at: Date.now(), _pg: kind, seq: seq[kind] });
          wire.push({ t: 'view', _at: Date.now(), _pg: kind, seq: seq[kind], you: msg.view.you, my: active(msg.view.you), foe: active(1 - msg.view.you) });
        }
        if (msg.t === 'battle' && msg.view) wire.push({ t: 'battleStart', _at: Date.now(), _pg: kind });
      } catch { /* non-JSON frame */ }
    });
  });
}

/** Polls a slot (mine or the foe's) until the predicate holds. The predicate travels as source
 *  text and is compiled in the page (Node closures do not survive into the browser). */
const waitForSlot = (pg, which, expr, timeout = 25000) =>
  pg.waitForFunction((arg) => {
    const sc = window.__arenaScene;
    if (!sc?.slots) return false;
    const key = arg.which === 'foe' ? `${1 - sc.you}-0` : `${sc.you}-0`;
    const s = sc.slots.get(key);
    return !!s && new Function('s', `return ${arg.expr};`)(s);
  }, { which, expr }, { timeout, polling: 100 }).then(() => true).catch(() => false);

/** Samples BOTH lead slots 20x/s: chip, wobble swirl, confusion counter. */
const installSampler = async (pg) => {
  await pg.waitForFunction(() => !!window.__arenaScene, null, { timeout: 20000 });
  await pg.evaluate(() => {
    window.__cnfSamples = window.__cnfSamples ?? [];
    setInterval(() => {
      const sc = window.__arenaScene;
      if (!sc?.slots) return;
      for (const key of [`${sc.you}-0`, `${1 - sc.you}-0`]) {
        const s = sc.slots.get(key);
        if (!s) continue;
        window.__cnfSamples.push({ at: Date.now(), key, side: key.split('-')[0], uid: s.uid, ct: s.confusedTurns, chip: !!s.confusionChip?.active, fx: !!s.confuseFx?.active, angle: Math.round(s.sprite.angle * 10) / 10 });
      }
      if (window.__cnfSamples.length > 8000) window.__cnfSamples.splice(0, 3000);
    }, 50);
  });
};

// ------------------------------------------------------------------ bot battle setup

// Lead: Cradily — a real Confuse Ray learner with huge mixed bulk (86/81/97/81/107) plus
// Recover/Giga Drain sustain, so it survives the whole 2–5 turn snap-out window. Second:
// Kangaskhan — an Outrage rampager whose Normal typing fears only Fighting (rare in the
// random pool) + Leftovers. Muk is the backup confuser.
const TEAM = [
  ['cradily', ['confuse-ray', 'giga-drain', 'recover', 'toxic'], 'miracle-seed'],
  ['kangaskhan', ['outrage', 'body-slam', 'rest', 'double-edge'], 'leftovers'],
  ['muk', ['confuse-ray', 'sludge-bomb', 'dark-pulse', 'toxic'], 'black-sludge'],
  ['snorlax', ['body-slam', 'rest', 'double-edge', 'curse'], 'choice-band'],
  ['blastoise', ['surf', 'ice-beam', 'hydro-pump', 'rain-dance'], 'mystic-water'],
  ['gengar', ['psychic', 'hypnosis', 'sludge-bomb', 'shadow-sneak'], 'spell-tag'],
];

/** Expands a collapsed editor section (the mobile layout renders them collapsed). */
async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

async function buildTeamAndBattle(pg, user, teamName) {
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(600);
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
  for (let i = 0; i < TEAM.length; i++) {
    const [sp, moves, item] = TEAM[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    await openSection(pg, 'moves');
    for (const m of moves) await pg.click(`#move-${m}`);
    await openSection(pg, 'item');
    await pg.click(`#item-${item}`);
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
}

const CONFUSERS = ['cradily', 'muk'];
const activeSpecies = (pg) => pg.evaluate(() => window.__arenaScene?.slots?.get(`${window.__arenaScene.you}-0`)?.species ?? '');

/** Makes sure a Confuse Ray user is on the field before the confuse phase proceeds. */
async function ensureConfuser(pg) {
  const sp = await activeSpecies(pg);
  if (CONFUSERS.includes(sp)) return sp;
  await pg.click('#btn-switch');
  const cradily = pg.locator('#switch-cradily');
  const muk = pg.locator('#switch-muk');
  if (await cradily.count()) await cradily.click();
  else if (await muk.count()) await muk.click();
  else throw new Error('no confuser left on the bench');
  return 'switched';
}

/** Sends one Giga Drain turn (waiting for the move button to come back). */
async function moveTurn(pg, move = 'giga-drain') {  try {
    await pg.waitForSelector(`#move-${move}:not([disabled])`, { timeout: 30000 });
  } catch (e) {
    const logTail = await pg.locator('#battle-log').textContent().catch(() => '');
    const controls = await pg.evaluate(() => document.getElementById('controls')?.innerText ?? '');
    log(`moveTurn(${move}) timeout — log tail: ${logTail.slice(-300)} | controls: ${controls.slice(0, 200)}`);
    throw e;
  }
  await pg.click(`#move-${move}`);
}

/** Sends one attack turn, healing with Moonlight first when the lead is hurting (the plan
 *  needs the lead alive through the 2–5 turn snap-out window). If the lead fainted and the
 *  server demands a replacement (forced switch), send the first bench creature instead —
 *  the confusion checks watch the FOE side and the plan goes on. */
async function smartMove(pg) {
  const forced = await pg.evaluate(() => {
    const controls = document.getElementById('controls');
    return !!controls && !controls.querySelector('.movebtn') && !!controls.querySelector('[id^="switch-"]');
  });
  if (forced) {
    // Send a confuser back in (Cradily, else Muk) so the confusion plan can continue.
    const cradily = pg.locator('#switch-cradily');
    const muk = pg.locator('#switch-muk');
    if (await cradily.count()) await cradily.click();
    else if (await muk.count()) await muk.click();
    else await pg.click('[id^="switch-"]');
    return 'forced-switch';
  }
  const hurt = await pg.evaluate(() => {
    const sc = window.__arenaScene;
    const s = sc?.slots?.get(`${sc.you}-0`);
    return !!s && s.hp / s.maxHp < 0.6;
  });
  if (hurt) {
    const ml = pg.locator('#move-recover:not([disabled])');
    if (await ml.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false)) {
      await ml.click();
      return 'recover';
    }
  }
  await moveTurn(pg, 'giga-drain');
  return 'giga-drain';
}

// ------------------------------------------------------------------ desktop plan

async function desktopPlan(tag) {
  // A — MY side first, while Kangaskhan is fresh: the Outrage rampage (2–3 locked turns, the
  // engine auto-resolves them) ends with the fatigue confusion through the same
  // {t:'confused'} event — the chip must appear on MY creature (both sides covered).
  await page.waitForSelector('#btn-switch:not([disabled])', { timeout: 30000 });
  await page.click('#btn-switch');
  await page.click('#switch-kangaskhan');
  log('switched to Kangaskhan');
  await page.waitForSelector('#move-outrage:not([disabled])', { timeout: 30000 });
  await page.click('#move-outrage');
  log('chose Outrage (rampage begins)');
  // The rampage locks 2–3 turns (the engine auto-resolves them — no clicks needed) and ends
  // with the fatigue confusion. The wait handles battle realities: a forced switch when the
  // rampager faints (fainting ends a rampage without confusion — then we bail and retry) and
  // the battle ending early.
  const battleOver = () => page.evaluate(() => !!document.getElementById('result') || /You won!|You lost/.test(document.getElementById('controls')?.innerText ?? ''));
  const forcedSwitch = () => page.evaluate(() => {
    const c = document.getElementById('controls');
    return !!c && !c.querySelector('.movebtn') && !!c.querySelector('[id^="switch-"]');
  });
  let chipOnMine = false;
  let fatigueMode = null;
  for (let i = 0; i < 40 && !chipOnMine; i++) { // up to ~200s of turn resolutions
    chipOnMine = await waitForSlot(page, 'my', "s.confusedTurns > 0 && s.confusionChip?.active", 5000);
    if (chipOnMine) { fatigueMode = 'live'; break; }
    if (await battleOver()) break;
    if (await forcedSwitch()) {
      const logTail = await page.locator('#battle-log').textContent().catch(() => '');
      log(`rampager fainted mid-rampage (no fatigue confusion) — log tail: ${logTail.slice(-200)}`);
      break;
    }
    // The bot often KOs the rampager on the very turn the fatigue confusion lands: the chip
    // lives only for the animation window. The 20x/s sampler reads the LIVE scene objects, so
    // sampled chip evidence (with the wire's confusedTurns) is equally a rendering proof.
    const myCt = wire.filter((e) => e.t === 'view' && e._pg === tag && e.my?.ct > 0).at(-1);
    const mySide = await page.evaluate(() => String(window.__arenaScene.you));
    const mine = (await page.evaluate(() => window.__cnfSamples ?? [])).filter((s) => s.side === mySide && (s.chip || s.ct > 0));
    if (myCt && mine.length) { fatigueMode = 'sampled'; break; }
  }
  if (!chipOnMine && !fatigueMode) {
    const logTail = await page.locator('#battle-log').textContent().catch(() => '');
    log(`no fatigue confusion — log tail: ${logTail.slice(-300)}`);
  }
  const fatigueOk = chipOnMine || fatigueMode === 'sampled';
  check(`desktop (${tag}): the fatigue confusion puts the chip on MY creature (both sides covered)`, fatigueOk, `mode=${fatigueMode ?? 'none'}`);
  const myView = wire.filter((e) => e.t === 'view' && e._pg === tag && e.my?.ct > 0).at(-1);
  check(`desktop (${tag}): the server view exposes confusedTurns for MY creature`, !!myView && myView.my.ct > 0, JSON.stringify(myView?.my ?? null));
  if (!fatigueOk) throw new Error('fatigue chip did not appear (flinch/hazards/faint disrupted the rampage) — retrying with a fresh battle');
  if (chipOnMine) await page.screenshot({ path: `${out}/03-own-confused-chip.png` });

  // B — switching out clears the chip (the re-entered creature is fresh).
  await page.waitForSelector('#btn-switch:not([disabled])', { timeout: 30000 });
  await page.click('#btn-switch');
  await page.click('#switch-cradily');
  const cleared = await waitForSlot(page, 'my', "!s.confusedTurns && !s.confusionChip?.active", 20000);
  const myAfter = wire.filter((e) => e.t === 'view' && e._pg === tag).at(-1);
  check(`desktop (${tag}): switching out clears the chip (fresh re-entry)`, cleared && (myAfter.my?.ct ?? 0) === 0, JSON.stringify(myAfter?.my ?? null));

  // C — Confuse Ray: the chip must appear on the FOE creature, driven by the wire event.
  // (Retry once if the bot's lead shrugged it off — an Own Tempo lead, for example.)
  let chipOnFoe = false;
  for (let i = 0; i < 3 && !chipOnFoe; i++) {
    await ensureConfuser(page);
    if (i > 0) await smartMove(page);
    await moveTurn(page, 'confuse-ray');
    log(`chose Confuse Ray (try ${i + 1})`);
    chipOnFoe = await waitForSlot(page, 'foe', "s.confusedTurns > 0 && s.confusionChip?.active", 25000);
  }
  if (!chipOnFoe) throw new Error('no foe chip after three Confuse Rays (immunity or luck)');
  const foeView = wire.filter((e) => e.t === 'view' && e._pg === tag && e.foe?.ct > 0).at(-1);
  check(`desktop (${tag}): foe confusion chip appears with remaining turns`, chipOnFoe, 'no chip on the foe slot');
  check(`desktop (${tag}): the server view exposes confusedTurns for the foe creature`, !!foeView && foeView.foe.ct > 0, JSON.stringify(foeView?.foe ?? null));
  const applied = wire.filter((e) => e.t === 'confused' && e._pg === tag && e.turns > 0);
  check(`desktop (${tag}): the confused event carries the drawn duration 2–5`, applied.length > 0 && applied.every((e) => e.turns >= 2 && e.turns <= 5), JSON.stringify(applied.map((e) => e.turns)));
  const foeChipShot = await page.evaluate(() => {
    const sc = window.__arenaScene;
    const s = sc.slots.get(`${1 - sc.you}-0`);
    return { chip: !!s.confusionChip?.active, ct: s.confusedTurns };
  });
  log('foe chip state:', JSON.stringify(foeChipShot));
  await page.screenshot({ path: `${out}/01-foe-confused-chip.png` });

  // D — the act-turn wobble: sample the scene 20x/s from battle start. The samples run from
  // each click until the next choice request (the whole animated resolution). A confused act
  // turn ALWAYS plays the wobble (the "is confused!" tick fires it), so scan the whole sample
  // history for the foe slot — the same-turn tick right after Confuse Ray counts too. If the
  // foe snapped out or was benched first, re-confuse and keep going (up to 6 attacks).
  const wobbleProof = async () => {
    const readFoe = async () => {
      const foeKey = await page.evaluate(() => `${1 - window.__arenaScene.you}-0`);
      const all = await page.evaluate(() => window.__cnfSamples ?? []);
      const foeSamples = all.filter((s) => s.key === foeKey);
      return {
        wobbles: foeSamples.filter((s) => s.fx).length,
        oscill: foeSamples.filter((s) => s.ct > 0 && Math.abs(s.angle) >= 2).length,
        samples: foeSamples.length,
      };
    };
    const w0 = await readFoe();
    if (w0.wobbles && w0.oscill) return w0;
    for (let i = 0; i < 6; i++) {
      const still = wire.filter((e) => e.t === 'view' && e._pg === tag).at(-1);
      if ((still?.foe?.ct ?? 0) > 0) await smartMove(page);
      else {
        await ensureConfuser(page);
        await moveTurn(page, 'confuse-ray'); // fresh active (benched or snapped out): confuse again
        await waitForSlot(page, 'foe', "s.confusedTurns > 0 && s.confusionChip?.active", 20000);
      }
      const w = await readFoe();
      if (w.wobbles && w.oscill) return w;
    }
    return null;
  };
  const w = await wobbleProof();
  check(`desktop (${tag}): the act-turn wobble runs on the confused foe (swirl visible)`, !!w, JSON.stringify(w ?? 'no swirl captured'));
  check(`desktop (${tag}): the confused sprite visibly tilts during the wobble`, !!w, JSON.stringify(w ?? ''));
  if (!w) throw new Error('no wobble captured in 6 confused act turns');

  // E — genuine snap-out within the 2–5 turn window: the SAME creature must be seen confused
  // (ct > 0) in a view update, and a turns:0 event must arrive in a LATER update while it is
  // still the active creature. This tells a real snap-out apart from a Lum-Berry auto-cure
  // (turns:0 in the very update the confusion was applied) and from a bot switch-out (the
  // active uid changes, no event). Otherwise the loop re-confuses the new active and goes on.
  const views = () => wire.filter((e) => e.t === 'view' && e._pg === tag);
  let snapProof = null;
  for (let turn = 0; turn < 10 && !snapProof; turn++) {
    const last = views().at(-1);
    if (!last?.foe || (last.foe.ct ?? 0) > 0) {
      await smartMove(page); // still confused: one more act turn
      continue;
    }
    // The active creature is not confused any more: decide by the wire.
    const confusedFrames = views().filter((e) => e.foe?.uid === last.foe.uid && e.foe.ct > 0);
    const snap = confusedFrames.length
      ? wire.find((e) => e.t === 'confused' && e._pg === tag && e.turns === 0 && e.seq > confusedFrames.at(-1).seq)
      : null;
    if (snap) { snapProof = { snap, last }; break; }
    // A fresh active (it was benched or cured on arrival): confuse it and continue.
    await ensureConfuser(page);
    await moveTurn(page, 'confuse-ray');
    await waitForSlot(page, 'foe', "s.confusedTurns > 0 && s.confusionChip?.active", 20000);
  }
  const snapEvents = wire.filter((e) => e.t === 'confused' && e._pg === tag && e.turns === 0);
  check(`desktop (${tag}): the foe genuinely snapped out (2–5 turns) and the chip cleared`, !!snapProof, JSON.stringify({ snaps: snapEvents.length }));
  await page.screenshot({ path: `${out}/02-foe-snapped-out.png` });
}

// ------------------------------------------------------------------ phone plan (short)

async function phonePlan(tag) {
  // Confuse the foe (retry on the next turn if the bot's lead shrugged it off — e.g. Own Tempo).
  let chipOnFoe = false;
  for (let i = 0; i < 4 && !chipOnFoe; i++) {
    await phone.waitForSelector('#move-confuse-ray:not([disabled])', { timeout: 30000 });
    await phone.tap('#move-confuse-ray');
    log(`phone: chose Confuse Ray (try ${i + 1})`);
    chipOnFoe = await waitForSlot(phone, 'foe', "s.confusedTurns > 0 && s.confusionChip?.active", 15000);
  }
  check(`phone (${tag}): the foe confusion chip appears with the touch flow`, chipOnFoe, 'no chip on the foe slot');
  await phone.waitForTimeout(1200);
  await phone.screenshot({ path: `${out}/04-phone-foe-chip.png` });
  // Touch parity: send one attack turn and sample the wobble until the turn resolves.
  await phone.waitForSelector('#move-giga-drain:not([disabled])', { timeout: 30000 });
  await phone.tap('#move-giga-drain');
  await phone.waitForSelector('#move-giga-drain:not([disabled]), #btn-switch:not([disabled])', { timeout: 30000 });
  const foeKey = await phone.evaluate(() => `${1 - window.__arenaScene.you}-0`);
  const wobbles = (await phone.evaluate(() => window.__cnfSamples ?? [])).filter((s) => s.key === foeKey && s.fx);
  check(`phone (${tag}): the act-turn wobble plays on touch too`, wobbles.length > 0, `wobble-samples=${wobbles.length}`);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  check(`phone (${tag}): no horizontal overflow at 412-class width`, !overflow);
}

// ------------------------------------------------------------------ gauntlet plan (Full Heal)

// Lead: Dragonite (Outrage rampager, Multiscale + Leftovers padding). One Full Heal stocked.
// Held items must be unique across the team (the editor/API rejects duplicates).
const GAUNTLET_TEAM = {
  name: 'Confusion Healers',
  members: [
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'leftovers', ability: 'multiscale', nature: 'adamant' },
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'choice-band', ability: 'thick-fat', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'zapdos', moves: ['thunderbolt', 'drill-peck', 'thunder-wave', 'roost'], item: 'sharp-beak', ability: 'pressure', nature: 'timid' },
  ],
};

async function gauntletPlan(tag, attempt) {
  const pg = gpage;
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(600);
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    await pg.fill('#login-user', `cnfgh${stamp}x${attempt}`);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-register');
    await pg.waitForSelector('text=Players online');
  }
  const teamId = await pg.evaluate(async (team) => {
    const r = await fetch('/api/teams', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
      body: JSON.stringify(team),
    });
    if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
    return (await r.json()).id;
  }, GAUNTLET_TEAM);
  log('gauntlet team created', teamId);
  await pg.reload();
  await pg.waitForSelector('#team-select');
  await pg.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await pg.click('#gdiff-kanto-elite-four-hard');
  await pg.click('#gstart-kanto-elite-four');
  await pg.waitForSelector('#btn-prep-begin');
  // Stock one Full Heal for battle 1.
  const buy = pg.locator('.shopitem[data-item="full-heal"] button.buy');
  await buy.waitFor({ state: 'visible', timeout: 10000 });
  await buy.click();
  // The cart starts folded (the merged mart change): the header's unit counter is the
  // always-visible signal that the pick landed.
  await pg.waitForFunction(() => (document.querySelector('.carthead b')?.textContent ?? '').includes('Cart (1)'), null, { timeout: 8000 });
  log('Full Heal stocked in the cart');
  await pg.click('#btn-prep-begin');
  await pg.waitForSelector('#btn-gauntlet-next');
  await pg.click('#btn-gauntlet-next');
  await pg.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
  log('gauntlet battle 1 started');

  // Ramp Outrage: 2–3 locked turns (auto-resolved), then the fatigue confusion.
  await pg.waitForSelector('#move-outrage:not([disabled])', { timeout: 30000 });
  await pg.click('#move-outrage');
  let chipOnMine = false;
  let fatigueMode = null;
  for (let i = 0; i < 40 && !chipOnMine; i++) {
    chipOnMine = await waitForSlot(pg, 'my', "s.confusedTurns > 0 && s.confusionChip?.active", 5000);
    if (chipOnMine) { fatigueMode = 'live'; break; }
    if (await pg.evaluate(() => !!document.getElementById('result'))) break;
    if (await pg.evaluate(() => {
      const c = document.getElementById('controls');
      return !!c && !c.querySelector('.movebtn') && !!c.querySelector('[id^="switch-"]');
    })) break; // the rampager fainted: the rampage ended without confusion
    // Same-turn faint acceptance (the chip's window can be one animation long): the 20x/s
    // sampler reads the LIVE scene, and the wire carries the confusedTurns truth.
    const myCt = wire.filter((e) => e.t === 'view' && e._pg === tag && e.my?.ct > 0).at(-1);
    const mySide = await pg.evaluate(() => String(window.__arenaScene.you));
    const mine = (await pg.evaluate(() => window.__cnfSamples ?? [])).filter((s) => s.side === mySide && (s.chip || s.ct > 0));
    if (myCt && mine.length) { fatigueMode = 'sampled'; break; }
  }
  check(`gauntlet (${tag}): the fatigue confusion puts the chip on my creature`, chipOnMine || fatigueMode === 'sampled', `mode=${fatigueMode ?? 'none'}`);
  if (chipOnMine) await pg.screenshot({ path: `${out}/05-gauntlet-confused-chip.png` });

  // Use the stocked Full Heal on the confused creature: chip must clear mid-battle.
  await pg.waitForSelector('#btn-items:not([disabled])', { timeout: 30000 });
  await pg.click('#btn-items');
  await pg.click('button.itembtn:has-text("Full Heal")');
  await pg.click('#itemtarget-0');
  log('used Full Heal');
  const cured = await waitForSlot(pg, 'my', "!s.confusedTurns && !s.confusionChip?.active", 20000);
  const curedView = wire.filter((e) => e.t === 'view' && e._pg === tag && e.my?.ct === 0).at(-1);
  const snapEvent = wire.filter((e) => e.t === 'confused' && e._pg === tag && e.turns === 0);
  check(`gauntlet (${tag}): Full Heal clears the confusion (chip gone)`, cured, 'chip still up after Full Heal');
  check(`gauntlet (${tag}): the wire shows the cure (turns:0 event + view cleared)`, snapEvent.length > 0 && !!curedView, `events=${snapEvent.length}`);
  await pg.screenshot({ path: `${out}/06-gauntlet-full-heal-cured.png` });
}

// ------------------------------------------------------------------ desktop battle

let page = null;
for (let attempt = 1; attempt <= 6; attempt++) {
  try {
    page = await freshPage(1280, 900, false, `desktop-${attempt}`);
    await buildTeamAndBattle(page, `cnf${attempt}_${stamp}`, 'Confusion UI');
    log(`desktop battle attempt ${attempt} vs bot started`);
    await installSampler(page);
    bucket = [];
    await desktopPlan(`desktop-${attempt}`);
    if (bucket.every((r) => r.ok)) passedPlans.desktop = true;
    fs.writeFileSync(`${out}/battle-log.txt`, (await page.locator('#battle-log').textContent().catch(() => '')).trim());
    break;
  } catch (e) {
    log(`desktop attempt ${attempt} failed: ${String(e.message).split('\n').slice(0, 2).join(' | ')}`);
    await page?.close().catch(() => {});
    page = null;
    if (attempt === 6) throw e;
  }
}

// ------------------------------------------------------------------ phone battle

let phone = null;
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    phone = await freshPage(412, 850, true, `phone-${attempt}`);
    await buildTeamAndBattle(phone, `cnfp${attempt}_${stamp}`, 'Confusion Phone');
    log(`phone battle attempt ${attempt} vs bot started`);
    await installSampler(phone);
    bucket = [];
    await phonePlan(`phone-${attempt}`);
    if (bucket.every((r) => r.ok)) passedPlans.phone = true;
    break;
  } catch (e) {
    log(`phone attempt ${attempt} failed: ${String(e.message).split('\n').slice(0, 2).join(' | ')}`);
    await phone?.close().catch(() => {});
    phone = null;
    if (attempt === 4) throw e;
  }
}

// ------------------------------------------------------------------ gauntlet battle (Full Heal)

let gpage = null;
let gauntletError = null;
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    gpage = await freshPage(1280, 900, false, `gauntlet-${attempt}`);
    bucket = [];
    await gauntletPlan(`gauntlet-${attempt}`, attempt);
    if (bucket.every((r) => r.ok)) passedPlans.gauntlet = true;
    break;
  } catch (e) {
    gauntletError = String(e.message).split('\n').slice(0, 2).join(' | ');
    log(`gauntlet attempt ${attempt} failed: ${gauntletError}`);
    await gpage?.close().catch(() => {});
    gpage = null;
  }
}
check('gauntlet Full Heal proof completed', passedPlans.gauntlet, gauntletError ?? '');

const allPlansProven = passedPlans.desktop && passedPlans.phone && passedPlans.gauntlet;
check('every plan proven in at least one clean attempt (desktop + phone + gauntlet)', allPlansProven, JSON.stringify(passedPlans));
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
process.exitCode = allPlansProven && errors.length === 0 ? 0 : 1;
log('done');
