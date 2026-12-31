// Live Playwright proof for Last Respects (feat/last-respects). Basculegion's signature move.
// Own dev stack: server PORT=2587 memory store + Vite 5194 (production 8045 untouched):
//   PORT=2587 npm run dev -w server   &
//   (cd client && ARENA_SERVER=http://127.0.0.1:2587 npx vite --port 5194 --strictPort) &
//   node e2e/last-respects.mjs
// 1. editor: Basculegion learns Last Respects and its move card shows the official STATIC dex
//    display (50 pow · 100% acc · 10 PP — the dex entry keeps the official base data; the
//    engine scales the effective power at damage time, the card need not).
// 2. seeded in-page probe over the SAME served sources: a same-target sweep — the SAME Steelix
//    defends every hit (Ghost-neutral typing, tanky enough that every step lands unclamped)
//    while Basculegion's party faints 0..5 times; the six damage amounts must equal calcDamage
//    at BP 50/100/150/200/250/300 exactly (Bulbapedia "Last Respects (move)": starts at 50, +50
//    per party faint this battle, cap 5050; Showdown: 50 + 50 * side.totalFainted).
// 3. real two-player battle: five frail leads faint to Alakazam's Psychic while Basculegion
//    waits on the bench, then the fresh Last Respects (250 BP) lands and KOs the attacker.
// Screenshots to e2e/shots-respects/.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const out = process.argv[3] ?? 'e2e/shots-respects';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) process.exitCode = 1;
};

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `respects_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online').catch(async () => {
  await page.click('#btn-login');
  await page.waitForSelector('text=Players online');
});

// ---- 1 · the editor's move card shows the official static dex display ----
await page.click('text=My teams');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');
await page.fill('#species-search', 'basculegion');
await page.waitForTimeout(200);
await page.click('#pick-basculegion-male');
await page.waitForTimeout(300);
await page.click('#sec-chip-moves');
await page.waitForSelector('#move-search');
await page.fill('#move-search', 'respects');
await page.waitForTimeout(250);
await page.click('#move-last-respects');
await page.waitForTimeout(200);
const card = await page.textContent('#move-last-respects');
check('editor: Basculegion learns Last Respects and the card shows the official dex data (50 pow · 100% acc · 10 PP)',
  /Last Respects/.test(card) && /50 pow · 100% acc · 10 PP/.test(card), card);
await page.fill('#move-search', '');
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(out, '1-editor-basculegion.png'), fullPage: true });

// ---- 2 · seeded in-page probe: the same-target sweep with exact numbers ----
const sharedUrl = new URL('/@fs/' + path.resolve('shared/src/index.ts'), base).href;
const probe = await page.evaluate(async (url) => {
  const m = await import(url);
  const dex = m.DEX;
  const opts = { forceCrit: false, forceRoll: 100, forceHit: true, forceSecondary: true };
  const move0 = [{ type: 'move', move: 0 }];
  const pass = [{ type: 'pass' }];
  const out2 = [];
  const fail = (s) => out2.push(`FAIL ${s}`);
  const passLine = (s) => out2.push(`PASS ${s}`);

  const sac = () => ({ species: 'snorlax', moves: ['growl', 'rest', 'defense-curl', 'tackle'], item: '' });
  const user = () => ({ species: 'basculegion-male', moves: ['last-respects', 'shadow-ball', 'hex', 'rest'], item: '' });
  const foeTeam = () => ({ name: 'Foe', members: [{ species: 'steelix', moves: ['ember', 'growl', 'rest', 'defense-curl'], item: '' }] });

  /** A sweep to `k` party faints: k hp-1 Snorlax leads faint to Ember one by one (real engine
   *  faints), Basculegion steps in on the last replace. The Steelix NEVER faints — the same
   *  target/defense for every stage of the sweep. */
  const swept = (k) => {
    const members = [
      ...Array.from({ length: k }, sac),
      user(),
      ...Array.from({ length: 5 - k }, sac),
    ];
    const carry = members.map((_, i) => (i < k ? { hp: 1 } : null));
    let st = m.createBattle(dex, 'singles', [{ name: 'Mine', members }, foeTeam()], ['A', 'B'], 11, [carry, undefined]).state;
    for (let i = 0; i < k; i++) {
      st = m.applyTurn(st, dex, [move0, move0], opts).state; // Growl; Ember KOs the hp-1 lead
      if (st.phase !== 'replace') return fail(`sweep k=${k} round ${i}: phase ${st.phase}`);
      st = m.applyTurn(st, dex, [[{ type: 'switch', to: i + 1 }], pass], opts).state;
    }
    if (st.sides[0].totalFainted !== k) return fail(`sweep k=${k}: side tally ${st.sides[0].totalFainted}`);
    return st;
  };

  const mirror = (st, bp) => {
    const act = (side) => st.sides[side].team[st.sides[side].active[0]];
    const me = act(0), foe = act(1);
    const calc = m.calcDamage({
      attacker: { ...me, item: null, types: m.effTypes(me) },
      defender: { ...foe, item: null, types: m.effTypes(foe), ability: foe.ability },
      move: { ...dex.moves['last-respects'], power: bp },
      crit: false, roll: 100, spread: false, weather: null,
    }).damage;
    return Math.min(calc, foe.hp); // the engine clamps the applied damage to the target's HP
  };

  const amounts = [];
  for (let k = 0; k <= 5; k++) {
    const st = swept(k);
    if (typeof st !== 'object') continue; // a FAIL line was pushed
    const r = m.applyTurn(st, dex, [move0, move0], opts);
    const hits = r.events.filter((e) => e.t === 'damage' && e.source === 'move' && e.target.side === 1);
    const expected = mirror(st, 50 + 50 * k);
    if (hits.length !== 1) { fail(`k=${k}: ${hits.length} move hits on the foe`); continue; }
    const ok = hits[0].amount === expected;
    (ok ? passLine : fail)(`k=${k}: Last Respects at ${50 + 50 * k} BP deals exactly ${expected} (got ${hits[0].amount})`);
    amounts.push(hits[0].amount);
  }
  if (amounts.length === 6 && amounts.every((v, i) => i === 0 || v > amounts[i - 1])) {
    passLine(`progressively harder on the same target: ${amounts.join(' < ')}`);
  } else if (amounts.length === 6) {
    fail(`not strictly increasing: ${amounts.join(', ')}`);
  }
  return out2;
}, sharedUrl).catch((e) => [`FAIL probe crashed: ${e}`]);
for (const line of probe) check(`probe: ${line}`, line.startsWith('PASS'), line);
await page.screenshot({ path: path.join(out, '2-probe-editor.png'), fullPage: false });

// ---- 3 · real two-player battle: the sweep, then the fresh 250-BP KO ----
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const ctxB = await browser.newContext({ viewport: { width: 412, height: 915 } });
const A = await ctxA.newPage();
const B = await ctxB.newPage();
for (const p of [A, B]) p.on('pageerror', (e) => errors.push(e.message));
for (const p of [A, B]) await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));

const register = async (p, name) => {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online').catch(async () => {
    await p.click('#btn-login');
    await p.waitForSelector('text=Players online');
  });
};
await register(A, `respectsA_${stamp}`);
await register(B, `respectsB_${stamp}`);

const SACRA = ['sunkern', 'weedle', 'caterpie', 'magikarp', 'feebas'];
const build = async (p, members) => {
  await p.click('text=My teams');
  await p.click('#btn-new-team');
  await p.waitForSelector('#species-search');
  for (let i = 0; i < 6; i++) {
    const spec = members[i];
    await p.click(`#slot-${i}`);
    await p.fill('#species-search', spec.query ?? spec.sp);
    await p.waitForTimeout(200);
    await p.click(`#pick-${spec.sp}`);
    await p.waitForTimeout(300);
    await p.click('#sec-chip-moves');
    await p.waitForSelector('#move-search');
    for (const mv of spec.moves ?? []) {
      await p.fill('#move-search', mv.replace(/-/g, ' ').slice(0, 8));
      await p.waitForTimeout(180);
      await p.click(`#move-${mv}`);
      await p.waitForTimeout(80);
    }
    await p.fill('#move-search', '');
    await p.waitForTimeout(200);
    if (!(spec.moves ?? []).length) {
      // fillers: the first four learnable moves are fine (they faint before acting)
      for (let j = 0; j < 4; j++) {
        const mb = await p.$$('#move-list .mv:not([disabled])');
        if (mb[j]) { await mb[j].click(); await p.waitForTimeout(50); }
      }
    }
    await p.click('#sec-chip-item');
    await p.waitForSelector('#item-list');
    await p.click('#itemtab-all');
    await p.click(`#item-${spec.item ?? 'leftovers'}`);
    await p.waitForTimeout(120);
  }
  await p.click('#slot-0');
  await p.fill('#team-name', 'Respects');
  await p.click('#btn-save-team');
  await p.waitForSelector('text=Team saved');
  await p.click('text=← Lobby');
  await p.waitForSelector('#team-select');
};
// Basculegion sits at slot 5 behind five frail leads; its moveset starts with Last Respects.
await build(A, [
  ...SACRA.map((sp, i) => ({ sp, item: ['oran-berry', 'sitrus-berry', 'cheri-berry', 'aspear-berry', 'leppa-berry'][i] })),
  { sp: 'basculegion-male', query: 'basculegion', moves: ['last-respects', 'shadow-ball', 'hex', 'rest'] },
]);
// Alakazam's Psychic OHKOs every frail lead (Psychic-type frailty, huge margins), and its
// Psychic only chips Basculegion (~70 of 195 HP) — so the fresh Last Respects gets to land.
await build(B, [
  { sp: 'alakazam', moves: ['psychic', 'energy-ball', 'recover', 'shadow-ball'] },
  ...['pikachu', 'snorlax', 'gengar', 'dodrio', 'machamp'].map((sp, i) => ({ sp, item: ['oran-berry', 'sitrus-berry', 'cheri-berry', 'aspear-berry', 'leppa-berry'][i] })),
]);

