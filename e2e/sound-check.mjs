// Audio proof driver: plays a bot battle on the dev stack (vite 5174 + server 2567, memory store)
// with the audio module's debug instrumentation on, then asserts the battle triggered the
// full sound catalog, measures peak concurrent WebAudio nodes and peak RMS (clipping check).
//
// Usage: node e2e/sound-check.mjs [baseUrl=http://127.0.0.1:5174]
//
// The team is crafted so every assertion is deterministic:
//   - Tyranitar holds Tyranitarite (I arm Mega on the first pick → `mega` sting)
//     and has Sand Stream (sets a sandstorm on entry → ambience on/off)
//   - wide type coverage (fire/water/grass/electric/ice/ground/psychic/dark/ghost/fairy/steel...)
//     so a super-effective hit is overwhelmingly likely across a full battle
//   - a full 6v6 always ends by KO → faint + win/lose guaranteed.
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const level = process.argv[3] === 'hard' || process.argv[3] === 'normal' ? process.argv[3] : 'normal';

// Sound-check team (moves verified against the dex learnsets; items exist).
const TEAM = {
  name: 'Sound Check',
  members: [
    { species: 'tyranitar', moves: ['rock-slide', 'crunch', 'earthquake', 'ice-beam'], item: 'tyranitarite' },
    { species: 'charizard', moves: ['flamethrower', 'air-slash', 'dragon-pulse', 'steel-wing'], item: 'charizardite-y' },
    { species: 'blastoise', moves: ['surf', 'ice-beam', 'dark-pulse', 'toxic'], item: 'blastoisinite' },
    { species: 'alakazam', moves: ['psychic', 'shadow-ball', 'dazzling-gleam', 'energy-ball'], item: 'twisted-spoon' },
    { species: 'electivire', moves: ['thunderbolt', 'ice-punch', 'earthquake', 'flamethrower'], item: 'magnet' },
    { species: 'gengar', moves: ['shadow-ball', 'sludge-bomb', 'dazzling-gleam', 'thunderbolt'], item: 'black-belt' },
  ],
};

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
const consoleErrors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await p.addInitScript(() => {
  localStorage.setItem('arena.speed', '6');
  localStorage.setItem('arena.audioDebug', '1');
});
await p.goto(base);

// Register, then save the crafted team through the API (the UI editor is out of scope here).
const user = `snd_${Date.now().toString(36).slice(-6)}`;
await p.fill('#login-user', user);
await p.fill('#login-pass', 'password123');
await p.click('#btn-register');
await p.waitForSelector('text=My teams');
const made = await p.evaluate(async (team) => {
  const token = localStorage.getItem('arena.token');
  const res = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(team),
  });
  return { status: res.status, body: await res.text() };
}, TEAM);
if (made.status !== 201) throw new Error(`team save failed: ${made.status} ${made.body}`);
await p.reload();
await p.waitForSelector('#btn-bot');
// Walk through the teams screen so menu sounds (nav glide, button ticks) are exercised too.
await p.click('text=My teams');
await p.waitForSelector('#btn-new-team');
// Dip into the editor: pick a creature for slot 1, then discard — pick ticks + confirm dialog.
await p.click('#btn-new-team');
await p.waitForSelector('#species-grid .pick:not([disabled])');
await p.click('#species-grid .pick:not([disabled])');
await p.waitForSelector('.idcard');
await p.click('text=← Teams');
await p.click('.modal .danger'); // "Discard" in the confirm box (text= matches the message first)
await p.waitForSelector('#btn-new-team');
await p.click('text=← Lobby');
await p.waitForSelector('#btn-bot');

// Start a singles bot battle.
await p.click('#fmt-singles');
await p.click(`#bot-${level}`);
await p.click('#btn-bot');
await p.waitForSelector('#battle-canvas canvas');
console.log(`[sound-check] battle started (${level} bot)`);

// Play the battle. Mega is armed at the first opportunity (Tyranitar leads).
let megaDone = false;
const rnd = (n) => Math.floor(Math.random() * n);
const start = Date.now();
while (!(await p.$('#result'))) {
  if (Date.now() - start > 10 * 60_000) throw new Error('battle too slow');
  const t = await p.$$('#controls .targetbtn:not([disabled])');
  const b = await p.$$('#controls .benchbtn');
  const m = await p.$$('#controls .movebtn:not([disabled])');
  if (!megaDone) {
    const mega = await p.$('#btn-mega:not([disabled])');
    if (mega) {
      await mega.click().catch(() => {});
      megaDone = true;
      console.log('[sound-check] mega armed');
    }
  }
  if (t.length) await t[rnd(t.length)].click().catch(() => {});
  else if (b.length && !m.length) await b[rnd(b.length)].click().catch(() => {});
  else if (m.length) await m[rnd(m.length)].click().catch(() => {});
  await p.waitForTimeout(200);
}
console.log('[sound-check] battle over:', (await p.textContent('#result')).trim());
await p.waitForTimeout(1200); // let the ending jingle/ambience fades land
const back = await p.$('#btn-back-lobby');
if (back) { await back.click(); await p.waitForTimeout(1200); } // exercise the leave path (music stops)

