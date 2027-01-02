// Live proof for the Shell Bell heal — canon value 1/8 of the damage dealt, floored
// (dev stack: this checkout's server 2567 memory store + Vite 5174):
//   ENV_FILE=/dev/null STORE=memory PORT=2567 npx tsx server/src/index.ts &
//   (cd client && npx vite --port 5174 --strictPort) &
//   node e2e/shell-bell.mjs
// 1. The editor renders the item card with the canon text "heals 1/8 of the damage dealt".
// 2. A vs-Bot battle with Snorlax @ Shell Bell: after the bot's lead hits Snorlax (so it is
//    below max HP), Seismic Toss deals a deterministic 50 and the bell heals exactly
//    floor(50/8) = 6 — asserted on the wire events (and never floor(damage/4)), shown by the
//    floating +6, the HP numbers, and the battle-log line "restored a little HP with its
//    Shell Bell" (the Leftovers-style item event pair).
// 3. Admin probe (mendesm96): GET /api/admin/damage/:battleId returns 200 and its traces stay
//    consistent with the heal (trace.total == the dealt damage; heal == floor(total/8)) — the
//    heal itself is computed generically from the item's fraction.
// Screenshots (viewport-sized) land in e2e/shots-shell-bell/.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-shell-bell';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[shell-bell]', ...a);
let failed = false;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

/** The team: Snorlax leads with Seismic Toss (fixed Lv damage = 50, floored by nothing), so
 *  every hit heals exactly 6 with the 1/8 bell — immune-foe turns fall back to Body Slam. */
const team = () => ({
  name: `Bell Ringers ${stamp}`,
  members: [
    { species: 'snorlax', moves: ['seismic-toss', 'body-slam', 'rest', 'crunch'], item: 'shell-bell', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'wide-lens', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
});

/** Registers (or logs in) and returns the auth token. */
async function enter(pg, user, pass) {
  await pg.goto(base);
  await pg.fill('#login-user', user);
  await pg.fill('#login-pass', pass);
  await pg.click('#btn-register');
  await pg.waitForSelector('text=Players online').catch(async () => {
    await pg.click('#btn-login');
    await pg.waitForSelector('text=Players online');
  });
  return pg.evaluate(() => localStorage.getItem('arena.token'));
}

async function createTeam(token) {
  const r = await fetch(`${base}/api/teams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(team()),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  return (await r.json()).id;
}

/** Collects structured battle event batches (and battle ids) from a page's WS frames. */
function watchEvents(pg) {
  const state = { batches: [], battleId: null };
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.battleId) state.battleId = msg.battleId;
        if ((msg.t === 'battle' || msg.t === 'battleUpdate') && Array.isArray(msg.events)) state.batches.push(msg.events);
      } catch { /* non-JSON frame */ }
    });
  });
  return state;
}

/** Correlated Shell Bell heals: every 'item'-sourced heal that directly follows a damage
 *  event dealt to the OTHER side by the healed creature's move (the engine emits the pair
 *  [item, heal] right after the holder's damage is applied). */
function bellHeals(batches) {
  const found = [];
  for (const ev of batches) {
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.t !== 'heal' || e.source !== 'item') continue;
      for (let j = i - 1; j >= 0; j--) {
        if (ev[j].t === 'damage') {
          if (ev[j].target.side !== e.target.side) found.push({ damage: ev[j].amount, heal: e.amount });
          break;
        }
      }
    }
  }
  return found;
}

const bellLine = 'restored a little HP with its Shell Bell';
const openLog = (pg) => pg.evaluate(() => {
  const d = [...document.querySelectorAll('details')].find((d) => d.querySelector('#battle-log'));
  if (d && !d.open) d.open = true;
});
const logText = (pg) => pg.evaluate(() => document.getElementById('battle-log')?.textContent ?? '');
const logBellCount = (pg) => logText(pg).split(bellLine).length - 1;

/** Clicks the wanted move (matched by label), falling back to the first enabled button. */
async function clickMove(pg, label) {
  for (let i = 0; i < 120; i++) {
    const btns = pg.locator('#controls .movebtn:not([disabled])');
    if (await btns.count()) {
      const want = btns.filter({ hasText: label });
      await (await want.count() ? want.first() : btns.first()).click();
      return;
    }
    await pg.waitForTimeout(250);
  }
  throw new Error(`no enabled move button (${label})`);
}

/** Plays a vs-bot battle until at least one bell heal is seen; returns the events. */
async function bellBattle(pg, state) {
  await pg.goto(base);
  await pg.waitForSelector('#team-select'); // the REST team is the only one → auto-selected
  await pg.click('#btn-bot');
  await pg.waitForSelector('#battle-canvas canvas');
  await openLog(pg);
  let shots = 0;
  let beforeShot = false;
  for (let turn = 0; turn < 40; turn++) {
    const before = bellHeals(state.batches).length;
    // Seismic Toss heals a deterministic floor(50/8) = 6 — unless the foe is Ghost (immune);
    // then fall back to Body Slam / Crunch so the run still produces a bell heal.
    await clickMove(pg, turn < 3 ? 'Seismic' : turn % 2 ? 'Body Slam' : 'Seismic');
    // Wait until this turn resolved (a heal, a foe hit, or just progress), then act on it.
    for (let w = 0; w < 60; w++) {
      await pg.waitForTimeout(250);
      const heals = bellHeals(state.batches);
      if (heals.length > before) {
        // The float (+heal) is alive for ~900ms after the log line is appended — shoot now.
        await pg.waitForFunction((c) => (document.getElementById('battle-log')?.textContent ?? '').split('restored a little HP with its Shell Bell').length - 1 > c, before, { timeout: 8000 }).catch(() => {});
        await pg.screenshot({ path: `${out}/3-shell-bell-heal-float.png` }).then(() => log('shot 3-shell-bell-heal-float (float + HP + battle-log line)'));
        await pg.waitForTimeout(1800);
        await pg.screenshot({ path: `${out}/4-shell-bell-hp-after.png` }).then(() => log('shot 4-shell-bell-hp-after (HP numbers settled)'));
        shots++;
        break;
      }
      if (!beforeShot) {
        const dmg = state.batches.flat().some((e) => e.t === 'damage' && e.amount > 0);
        if (dmg) { await pg.waitForTimeout(1000); await pg.screenshot({ path: `${out}/2-after-a-hit.png` }).then(() => log('shot 2-after-a-hit')); beforeShot = true; }
      }
      if ((await pg.$('#battle-over')) || (await pg.$('#result'))) break;
    }
    if (shots && bellHeals(state.batches).length >= 1) break;
    if ((await pg.$('#battle-over')) || (await pg.$('#result'))) break;
  }
  await pg.screenshot({ path: `${out}/5-battle-log-open.png` }).then(() => log('shot 5-battle-log-open'));
  return bellHeals(state.batches);
}

const forfeit = async (pg) => {
  await pg.click('#btn-forfeit').catch(() => {});
  await pg.locator('.modal button', { hasText: 'Forfeit' }).first().click().catch(() => {});
  await pg.waitForTimeout(400);
};

const browser = await chromium.launch();
const errors = [];

// ---------- 1 · The editor renders the canon item text ("heals 1/8 of the damage dealt")
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const token = await enter(page, `bell_${stamp}`, 'password123');
  await createTeam(token);
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.click('text=My teams');
  await page.locator('.tact-edit').first().click();
  await page.waitForSelector('#slot-0');
  await page.click('#slot-0');
  await page.click('#sec-chip-item');
  await page.waitForSelector('#item-list');
  await page.fill('#item-search', 'shell');
  await page.waitForTimeout(250);
  const card = page.locator('#item-shell-bell');
  const title = (await card.getAttribute('title')) ?? '';
  check('editor item card tooltip states the canon 1/8', title.includes('heals 1/8 of the damage dealt'), title);
  check('editor item card has no stale 1/4', !title.includes('1/4'), title);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/1-editor-shell-bell-card.png` }).then(() => log('shot 1-editor-shell-bell-card'));
  await ctx.close();
}

// ---------- 2 · The vs-bot battle: deterministic Seismic Toss 50 → heal exactly 6
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const token = await enter(page, `bell_${stamp}`, 'password123');
  await createTeam(token);
  const state = watchEvents(page);
  const heals = await bellBattle(page, state);
  check('at least one Shell Bell heal was observed', heals.length >= 1, JSON.stringify(heals));
  for (const { damage, heal } of heals) {
    check(`heal ${heal} == floor(damage ${damage} / 8)`, heal === Math.floor(damage / 8), `damage=${damage} heal=${heal}`);
    if (damage >= 8) check(`heal ${heal} != floor(damage ${damage} / 4) (not the old value)`, heal !== Math.floor(damage / 4), `damage=${damage} heal=${heal}`);
  }
  const deterministic = heals.find((h) => h.damage === 50);
  check('the deterministic Seismic Toss hit (damage 50) healed exactly 6', !!deterministic && deterministic.heal === 6,
    JSON.stringify(heals));
  const logTxt = await logText(page);
  check('the battle log names the heal ("restored a little HP with its Shell Bell")', logTxt.includes(bellLine), logTxt.slice(-400));
  await forfeit(page);
  await ctx.close();
}