await A.click('#btn-queue');
await A.waitForSelector('#btn-unqueue');
await B.click('#btn-queue');
await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);
await A.waitForTimeout(2500);

const logOf = (p) => p.evaluate(() => document.getElementById('battle-log')?.textContent ?? '');
const waitForLog = async (p, needle, timeout = 30000) => {
  const start = Date.now();
  for (;;) {
    const log = await logOf(p);
    if (log.includes(needle)) return log;
    if (Date.now() - start > timeout) throw new Error(`log never showed "${needle}"; last: ${log.slice(-300)}`);
    await p.waitForTimeout(300);
  }
};
/** One side's action: a move by id (with the optional target pick) or a forced replacement. */
const act = async (p, action) => {
  if (action.switch) {
    await p.waitForSelector(`#switch-${action.switch}`, { timeout: 20000 });
    await p.click(`#switch-${action.switch}`);
    return;
  }
  await p.waitForSelector(`#move-${action.move}:not([disabled])`, { timeout: 20000 });
  await p.click(`#move-${action.move}`);
  const target = await p.waitForSelector('#controls .targetbtn:not([disabled])', { timeout: 3000 }).catch(() => null);
  if (target) await target.click();
};
const ps = [{ move: 'psychic' }]; // Alakazam's KO move every round (huge margins on every lead)
let i = 0;
const sacNames = { sunkern: 'Sunkern', weedle: 'Weedle', caterpie: 'Caterpie', magikarp: 'Magikarp', feebas: 'Feebas' };
for (const sac of SACRA) {
  // round: the frail lead does its thing, Alakazam's Psychic KOs it, the next lead steps in.
  await act(A, ps[0]).catch(async () => {
    // the sac does not know Psychic; a plain first-move click is enough — it faints before
    // anything else matters
    const mv = await A.$$('#controls .movebtn:not([disabled])');
    if (mv.length) await mv[0].click();
    const target = await A.waitForSelector('#controls .targetbtn:not([disabled])', { timeout: 2000 }).catch(() => null);
    if (target) await target.click();
  });
  i++;
  await act(B, ps[0]);
  await waitForLog(A, `${sacNames[sac]} fainted`);
  await act(A, { switch: sac === 'feebas' ? 'basculegion-male' : SACRA[SACRA.indexOf(sac) + 1] });
}
await A.waitForTimeout(1500);
const sweepLog = await logOf(A);
check('battle: all five frail leads fainted to Alakazam (the party swept 0 → 5 faints)',
  SACRA.every((s) => sweepLog.includes(`${sacNames[s]} fainted`)), sweepLog.slice(-500));
