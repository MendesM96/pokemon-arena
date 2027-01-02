// Frame strips for the bespoke per-move battle animations (client/src/game/moveFx.ts).
// Two scripted humans play a challenge battle: A fires every mapped move, B only heals.
// A second battle covers the other moves with a second team.
// For each move the page clock is paused the moment its effect container appears, then stepped,
// so the 4 frames sit at fixed points of the animation at speed x1. Hyper Voice is NOT mapped:
// it proves the fallback (generic projectile container, no `movefx:` container).
// Usage (dev stack: server 2637 memory + Vite 5244):
//   node e2e/move-animations.mjs [baseUrl] [outDir]
//   BEFORE=1 node e2e/move-animations.mjs …   (on a pre-change build: generic Fire Blast only)
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5244';
const out = process.argv[3] ?? 'e2e/shots-move-anim';
const before = !!process.env.BEFORE;
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[move-anim]', ...a);

let failed = false;
const errors = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

/** Frame times in ms after the effect appears (battle speed x1). */
const FRAMES = [60, 200, 380, 560];

// A's creatures: [species, moves]. B's only use their first move (a heal), so A keeps attacking.
const ATTACKERS = [
  ['mew', ['fire-blast', 'psychic', 'thunderbolt', 'shadow-ball']],
  ['dragonite', ['earthquake', 'fly', 'outrage', 'aqua-tail']],
  ['tyranitar', ['surf', 'ice-beam', 'crunch', 'flamethrower']],
  ['snorlax', ['body-slam', 'hyper-voice', 'rest', 'protect']],
  ['blissey', ['soft-boiled', 'protect', 'rest', 'seismic-toss']],
  ['milotic', ['recover', 'protect', 'rest', 'surf']],
];
const WALLS = [
  ['slowbro', ['slack-off', 'protect', 'rest', 'surf']],
  ['milotic', ['recover', 'protect', 'rest', 'surf']],
  ['blissey', ['soft-boiled', 'protect', 'rest', 'seismic-toss']],
  ['umbreon', ['moonlight', 'protect', 'rest', 'crunch']],
  ['porygon2', ['recover', 'protect', 'rest', 'psychic']],
  ['hippowdon', ['slack-off', 'protect', 'rest', 'earthquake']],
];
// Outrage locks its user in, so it goes last.
const PLAN = [
  ['mew', 'fire-blast'], ['mew', 'psychic'], ['mew', 'thunderbolt'], ['mew', 'shadow-ball'],
  ['tyranitar', 'surf'], ['tyranitar', 'ice-beam'], ['tyranitar', 'crunch'], ['tyranitar', 'flamethrower'],
  ['snorlax', 'body-slam'], ['snorlax', 'hyper-voice'],
  ['dragonite', 'earthquake'], ['dragonite', 'aqua-tail'], ['dragonite', 'fly'], ['dragonite', 'outrage'],
];
const GENERIC = new Set(['hyper-voice']);

const ATTACKERS_2 = [
  ['mew', ['energy-ball', 'thunder', 'zap-cannon', 'protect']],
  ['charizard', ['heat-wave', 'solar-beam', 'aerial-ace', 'dragon-claw']],
  ['crawdaunt', ['crabhammer', 'rock-slide', 'protect', 'swords-dance']],
  ['blastoise', ['hydro-pump', 'protect', 'rest', 'surf']],
  ['blissey', ['soft-boiled', 'protect', 'rest', 'seismic-toss']],
  ['milotic', ['recover', 'protect', 'rest', 'surf']],
];
const PLAN_2 = [
  ['mew', 'protect'], ['mew', 'energy-ball'], ['mew', 'thunder'], ['mew', 'zap-cannon'],
  ['charizard', 'heat-wave'], ['charizard', 'solar-beam'], ['charizard', 'aerial-ace'], ['charizard', 'dragon-claw'],
  ['crawdaunt', 'crabhammer'], ['crawdaunt', 'rock-slide'],
  ['blastoise', 'hydro-pump'],
];

