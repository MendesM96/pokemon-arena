// Live Playwright proof for reordering your own pokemons on the gauntlet run screen
// (feat/gauntlet-reorder). Flow on a dev stack (server memory store + Vite):
// 1. register + a known strong team -> start a HARD gauntlet (pre-run shop -> Begin);
// 2. BEFORE battle 1: long-press drag slot 1 onto slot 3 -> the panel re-renders in the new
//    order (server echo), the LEAD tag moves, screenshots of the gesture;
// 3. the created battle (read from the page's own socket frames) leads with the dragged
//    creature; battle 1 is WON with the autopilot (the lead takes damage on Hard);
// 4. BETWEEN battles: drag old slot 2 to slot 1 -> every pill (HP/PP/status) follows its
//    creature to its new slot (asserted against the pre-drag snapshot);
// 5. a Pixel 7 touch context takes over the run (it survives a reconnect between battles),
//    performs the same reorder by touch, starts battle 2 and proves the new lead carries
//    its exact carried HP;
// 6. a hand-crafted invalid permutation over a raw socket is rejected by the server.
// Screenshots land in e2e/shots-reorder/.
// Usage: node e2e/gauntlet-reorder.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import WebSocket from 'ws';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-reorder';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e reorder]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};
const errors = [];
const recentFrames = [];

/** The arrangement the client asks the server for when a row is dropped on another:
 *  the dragged row takes the target's position, the rows in between shift by one. */
const expectedOrder = (n, from, dst) => {
  const order = [...Array(n).keys()];
  order.splice(from, 1);
  order.splice(dst, 0, from);
  return order;
};

/** The team panel as the DOM shows it: species per slot + the HP pill (style + text). */
const rowsOf = (p) => p.$$eval('#gauntlet-team .gmember', (ms) => ms.map((m) => ({
  idx: Number(m.dataset.idx),
  species: m.dataset.species,
  bar: m.querySelector('.hpbar i')?.getAttribute('style') ?? '',
  tiny: m.querySelector('.muted.tiny')?.textContent ?? '',
  lead: !!m.querySelector('.glead'),
  fainted: m.className.includes('fainted'),
})));

/** Frame tap: collects every server->client message of a page and hands out the first
 *  un-consumed message of a type (the page's own socket is observed, no second connection). */
function frameTap(page) {
  const frames = [];
  page.on('websocket', (ws) => ws.on('framereceived', (fr) => {
    try {
      const m = JSON.parse(fr.payload.toString());
      if (m && m.t) {
        frames.push(m);
        recentFrames.push(`${m.t}${m.t === 'error' ? `:${m.message}` : m.t === 'challengeState' ? ':' + m.gauntlet.team.map((x) => x.species).join(',') : ''}`);
        if (recentFrames.length > 12) recentFrames.shift();
      }
    } catch { /* non-json frame */ }
  }));
  return {
    mark: () => frames.length,
    async take(t, mark, pred = () => true, ms = 30_000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const i = frames.findIndex((m, idx) => idx >= mark && m.t === t && pred(m));
        if (i >= 0) return frames.splice(i, 1)[0];
        await page.waitForTimeout(100);
      }
      throw new Error(`timeout waiting for a ${t} frame`);
    },
  };
}

/** Long-press drag row `from` onto row `to` with the mouse: hold 400ms, move in steps, release. */
async function mouseDrag(page, from, to, shotName) {
  // The restore summary / shop can push the team panel below the fold: scroll it into view
  // first, or the mouse events land outside the viewport and the gesture silently no-ops.
  await page.locator('#gauntlet-team').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const a = await page.locator(`#gauntlet-team .gmember[data-idx="${from}"]`).boundingBox();
  const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.waitForTimeout(420); // long-press pickup (250ms hold)
  const b = await page.locator(`#gauntlet-team .gmember[data-idx="${to}"]`).boundingBox();
  const bx = b.x + b.width / 2, by = b.y + b.height / 2;
  for (let k = 1; k <= 8; k++) {
    await page.mouse.move(ax + (bx - ax) * k / 8, ay + (by - ay) * k / 8);
    await page.waitForTimeout(30);
  }
  if (shotName) await shot(page, shotName);
  await page.mouse.up();
}

/** Waits until the team panel shows the given species order (the server's echo re-render). */
async function waitOrder(page, expected, ms = 6000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const now = await rowsOf(page);
    if (now.length === expected.length && now.every((r, i) => r.species === expected[i])) return now;
    await page.waitForTimeout(150);
  }
  const now = await rowsOf(page);
  await page.screenshot({ path: `${out}/debug-waitorder.png`, fullPage: true });
  console.log('[e2e reorder] recent server frames:', JSON.stringify(recentFrames));
  throw new Error(`team panel never showed [${expected.join(', ')}]; got [${now.map((r) => r.species).join(', ')}]`);
}