check('battle: Basculegion was sent in last ("Go, Basculegion!")', sweepLog.includes('Go, Basculegion!'), sweepLog.slice(-500));
await A.screenshot({ path: path.join(out, '3-battle-sweep-done.png'), fullPage: true });

// The fresh Last Respects: 5 faints on the side = 250 BP. Basculegion (98 Spe) moves first
// only if Alakazam does not (130 Spe) — Alakazam's Psychic chips Basculegion, then it lands.
await act(A, { move: 'last-respects' });
await act(B, { move: 'psychic' });
const finalLog = await waitForLog(A, 'Alakazam fainted');
check('battle: Basculegion used Last Respects', finalLog.includes('Basculegion used Last Respects!'), finalLog.slice(-400));
check('battle: the 250-BP Last Respects KOs Alakazam', finalLog.includes('Alakazam fainted!'), finalLog.slice(-400));
// The scene settles the KO as events stream; poll the slot readback briefly.
let scene = null;
for (let t = 0; t < 20; t++) {
  scene = await A.evaluate(() => {
    const s = window.__arenaScene;
    if (!s) return null;
    return [...s.slots.values()].map((x) => ({ name: x.name, hp: x.hp, maxHp: x.maxHp }));
  });
  if (scene?.some((x) => x.name === 'Alakazam' && x.hp === 0)) break;
  await A.waitForTimeout(500);
}
check('battle: the scene shows Alakazam at 0 HP (KO) with Basculegion standing',
  scene?.some((x) => x.name === 'Alakazam' && x.hp === 0) && scene?.some((x) => x.name === 'Basculegion' && x.hp > 0),
  JSON.stringify(scene));
await A.screenshot({ path: path.join(out, '4-battle-last-respects-ko.png'), fullPage: true });
await B.screenshot({ path: path.join(out, '5-battle-last-respects-ko-B.png'), fullPage: true });

if (errors.length) {
  console.log('PAGE ERRORS:', errors);
  process.exitCode = 1;
}
await browser.close();
console.log('done');
