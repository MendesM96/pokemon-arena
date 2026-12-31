// Live Playwright proof for feat/uturn-immediate: the pivot switch (U-turn family) happens
// IMMEDIATELY after the move resolves — not at end of turn.
// Plan (own dev stack: server 2587 memory store + Vite 5194; production 8045 untouched):
//   Two-browser PVP battles (fully scripted, both sides controlled — the random bot would make
//   the ordering flaky). Every scenario asserts on the wire (battleUpdate event streams) AND
//   on the rendered battle log:
//   S1  pivot FASTER (Ninjask spe160 vs Blissey spe55): U-turn resolves → "heading back" → the
//       turn PAUSES (no switch/turn events yet, bench picker up) → Snorlax (Leftovers) comes in
//       → THEN Blissey's Seismic Toss hits the REPLACEMENT (50 fixed damage) → end-of-turn
//       Leftovers heal names Snorlax. Final Snorlax HP 235-50+14 = 199 (old end-of-turn timing
//       would leave the toss on Ninjask and no heal).
//   S2  pivot SLOWER (Vespiquen spe40 vs Blissey spe55): Blissey's toss lands first, then the
//       U-turn, then the pause; the replacement enters before turn 2 and takes the T2 residuals
//       (toss damage + Leftovers heal → HP 199 again).
//   S3  no pivot when the attacker faints post-move: Druddigon (Rough Skin, faster) chips Pidove
//       to 5 HP with Dragon Rage, then Pidove's U-turn (contact) triggers Rough Skin and KOs the
//       attacker → NO "heading back", NO switch mid-turn; the faint replacement is a normal
//       end-of-turn replace.
//   S4  phone viewport (Pixel 7, touch): S1 again — the mid-turn "Choose a creature to send in"
//       picker appears and a tap sends the replacement; no horizontal overflow.
// Screenshots land in e2e/shots-uturn/. Usage: node e2e/uturn-immediate.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const out = process.argv[3] ?? 'e2e/shots-uturn';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[uturn-immediate]', ...a);

let failed = false;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

const FILLER = [
  ['rattata', ['tackle', 'quick-attack', 'protect', 'rest'], 'charcoal'],
  ['spearow', ['quick-attack', 'growl', 'protect', 'rest'], 'mystic-water'],
  ['machop', ['tackle', 'leer', 'protect', 'rest'], 'miracle-seed'],
  ['gastly', ['thunderbolt', 'protect', 'rest', 'toxic'], 'black-belt'],
];
const FILLER_B = [...FILLER, ['pikachu', ['thunderbolt', 'growl', 'protect', 'rest'], 'magnet']];
const TEAM_A = (lead, leadMoves, reserve, reserveMoves, reserveItem) => ({
  name: 'pivot',
  members: [
    { species: lead, moves: leadMoves, item: 'silk-scarf' },
    { species: reserve, moves: reserveMoves, item: reserveItem },
    ...FILLER.map(([sp, mv, it]) => ({ species: sp, moves: mv, item: it })),
  ],
});
const TEAM_B = (lead, leadMoves, leadAbility) => ({
  name: 'foe',
  members: [{ species: lead, moves: leadMoves, item: 'silk-scarf', ...(leadAbility ? { ability: leadAbility } : {}) }, ...FILLER_B.map(([sp, mv, it]) => ({ species: sp, moves: mv, item: it }))],
});

// ------------------------------------------------------------------ accounts + teams via REST
async function api(path, body, token, method = 'POST') {
  const r = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.json();
}
async function makeUser(name, team) {
  let r = await api('/register', { username: name, password: 'password123' }).catch(() => null);
  if (!r?.token) r = await api('/login', { username: name, password: 'password123' });
  if (!r?.token) throw new Error(`account ${name}: ${JSON.stringify(r)}`);
  const token = r.token;
  const teams = await api('/teams', undefined, token, 'GET');
  if (!teams.some((t) => t.name === team.name)) {
    const t = await api('/teams', team, token);
    if (t.error) throw new Error(`team for ${name}: ${JSON.stringify(t)}`);
  }
  return name;
}