const leadOfFrame = (m) => {
  const mine = m.view.sides[m.you];
  const lead = mine.team.find((x) => x.teamIndex === mine.active[0]);
  return { species: lead.species, hp: lead.hp, maxHp: lead.maxHp };
};

// ---- desktop (mouse) context: the pre-battle-1 and between-battles proof ----
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
const sock = frameTap(page);
page.on('websocket', (ws) => ws.on('framesent', (fr) => {
  try {
    const m = JSON.parse(fr.payload.toString());
    if (m && m.t) recentFrames.push(`SENT ${m.t}${m.t === 'challengeReorder' ? ':' + JSON.stringify(m.order) : ''}`);
  } catch { /* non-json frame */ }
}));
await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'hard'); });

// --- register + a strong hand-built team through the REST api (like elite-four.mjs)
const name = `reorder_${stamp}`;
await page.goto(base);
await page.fill('#login-user', name);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
log('registered', name);

const team = {
  name: 'Reorder Brigade',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};
const teamId = await page.evaluate(async (team) => {
  const token = localStorage.getItem('arena.token');
  const r = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(team),
  });
  if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  return (await r.json()).id;
}, team);
log('team created', teamId);
const token = await page.evaluate(() => localStorage.getItem('arena.token'));
await page.reload(); // the app picked its team list before the team existed
await page.waitForSelector('#team-select');

// --- battle auto-pilot: click the strongest-looking move (like elite-four.mjs)
async function battleLoop() {
  for (let i = 0; i < 2500; i++) {
    if (await page.$('#gauntlet-over')) return 'over';
    if (await page.$('#btn-gauntlet-next')) return 'gauntlet';
    // feat/gauntlet-continue: the outcome plays out first; the Continue overlay stands
    // between the KO and the run screen — press it, then judge from the run screen.
    if (await page.$('#btn-battle-continue')) {
      await page.click('#btn-battle-continue');
      await page.waitForSelector('#gauntlet-team');
      return (await page.$('#gauntlet-over')) ? 'over' : 'gauntlet';
    }
    const forced = await page.$$('#controls .benchbtn');
    const moves = await page.$$('#controls .movebtn:not([disabled])');
    if (forced.length && !moves.length) { await forced[Math.floor(Math.random() * forced.length)].click(); continue; }
    if (!moves.length) { await page.waitForTimeout(250); continue; }
    const mega = await page.$('#btn-mega:not([disabled])');
    if (mega) await mega.click();
    const pick = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#controls .movebtn:not([disabled])')];
      if (!btns.length) return null;
      let best = 0, bestScore = -1;
      btns.forEach((b, i) => {
        const meta = b.querySelector('.meta')?.textContent ?? '';
        const power = Number(/(\d+)\s*·/.exec(meta)?.[1] ?? 0);
        const pp = Number(/(\d+)\/\d+ PP/.exec(meta)?.[1] ?? 0);
        const score = power + pp * 0.01;
        if (score > bestScore) { bestScore = score; best = i; }
      });
      return best;
    });
    if (pick === null) { await page.waitForTimeout(250); continue; }
    await (await page.$$('#controls .movebtn:not([disabled])'))[pick].click();
    await page.waitForTimeout(150);
  }
  throw new Error('battle loop stalled');
}

/** Starts a fresh Hard run from the lobby (through the pre-run shop space). */
async function startRun() {
  await page.goto(base);
  await page.waitForSelector('#team-select');
  await page.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await page.click('#gdiff-kanto-elite-four-hard');
  await page.click('#gstart-kanto-elite-four');
  await page.waitForSelector('#btn-prep-begin');
  await page.click('#btn-prep-begin');
  await page.waitForSelector('#gauntlet-reorder-hint');
}

