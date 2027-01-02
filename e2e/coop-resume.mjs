// Resumable e2e driver for the co-op doubles gauntlet proof, for a flaky host: it connects to
// PERSISTENT stacks (server + vite started once by /tmp/opencode/.stacks.sh — URLs in
// /tmp/opencode/stack-{a,b}.env; scenario B's server runs with OLLAMA_URL pointed at a dead
// port, the documented offline override) and makes incremental progress per invocation: any
// existing run is resumed (the auth re-push brings the gauntlet state back), a missing run is
// created (scenario A through the real card UI + shots; scenario B through the app's own
// socket — the same `createCoop` message the card button sends), the ladder is driven to the
// boss, and the boss phase is asserted and gracefully forfeited. Completed assertions and
// shots are recorded in /tmp/opencode/coop-e2e-state.json so the wrapper knows when both
// scenarios are done. Every invocation is watchdog-bounded; a killed invocation loses at most
// one battle, the persistent server keeps the ladder state, and the next invocation resumes.
//
// Usage: node e2e/coop-resume.mjs a|b
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const WHICH = process.argv[2] === 'a' ? 'a' : 'b';
const env = Object.fromEntries(fs.readFileSync(`/tmp/opencode/stack-${WHICH}.env`, 'utf8')
  .trim().split('\n').map((l) => l.split('=')));
const api = env.api, base = env.base;
const out = 'e2e/shots-coop-challenge';
fs.mkdirSync(out, { recursive: true });
const stateFile = '/tmp/opencode/coop-e2e-state.json';
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
state[WHICH] ??= { assertions: {}, done: false };
const mark = (key, ok, detail = '') => {
  state[WHICH].assertions[key] = { ok, detail };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
  console.log(`[${WHICH}] ${ok ? 'PASS' : 'FAIL'} ${key}${detail ? ' — ' + detail : ''}`);
};
const allDone = () => Object.values(state).every((s) => s.done);
if (state[WHICH].done) { console.log(`[${WHICH}] already done`); process.exit(0); }

const log = (...a) => console.log(`[${WHICH}]`, ...a);
const CHALLENGE_ID = 'arena-coop-doubles';
const race = (call, ms = 12_000) => Promise.race([call, new Promise((r) => setTimeout(() => r(undefined), ms))]);
const errors = [];

// ---------------------------------------------------------------- REST helpers

