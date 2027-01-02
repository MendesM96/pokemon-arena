// Playwright proof for feat/mechanics-guide: the topbar's four buttons collapsed into ONE
// ☰ dropdown (Guide / Settings / Sound / Install / Log out), and the new full-screen
// Mechanics Guide (Type board + Custom mechanics) driven by the shared sources of truth
// (shared/src/typechart.ts and shared/src/data/custom.ts — the same files the battle
// engine uses, so the guide can never drift).
//
// Stack: this script starts its OWN dev stack — the real server (memory store, no
// ClickHouse) on 2567 and Vite on 5174 — then stops it. Production is never touched.
// The install prompt is synthesized (headless Chromium never fires the real one), stated
// here per spec.
//
// Usage: node e2e/mechanics-guide.mjs
import { chromium } from 'playwright';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SERVER_PORT = 2567, VITE_PORT = 5174;
const BASE = `http://127.0.0.1:${VITE_PORT}`;
const out = 'e2e/shots-mechanics-guide';
fs.mkdirSync(out, { recursive: true });
const log = (...a) => console.log('[e2e mechanics-guide]', ...a);
let failed = 0;
const check = (name, ok, extra = '') => {
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed++;
};

// The pre-feature topbar (four loose buttons), copied from client/index.html on main
// (e93a25d) — kept here so the before/after delta stays regenerable after the rewrite.
const OLD_TOPBAR = `
<div id="app">
  <header id="topbar">
    <span class="brand">Creature Arena</span>
    <span id="user"></span>
    <span id="conn" title="Connection"></span>
    <button id="install" class="ghost small" title="Install Creature Arena as an app">⤓ Install</button>
    <button id="settings" class="ghost small" title="Settings (custom-mechanics content and more)">⚙</button>
    <button id="mute" class="ghost small" title="Sound on/off">🔊</button>
    <button id="logout" class="ghost small">Log out</button>
  </header>
</div>`;

// ---------------------------------------------------------------- own dev stack (spawn + wait)
const kids = [];
const killKids = () => { for (const k of kids) { try { process.kill(-k.pid, 'SIGKILL'); } catch { /* gone */ } } };
process.on('exit', killKids);
process.on('uncaughtException', (e) => { console.error(e); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });
const up = async (url, ms) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
const free = async (port) => {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) });
    throw new Error(`port ${port} already in use — stop that process first`);
  } catch (e) {
    if (String(e).includes('already in use')) throw e;
  }
};
for (const port of [SERVER_PORT, VITE_PORT]) await free(port);
log(`starting dev server (memory store, port ${SERVER_PORT}, no ClickHouse)`);
kids.push(spawn('npx', ['tsx', 'server/src/index.ts'], {
  detached: true, stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, ENV_FILE: '/dev/null', STORE: 'memory', PORT: String(SERVER_PORT) },
}));
log(`starting Vite (${VITE_PORT}, proxying to ${SERVER_PORT})`);
kids.push(spawn('npx', ['vite', '--port', String(VITE_PORT), '--strictPort'], {
  cwd: 'client', detached: true, stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, ARENA_SERVER: `http://127.0.0.1:${SERVER_PORT}` },
}));
if (!(await up(`${BASE}/`, 30_000))) throw new Error(`Vite did not come up on ${VITE_PORT}`);
if (!(await up(`http://127.0.0.1:${SERVER_PORT}/api/health`, 30_000))) throw new Error(`dev server did not come up on ${SERVER_PORT}`);

// The registry's exported counts, read from the shared sources of truth themselves (tsx
// compiles the TS import) — the guide must render exactly these.
const [mechCount, origAddCount, weatherAddCount] = execSync(
  `npx tsx -e "Promise.all([import('./shared/src/data/custom.ts'), import('./shared/src/data/arcana.ts'), import('./shared/src/data/nightfog.ts')]).then(([c, a, n]) => console.log(c.CUSTOM_MECHANICS.length + ' ' + Object.keys(c.CUSTOM_ADDITIONS).length + ' ' + Object.keys(n.WEATHER_ADDITIONS).length))"`,
  { cwd: process.cwd() }).toString().trim().split('\n').pop().split(' ').map(Number);