let afterWin = null; // team panel snapshot taken right after battle 1 was won
const hpOf = (r) => Number(/(\d+)\/(\d+)/.exec(r.tiny)?.[1]);
const maxOf = (r) => Number(/(\d+)\/(\d+)/.exec(r.tiny)?.[2]);
for (let attempt = 1; attempt <= 8 && !afterWin; attempt++) {
  log(`attempt ${attempt}`);
  await startRun();

  const before = await rowsOf(page);
  record(`A. run screen shows the hint + LEAD on slot 1 (attempt ${attempt})`,
    before.length === 6 && before[0].lead && !before.slice(1).some((r) => r.lead),
    before.map((r) => r.species).join(','));

  // 2. BEFORE battle 1: drag slot 1 onto slot 3 -> the dragged creature takes its place.
  await mouseDrag(page, 0, 2, attempt === 1 ? '01-reorder-gesture-mouse' : null);
  const want = expectedOrder(6, 0, 2);
  const after = await waitOrder(page, want.map((i) => before[i].species));
  record('B. pre-battle drag reorders the panel (server echo)',
    after.every((r, i) => r.species === before[want[i]].species),
    after.map((r) => r.species).join(','));
  record('B. LEAD tag followed the new first row', after[0].lead && !after.slice(1).some((r) => r.lead));
  if (attempt === 1) await shot(page, '02-pre-battle-reordered');

  // 3. The created battle leads with the dragged creature (read via the page's socket).
  const mark = sock.mark();
  await page.click('#btn-gauntlet-next');
  const b1 = await sock.take('battle', mark);
  const lead1 = leadOfFrame(b1);
  record('C. battle 1 leads with the reordered creature',
    lead1.species === before[1].species,
    `lead=${lead1.species} (dragged from slot 2: ${before[1].species})`);
  const r1 = await battleLoop();
  log(`battle 1: ${r1}`);
  if (r1 !== 'gauntlet') continue; // lost: a fresh run has to win battle 1 first
  await page.waitForSelector('#gauntlet-reorder-hint');
  const won = await rowsOf(page);
  // The proof needs a battle-worn lead: retry whole runs until the lead came back damaged
  // (HP lost — fainting included, that is the maximal carried damage).
  if (hpOf(won[0]) < maxOf(won[0])) afterWin = won;
  else log(`battle-1 lead finished undamaged (${won[0].tiny}); retrying the run`);
}
if (!afterWin) throw new Error('no hard run won battle 1 with a damaged lead within 8 attempts');

// 4. BETWEEN battles: drag the battle-worn lead from slot 1 to slot 2; its pill must follow.
const pre = afterWin;
await mouseDrag(page, 0, 1, null);
const want2 = expectedOrder(6, 0, 1);
const post = await waitOrder(page, want2.map((i) => pre[i].species));
const pillOk = want2.every((oldIdx, newIdx) => post[newIdx].species === pre[oldIdx].species
  && post[newIdx].bar === pre[oldIdx].bar && post[newIdx].tiny === pre[oldIdx].tiny
  && post[newIdx].fainted === pre[oldIdx].fainted);
record('D. between-battles drag reorders the panel',
  post.every((r, i) => r.species === pre[want2[i]].species),
  `${pre[0].species} moved from slot 1 to slot 2`);
record('D. the damaged battle-1 lead kept its carried HP pill at its new slot',
  post[1].species === pre[0].species && post[1].bar === pre[0].bar
  && post[1].tiny === pre[0].tiny && post[1].fainted === pre[0].fainted,
  `${pre[0].species}: ${pre[0].tiny} -> slot 2: ${post[1].tiny}`);
record('D. the whole carried state permuted with the creatures (HP/PP/status/fainted)', pillOk);
record('D. the battle-1 lead took real damage on hard (carried state is not pristine)',
  hpOf(pre[0]) < maxOf(pre[0]), pre[0].tiny);
await shot(page, '03-carried-hp-after-reorder');

// ---- Pixel 7 (touch) context: touch reorder + battle 2 with the carried lead ----
// The desktop context stays open until the phone has taken over: leaving between battles
// would forfeit the run, but a new sign-in replaces the old connection (no forfeit).
const pctx = await browser.newContext({ ...devices['Pixel 7'] });
const ppage = await pctx.newPage();
ppage.on('pageerror', (e) => errors.push(`pageerror(phone): ${e.message}`));
const psock = frameTap(ppage);
await ppage.addInitScript(() => { localStorage.setItem('arena.speed', '6'); });
await ppage.goto(base);
await ppage.fill('#login-user', name);
await ppage.fill('#login-pass', 'password123');
await ppage.click('#btn-login');
// The auth re-push can land the app straight on the run screen: wait for the lobby OR it.
try {
  await ppage.locator('#gauntlet-reorder-hint').or(ppage.getByText('Players online')).waitFor({ timeout: 20_000 });
} catch (e) {
  await ppage.screenshot({ path: `${out}/debug-phone-login.png`, fullPage: true });
  console.log('phone url:', ppage.url(), 'console errors:', errors);
  throw e;
}
// The auth re-pushes the run state: the phone lands on the run screen between battles.
await ppage.waitForSelector('#gauntlet-reorder-hint', { timeout: 15_000 });
await ctx.close(); // the desktop connection was replaced by the phone's: safe to leave now
const tbefore = await rowsOf(ppage);
const overflow = await ppage.evaluate(() => document.documentElement.scrollWidth);
record('E. the run survived the handoff (same carried pills as the desktop left it)',
  tbefore.length === 6 && tbefore.every((r, i) => r.species === post[i].species && r.bar === post[i].bar),
  tbefore.map((r) => r.species).join(','));