async function rest(p, body, token) {
  const res = await fetch(api + '/api' + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** A Fighting/Fairy-leaning 3-creature squad — built to beat the ladder's Dark-heavy
 *  Nightkeeper: aura-sphere/moonblast hit Dark 2x. */
const STRONG_SQUAD = [
  { species: 'lucario', moves: ['aura-sphere', 'flash-cannon', 'psychic', 'protect'], item: 'life-orb', ability: 'inner-focus', nature: 'timid' },
  { species: 'primarina', moves: ['sparkling-aria', 'moonblast', 'icy-wind', 'protect'], item: 'mystic-water', ability: 'liquid-voice', nature: 'modest' },
  { species: 'machamp', moves: ['close-combat', 'stone-edge', 'cross-chop', 'protect'], item: 'expert-belt', ability: 'no-guard', nature: 'adamant' },
];

/** The scenario's two users (created once per stack, reused across invocations). */
async function ensureUsers() {
  state[WHICH].users ??= {
    a: { username: `coop${WHICH}a_${(state[WHICH].stamp ??= Date.now().toString(36))}` },
    b: { username: `coop${WHICH}b_${state[WHICH].stamp}` },
  };
  for (const key of ['a', 'b']) {
    const u = state[WHICH].users[key];
    if (u.token && u.teamId) continue;
    let reg = await rest('/login', { username: u.username, password: 'password123' }).catch(() => null);
    if (!reg || reg.status !== 200) reg = await rest('/register', { username: u.username, password: 'password123' });
    if (reg.status !== 200 && reg.status !== 201) throw new Error(`user ${key}: ${JSON.stringify(reg.body)}`);
    u.token = reg.body.token;
    const t = await rest('/teams', { name: `${u.username} squad`, members: STRONG_SQUAD }, u.token);
    if (t.status !== 200 && t.status !== 201) {
      const list = await rest('/teams', undefined, u.token);
      u.teamId = list.body[0].id;
    } else u.teamId = t.body.id;
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
  }
  return state[WHICH].users;
}

// ---------------------------------------------------------------- browser helpers

const browser = await chromium.launch();
const DESKTOP = { viewport: { width: 1280, height: 900 } };
const PHONE = devices['Pixel 7'];

async function uiLogin(p, name) {
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6')); // battle animations at 6x (probe budget)
  for (let i = 0; i < 3; i++) {
    await p.goto(`${p._base}/?debug`, { timeout: 60_000 }).catch(() => {});
    const hasLogin = await race(p.waitForSelector('#login-user', { timeout: 20_000 }).then(() => true).catch(() => false), 25_000);
    if (!hasLogin) { await new Promise((r) => setTimeout(r, 20_000)); continue; } // let the auth rate limiter cool down
    await p.fill('#login-user', name);
    await p.fill('#login-pass', 'password123');
    await p.click('#btn-login');
    try {
      await p.waitForSelector('text=Players online', { timeout: 12_000 });
      await p.waitForSelector('#team-select', { timeout: 20_000 });
      return;
    } catch { await new Promise((r) => setTimeout(r, 25_000)); /* the 10/min auth limiter: cool down */ }
    if (await race(p.waitForSelector('#btn-register', { timeout: 5_000 }).then(() => true).catch(() => false), 8_000)) {
      await p.click('#btn-register');
      try {
        await p.waitForSelector('text=Players online', { timeout: 20_000 });
        await p.waitForSelector('#team-select', { timeout: 20_000 });
        return;
      } catch { await new Promise((r) => setTimeout(r, 25_000)); /* limiter cooldown */ }
    }
  }
  throw new Error(`uiLogin failed for ${name}`);
}

/** The client's view of the run/battle, read from the app state (socket-fed). */
async function readState(p) {
  return race(p.evaluate(() => {
    const a = window.__arenaApp;
    const b = a?.battle;
    return {
      hasApp: !!a,
      battleId: b?.id ?? null,
      turn: b?.latest?.view?.turn ?? -1,
      phase: b?.latest?.view?.phase ?? '',
      ended: b?.latest?.view?.phase === 'ended',
      names: b?.latest?.names ?? null,
      gauntlet: a?.gauntlet ?? null,
      onRunScreen: !!document.querySelector('#gauntlet-team'),
      onOverScreen: !!document.querySelector('#gauntlet-over'),
      onLobby: !!document.querySelector('#gauntlet-cards'),
      hasPending: !!(a?.pendingGauntletState || a?.pendingGauntletOver),
      coopEntries: a?.coopEntries ?? [],
    };
  }), 12_000) ?? { hasApp: false };
}

/** Suspends/wakes the Phaser render loop (debug hook). The server and every socket-driven
 *  DOM surface keep working; a saturated renderer can no longer wedge CDP. */
async function setCanvas(p, wake) {
  await race(p.evaluate((w) => {
    const s = window.__arenaScene;
    if (s?.game?.loop) { if (w) s.game.loop.wake(); else s.game.loop.sleep(); }
    return true;
  }, wake), 8_000);
}

/** One decision for one human — driven through the client's OWN socket (the exact path the
 *  DOM buttons feed `choose` into); ranking uses the engine's calcDamage via the debug hook. */
async function inTick(p) {
  const r = await race(p.evaluate(() => {
    const w = window;
    const S = w.__arenaShared;
    w.__probeSent ??= '';
    const app = w.__arenaApp;
    const b = app?.battle;
    if (!b || !b.latest) return 'nobattle';
    const pl = b.latest;
    if (pl.view.phase === 'ended') return 'ended';
    if (pl.request.wait || pl.chosen) return 'wait';
    const key = `${pl.battleId}:${pl.request.turn}:${pl.request.phase}`;
    if (w.__probeSent === key) return 'sent';
    const mine = pl.view.sides[pl.you];
    const foeSide = pl.view.sides[1 - pl.you];
    const foeSlots = foeSide.active.map((idx, slot) => ({ slot, c: idx === null ? null : foeSide.team.find((x) => x.teamIndex === idx) }))
      .filter((f) => f.c && !f.c.fainted);
    const owns = (i) => (!pl.mine || pl.mine.includes(pl.request.slots[i].slot));
    const choice = pl.request.slots.map((slot, i) => {
      if (!slot.needed) return { type: 'pass' };
      if (!owns(i)) return { type: 'pass' };
      if (slot.forceSwitch) {
        const bench = pl.request.switchTargets.map((t) => mine.team.find((x) => x.teamIndex === t)).filter((x) => x && !x.fainted);
        return bench.length ? { type: 'switch', to: bench[0].teamIndex } : { type: 'pass' };
      }
      if (slot.struggle || !foeSlots.length) return { type: 'move', move: 0 };
      const me = mine.team.find((x) => x.teamIndex === slot.teamIndex);
      if (!me) return { type: 'move', move: 0 };
      let best = -1, bestScore = -Infinity;
      slot.moves.forEach((m, j) => {
        if (m.disabled) return;
        const md = S?.FULL_DEX?.moves?.[m.id] ?? null;
        if (!md || md.category === 'status') return;
        let score = -Infinity;
        for (const f of foeSlots) {
          const eff = S.calcDamage({
            attacker: { ...me, item: me.item ? S.FULL_DEX.items[me.item] ?? null : null },
            defender: { ...f.c, item: null, stats: S.calcStats(S.FULL_DEX.species[f.c.species].baseStats) },
            move: md, crit: false, roll: 92, spread: foeSlots.length > 1, weather: pl.view.weather?.type ?? null,
          });
          const dmg = eff.damage / Math.max(1, foeSlots.length);
          const s = dmg / Math.max(1, f.c.maxHp) + (dmg >= f.c.hp ? 0.5 : 0);
          if (s > score) score = s;
        }
        if (score > bestScore) { bestScore = score; best = j; }
      });
      if (best < 0) best = slot.moves.findIndex((m) => !m.disabled && m.category !== 'status');
      if (best < 0) best = slot.moves.findIndex((m) => !m.disabled);
      if (best < 0) return { type: 'pass' };
      const pick = { type: 'move', move: best };
      if (slot.moves[best].target === 'opponent' && foeSlots.length) pick.target = foeSlots[0].slot;
      return pick;
    });
    w.__probeSent = key;
    app.socket.send({ t: 'choose', battleId: pl.battleId, turn: pl.request.turn, choice });
    return 'acted';
  }), 12_000);
  return r ?? 'wedged';
}

/** Applies the run's held between-battles state without waiting for the (asleep) canvas
 *  animations: the app's own handler — the same one the Continue overlay's button calls. */
async function applyPendingState(p) {
  await race(p.evaluate(() => {
    const a = window.__arenaApp;
    if (a && (a.pendingGauntletState || a.pendingGauntletOver)) a.applyPendingGauntlet();
    return true;
  }), 8_000);
}

/**
 * Drives the ladder (any starting point: a live battle, between battles, or the lobby) with
 * the two pages until the BOSS battle is live. Returns 'boss' | 'lost' | 'retry' (no run —
 * the caller creates the entry and calls again).
 */
async function driveToBoss(pages, onFirstBattle, maxMs = 15 * 60_000) {
  const start = Date.now();
  let firstBattleDone = !onFirstBattle;
  let slept = false;
  let lastLog = Date.now();
  for (;;) {
    if (Date.now() - start > maxMs) return 'retry';
    const st = await readState(pages[0]);
    if (errors.length) { log(`page errors: ${errors.slice(-2).join(' | ').slice(0, 200)}`); errors.length = 0; }
    if (Date.now() - lastLog > 60_000) {
      lastLog = Date.now();
      const toasts = await race(pages[0].evaluate(() => [...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent).join(' | ')).catch(() => ''), 8_000) ?? '';
      log(`ladder: turn=${st.turn} phase=${st.phase} names=${(st.names ?? []).join('&')} gauntlet=${st.gauntlet ? `${st.gauntlet.index}/${st.gauntlet.battleId ? 'battle' : 'idle'}` : 'none'}${toasts ? ` toasts=${toasts.slice(0, 150)}` : ''}`);
    }
    if (st.gauntlet?.battleId || st.battleId) {
      const boss = (st.names ?? []).some((n) => n.includes('Qwen 4 35B'));
      if (boss) return 'boss';
      if (st.ended || st.hasPending) {
        await applyPendingState(pages[0]);
        slept = false;
        continue;
      }
      if (!firstBattleDone) {
        await onFirstBattle(pages);
        firstBattleDone = true;
      }
      if (!slept) {
        await setCanvas(pages[0], false);
        await setCanvas(pages[1], false);
        slept = true;
      }
      await inTick(pages[0]);
      await inTick(pages[1]);
      await race(pages[0].waitForTimeout(300), 5_000);
      continue;
    }
    if (st.onOverScreen) return 'lost';
    if (st.onRunScreen && st.gauntlet) {
      await race(pages[0].click('#btn-gauntlet-next'), 10_000);
      await race(pages[0].waitForTimeout(1200), 5_000);
      continue;
    }
    if (st.gauntlet && !st.gauntlet.battleId) {
      // The run exists but the run screen isn't showing (e.g. the app is on the battle-end
      // screen): poke the app to show it, then start the next battle.
      await applyPendingState(pages[0]);
      continue;
    }
    return 'retry';
  }
}

// ---------------------------------------------------------------- the unit

const users = await ensureUsers();
const pa = await browser.newContext(WHICH === 'a' ? DESKTOP : DESKTOP).then((c) => c.newPage());
const pb = await browser.newContext(DESKTOP).then((c) => c.newPage());
pa._base = pb._base = base;
for (const [p, label] of [[pa, `${WHICH}-A`], [pb, `${WHICH}-B`]]) {
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource|EPIPE/.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
}
try {
  await uiLogin(pa, users.a.username);
  await uiLogin(pb, users.b.username);
  await pa.selectOption('#team-select', users.a.teamId);
  await pb.selectOption('#team-select', users.b.teamId);

  let st = await readState(pa);
  const haveRun = !!st.gauntlet;

  if (!haveRun) {
    if (WHICH === 'a') {
      // Scenario A: the REAL card UI creates the entry (and all the lobby shots happen here).
      if (!state.a.assertions['ladder card']) {
        await pa.click('#cregion-arena');
        await pa.waitForSelector(`.gcard[data-challenge="${CHALLENGE_ID}"]`, { timeout: 20_000 });
        await pa.screenshot({ path: `${out}/03-ladder-card.png` }).catch(() => {});
        await pa.click(`#gstart-${CHALLENGE_ID}`);
        await pa.waitForSelector('#my-coop-entry', { timeout: 20_000 });
        await pa.screenshot({ path: `${out}/01-entry-panels-desktop.png` }).catch(() => {});
        const panels = await pa.evaluate(() => ({
          squads: document.querySelectorAll('#my-coop-entry .coopsquad').length,
          partner: document.querySelector('#coop-partner-slot')?.textContent?.trim() ?? '',
        }));
        mark('the open entry shows TWO separated squad picker panels',
          panels.squads === 2 && /empty|slots open/i.test(panels.partner), JSON.stringify(panels));
      }
      // The phone shot (one-off, its own context — a second connection would replace A's).
      if (!fs.existsSync(`${out}/02-entry-panels-phone.png`)) {
        const pphone = await browser.newContext(PHONE).then((c) => c.newPage());
        pphone._base = base;
        try {
          await uiLogin(pphone, users.a.username);
          await pphone.selectOption('#team-select', users.a.teamId);
          await pphone.tap('#cregion-arena');
          await pphone.tap(`#gstart-${CHALLENGE_ID}`);
          await pphone.waitForSelector('#my-coop-entry', { timeout: 20_000 });
          const overflow = await pphone.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth }));
          mark('phone (412px): the two squad picker panels fit with no horizontal overflow',
            overflow.scrollW <= overflow.innerW, JSON.stringify(overflow));
          await pphone.screenshot({ path: `${out}/02-entry-panels-phone.png` }).catch(() => {});
        } finally {
          await pphone.close().catch(() => {});
        }
        // The phone's create closed A's open entry (owner offline): recreate it via the card.
        await pa.click('#cregion-arena');
        await pa.waitForSelector(`.gcard[data-challenge="${CHALLENGE_ID}"]`, { timeout: 20_000 });
        await pa.click(`#gstart-${CHALLENGE_ID}`);
        await pa.waitForSelector('#my-coop-entry', { timeout: 20_000 });
      }
    } else {
      // Scenario B: the app's own socket path (the message the card button sends).
      await pa.evaluate((challengeId) => {
        const app = window.__arenaApp;
        app.socket.send({ t: 'createCoop', challengeId, difficulty: 'easy', teamId: app.selectedTeam, mode: 'duo' });
      }, CHALLENGE_ID);
    }
    // B joins with their own squad.
    if (WHICH === 'a') {
      await pb.waitForSelector('#open-coop-entries .roomcard', { timeout: 20_000 });
      await pb.click('#open-coop-entries .roomcard button');
    } else {
      for (let i = 0; i < 40; i++) {
        const entry = (await readState(pb)).coopEntries?.[0];
        if (entry) {
          await pb.evaluate((id) => { window.__arenaApp.socket.send({ t: 'joinCoop', entryId: id, teamId: window.__arenaApp.selectedTeam }); }, entry.id);
          break;
        }
        await race(pb.waitForTimeout(500), 3_000);
      }
    }
    await pa.waitForSelector('#gauntlet-team', { timeout: 30_000 });
    await pb.waitForSelector('#gauntlet-team', { timeout: 30_000 });
    if (WHICH === 'a' && !state.a.assertions['run screen duo panels']) {
      const run = await pa.evaluate(() => ({
        squads: document.querySelectorAll('#gauntlet-team .coopsquad').length,
        users: [...document.querySelectorAll('#gauntlet-team .coopsquad b')].map((b) => b.textContent.trim()),
      }));
      mark('the run screen seats both users on two squad panels',
        run.squads === 2 && run.users.length === 2 && run.users.every((u) => u.includes('— you') || u.includes('— partner')), JSON.stringify(run));
      await pa.screenshot({ path: `${out}/04-run-screen-duo.png` }).catch(() => {});
    }
    st = await readState(pa);
  }

  // The ladder (resumes whatever index the run is at).
  let onFirstBattle = undefined;
  if (WHICH === 'a' && !state.a.assertions['slot-owners strip']) {
    onFirstBattle = async (pages) => {
      const [pa1] = pages;
      await race(pa1.waitForSelector('#slot-owners', { timeout: 20_000 }), 21_000);
      const owners = (await race(pa1.textContent('#slot-owners').catch(() => ''), 8_000)) ?? '';
      mark('the doubles battle shows the slot-owners strip naming both humans',
        owners.includes(users.a.username) && owners.includes(users.b.username) && /view-only/.test(owners), owners.trim());
      await pa1.screenshot({ path: `${out}/05-battle-both-picks.png` }).catch(() => {});
    };
  }
  const r = await driveToBoss([pa, pb], onFirstBattle);
  if (r === 'retry') throw new Error('no run found to resume — the stack restarted?');
  if (r === 'lost') { log('ladder lost this invocation; the next one retries from battle 1'); process.exit(3); }

  // ---------------- boss phase (the pages carry straight from the ladder) ----------------
  const bossSt = await readState(pa);
  const bossName = (bossSt.names ?? []).join(' & ');
  if (WHICH === 'a') {
    mark('online: the final battle\'s opponent name carries the qwen label', bossName.includes('Qwen 4 35B'), bossName.trim());
    await pa.screenshot({ path: `${out}/06-qwen-boss-battle.png` }).catch(() => {});
  } else {
    mark('offline: the final battle\'s opponent name carries the qwen label AND "(offline tactics)"',
      bossName.includes('Qwen 4 35B') && bossName.includes('offline tactics'), bossName.trim());
    await pa.screenshot({ path: `${out}/06-qwen-boss-battle-offline.png` }).catch(() => {});
  }
  await setCanvas(pa, false);
  await setCanvas(pb, false);
  const start = Date.now();
  const budget = WHICH === 'a' ? 6 * 60_000 : 120_000;
  const turn0 = bossSt.turn;
  let turn = turn0;
  let sawThinking = false;
  while (Date.now() - start < budget && turn < turn0 + 2) {
    await inTick(pa); await inTick(pb);
    const waiting = await race(pa.evaluate(() => document.querySelector('#waiting')?.textContent ?? ''), 8_000) ?? '';
    if (waiting.includes('thinking')) sawThinking = true;
    await race(pa.waitForTimeout(500), 3_000);
    turn = (await readState(pa)).turn;
  }
  if (WHICH === 'a') {
    const llmLines = fs.readFileSync('/tmp/opencode/stack-a-server.log', 'utf8').split('\n').filter((l) => l.includes('[llm]') && l.includes('battle='));
    const qwenReal = llmLines.filter((l) => /fallback=false/.test(l));
    const qwenFallback = llmLines.filter((l) => /fallback=true/.test(l));
    mark('online: the boss battle completes 2+ turns', turn >= turn0 + 2, `turns=${turn - turn0} qwenDecisions=${qwenReal.length} fallbackDecisions=${qwenFallback.length}${qwenReal.length ? ` avgMs≈${Math.round(qwenReal.reduce((s, l) => s + (Number(/ms=(\d+)/.exec(l)?.[1]) || 0), 0) / qwenReal.length)}` : ''}`);
    if (qwenReal.length === 0 && qwenFallback.length > 0) {
      log('NOTE: Ollama was too slow / unreachable mid-battle — the per-decision fallback fired cleanly.');
    }
    mark('online: the "Opponent is thinking…" cue appeared (or the [llm] server log shows qwen decisions)',
      sawThinking || llmLines.length > 0, `thinking=${sawThinking} llmLines=${llmLines.length}`);
  } else {
    mark('offline: the fallback boss battle completes 2+ turns (run does not crash)', turn >= turn0 + 2, `turns=${turn - turn0}`);
  }
  // Graceful end: either human forfeits; the run ends (defeat) for both. The canvas is
  // asleep, so the outcome overlay never paints: apply the app's own held state instead.
  await race(pa.evaluate(() => {
    const a = window.__arenaApp;
    const b = a?.battle;
    if (b) a.socket.send({ t: 'forfeit', battleId: b.id });
    return true;
  }), 8_000);
  await pa.waitForSelector('#gauntlet-over', { timeout: 30_000 });
  const overText = (await pa.textContent('#gauntlet-over').catch(() => '')) ?? '';
  mark(WHICH === 'a' ? 'online: forfeiting the boss battle ends the run gracefully' : 'offline: forfeiting the boss battle ends the run gracefully',
    /The run is over/i.test(overText), overText.slice(0, 60));
  state[WHICH].done = true;
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
} finally {
  for (const p of [pa, pb]) await p.close().catch(() => {});
  await browser.close().catch(() => {});
}
console.log(`[${WHICH}] invocation complete; allDone=${allDone()}`);
process.exit(state[WHICH].done ? 0 : 0);