// ------------------------------------------------------------------ page + wire plumbing
const browser = await chromium.launch();
const errors = [];
const wire = new Map(); // page -> array of battleUpdate payloads
function watch(pg) {
  const arr = [];
  wire.set(pg, arr);
  pg.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.t === 'battleUpdate' && msg.view) arr.push(msg);
      } catch { /* non-JSON frame */ }
    });
  });
  pg.on('pageerror', (e) => errors.push(e.message));
}
const updates = (pg) => wire.get(pg) ?? [];
const you = (pg) => updates(pg).at(-1)?.view.you ?? 0;
/** Waits for the next update AFTER `since` whose events satisfy `pred`; resolves {u, idx}. */
const waitWire = (pg, pred, since = 0, timeout = 30000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    const arr = updates(pg);
    for (let i = since; i < arr.length; i++) {
      if (pred(arr[i])) { clearInterval(iv); resolve({ u: arr[i], idx: i }); return; }
    }
    if (Date.now() - t0 > timeout) { clearInterval(iv); reject(new Error(`waitWire timeout (from ${since})`)); }
  }, 120);
});
const headingBack = (u) => (u.events ?? []).some((e) => e.t === 'info' && /heading back/.test(e.msg));

/** The pivot slot's side sees the replace-phase bench picker; click the wanted species. */
async function clickSwitch(pg, species) {
  await pg.waitForSelector(`#switch-${species}`, { timeout: 30000 });
  await pg.click(`#switch-${species}`);
}
async function clickMove(pg, moveId) {
  await pg.waitForSelector(`#move-${moveId}:not([disabled])`, { timeout: 30000 });
  await pg.click(`#move-${moveId}`);
}
const logText = async (pg) => pg.locator('#battle-log').textContent().catch(() => '');
/** Waits until the rendered battle log contains `text` (animations drain asynchronously). */
const waitLog = (pg, text, timeout = 30000) => pg.waitForFunction(
  (t) => (document.querySelector('#battle-log')?.textContent ?? '').includes(t),
  text, { timeout, polling: 150 },
);

async function setupBattle(nameA, teamA, nameB, teamB) {
  await makeUser(nameA, teamA);
  await makeUser(nameB, teamB);
  const pgA = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const pgB = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  for (const [pg, user] of [[pgA, nameA], [pgB, nameB]]) {
    watch(pg);
    await pg.addInitScript(() => localStorage.setItem('arena.speed', '6'));
    await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
    await pg.waitForTimeout(400);
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-login');
    await pg.waitForSelector('text=Players online', { timeout: 20000 });
  }
  await pgA.waitForSelector(`#challenge-${nameB}`, { timeout: 20000 });
  await pgA.click(`#challenge-${nameB}`);
  await pgB.waitForSelector(`#accept-${nameA}`, { timeout: 20000 });
  await pgB.click(`#accept-${nameA}`);
  await pgA.waitForSelector('#battle-canvas canvas', { timeout: 30000 });
  await pgB.waitForSelector('#battle-canvas canvas', { timeout: 30000 });
  return { pgA, pgB };
}

const ev = (u) => u.events ?? [];
const findInfo = (u, re) => ev(u).some((e) => e.t === 'info' && re.test(e.msg));
const moveIdx = (u, id) => ev(u).findIndex((e) => e.t === 'move' && e.move === id);
const switchIdx = (u) => ev(u).findIndex((e) => e.t === 'switch');

