// End-to-end proof for the lobby Challenges band with regional navigation.
// Proves: the 'Battle invites' panel for incoming PvP, the 'Elite challenges' band with region
// tabs (default Kanto = 3 cards), every card showing its full ladder with a trainer portrait per
// opponent, region navigation across every band (one challenge set each; Galar/Paldea run
// 9-battle ladders, the Arena band holds the co-op doubles gauntlet), the gauntlet run screen
// for a non-5 ladder, and no horizontal overflow at Pixel 7 width. Screenshots land in
// e2e/shots-challenges/.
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

/** The visible challenge band state: region tabs, active region, its cards and ladders. */
const bandState = (page) => page.evaluate(() => ({
  tabs: [...document.querySelectorAll('#gauntlet-cards .cregions .region')].map((b) => ({ id: b.id, label: b.textContent, on: b.classList.contains('on') })),
  label: document.querySelector('#challenge-region-label')?.textContent,
  cards: [...document.querySelectorAll('#gauntlet-cards .gcard')].map((c) => ({
    title: c.querySelector('h3')?.textContent,
    badge: c.querySelector('.gbadge')?.textContent,
    medals: [...c.querySelectorAll('.cmedal')].map((m) => ({ diff: m.dataset.diff, lit: m.classList.contains('done') })),
    complete: c.classList.contains('complete'),
    opponents: [...c.querySelectorAll('.gladder li')].map((li) => ({
      name: li.querySelector('b')?.textContent,
      champ: li.classList.contains('champ'),
      portrait: !!li.querySelector('.gwho img.tface'),
    })),
  })),
}));

// Every band's card count and ladder lengths, read from the challenge data (the lobby renders
// one band per region id present in CHALLENGES, plus the Arena band of the co-op doubles
// gauntlet). Kanto keeps its dedicated block below (default region, badge checks).
const LADDERS = { kanto: { cards: 3, ladders: [5, 5, 5] }, johto: { cards: 2, ladders: [5, 8] }, hoenn: { cards: 2, ladders: [5, 9] },
  sinnoh: { cards: 2, ladders: [5, 8] }, unova: { cards: 1, ladders: [5] }, kalos: { cards: 1, ladders: [5] },
  alola: { cards: 1, ladders: [5] }, galar: { cards: 1, ladders: [9] }, paldea: { cards: 1, ladders: [9] },
  arena: { cards: 1, ladders: [3] } };
const REGION_NAMES = { kanto: 'Kanto', johto: 'Johto', hoenn: 'Hoenn', sinnoh: 'Sinnoh', unova: 'Unova', kalos: 'Kalos', alola: 'Alola', galar: 'Galar', paldea: 'Paldea', arena: 'Arena' };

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

// --- default region: Kanto, 3 cards x 5-opponent ladders with portraits and a champion last
let state = await bandState(pageA);
log('kanto band:', JSON.stringify(state, null, 1));
// One tab per band in the challenge data (Kanto … Paldea + the Arena band).
if (state.tabs.length !== Object.keys(LADDERS).length) throw new Error(`expected ${Object.keys(LADDERS).length} region tabs, got ${state.tabs.length}`);
if (!state.tabs[0].on || state.tabs[0].id !== 'cregion-kanto') throw new Error(`kango tab not default: ${state.tabs[0].id}`);
if (state.label !== `${REGION_NAMES.kanto} · ${LADDERS.kanto.cards} challenges`) throw new Error(`bad region label: ${state.label}`);
if (state.cards.length !== LADDERS.kanto.cards) throw new Error(`expected ${LADDERS.kanto.cards} kanto cards, got ${state.cards.length}`);
for (const c of state.cards) {
  if (c.badge !== '5 battles') throw new Error(`card "${c.title}": expected 5 battles, got ${c.badge}`);
  // feat/challenge-completions: every card carries three completion medals (E/M/H), unlit for a fresh user.
  if (JSON.stringify(c.medals) !== JSON.stringify([
    { diff: 'easy', lit: false }, { diff: 'medium', lit: false }, { diff: 'hard', lit: false },
  ])) throw new Error(`card "${c.title}": expected 3 unlit completion medals, got ${JSON.stringify(c.medals)}`);
  for (const [i, o] of c.opponents.entries()) {
    if (!o.portrait) throw new Error(`card "${c.title}" vs ${o.name}: no trainer portrait`);
    if ((i < 4) === o.champ) throw new Error(`card "${c.title}": champion flag wrong at slot ${i}`);
  }
}
const headings = await pageA.$$eval('#screen h2', (hs) => hs.map((h) => h.textContent));
if (!headings.includes('Elite challenges')) throw new Error(`no 'Elite challenges' heading in ${headings}`);
if (!headings.includes('Battle invites')) throw new Error(`no 'Battle invites' heading in ${headings}`);
log('headings:', headings.join(' | '));