// ---------- 3 · Admin damage-trace probe (mendesm96): traces stay consistent with the heal
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const token = await enter(page, 'mendesm96', 'password123');
  await createTeam(token);
  const state = watchEvents(page);
  const heals = await bellBattle(page, state);
  check('admin battle saw a Shell Bell heal too', heals.length >= 1, JSON.stringify(heals));
  const battleId = state.battleId;
  check('battle id observed on the wire', !!battleId, String(battleId));
  const res = await fetch(`${base}/api/admin/damage/${battleId}`, { headers: { authorization: `Bearer ${token}` } });
  check('GET /api/admin/damage/:battleId is 200 for the admin', res.status === 200, String(res.status));
  const body = await res.json();
  const traces = body.traces ?? [];
  check('the admin trace log is non-empty', traces.length >= 1, `${traces.length} entries`);
  // Fidelity: a traced hit's total must equal the real dealt damage, and any bell heal that
  // followed it must be exactly floor(total/8) — the heal is computed generically.
  const seismic = traces.filter((t) => t.trace?.move === 'seismic-toss');
  check('the Seismic Toss hit is traced', seismic.length >= 1, `${seismic.length} seismic traces`);
  for (const t of seismic) {
    check(`trace.total ${t.trace.total} == dealt damage 50`, t.trace.total === 50, JSON.stringify(t.trace.total));
    const after = heals.find((h) => h.damage === t.trace.total);
    if (after) check(`heal ${after.heal} == floor(trace.total ${t.trace.total} / 8)`, after.heal === Math.floor(t.trace.total / 8), JSON.stringify(after));
  }
  await forfeit(page);
  await ctx.close();
}

await browser.close();
if (errors.length) { console.log('pageerrors:', errors.join(' | ')); failed = true; }
if (failed) process.exitCode = 1;
else console.log('[shell-bell] all checks passed');