// ------------------------------------------------------------------ S1: pivot faster
async function scenario1(tag) {
  const n = `${tag}${stamp}`;
  const a = TEAM_A('ninjask', ['u-turn', 'x-scissor', 'protect', 'agility'], 'snorlax', ['body-slam', 'rest', 'curse', 'protect'], 'leftovers');
  const b = TEAM_B('blissey', ['soft-boiled', 'seismic-toss', 'sing', 'toxic']);
  const { pgA, pgB } = await setupBattle(`ua_${n}`, a, `ub_${n}`, b);
  const base0 = updates(pgA).length;

  // Turn 1: both sides choose; the turn resolves up to the pivot point and pauses.
  const b1 = clickMove(pgB, 'seismic-toss');
  const a1 = clickMove(pgA, 'u-turn');
  await Promise.all([b1, a1]);
  const { u: u1, idx: i1 } = await waitWire(pgA, headingBack, base0);
  check(`S1/${tag}: U-turn resolves and announces the pivot`, !!u1, 'no "heading back" update');
  check(`S1/${tag}: the turn is paused mid-flight (no switch yet, no turn marker)`,
    !!u1 && !ev(u1).some((e) => e.t === 'switch') && !ev(u1).some((e) => e.t === 'turn'),
    JSON.stringify(ev(u1).map((e) => e.t)));
  check(`S1/${tag}: the pivot side is asked for a replacement (forceSwitch request)`,
    !!u1 && u1.request?.phase === 'replace' && u1.request?.slots?.some((s) => s.forceSwitch),
    JSON.stringify(u1?.request));
  check(`S1/${tag}: the foe has not acted before the switch`, !!u1 && moveIdx(u1, 'seismic-toss') < 0);
  await pgA.screenshot({ path: `${out}/${tag}-1-pause-picker.png` });

  // The replacement enters, THEN the foe's remaining action targets it, THEN end-of-turn.
  await clickSwitch(pgA, 'snorlax');
  const { u: u2 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'switch'), i1 + 1);
  check(`S1/${tag}: the switch event comes first, then the foe's move`, switchIdx(u2) >= 0 && switchIdx(u2) < moveIdx(u2, 'seismic-toss'),
    JSON.stringify(ev(u2).map((e) => e.t)));
  const dmg = ev(u2).find((e) => e.t === 'damage' && e.source === 'move' && e.target?.side === you(pgA));
  check(`S1/${tag}: the foe's move hit the REPLACEMENT (Seismic Toss = 50)`, !!dmg && dmg.amount === 50, JSON.stringify(dmg));
  check(`S1/${tag}: end-of-turn Leftovers heal names the replacement`,
    ev(u2).some((e) => e.t === 'item' && e.effect === 'heal' && e.pos?.side === you(pgA)),
    JSON.stringify(ev(u2).filter((e) => e.t === 'item')));
  const snorlax = u2.view.sides[you(pgA)].team.find((c) => c.species === 'snorlax');
  check(`S1/${tag}: replacement HP = 235 - 50 (toss) + 14 (Leftovers) = 199`, snorlax?.hp === 199, `hp=${snorlax?.hp}`);
  await waitLog(pgA, 'Leftovers');
  const lt = await logText(pgA);
  const iUturn = lt.indexOf('used U Turn');
  const iGo = lt.indexOf('Go, Snorlax');
  const iToss = lt.indexOf('Seismic Toss');
  check(`S1/${tag}: battle log order = U-turn → Go Snorlax → foe's move → Leftovers line`,
    iUturn >= 0 && iGo > iUturn && iToss > iGo && lt.indexOf('Leftovers') > iToss,
    `log: ${lt.slice(-400)}`);
  await pgA.screenshot({ path: `${out}/${tag}-2-replacement.png` });
  await pgA.click('#btn-forfeit').catch(() => {});
  await pgA.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
  await pgA.waitForTimeout(600);
  await pgA.close();
  await pgB.close();
}