await shot(pageA, '01-lobby-desktop-challenges-kanto');

// --- region navigation: each tab shows exactly its region's challenges (canon ladder lengths)
for (const [region, want] of Object.entries(LADDERS)) {
  if (region === 'kanto') continue; // already asserted as the default band above
  await pageA.click(`#cregion-${region}`);
  state = await bandState(pageA);
  if (state.cards.length !== want.cards) throw new Error(`${region}: expected ${want.cards} cards, got ${state.cards.length}`);
  const lengths = state.cards.map((c) => c.opponents.length);
  if (JSON.stringify(lengths) !== JSON.stringify(want.ladders)) throw new Error(`${region}: ladder lengths ${lengths} != ${want.ladders}`);
  for (const c of state.cards) {
    for (const o of c.opponents) if (!o.portrait) throw new Error(`${region}/${c.title}: ${o.name} has no trainer portrait`);
    const last = c.opponents[c.opponents.length - 1];
    if (!last.champ) throw new Error(`${region}/${c.title}: last ladder slot is not the champion`);
  }
  log(`${region}: ${state.cards.map((c) => `${c.title} (${c.opponents.length})`).join(', ')}`);
  await shot(pageA, `02-lobby-desktop-${region}`);
}

// --- phone (Pixel 7, 412px): region tabs + cards, no horizontal overflow
const ctxP = await browser.newContext({ ...devices['Pixel 7'] });
const pageP = await ctxP.newPage();
watch(pageP);
await setupUser(pageP, `chal_${stamp}_p`);
const overflow = await pageP.evaluate(() => ({
  scrollWidth: document.scrollingElement.scrollWidth,
  innerWidth: window.innerWidth,
  cardOverflow: [...document.querySelectorAll('#gauntlet-cards .gcard')].some((c) => c.scrollWidth > c.clientWidth + 1),
  tabTarget: document.querySelector('#cregion-paldea')?.getBoundingClientRect().height,
}));
if (overflow.scrollWidth > overflow.innerWidth) throw new Error(`horizontal overflow at 412px: ${JSON.stringify(overflow)}`);
if (overflow.cardOverflow) throw new Error(`a challenge card overflows at 412px: ${JSON.stringify(overflow)}`);
if (overflow.tabTarget < 44) throw new Error(`region tabs below 44px target: ${overflow.tabTarget}`);
log('no horizontal overflow at 412px; region tab height:', overflow.tabTarget);
// every region is reachable by touch on the phone, no horizontal page scroll introduced
for (const region of Object.keys(LADDERS)) {
  await pageP.click(`#cregion-${region}`);
  state = await bandState(pageP);
  if (state.cards.length !== LADDERS[region].cards) throw new Error(`phone ${region}: ${state.cards.length} cards`);
}
log('all regions reachable on the phone');
await pageP.click('#cregion-kanto');
await shot(pageP, '03-lobby-phone-challenges-kanto');
await pageP.click('#cregion-galar');
await shot(pageP, '04-lobby-phone-galar-circuit');

// --- gauntlet run screen: a non-5 ladder (Galar, 9 battles) renders in full
await pageP.click('#gdiff-galar-gym-circuit-easy');
await pageP.click('#gstart-galar-gym-circuit');
await pageP.waitForSelector('#btn-gauntlet-next');
const runLadder = await pageP.$$eval('.gladder.grun li', (lis) => lis.map((li) => ({
  name: li.querySelector('b')?.textContent,
  portrait: !!li.querySelector('.gwho img.tface'),
})));
log('run ladder:', JSON.stringify(runLadder));
if (runLadder.length !== 9 || runLadder.some((o) => !o.portrait)) throw new Error(`run ladder wrong: ${JSON.stringify(runLadder)}`);
await shot(pageP, '05-gauntlet-run-galar-9');

log('done');
if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(' ', e); process.exitCode = 1; }
await browser.close();
