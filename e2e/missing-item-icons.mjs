// Evidence for the previously-missing dex item icons (branch fix/missing-item-icons): the 11 battle
// items (binding-band … terrain-extender) and the 41 Legends Z-A mega stones (clefableite …
// baxcaliburite). Renders the team editor's held-item list, then asserts every icon <img> for those
// ids exists, returns HTTP 200 with a real cache-busting ?v= hash, and has naturalWidth > 0 (the
// icon actually decoded — previously the <img> was silently removed by sprites.ts' onerror
// fallback). Shots in e2e/shots-item-icons/: desktop + 412px-phone list rows (battle items and the
// Mega tab), and old-vs-new side-by-side contact sheets for style judging.
// Usage (dev server + Vite running): node e2e/missing-item-icons.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const MISSING = ['binding-band', 'grip-claw', 'heavy-duty-boots', 'iron-ball', 'king-s-rock', 'light-clay', 'persim-berry', 'punching-glove', 'razor-fang', 'shed-shell', 'terrain-extender'];
const MEGA = ['clefableite', 'victreebelite', 'starmieite', 'meganiumite', 'feraligatrite', 'skarmorite', 'froslassite', 'emboarite', 'excadrillite', 'scolipedite', 'scraftite', 'eelektrossite', 'chandelurite', 'chesnaughtite', 'delphoxite', 'greninzite', 'floetteite', 'malarcite', 'barbaracite', 'dragalgite', 'hawluchite', 'zygarite', 'drampaite', 'falinksite', 'raichuite-x', 'raichuite-y', 'chimechoite', 'absolite-z', 'staraptorite', 'garchompite-z', 'lucarionite-z', 'heatranite', 'darkraite', 'golurkite', 'crabominableite', 'golisopodite', 'magearnite', 'zeraorite', 'scovillainite', 'glimmorite', 'baxcaliburite'];
const ALL = [...MISSING, ...MEGA];
const OLD = ['big-root', 'choice-band', 'leftovers', 'bright-powder', 'sitrus-berry', 'focus-sash'];
const OLD_MEGA = ['gardevoirite', 'gengarite', 'charizardite-x', 'gyaradosite', 'latiosite', 'absolite'];

const base = process.argv[2] ?? 'http://127.0.0.1:5254';
const out = process.argv[3] ?? 'e2e/shots-item-icons';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);

const browser = await chromium.launch();
const errors = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
  if (!ok) process.exitCode = 1;
};

const settle = (p) => p.waitForTimeout(350);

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

// One desktop context reused for the list assertions + shots; phone context only adds shots.
const p = await open(`icons_${stamp}`, { viewport: { width: 1280, height: 900 } });
await p.fill('#species-search', 'charizard');
await p.waitForTimeout(300);
await p.click('#pick-charizard');
await p.waitForSelector('.idcard');
// Item section: open if collapsed, wait for the full unfiltered card list.
const closed = await p.evaluate(() => !document.getElementById('sec-item-body'));
if (closed) await p.click('#sec-item .sec-head');
await p.waitForSelector('#item-list .itemicon');
await settle(p);

// ---- per-icon assertions ----
let okCount = 0;
for (const id of ALL) {
  const src = await p.evaluate((id) => document.querySelector(`#item-list img[src^="/assets/items/${id}.png"]`)?.getAttribute('src') ?? null, id);
  if (!src) { check(`${id}: <img> present in item list`, false, 'selector found nothing'); continue; }
  const hasHash = /\?v=[0-9a-f]{10}$/.test(src);
  const res = await p.request.get(`${base}${src}`);
  const dims = await p.evaluate((id) => {
    const img = document.querySelector(`#item-list img[src^="/assets/items/${id}.png"]`);
    return img ? [img.naturalWidth, img.naturalHeight] : [0, 0];
  }, id);
  const ok = res.status() === 200 && hasHash && dims[0] > 0;
  check(`${id}: icon loads`, ok, `src=${src} http=${res.status()} natural=${dims.join('x')}`);
  if (ok) okCount++;
}
check(`all ${ALL.length} icons load with 200 + hash + naturalWidth>0`, okCount === ALL.length, `${okCount}/${ALL.length}`);

// ---- shots ----
// Desktop: scroll the capped inner scroller to the row block where 10 of the 11 sit together
// (items.ts lines 72-81: king-s-rock … heavy-duty-boots), then frame the whole item section.
await p.evaluate(() => document.getElementById('item-heavy-duty-boots')?.scrollIntoView({ block: 'center' }));
await settle(p);
await p.locator('#sec-item').screenshot({ path: `${out}/desktop-item-list.png` });

// Punching glove (further down the list) gets its own framed shot.
await p.evaluate(() => document.getElementById('item-punching-glove')?.scrollIntoView({ block: 'center' }));
await settle(p);
await p.locator('#item-punching-glove').screenshot({ path: `${out}/desktop-punching-glove-card.png` });

// Mega tab: the 41 Z-A mega stones (desktop, two framings).
await p.click('#itemtab-mega');
await p.waitForTimeout(250);
await p.fill('#item-search', '');
await p.waitForTimeout(250);
await p.evaluate(() => { document.getElementById('item-list').scrollTop = 0; });
await settle(p);
await p.locator('#sec-item').screenshot({ path: `${out}/desktop-mega-stones-top.png` });
await p.evaluate(() => document.getElementById('item-baxcaliburite')?.scrollIntoView({ block: 'center' }));
await settle(p);
await p.locator('#sec-item').screenshot({ path: `${out}/desktop-mega-stones-bottom.png` });
await p.click('#itemtab-all'); // restore for the phone pass

