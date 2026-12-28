// End-to-end proof for the redesigned lobby Challenges section + rival roster previews.
// Proves: the two renamed sections ('Battle invites' for incoming PvP, 'Elite challenges' for the
// gauntlet band), every challenge card shows its 5-opponent ladder with a 6-sprite roster row per
// opponent, the gauntlet run screen shows the same sprite ladder, and no horizontal overflow at
// Pixel 7 width. Screenshots land in e2e/shots-challenges/.
// Usage: node e2e/challenge-cards.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-challenges';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e challenges]', ...a);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true }).then(() => log('shot', name));

const TEAM = {
  name: 'Challenge Crew',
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
  await page.addInitScript(() => localStorage.setItem('arena.speed', '6'));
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

// --- desktop lobby (player A), with a live incoming challenge from player B
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageA = await ctxA.newPage();
watch(pageA);
const nameA = `chal_${stamp}_a`;
await setupUser(pageA, nameA);

const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage();
watch(pageB);
await setupUser(pageB, `chal_${stamp}_b`);
await pageB.click(`#challenge-${nameA}`);
await pageA.waitForSelector('text=Battle invites');
log('battle invites panel shown for player A');

// --- assert the redesigned section: 3 cards x 5 ladder rows x 6 roster sprites
const cards = await pageA.$$eval('#gauntlet-cards .gcard', (cs) => cs.map((c) => ({
  title: c.querySelector('h3')?.textContent,
  badge: c.querySelector('.gbadge')?.textContent,
  opponents: [...c.querySelectorAll('.gladder li')].map((li) => ({
    name: li.querySelector('b')?.textContent,
    sprites: li.querySelectorAll('.gmon .gspr').length,
    titled: [...li.querySelectorAll('.gmon .gspr')].every((s) => (s.title ?? '').length > 0),
  })),
})));
log('cards:', JSON.stringify(cards, null, 1));
if (cards.length !== 3) throw new Error(`expected 3 challenge cards, got ${cards.length}`);
for (const c of cards) {
  if (c.opponents.length !== 5) throw new Error(`card "${c.title}": expected 5 opponents, got ${c.opponents.length}`);
  for (const o of c.opponents) {
    if (o.sprites !== 6) throw new Error(`card "${c.title}" vs ${o.name}: expected 6 roster sprites, got ${o.sprites}`);
    if (!o.titled) throw new Error(`card "${c.title}" vs ${o.name}: a roster sprite has no species title`);
  }
}
const headings = await pageA.$$eval('#screen h2', (hs) => hs.map((h) => h.textContent));
if (!headings.includes('Elite challenges')) throw new Error(`no 'Elite challenges' heading in ${headings}`);
if (!headings.includes('Battle invites')) throw new Error(`no 'Battle invites' heading in ${headings}`);
log('headings:', headings.join(' | '));

await shot(pageA, '01-lobby-desktop-challenges');

// --- phone (Pixel 7, 412px): no horizontal overflow, cards stack
const ctxP = await browser.newContext({ ...devices['Pixel 7'] });
const pageP = await ctxP.newPage();
watch(pageP);
await setupUser(pageP, `chal_${stamp}_p`);
const overflow = await pageP.evaluate(() => ({
  scrollWidth: document.scrollingElement.scrollWidth,
  innerWidth: window.innerWidth,
  cardOverflow: [...document.querySelectorAll('#gauntlet-cards .gcard')].some((c) => c.scrollWidth > c.clientWidth + 1),
}));
if (overflow.scrollWidth > overflow.innerWidth) throw new Error(`horizontal overflow at 412px: ${JSON.stringify(overflow)}`);
if (overflow.cardOverflow) throw new Error(`a challenge card overflows at 412px: ${JSON.stringify(overflow)}`);
log('no horizontal overflow at 412px:', JSON.stringify(overflow));
await shot(pageP, '02-lobby-phone-challenges');

// --- gauntlet run screen: the ladder shows sprite rosters too
await pageP.click('#gdiff-kanto-elite-four-easy');
await pageP.click('#gstart-kanto-elite-four');
await pageP.waitForSelector('#btn-gauntlet-next');
const runLadder = await pageP.$$eval('.gladder.grun li', (lis) => lis.map((li) => ({
  name: li.querySelector('b')?.textContent,
  sprites: li.querySelectorAll('.gmon .gspr').length,
})));
log('run ladder:', JSON.stringify(runLadder));
if (runLadder.length !== 5 || runLadder.some((o) => o.sprites !== 6)) throw new Error(`run ladder wrong: ${JSON.stringify(runLadder)}`);
await shot(pageP, '03-gauntlet-run-sprite-ladder');

log('done');
if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); process.exitCode = 1; }
await browser.close();
