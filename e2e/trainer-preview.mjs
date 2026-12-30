// End-to-end proof for the trainer-preview reversal (surprise before the fight).
// Proves: the lobby challenge cards show a round trainer portrait + name + title per opponent and
// ZERO opponent-team creature sprites (img[src*="/creatures/"] == 0, img[src*="/trainers/"] == 15),
// the phone (412px) layout has no horizontal overflow with ≥64px portraits and ≥44px rows, and the
// gauntlet run screen reveals a beaten trainer's team sprites while upcoming ones stay hidden.
// Screenshots land in e2e/shots-trainer-preview/.
// Usage: node e2e/trainer-preview.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-trainer-preview';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e trainer-preview]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));

const TEAM = {
  name: 'Surprise Breakers',
  members: [
    { species: 'snorlax', moves: ['body-slam', 'earthquake', 'crunch', 'rest'], item: 'leftovers', ability: 'thick-fat', nature: 'adamant' },
    { species: 'mewtwo', moves: ['psychic', 'ice-beam', 'thunderbolt', 'flamethrower'], item: 'twisted-spoon', ability: 'pressure', nature: 'timid' },
    { species: 'dragonite', moves: ['outrage', 'wing-attack', 'earthquake', 'fire-punch'], item: 'lum-berry', ability: 'multiscale', nature: 'adamant' },
    { species: 'rhydon', moves: ['earthquake', 'rock-slide', 'megahorn', 'swords-dance'], item: 'hard-stone', ability: 'reckless', nature: 'adamant' },
    { species: 'alakazam', moves: ['psychic', 'recover', 'calm-mind', 'energy-ball'], item: 'shell-bell', ability: 'synchronize', nature: 'timid' },
    { species: 'starmie', moves: ['surf', 'psychic', 'ice-beam', 'recover'], item: 'mystic-water', ability: 'natural-cure', nature: 'timid' },
  ],
};

const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
};

/** Register + hand-built team through the REST api, then land on the lobby. */
async function setupUser(page, name) {
  await page.addInitScript(() => { localStorage.setItem('arena.speed', '6'); localStorage.setItem('arena.gauntlet', 'easy'); });
  await page.goto(base);
  await page.fill('#login-user', name);
  await page.fill('#login-pass', 'password123');
  await page.click('#btn-register');
  await page.waitForSelector('text=Players online');
  await page.evaluate(async (team) => {
    const r = await fetch('/api/teams', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
      body: JSON.stringify(team),
    });
    if (!r.ok) throw new Error(`team create ${r.status}: ${await r.text()}`);
  }, TEAM);
  await page.reload();
  await page.waitForSelector('#team-select');
  log('registered', name);
}

const browser = await chromium.launch();

// --- desktop lobby: portraits, zero creature sprites
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageA = await ctxA.newPage();
watch(pageA);
await setupUser(pageA, `tprev_${stamp}_a`);

const cards = await pageA.$$eval('#gauntlet-cards .gcard', (cs) => cs.map((c) => ({
  title: c.querySelector('h3')?.textContent,
  opponents: [...c.querySelectorAll('.gladder li')].map((li) => ({
    name: li.querySelector('.gwho b')?.textContent,
    title: li.querySelector('.gwho .muted')?.textContent,
    portrait: li.querySelector('.tface')?.getAttribute('src') ?? null,
    portraitAlt: li.querySelector('.tface')?.getAttribute('alt') ?? null,
    teamSprites: li.querySelectorAll('.gmon .gspr').length,
  })),
})));
log('cards:', JSON.stringify(cards, null, 1));
if (cards.length !== 3) throw new Error(`expected 3 challenge cards, got ${cards.length}`);
for (const c of cards) {
  if (c.opponents.length !== 5) throw new Error(`card "${c.title}": expected 5 opponents, got ${c.opponents.length}`);
  for (const o of c.opponents) {
    if (!o.name || !o.title) throw new Error(`card "${c.title}": a ladder row has no name/title`);
    if (!o.portrait || !o.portrait.includes('/trainers/')) throw new Error(`card "${c.title}" vs ${o.name}: no trainer portrait src (${o.portrait})`);
    if (o.portraitAlt !== o.name) throw new Error(`card "${c.title}" vs ${o.name}: portrait alt "${o.portraitAlt}" != name`);
    if (o.teamSprites !== 0) throw new Error(`card "${c.title}" vs ${o.name}: ${o.teamSprites} team sprites leaked on the lobby card`);
  }
}
const counts = await pageA.$eval('#gauntlet-cards', (band) => ({
  creatures: band.querySelectorAll('img[src*="/creatures/"]').length,
  trainers: band.querySelectorAll('img[src*="/trainers/"]').length,
}));
if (counts.creatures !== 0) throw new Error(`expected 0 creature sprites in the challenges band, got ${counts.creatures}`);
if (counts.trainers !== 15) throw new Error(`expected 15 trainer portraits in the challenges band, got ${counts.trainers}`);
log('challenges band counts:', JSON.stringify(counts));