log(`registry counts from shared/: mechanics=${mechCount}, originals additions=${origAddCount}, nightfog additions=${weatherAddCount}`);

// ---------------------------------------------------------------- browser
const browser = await chromium.launch();
const stamp = Date.now().toString(36).slice(-6);
const errors = [];

// BEFORE shot: the old four-button topbar, reproduced with the game's own stylesheet.
const css = fs.readFileSync(path.resolve('client/public/style.css'), 'utf8');
const before = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const bpage = await before.newPage();
await bpage.setContent(`<style>${css}</style>${OLD_TOPBAR}`);
await bpage.screenshot({ path: `${out}/before-topbar.png` });
log(`saved ${out}/before-topbar.png (old four-button topbar, pre-feature)`);
await before.close();

// Desktop pass.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource|favicon/.test(m.text()) && errors.push(`console: ${m.text()}`));
// Synthesized beforeinstallprompt so the dropdown's Install entry behaves as it does in a
// real install-capable browser. Re-fired a few times: on a cold Vite load the app's own
// listener (initInstallButton) may register after the first dispatch.
await page.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const fire = () => {
      const e = new Event('beforeinstallprompt');
      e.preventDefault = () => {};
      e.prompt = async () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    };
    for (const ms of [500, 1500, 3000, 5000]) setTimeout(fire, ms);
  });
});
await page.goto(`${BASE}/`);
await page.fill('#login-user', `guide_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
// The install chip lives inside the topbar dropdown: open the menu first, then the chip
// becomes visible once the synthesized beforeinstallprompt has landed.
await page.click('#topmenu');
await page.waitForSelector('#install:not([hidden])', { timeout: 8000 });
await page.click('#topmenu'); // close the menu again: the closed-topbar shots come first

// 1 — the closed topbar: one ☰ button, the four old buttons gone from the bar itself.
const barButtons = await page.evaluate(() =>
  [...document.querySelectorAll('#topbar > button')].map((b) => b.id));
check('topbar has no loose action buttons anymore', barButtons.length === 0, JSON.stringify(barButtons));
check('topbar shows the ☰ menu button', await page.isVisible('#topmenu'));
await page.screenshot({ path: `${out}/topbar-closed.png` });

// 2 — the open dropdown: all five entries visible and tappable.
await page.click('#topmenu');
await page.waitForSelector('#topmenu-list:not([hidden])');
await page.screenshot({ path: `${out}/dropdown-open.png` });
const entries = await page.evaluate(() =>
  [...document.querySelectorAll('#topmenu-list button:not([hidden])')].map((b) => b.id));
const want = ['menu-guide', 'settings', 'mute', 'install', 'logout'];
check('dropdown lists all five entries', want.every((id) => entries.includes(id)), JSON.stringify(entries));
const heights = await page.evaluate(() =>
  [...document.querySelectorAll('#topmenu-list button:not([hidden])')].map((b) => b.getBoundingClientRect().height));
check('dropdown entries are >= 44px tall (touch parity)', heights.every((h) => h >= 44), JSON.stringify(heights.map((h) => Math.round(h))));
// Outside click closes it.
await page.mouse.click(640, 500);
await page.waitForSelector('#topmenu-list[hidden]', { state: 'attached' });
check('dropdown closes on outside click', await page.evaluate(() => document.getElementById('topmenu-list').hidden));
// ...and is actually INVISIBLE (display:none wins over the menu's display:flex — a plain
// hidden attribute can be silently overridden by explicit CSS display).
check('closed dropdown is really invisible (display:none, not just hidden attr)',
  await page.evaluate(() => getComputedStyle(document.getElementById('topmenu-list')).display === 'none'));
// Esc closes it again.
await page.click('#topmenu');
await page.keyboard.press('Escape');
check('dropdown closes on Esc', await page.evaluate(() => document.getElementById('topmenu-list').hidden));

// 3 — the Guide: opens from the dropdown, tabs switch, data comes from shared/.
await page.click('#topmenu');
await page.click('#menu-guide');
await page.waitForSelector('[data-guide-content]');
const tabs = await page.evaluate(() =>
  [...document.querySelectorAll('.guide-nav .gnav')].map((b) => b.getAttribute('data-gtab')));
check('guide sidebar lists the two topics (data-driven)', tabs.join(',') === 'types,custom', JSON.stringify(tabs));
await page.screenshot({ path: `${out}/guide-types-desktop.png` });

// Type board: per-type view grouped by multiplier, then the full matrix below it.
const groups = await page.evaluate(() =>
  [...document.querySelectorAll('.teff')].map((r) => ({
    cls: r.className, heads: r.querySelector('h4')?.textContent ?? '',
    types: [...r.querySelectorAll('.badge')].map((b) => b.textContent),
  })));
check('per-type board has the four multiplier groups (2x / half / 0x / neutral)',
  groups.length === 4 && /Super effective/.test(groups[0].heads) && /Not very effective/.test(groups[1].heads)
  && /No effect/.test(groups[2].heads) && /Neutral/.test(groups[3].heads), groups.map((g) => g.cls).join(' '));
check('Fire attack view: Grass sits in the super-effective group (from typechart.ts)',
  groups[0].types.includes('Grass'), JSON.stringify(groups[0].types));
const defGroups = await page.evaluate(async () => {
  // Pick Water as the defender, then switch to the Defending view.
  for (const b of document.querySelectorAll('.gtype-chip')) {
    if (b.textContent.trim() === 'Water') { b.click(); break; }
  }
  document.querySelector('.tsel .seg button:nth-child(2)').click(); // Defending view
  await new Promise((r) => setTimeout(r, 50));
  return [...document.querySelectorAll('.teff')].map((r) => ({
    heads: r.querySelector('h4')?.textContent ?? '',
    types: [...r.querySelectorAll('.badge')].map((b) => b.textContent),
  }));
});
check('defending view: a Water creature takes 2x from Electric and Grass',
  defGroups[0].types.includes('Electric') && defGroups[0].types.includes('Grass'),
  JSON.stringify(defGroups.map((g) => g.types)));

// Matrix: 18x18 real cells, probed on known pairs against the shared chart.
const cellCount = await page.locator('.tmx .tmx-c[data-atk]').count();
check('matrix is the full 18x18 board', cellCount === 18 * 18, `${cellCount} cells`);
const colHeaders = await page.evaluate(() =>
  [...document.querySelectorAll('.tmx .h.ch')].map((c) => c.textContent.trim()));
check('matrix has 18 individually readable column headers (capitalized, one per column)',
  colHeaders.length === 18 && colHeaders.every((t) => /^[A-Z][a-z]+$/.test(t)), JSON.stringify(colHeaders));
const headerWidths = await page.evaluate(() => {
  const cols = new Map();
  for (const c of document.querySelectorAll('.tmx .h.ch')) {
    const r = c.getBoundingClientRect();
    cols.set(c.getAttribute('data-def'), Math.round(r.width));
  }
  return [...cols.entries()];
});
check('column headers are vertical (narrow, no run-together labels)',
  headerWidths.every(([, w]) => w < 40), JSON.stringify(headerWidths));
const cellCls = (atk, def) => page.getAttribute(`.tmx-c[data-atk="${atk}"][data-def="${def}"]`, 'class');
check('matrix: Fire→Grass is 2x (green)', (await cellCls('Fire', 'Grass')).includes('t2'));
check('matrix: Electric→Ground is 0x (immune, dark)', (await cellCls('Electric', 'Ground')).includes('t0'));
check('matrix: Water→Fire is 2x', (await cellCls('Water', 'Fire')).includes('t2'));
check('matrix: Normal→Ghost is 0x', (await cellCls('Normal', 'Ghost')).includes('t0'));
const cellText = await page.textContent('.tmx-c[data-atk="Electric"][data-def="Ground"]');
check('immune cells read 0x', cellText.trim() === '0×', JSON.stringify(cellText));
// Scroll the matrix panel to the top of the viewport for its shot (viewport-sized, not fullPage).
await page.evaluate(() => document.querySelector('.tmx-wrap').scrollIntoView({ block: 'start' }));
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/guide-matrix.png` });