// ------------------------------------------------------------------ S2: pivot slower
async function scenario2(tag) {
  const n = `${tag}${stamp}`;
  const a = TEAM_A('vespiquen', ['u-turn', 'bug-bite', 'protect', 'toxic'], 'snorlax', ['body-slam', 'rest', 'curse', 'protect'], 'leftovers');
  const b = TEAM_B('blissey', ['soft-boiled', 'seismic-toss', 'sing', 'toxic']);
  const { pgA, pgB } = await setupBattle(`sa_${n}`, a, `sb_${n}`, b);
  const base0 = updates(pgA).length;

  // Turn 1: the foe acts first, THEN the pivot move, then the pause.
  const b1 = clickMove(pgB, 'seismic-toss');
  const a1 = clickMove(pgA, 'u-turn');
  await Promise.all([b1, a1]);
  const { u: u1, idx: i1 } = await waitWire(pgA, headingBack, base0);
  check(`S2/${tag}: foe's move precedes the pivot in the same update`, moveIdx(u1, 'seismic-toss') >= 0 && moveIdx(u1, 'seismic-toss') < moveIdx(u1, 'u-turn'),
    JSON.stringify(ev(u1).map((e) => e.t)));
  check(`S2/${tag}: the switch is still pending (no switch event, foe already acted)`,
    !!u1 && !ev(u1).some((e) => e.t === 'switch') && moveIdx(u1, 'seismic-toss') >= 0);
  await clickSwitch(pgA, 'snorlax');
  const { u: u2, idx: i2 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'turn'), i1 + 1);
  check(`S2/${tag}: the replacement enters before turn 2`, switchIdx(u2) >= 0 && ev(u2).some((e) => e.t === 'turn'),
    JSON.stringify(ev(u2).map((e) => e.t)));

  // Turn 2: the replacement takes the foe's hit AND the end-of-turn Leftovers.
  const b2 = clickMove(pgB, 'seismic-toss');
  const a2 = clickMove(pgA, 'curse');
  await Promise.all([b2, a2]);
  const { u: u3 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'item' && e.effect === 'heal'), i2 + 1);
  const dmg = ev(u3).find((e) => e.t === 'damage' && e.source === 'move' && e.target?.side === you(pgA));
  check(`S2/${tag}: the replacement took the foe's T2 hit (50)`, !!dmg && dmg.amount === 50, JSON.stringify(dmg));
  const snorlax = u3.view.sides[you(pgA)].team.find((c) => c.species === 'snorlax');
  check(`S2/${tag}: replacement HP = 235 - 50 + 14 = 199 after the residuals`, snorlax?.hp === 199, `hp=${snorlax?.hp}`);
  await pgA.screenshot({ path: `${out}/${tag}-slower.png` });
  await pgA.click('#btn-forfeit').catch(() => {});
  await pgA.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
  await pgA.waitForTimeout(600);
  await pgA.close();
  await pgB.close();
}

// ------------------------------------------------------------------ S3: attacker faints after the move
async function scenario3(tag) {
  const n = `${tag}${stamp}`;
  // Pidove 125 HP: three Dragon Rages leave 5 HP; Rough Skin then costs floor(145/8)=15 → the
  // U-turn user dies after its own move. No pivot, officially.
  const a = TEAM_A('pidove', ['u-turn', 'growl', 'protect', 'quick-attack'], 'snorlax', ['body-slam', 'rest', 'curse', 'protect'], 'leftovers');
  const b = TEAM_B('druddigon', ['dragon-rage', 'leer', 'protect', 'toxic'], 'rough-skin');
  const { pgA, pgB } = await setupBattle(`fa_${n}`, a, `fb_${n}`, b);
  const base0 = updates(pgA).length;

  let idx = base0 - 1;
  for (let t = 0; t < 3; t++) {
    const bb = clickMove(pgB, 'dragon-rage');
    const aa = clickMove(pgA, 'growl');
    await Promise.all([bb, aa]);
    ({ idx } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'turn'), idx + 1));
  }
  const hpNow = () => updates(pgA).at(-1).view.sides[you(pgA)].team.find((c) => c.species === 'pidove')?.hp;
  check(`S3/${tag}: Pidove chipped to 5 HP by three Dragon Rages`, hpNow() === 5, `hp=${hpNow()}`);

  // Turn 4: U-turn (contact) → Rough Skin → the attacker faints → NO pivot.
  const b4 = clickMove(pgB, 'leer');
  const a4 = clickMove(pgA, 'u-turn');
  await Promise.all([b4, a4]);
  const { u: u4, idx: i4 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'faint'), base0);
  check(`S3/${tag}: the attacker fainted to Rough Skin after its move`,
    ev(u4).some((e) => e.t === 'faint') && moveIdx(u4, 'u-turn') >= 0,
    JSON.stringify(ev(u4).map((e) => e.t)));
  check(`S3/${tag}: NO pivot was announced (no "heading back", no switch)`,
    !!u4 && !findInfo(u4, /heading back|getting ready to pass/) && !ev(u4).some((e) => e.t === 'switch'),
    JSON.stringify(ev(u4).filter((e) => e.t === 'info').map((e) => e.msg)));
  const pidove = u4.view.sides[you(pgA)].team.find((c) => c.species === 'pidove');
  check(`S3/${tag}: Pidove is fainted and needs a normal (faint) replacement`,
    !!pidove?.fainted && u4.request?.phase === 'replace' && u4.request?.slots?.some((s) => s.forceSwitch),
    `hp=${pidove?.hp} req=${JSON.stringify(u4?.request?.phase)}`);
  await clickSwitch(pgA, 'snorlax');
  const { u: u5 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'turn'), i4 + 1);
  check(`S3/${tag}: the faint replacement enters and the turn completes normally`,
    switchIdx(u5) >= 0 && ev(u5).some((e) => e.t === 'turn'), JSON.stringify(ev(u5).map((e) => e.t)));
  await pgA.screenshot({ path: `${out}/${tag}-faint-replace.png` });
  await pgA.click('#btn-forfeit').catch(() => {});
  await pgA.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
  await pgA.waitForTimeout(600);
  await pgA.close();
  await pgB.close();
}