record('E. no horizontal overflow at 412px (Pixel 7)', overflow <= 412, `scrollWidth=${overflow}`);

// Real touch drag via CDP (Playwright's touchscreen only taps): hold, move, release.
const cdp = await ppage.context().newCDPSession(ppage);
await ppage.locator('#gauntlet-team').scrollIntoViewIfNeeded();
await ppage.waitForTimeout(150);
const a = await ppage.locator('#gauntlet-team .gmember[data-idx="0"]').boundingBox();
const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
const pt = (x, y) => ({ x: Math.round(x), y: Math.round(y) });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(ax, ay)] });
await ppage.waitForTimeout(420); // long-press pickup
const b = await ppage.locator('#gauntlet-team .gmember[data-idx="1"]').boundingBox();
const bx = b.x + b.width / 2, by = b.y + b.height / 2;
for (let k = 1; k <= 8; k++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(ax + (bx - ax) * k / 8, ay + (by - ay) * k / 8)] });
  await ppage.waitForTimeout(40);
}
await shot(ppage, '04-touch-drag-mid');
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
const twant = expectedOrder(6, 0, 1);
let tafter = null;
try { tafter = await waitOrder(ppage, twant.map((i) => tbefore[i].species)); } catch (e) { errors.push(String(e)); }
record('F. touch drag reorders the panel (Pixel 7)',
  !!tafter && tafter.every((r, i) => r.species === tbefore[twant[i]].species),
  `[${tbefore.map((r) => r.species).join(', ')}] -> [${tafter?.map((r) => r.species).join(', ')}]`);

// 5. battle 2 starts leading with the (re-reordered) creature, carrying its exact HP.
const expectedLead = (tafter ?? tbefore).find((r) => !r.fainted) ?? tbefore[0];
const expHp = Number(/(\d+)\/(\d+)/.exec(expectedLead.tiny)?.[1]);
const pmark = psock.mark();
await ppage.click('#btn-gauntlet-next');
const b2 = await psock.take('battle', pmark);
const lead2 = leadOfFrame(b2);
record('G. battle 2 leads with the chosen creature carrying its exact HP',
  lead2.species === expectedLead.species && lead2.hp === expHp,
  `lead=${lead2.species} ${lead2.hp}/${lead2.maxHp} (expected ${expectedLead.species} ${expectedLead.tiny})`);
await shot(ppage, '05-battle2-lead-carried-hp');
// End battle 2 (forfeit): the raw-socket checks below need a run that is NOT in a battle.
await ppage.click('#btn-forfeit');
await ppage.waitForSelector('.modal .danger', { timeout: 5000 });
await ppage.click('.modal .danger');
await ppage.waitForSelector('#btn-battle-continue'); // the outcome overlay (feat/gauntlet-continue)
await ppage.click('#btn-battle-continue');
await ppage.waitForSelector('#gauntlet-over');
await pctx.close();
await browser.close();

// ---- 6. hand-crafted messages over a raw socket: an invalid permutation is rejected while
// a fresh run is between battles, and a valid one is applied and echoed.
{
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
  await new Promise((r) => ws.on('open', r));
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  ws.send(JSON.stringify({ t: 'auth', token }));
  await new Promise((r) => setTimeout(r, 700));
  ws.send(JSON.stringify({ t: 'challengeStart', challengeId: 'kanto-elite-four', difficulty: 'easy', teamId }));
  await new Promise((r) => setTimeout(r, 700));
  const initial = [...inbox].reverse().find((m) => m.t === 'challengeState');
  const species0 = initial?.gauntlet.team.map((x) => x.species) ?? [];
  for (const bad of [[0, 0, 2, 3, 4, 5], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 6]]) {
    ws.send(JSON.stringify({ t: 'challengeReorder', order: bad }));
    await new Promise((r) => setTimeout(r, 400));
    const err = [...inbox].reverse().find((m) => m.t === 'error');
    record('H. invalid permutation rejected by the server',
      !!err && /not a valid team order/i.test(err.message),
      `${JSON.stringify(bad)} -> ${err?.message ?? `inbox: ${inbox.map((m) => m.t).join(',')}`}`);
    inbox.length = 0;
  }
  ws.send(JSON.stringify({ t: 'challengeReorder', order: [1, 0, 2, 3, 4, 5] }));
  await new Promise((r) => setTimeout(r, 700));
  const echoed = [...inbox].reverse().find((m) => m.t === 'challengeState');
  const now = echoed?.gauntlet.team.map((x) => x.species) ?? [];
  record('I. a valid reorder over the raw socket is applied and echoed',
    !!echoed && now[0] === species0[1] && now[1] === species0[0],
    `${species0.join(',')} -> ${now.join(',')}`);
  ws.close();
}

if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
if (bad.length || errors.length) process.exit(1);