// 4 — Custom mechanics tab: cards rendered from the registry, count == registry export.
await page.click('.guide-nav .gnav[data-gtab="custom"]');
await page.waitForSelector('.mech');
const mechs = await page.evaluate(() =>
  [...document.querySelectorAll('.mech')].map((m) => m.getAttribute('data-mech')));
await page.evaluate(() => window.scrollTo(0, 0)); // the tab is long now: shoot from its top
await page.screenshot({ path: `${out}/guide-custom.png` });
check('custom-mechanics list length equals the registry export',
  mechs.length === mechCount, `${mechs.length} cards vs registry ${mechCount}`);
check('cards are registry ids (underdog, originals, arcana)',
  ['underdog', 'originals', 'arcana'].every((id) => mechs.includes(id)), JSON.stringify(mechs));
// Real content, not just text: species tiles with sprites, move cards, abilities, and the
// additions to creatures that already exist — all straight from the registries.
const tile = (sel) => page.locator(sel).count();
const charm = await page.textContent('.mech[data-mech="underdog"] .gtile[data-item="underdog-charm"]');
check('underdog card lists its 13 items with the changes summary',
  (await tile('.mech[data-mech="underdog"] .gtile[data-item]')) === 13
  && (charm ?? '').includes('×1.8/×1.5'));