// Software GL: frames do not depend on the host's GPU driver.
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function mkPage(kind, speed) {
  const ctx = await browser.newContext(kind === 'phone'
    ? { ...devices['Pixel 7'], viewport: { width: 412, height: 839 } }
    : { viewport: { width: 1280, height: 860 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(`${kind}: ${e.message}`));
  pg.on('console', (m) => {
    if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(`${kind} console: ${m.text()}`);
    if (/animation error/.test(m.text())) errors.push(`${kind}: ${m.text()}`);
  });
  await pg.clock.install(); // real time flows until a capture pauses it
  await pg.addInitScript((s) => localStorage.setItem('arena.speed', s), String(speed));
  return pg;
}

async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

async function register(pg, name) {
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.fill('#login-user', name);
  await pg.fill('#login-pass', 'password123');
  await pg.click('#btn-register');
  await pg.waitForSelector('text=Players online');
}

const ITEMS = ['leftovers', 'shell-bell', 'muscle-band', 'wise-glasses', 'mystic-water', 'spell-tag'];

async function buildTeam(pg, picks, name) {
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  for (let i = 0; i < picks.length; i++) {
    const [sp, moves] = picks[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    await openSection(pg, 'moves');
    for (const m of moves) await pg.click(`#move-${m}`);
    await openSection(pg, 'item');
    await pg.click(`#item-${ITEMS[i]}`);
  }
  await pg.fill('#team-name', name);
  await pg.click('#btn-save-team');
  await pg.waitForSelector('text=Team saved');
  await pg.click('text=← Lobby');
  await pg.waitForSelector('#team-select');
}

/** Resolves once the wanted effect container is on the scene, then pauses the page clock. */
async function freezeAt(pg, wanted) {
  await pg.waitForFunction((name) => {
    const list = window.__arenaScene?.children.list ?? [];
    return list.some((o) => o.type === 'Container' && (name ? o.name === name : o.depth === 8 && o.length > 2));
  }, wanted, { timeout: 30000, polling: 16 });
  // The pause target must still be ahead of the page's clock when the request lands.
  for (let lead = 30; ; lead *= 2) {
    try {
      await pg.clock.pauseAt((await pg.evaluate(() => Date.now())) + lead);
      return;
    } catch (e) {
      if (lead > 200) throw e;
    }
  }
}

const effectNames = (pg) => pg.evaluate(() => window.__arenaScene.children.list.filter((o) => /^(movefx|fx):/.test(o.name)).map((o) => o.name));

async function strip(pg, prefix) {
  let t = 0;
  for (let i = 0; i < FRAMES.length; i++) {
    await pg.clock.runFor(FRAMES[i] - t);
    t = FRAMES[i];
    // The page clock is paused, so a retry shoots the same frame (a loaded host can refuse one).
    for (let tries = 1; ; tries++) {
      try {
        await pg.screenshot({ path: `${out}/${prefix}-f${i + 1}.png` });
        break;
      } catch (e) {
        if (tries === 3) throw e;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }
}

/** One full battle; `plan` is the list of [species, move] A plays, capturing each. */
async function battle(kind, plan, tag, team = ATTACKERS) {
  const A = await mkPage(kind, 1);
  const B = await mkPage('desktop', 8);
  const nameA = `fx${tag}a_${stamp}`;
  const nameB = `fx${tag}b_${stamp}`;
  await register(A, nameA);
  await register(B, nameB);
  await buildTeam(A, team, 'Casters');
  await buildTeam(B, WALLS, 'Walls');
  await A.waitForSelector(`#challenge-${nameB}:not([disabled])`);
  await A.click(`#challenge-${nameB}`);
  await B.click(`#accept-${nameA}`);
  await Promise.all([A, B].map((p) => p.waitForSelector('#battle-canvas canvas')));
  log(`battle started (${kind})`);

  /** B answers whatever it is asked: its heal, else a replacement (forced or voluntary). */
  let running = true;
  const bLoop = (async () => {
    while (running) {
      const move = B.locator('#move-slack-off:not([disabled]), #move-recover:not([disabled]), #move-soft-boiled:not([disabled]), #move-moonlight:not([disabled])').first();
      const bench = B.locator('#controls .benchbtn:not([disabled])').first();
      if (await move.isVisible().catch(() => false)) await move.click({ timeout: 2000 }).catch(() => {});
      else if (await bench.isVisible().catch(() => false)) await bench.click({ timeout: 2000 }).catch(() => {});
      // Heal out of PP: swap in a fresh wall instead of attacking or protecting.
      else if (await B.locator('#btn-switch:not([disabled])').isVisible().catch(() => false)) await B.click('#btn-switch', { timeout: 2000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
    }
  })();

  let active = team[0][0];
  for (const [species, move] of plan) {
    if (species !== active) {
      await A.waitForSelector('#btn-switch:not([disabled])', { timeout: 60000 });
      await A.click('#btn-switch');
      await A.click(`#switch-${species}`);
      active = species;
    }
    await A.waitForSelector(`#move-${move}:not([disabled])`, { timeout: 60000 });
    // Turn one of a charge move only charges: the strike is the second click.
    if (move === 'fly' || move === 'solar-beam') {
      await A.click(`#move-${move}`);
      await A.waitForSelector(`#move-${move}`, { state: 'detached', timeout: 60000 }).catch(() => {});
      await A.waitForSelector(`#move-${move}:not([disabled])`, { timeout: 60000 });
    }
    const generic = GENERIC.has(move) || before;
    // Start watching before the click: on a loaded host a late watcher can miss the whole effect.
    const frozen = freezeAt(A, before ? null : generic ? 'fx:projectile' : `movefx:${move}`).then(() => null, (e) => e);
    await A.click(`#move-${move}`);
    const missed = await frozen;
    if (missed) {
      await A.screenshot({ path: `${out}/debug-${move}-A.png` });
      await B.screenshot({ path: `${out}/debug-${move}-B.png` });
      console.log((await A.locator('#battle-log').textContent()).slice(-600));
      throw missed;
    }
    const names = await effectNames(A);
    if (!before && !generic) log(`${move}: ${await A.evaluate((n) => window.__arenaScene.children.getByName(n).list.length, `movefx:${move}`)} display objects (${kind})`);
    if (!before) {
      if (generic) check(`${move} (unmapped) runs the generic path`, names.includes('fx:projectile') && !names.some((n) => n.startsWith('movefx:')), JSON.stringify(names));
      else check(`${move} runs its bespoke effect, no generic projectile (${kind})`, names.includes(`movefx:${move}`) && !names.includes('fx:projectile'), JSON.stringify(names));
    }
    const prefix = `${move}${before ? '-before' : ''}${generic && !before ? '-generic' : ''}${kind === 'phone' ? '-phone' : ''}`;
    await strip(A, prefix);
    if (before) fs.copyFileSync(`${out}/${prefix}-f3.png`, `${out}/${move}-before${kind === 'phone' ? '-phone' : ''}.png`);
    // Past the effect's lifetime nothing of it may remain.
    await A.clock.runFor(900);
    const left = await effectNames(A);
    check(`${move} leaves nothing behind (${kind})`, !left.length, JSON.stringify(left));
    await A.clock.resume();
    log(`captured ${prefix}`);
  }
  running = false;
  await bLoop;
  await A.context().close();
  await B.context().close();
}

if (before) {
  await battle('desktop', PLAN.slice(0, 1), 'd');
  await battle('phone', PLAN.slice(0, 1), 'p');
} else {
  await battle('desktop', PLAN, 'd');
  await battle('desktop', PLAN_2, 'e', ATTACKERS_2);
  await battle('phone', [['mew', 'fire-blast'], ['tyranitar', 'surf'], ['dragonite', 'earthquake']], 'p');
  await battle('phone', [['mew', 'protect'], ['mew', 'thunder'], ['charizard', 'heat-wave']], 'q', ATTACKERS_2);
}

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
process.exitCode = failed ? 1 : 0;
log('done');