// Mute toggle sanity: the ☰ menu's Sound entry must mute and unmute everything.
await p.click('#topmenu');
await p.click('#mute');
await p.waitForTimeout(400);
const mutedOn = await p.evaluate(() => document.getElementById('mute-icon').textContent === '🔇');
await p.click('#topmenu');
await p.click('#mute');
await p.waitForTimeout(400);
const mutedOff = await p.evaluate(() => document.getElementById('mute-icon').textContent === '🔊');

const audio = await p.evaluate(() => ({
  events: window.__arenaAudio ? [...window.__arenaAudio.events] : [],
  maxNodes: window.__arenaAudio ? window.__arenaAudio.max() : -1,
  rmsPeak: window.__arenaAudio ? window.__arenaAudio.rmsPeak() : -1,
  maxContext: window.__arenaAudio ? window.__arenaAudio.maxContext() : [],
}));
await browser.close();

// ---------------------------------------------------------------- assertions
const has = (prefix) => audio.events.some((e) => e === prefix || e.startsWith(`${prefix}:`));
const count = (prefix) => audio.events.filter((e) => e === prefix || e.startsWith(`${prefix}:`)).length;
const hits = audio.events.filter((e) => e.startsWith('moveHit:'));
const supers = hits.filter((e) => e.includes(':super'));
const resists = hits.filter((e) => e.includes(':resist'));
const flavors = [...new Set(hits.map((e) => e.split(':')[1].split('/')[0]))];
const ambienceOn = audio.events.filter((e) => e.startsWith('ambience:') && e.endsWith(' on'));
const ambienceOff = audio.events.filter((e) => e.startsWith('ambience:') && e.endsWith(' off'));

const catalog = {};
for (const e of audio.events) {
  const key = e.split(':')[0].split('/')[0];
  catalog[key] = (catalog[key] ?? 0) + 1;
}

console.log('\n--- sound catalog (name → count) ---');
for (const [k, n] of Object.entries(catalog).sort()) console.log(`${k}: ${n}`);
console.log(`turns played: ~${catalog.turnTick ?? 0}`);
console.log('move flavors heard:', flavors.join(', '));
console.log('ambience layers on:', ambienceOn.join(' | '));
console.log('ambience layers off:', ambienceOff.join(' | '));
console.log('super-effective hits:', supers.length ? supers.join(' | ') : '(none)');
console.log('resisted hits:', resists.length ? resists.join(' | ') : '(none)');
console.log(`max concurrent audio nodes: ${audio.maxNodes}`);
console.log('events around the peak:', audio.maxContext.join(' | '));
console.log(`peak RMS at limiter output: ${audio.rmsPeak.toFixed(4)} (must be < 1 → no clipping)`);

const checks = [
  ['battle-start sting', has('battleStart')],
  ['type-flavored hits (>= 8)', hits.length >= 8],
  ['a super-effective variant', supers.length >= 1],
  ['mega sting', has('mega')],
  ['weather ambience start', ambienceOn.length >= 1],
  ['weather ambience stop', ambienceOff.length >= 1],
  ['faint', has('faint')],
  ['win or lose jingle', has('win') || has('lose')],
  ['music bed on + off', has('music:on') && has('music:off')],
  ['mute toggle mutes everything', mutedOn && mutedOff && has('mute:on') && has('mute:off')],
  ['menu sounds (nav glides between screens)', count('nav') >= 3],
  ['menu clicks in lobby/teams UI', count('click') >= 8],
  ['no clipping (peak RMS < 1)', audio.rmsPeak < 1],
  ['node budget (< 30 alive at peak)', audio.maxNodes >= 0 && audio.maxNodes < 30],
  ['no page errors', errors.length === 0],
  ['no console errors', consoleErrors.length === 0],
];
let failed = 0;
console.log('\n--- assertions ---');
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
if (!has('lowHp:on')) console.log('NOTE  low-HP heartbeat never triggered this battle (state-driven; not guaranteed in a random bot match)');
if (failed) { console.log(`\n${failed} assertion(s) FAILED`); process.exitCode = 1; }
else console.log('\nALL AUDIO ASSERTIONS PASSED');
if (errors.length) console.log('Page errors:', errors);
if (consoleErrors.length) console.log('Console errors:', consoleErrors);
