// Screenshots of the team editor (desktop + Pixel 7), plus layout checks: no horizontal
// overflow, 44px touch targets, and list scroll positions surviving picks elsewhere.
// Includes the collapsible-sections evidence: accordion state on phone, jump chips row.
// Usage (dev server + Vite running): node e2e/editor-shots.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-editor';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);

const browser = await chromium.launch();
const errors = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
  if (!ok) process.exitCode = 1;
};

async function open(name, options) {
  const p = await (await browser.newContext(options)).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  await p.click('button:has-text("My teams")');
  await p.click('#btn-new-team');
  await p.waitForSelector('#species-search');
  return p;
}

const settle = (p) => p.waitForTimeout(350);
const top = (p) => p.evaluate(() => window.scrollTo(0, 0));
const shot = async (p, name, opts = {}) => { await settle(p); await p.screenshot({ path: `${out}/${name}.png`, ...opts }); };
const land = (p, id) => p.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'start' }), id);
const overflow = async (p, label) => {
  const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  check(`no horizontal overflow (${label})`, sw <= cw, `${sw}/${cw}`);
};
// Collapsible sections: open a section if (and only if) its body is not rendered.
const openSec = async (p, tap, id) => {
  const closed = await p.evaluate((sid) => !document.getElementById(`sec-${sid}-body`), id);
  if (closed) await tap(`#sec-${id} .sec-head`);
  await p.waitForTimeout(150);
};
// Collapse every section except `keep` (the accordion "one expanded" state).
const collapseBut = async (p, tap, keep) => {
  for (const id of ['creature', 'ability', 'moves', 'item']) {
    if (id === keep) continue;
    const isOpen = await p.evaluate((sid) => !!document.getElementById(`sec-${sid}-body`), id);
    if (isOpen) await tap(`#sec-${id} .sec-head`);
    await p.waitForTimeout(150);
  }
};
const choose = async (p, species, tap) => {
  await p.fill('#species-search', species);
  await p.waitForTimeout(300);
  await tap(`#pick-${species}`);
  // Picking collapses the grid into the identity view; ability cards may live in a
  // collapsed section (phone accordion), so don't wait for them here.
  await p.waitForSelector('.idcard');
};

for (const [kind, options] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', devices['Pixel 7']]]) {
  const phone = kind === 'phone';
  const p = await open(`shot_${kind[0]}_${stamp}`, options);
  const tap = (sel) => (phone ? p.tap(sel) : p.click(sel));

  await shot(p, `${kind}-1-picker`);
  await overflow(p, `${kind} picker`);

  await choose(p, 'charizard', tap);
  await openSec(p, tap, 'ability');
  await tap('#ability-blaze');
  await openSec(p, tap, 'moves');
  await tap('#move-flamethrower');
  await tap('#move-protect');
  await openSec(p, tap, 'item');
  await tap('#itemtab-offense');
  await tap('#item-life-orb');
  await top(p);
  await shot(p, `${kind}-2-overview`, { fullPage: true });
  await overflow(p, `${kind} detail`);

  if (phone) {
    // Collapsible-sections evidence: everything collapsed except Moves (mid-edit state).
    await collapseBut(p, tap, 'moves');
    await top(p);
    await shot(p, `${kind}-2b-collapsed`, { fullPage: true });
    await shot(p, `${kind}-2b-collapsed-viewport`);
    await overflow(p, `${kind} collapsed`);
    await p.locator('.slots-wrap').screenshot({ path: `${out}/${kind}-2c-sec-nav.png` });
  }

  await land(p, 'sec-moves');
  await shot(p, `${kind}-3-moves`);
  await openSec(p, tap, 'item');
  await land(p, 'sec-item');
  await shot(p, `${kind}-4-items`);

  // Scroll the move list, then pick an item: the move list must not jump back to the top.
  // (On desktop/landscape the list is a capped inner scroller; on portrait phones it is
  // uncapped and flows with the page — in both cases its scrollTop must survive the pick.)
  await p.evaluate(() => (document.getElementById('move-list').scrollTop = 600));
  const before = await p.evaluate(() => document.getElementById('move-list').scrollTop);
  await tap('#item-expert-belt');
  const after = await p.evaluate(() => document.getElementById('move-list').scrollTop);
  check(`${kind}: move list keeps its scroll when an item is picked`, Math.abs(after - before) <= 2, `${before} -> ${after}`);

  await openSec(p, tap, 'ability');
  await openSec(p, tap, 'creature');
  await tap('#forme-charizard-mega-x');
  await top(p);
  await shot(p, `${kind}-5-mega-forme`, { fullPage: true });
  await overflow(p, `${kind} mega`);

  // A move with three flags (Drain Punch: Contact + Punch + Heal).
  await tap('#slot-1');
  await openSec(p, tap, 'creature');
  await choose(p, 'raichu', tap);
  await openSec(p, tap, 'moves');
  await p.fill('#move-search', 'punch');
  const card = p.locator('#move-drain-punch');
  await card.scrollIntoViewIfNeeded();
  const flags = await card.locator('.flag').count();
  const spill = await card.evaluate((c) => c.scrollWidth - c.clientWidth);
  check(`${kind}: 3-flag card shows every chip without overflow`, flags === 3 && spill <= 0, `flags=${flags} spill=${spill}`);
  await settle(p);
  await card.screenshot({ path: `${out}/${kind}-6-three-flags-card.png` });
  await land(p, 'sec-moves');
  await shot(p, `${kind}-7-three-flags-list`);
  await overflow(p, `${kind} flags`);

  // Physical vs special vs status side by side: Raichu's "thunder" family covers all three
  // categories, so one framed shot shows the type+category identity line on every card.
  await p.fill('#move-search', 'thunder');
  const cats = await p.evaluate(() => [...document.querySelectorAll('#move-list .mv .mv-cat')].map((c) => c.textContent));
  const paired = await p.evaluate(() => [...document.querySelectorAll('#move-list .mv')]
    .every((c) => c.querySelector('.card-title .badge') && c.querySelector('.card-title .mv-cat')));
  const bareStats = await p.evaluate(() => [...document.querySelectorAll('#move-list .mv .mv-facts .meta')]
    .filter((m) => /^(physical|special|status)\b/i.test(m.textContent ?? '')).length);
  check(`${kind}: category pill sits next to the type badge on every move card`, cats.length === 5 && paired, cats.join(','));
  check(`${kind}: stats line carries no category token`, bareStats === 0);
  await settle(p);
  await p.locator('#move-list').screenshot({ path: `${out}/${kind}-8-categories.png` });
  await overflow(p, `${kind} categories`);

  if (phone) {
    const small = await p.evaluate(() => [...document.querySelectorAll('.ed button, .ed input, .ed select, .ed .slot, .ed .sec-head')]
      .map((e) => ({ id: e.id || e.textContent.trim().slice(0, 20), h: Math.round(e.getBoundingClientRect().height) }))
      .filter((e) => e.h > 0 && e.h < 44));
    check('phone: touch targets are at least 44px tall', small.length === 0, JSON.stringify(small.slice(0, 8)));
  }
}

check('no page errors', errors.length === 0, errors.join(' | '));
console.log('screenshots saved to', out);
await browser.close();