const originalsSpecies = await page.evaluate(() =>
  [...document.querySelectorAll('.mech[data-mech="originals"] .gtile[data-species]')].map((t) => t.getAttribute('data-species')));
check('originals card shows its 4 new creatures as sprite tiles',
  originalsSpecies.join(',') === 'bellwarden,silkmarten,parrotide,oathound', JSON.stringify(originalsSpecies));
check('originals card shows its new moves and abilities',
  (await tile('.mech[data-mech="originals"] .gtile[data-move]')) === 12
  && (await tile('.mech[data-mech="originals"] li[data-ability]')) === 4);
const originalsAdds = await page.evaluate(() =>
  [...document.querySelectorAll('.mech[data-mech="originals"] li[data-added]')].map((li) => ({
    id: li.getAttribute('data-added'), text: li.textContent,
  })));
check('originals card lists the existing creatures that gained content (registry count), with the gains named',
  originalsAdds.length === origAddCount && originalsAdds.some((a) => a.id === 'ambipom' && a.text.includes('Handoff Kick')),
  `${originalsAdds.length} rows vs registry ${origAddCount}`);
const arcanaAdds = await page.evaluate(() =>
  [...document.querySelectorAll('.mech[data-mech="arcana"] li[data-added]')].map((li) => li.textContent));
check('arcana card shows Moltara, Kintsugi and its additions to existing creatures',
  (await tile('.mech[data-mech="arcana"] .gtile[data-species="moltara"]')) === 1
  && (await tile('.mech[data-mech="arcana"] li[data-ability="kintsugi"]')) === 1
  && (await tile('.mech[data-mech="arcana"] .gtile[data-move]')) === 9
  && arcanaAdds.some((t) => t.includes('Magmortar') && t.includes('Borrowed Flame')),
  `${arcanaAdds.length} addition rows`);
// Night and Fog: the two new weathers, their moves/abilities (from the registry ids), and
// the additions — with the effect numbers sourced from the exported nightfog.ts constants.
const nf = (sel) => page.locator(`.mech[data-mech="nightfog"] ${sel}`).count();
const nfText = await page.textContent('.mech[data-mech="nightfog"]');
check('nightfog card explains Deep Night and Fog with the engine constants (1.5 / 1.3 / 0.85 / 1/8)',
  /Deep Night/.test(nfText) && /Fog/.test(nfText)
  && nfText.includes('×1.5') && nfText.includes('×1.3') && nfText.includes('×0.5') && nfText.includes('×0.85') && nfText.includes('1/8')
  && nfText.includes('5 turns'));
const nfAbilities = await page.evaluate(() =>
  [...document.querySelectorAll('.mech[data-mech="nightfog"] li[data-ability]')].map((li) => li.getAttribute('data-ability')));