// Phone (Pixel 7, 412px): same list rows.
const ph = await open(`icons_ph_${stamp}`, { ...devices['Pixel 7'] });
const tap = (sel) => ph.tap(sel);
await ph.fill('#species-search', 'charizard');
await ph.waitForTimeout(300);
await tap('#pick-charizard');
await ph.waitForSelector('.idcard');
const phClosed = await ph.evaluate(() => !document.getElementById('sec-item-body'));
if (phClosed) await tap('#sec-item .sec-head');
await ph.waitForSelector('#item-list .itemicon');
await settle(p);
await ph.evaluate(() => document.getElementById('item-heavy-duty-boots')?.scrollIntoView({ block: 'center' }));
await settle(ph);
await ph.screenshot({ path: `${out}/phone-item-list.png` }); // viewport-sized
await ph.evaluate(() => document.getElementById('item-punching-glove')?.scrollIntoView({ block: 'center' }));
await settle(ph);
await ph.screenshot({ path: `${out}/phone-punching-glove.png` });
// Phone Mega tab.
const phSecClosed = await ph.evaluate(() => !document.getElementById('sec-item-body'));
if (phSecClosed) await tap('#sec-item .sec-head');
await tap('#itemtab-mega');
await ph.waitForTimeout(250);
await ph.evaluate(() => { document.getElementById('item-list').scrollTop = 0; });
await settle(ph);
await ph.screenshot({ path: `${out}/phone-mega-stones.png` }); // viewport-sized

// ---- contact sheets: OLD siblings vs NEW icons side by side, magnified, checkerboard bg ----
const cells = (ids) => ids.map((id) => `<div class="cell ${ALL.includes(id) ? 'new' : 'old'}"><img src="${base}/assets/items/${id}.png"><span>${id}</span></div>`).join('');
const html = `<!doctype html><style>
body{background:#20202c;font-family:monospace;color:#fff;margin:10px}
h3{font-size:13px}
.grid{display:flex;flex-wrap:wrap;gap:8px}
.cell{display:flex;flex-direction:column;align-items:center;padding:6px;border-radius:6px;background:#2c2c3a}
img{width:200px;height:200px;image-rendering:pixelated;background:repeating-conic-gradient(#43434f 0% 25%,#52525f 0% 50%) 0 0/40px 40px}
.old img{background:repeating-conic-gradient(#39493a 0% 25%,#455a46 0% 50%) 0 0/40px 40px}
span{margin-top:4px;font-size:11px}.new{color:#7fd0ff}.old{color:#a0ffa0}
</style>
<h3>Mixed: OLD (first 4) vs NEW (last 4)</h3>
<div class="grid">${cells([...OLD.slice(0, 4), 'binding-band', 'king-s-rock', 'razor-fang', 'terrain-extender'])}</div>
<h3>ALL 11 new battle-item icons</h3>
<div class="grid">${cells(MISSING)}</div>
<h3>OLD siblings</h3>
<div class="grid">${cells(OLD)}</div>`;
const sp = await browser.newPage({ viewport: { width: 1080, height: 1150 } });
await sp.setContent(html, { waitUntil: 'networkidle' });
await sp.screenshot({ path: `${out}/contact-sheet.png`, fullPage: true });

// Mega contact sheet: old stones (Gen 6 pixel art) vs the 41 Z-A stones.
const megaCells = (ids) => ids.map((id) => `<div class="cell ${MEGA.includes(id) ? 'new' : 'old'}"><img src="${base}/assets/items/${id}.png"><span>${id}</span></div>`).join('');
const megaHtml = `<!doctype html><style>
body{background:#20202c;font-family:monospace;color:#fff;margin:10px}
h3{font-size:13px}
.grid{display:flex;flex-wrap:wrap;gap:8px}
.cell{display:flex;flex-direction:column;align-items:center;padding:6px;border-radius:6px;background:#2c2c3a}
img{width:170px;height:170px;image-rendering:pixelated;background:repeating-conic-gradient(#43434f 0% 25%,#52525f 0% 50%) 0 0/34px 34px}
.old img{background:repeating-conic-gradient(#39493a 0% 25%,#455a46 0% 50%) 0 0/34px 34px}
span{margin-top:4px;font-size:11px}.new{color:#7fd0ff}.old{color:#a0ffa0}
</style>
<h3>Mixed: OLD (first 4) vs NEW (last 4) mega stones</h3>
<div class="grid">${megaCells([...OLD_MEGA.slice(0, 4), 'clefableite', 'heatranite', 'raichuite-x', 'baxcaliburite'])}</div>
<h3>ALL 41 new mega-stone icons</h3>
<div class="grid">${megaCells(MEGA)}</div>
<h3>OLD mega stones</h3>
<div class="grid">${megaCells(OLD_MEGA)}</div>`;
const sp2 = await browser.newPage({ viewport: { width: 1420, height: 1500 } });
await sp2.setContent(megaHtml, { waitUntil: 'networkidle' });
await sp2.screenshot({ path: `${out}/contact-sheet-mega.png`, fullPage: true });

if (errors.length) { console.log('pageerrors:', errors); process.exitCode = 1; }
await browser.close();
console.log(`done (${okCount}/${ALL.length} icons verified), shots in ${out}/`);