// ------------------------------------------------------------------ S4: phone viewport
async function scenario4(tag) {
  const n = `${tag}${stamp}`;
  const a = TEAM_A('ninjask', ['u-turn', 'x-scissor', 'protect', 'agility'], 'snorlax', ['body-slam', 'rest', 'curse', 'protect'], 'leftovers');
  const b = TEAM_B('blissey', ['soft-boiled', 'seismic-toss', 'sing', 'toxic']);
  await makeUser(`pa_${n}`, a);
  await makeUser(`pb_${n}`, b);
  const ctxA = await browser.newContext({ ...devices['Pixel 7'], hasTouch: true });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pgA = await ctxA.newPage();
  const pgB = await ctxB.newPage();
  for (const [pg, user] of [[pgA, `pa_${n}`], [pgB, `pb_${n}`]]) {
    watch(pg);
    await pg.addInitScript(() => localStorage.setItem('arena.speed', '6'));
    await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
    await pg.waitForTimeout(400);
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-login');
    await pg.waitForSelector('text=Players online', { timeout: 20000 });
  }
  await pgA.waitForSelector(`#challenge-pb_${n}`, { timeout: 20000 });
  await pgA.tap(`#challenge-pb_${n}`);
  await pgB.waitForSelector(`#accept-pa_${n}`, { timeout: 20000 });
  await pgB.click(`#accept-pa_${n}`);
  await pgA.waitForSelector('#battle-canvas canvas', { timeout: 30000 });
  await pgB.waitForSelector('#battle-canvas canvas', { timeout: 30000 });

  const base0 = updates(pgA).length;
  const b1 = clickMove(pgB, 'seismic-toss');
  const a1 = clickMove(pgA, 'u-turn');
  await Promise.all([b1, a1]);
  const { u: u1, idx: i1 } = await waitWire(pgA, headingBack, base0);
  check(`S4/${tag}: mid-turn pause reaches the phone (pivot announced)`, !!u1);
  await pgA.waitForSelector('#switch-snorlax', { timeout: 30000 });
  const overflow = await pgA.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`S4/${tag}: no horizontal overflow with the mid-turn picker open`, overflow <= 1, `overflow=${overflow}px`);
  await pgA.screenshot({ path: `${out}/${tag}-phone-picker.png` });
  await pgA.tap('#switch-snorlax');
  const { u: u2 } = await waitWire(pgA, (u) => ev(u).some((e) => e.t === 'switch'), i1 + 1);
  check(`S4/${tag}: the tap sent the replacement; turn completed`,
    switchIdx(u2) >= 0 && ev(u2).some((e) => e.t === 'turn'), JSON.stringify(ev(u2).map((e) => e.t)));
  await pgA.screenshot({ path: `${out}/${tag}-phone-replacement.png` });
  await pgA.click('#btn-forfeit').catch(() => {});
  await pgA.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
  await pgA.waitForTimeout(600);
  await pgA.close();
  await pgB.close();
}

try {
  await scenario1('s1');
  await scenario2('s2');
  await scenario3('s3');
  await scenario4('s4');
} catch (e) {
  failed = true;
  console.log('FAIL (exception)', e?.message ?? e);
}
if (errors.length) { failed = true; console.log('Browser page errors:', errors); }
await browser.close();
console.log(failed ? '[uturn-immediate] RESULT: FAIL' : '[uturn-immediate] RESULT: ALL PASS');
process.exitCode = failed ? 1 : 0;