// every portrait actually loads (HTTP 200, non-empty body)
const bad = await pageA.evaluate(async () => {
  const srcs = [...new Set([...document.querySelectorAll('#gauntlet-cards img[src*="/trainers/"]')].map((i) => i.src))];
  return (await Promise.all(srcs.map(async (s) => {
    const r = await fetch(s);
    return r.ok && (await r.arrayBuffer()).byteLength > 0 ? null : s;
  }))).filter(Boolean);
});
if (bad.length) throw new Error(`trainer portrait(s) failed to load: ${bad.join(', ')}`);
log('all trainer portraits load OK');

await shot(pageA, '01-lobby-desktop-trainer-portraits');

// --- phone (Pixel 7, 412px): no overflow, portraits >= 64px, rows >= 44px
const ctxP = await browser.newContext({ ...devices['Pixel 7'] });
const pageP = await ctxP.newPage();
watch(pageP);
await setupUser(pageP, `tprev_${stamp}_p`);
const phone = await pageP.evaluate(() => ({
  scrollWidth: document.scrollingElement.scrollWidth,
  innerWidth: window.innerWidth,
  cardOverflow: [...document.querySelectorAll('#gauntlet-cards .gcard')].some((c) => c.scrollWidth > c.clientWidth + 1),
  minPortrait: Math.min(...[...document.querySelectorAll('#gauntlet-cards .tface')].map((i) => i.getBoundingClientRect().width)),
  minRow: Math.min(...[...document.querySelectorAll('#gauntlet-cards .gladder li')].map((i) => i.getBoundingClientRect().height)),
}));
if (phone.scrollWidth > phone.innerWidth) throw new Error(`horizontal overflow at 412px: ${JSON.stringify(phone)}`);
if (phone.cardOverflow) throw new Error(`a challenge card overflows at 412px`);
if (phone.minPortrait < 64) throw new Error(`portrait smaller than 64px at 412px: ${phone.minPortrait}`);
if (phone.minRow < 44) throw new Error(`ladder row smaller than 44px touch target: ${phone.minRow}`);
log('phone layout OK:', JSON.stringify(phone));
await shot(pageP, '02-lobby-phone-trainer-portraits');

// --- gauntlet run screen: beaten trainer's team revealed, upcoming teams hidden
// battle auto-pilot: click the strongest-looking move, Mega when offered
async function battleLoop(page) {
  for (let i = 0; i < 3000; i++) {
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

let midrun = false;
for (let attempt = 1; attempt <= 8 && !midrun; attempt++) {
  await pageP.goto(base);
  await pageP.waitForSelector('#team-select');
  await pageP.locator('#gauntlet-cards').scrollIntoViewIfNeeded();
  await pageP.click('#gstart-kanto-elite-four');
  await pageP.waitForSelector('#btn-gauntlet-next');
  await pageP.click('#btn-gauntlet-next');
  await pageP.waitForSelector('#battle-canvas canvas');
  const result = await battleLoop(pageP);
  log(`attempt ${attempt} battle 1: ${result}`);
  if (result === 'gauntlet') midrun = true; // back on the run screen between battles 1 and 2
}
if (!midrun) throw new Error('no attempt won battle 1 within 8 tries');

await pageP.waitForSelector('#gauntlet-team');
const runRows = await pageP.$$eval('.gladder.grun li', (lis) => lis.map((li) => ({
  state: li.className.includes('done') ? 'done' : li.className.includes('current') ? 'current' : 'next',
  name: li.querySelector('.gwho b')?.textContent,
  portrait: !!li.querySelector('.tface'),
  revealed: li.querySelectorAll('.gmon .gspr').length,
})));
log('run ladder:', JSON.stringify(runRows));
if (runRows.length !== 5) throw new Error(`expected 5 run rows, got ${runRows.length}`);
const done = runRows.filter((r) => r.state === 'done');
const hidden = runRows.filter((r) => r.state !== 'done');
if (!done.length) throw new Error('no defeated opponent on the run screen');
if (!done.every((r) => r.portrait && r.revealed === 6)) throw new Error(`defeated rows must show a portrait + 6 revealed sprites: ${JSON.stringify(done)}`);
if (!hidden.every((r) => r.portrait && r.revealed === 0)) throw new Error(`upcoming rows must show a portrait and NO sprites: ${JSON.stringify(hidden)}`);
const runCounts = await pageP.$eval('.gladder.grun', (l) => ({
  creatures: l.querySelectorAll('img[src*="/creatures/"]').length,
  trainers: l.querySelectorAll('img[src*="/trainers/"]').length,
}));
if (runCounts.creatures !== done.length * 6) throw new Error(`run ladder creature sprites ${runCounts.creatures} != revealed ${done.length}x6`);
if (runCounts.trainers !== 5) throw new Error(`run ladder should show 5 trainer portraits, got ${runCounts.trainers}`);
log('run ladder counts:', JSON.stringify(runCounts));
await shot(pageP, '03-gauntlet-midrun-defeat-reveal');

log('done');
if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); process.exitCode = 1; }
await browser.close();