check('nightfog card lists its registry moves and abilities',
  (await nf('.gtile[data-move="moonless-sky"]')) === 1 && (await nf('.gtile[data-move="grave-mist"]')) === 1
  && nfAbilities.join(',') === 'nightfall,haunting-mist,night-stalker,fog-walker', JSON.stringify(nfAbilities));
const nfAdds = await page.evaluate(() =>
  [...document.querySelectorAll('.mech[data-mech="nightfog"] li[data-added]')].map((li) => li.textContent));
check('nightfog card lists the existing creatures that gained the weathers\' content (registry count)',
  nfAdds.length === weatherAddCount && nfAdds.some((t) => t.includes('Umbreon') && t.includes('Nightfall')),
  `${nfAdds.length} rows vs registry ${weatherAddCount}`);
const arcanaDesc = await page.textContent('.mech[data-mech="arcana"]');
check('arcana card is player-facing (no developer file path)',
  !arcanaDesc.includes('.ts') && !arcanaDesc.includes('arcana.ts') && /Kintsugi/.test(arcanaDesc));
// A second viewport at the additions band: existing creatures + what they gained.
await page.evaluate(() =>
  document.querySelector('.mech[data-mech="originals"] li[data-added="ambipom"]')?.scrollIntoView({ block: 'center' }));
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/guide-custom-additions.png` });
// A third viewport on the Night and Fog card: the two new weathers, their moves/abilities
// and the existing creatures that gained them.
await page.evaluate(() =>
  document.querySelector('.mech[data-mech="nightfog"]')?.scrollIntoView({ block: 'start' }));
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/guide-nightfog.png` });
const whereText = await page.textContent('.mech[data-mech="underdog"] .mwhere');
check('each card says where it is enabled (lobby checkbox + settings content toggle)',
  /Rules for the battle you start/.test(whereText) && /Custom-mechanics content/.test(whereText));
await page.screenshot({ path: `${out}/guide-custom.png` });
// Tab switching works both ways.
await page.click('.guide-nav .gnav[data-gtab="types"]');
check('tabs switch back to the type board', (await page.locator('.tmx .tmx-c[data-atk]').count()) === 324);

// 5 — Phone pass at 412px (the game's phone test width).
const phone = await browser.newContext({
  viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: 'en-US',
});
const ppage = await phone.newPage();
ppage.on('pageerror', (e) => errors.push(`pageerror(phone): ${e.message}`));
await ppage.goto(`${BASE}/`);
await ppage.fill('#login-user', `guidep_${stamp}`);
await ppage.fill('#login-pass', 'password123');
await ppage.click('#btn-register');
await ppage.waitForSelector('text=Players online');
await ppage.click('#topmenu');
const fit = await ppage.evaluate(() => ({
  scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
  heights: [...document.querySelectorAll('#topmenu-list button:not([hidden])')].map((b) => b.getBoundingClientRect().height),
  right: Math.max(...[...document.querySelectorAll('#topmenu-list button:not([hidden])')]
    .map((b) => b.getBoundingClientRect().right)),
}));
check('phone 412px: dropdown fits the screen, no horizontal overflow',
  fit.scroll <= fit.inner + 1 && fit.right <= fit.inner, JSON.stringify(fit));
check('phone 412px: dropdown entries stay >= 44px tall', fit.heights.every((h) => h >= 44));
await ppage.click('#menu-guide');
await ppage.waitForSelector('[data-guide-content]');
const sidebar = await ppage.evaluate(() => {
  const nav = document.querySelector('.guide-nav');
  const s = getComputedStyle(nav);
  return { dir: s.flexDirection, w: nav.getBoundingClientRect().width };
});
check('phone 412px: sidebar collapses to a horizontal chip row',
  sidebar.dir === 'row' && sidebar.w <= 412, JSON.stringify(sidebar));
check('phone 412px: the page itself does not overflow horizontally',
  (await ppage.evaluate(() => document.documentElement.scrollWidth)) <= 412);
await ppage.screenshot({ path: `${out}/guide-types-phone.png` });

await browser.close();
if (errors.length) { console.log('[e2e mechanics-guide] page errors:', errors); failed++; }
log(failed ? `FAILURES: ${failed}` : 'ALL CHECKS PASSED');
process.exit(failed ? 1 : 0);
