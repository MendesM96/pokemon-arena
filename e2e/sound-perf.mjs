// Performance probe: stall-heavy bot battles (tanky creatures with recovery) with the audio
// debug instrumentation on, chaining battles in one page until 40+ turns are covered, to sample
// the peak number of concurrently ALIVE oscillator/buffer-source nodes and peak RMS.
// The node max accumulates across battles (module state), so the final number covers everything.
// Usage: node e2e/sound-perf.mjs [baseUrl=http://127.0.0.1:5174]
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';

const TEAM = {
  name: 'Sound Perf (stall)',
  members: [
    { species: 'blissey', moves: ['soft-boiled', 'seismic-toss', 'protect', 'toxic'], item: 'leftovers' },
    { species: 'snorlax', moves: ['body-slam', 'rest', 'amnesia', 'stockpile'], item: 'black-belt' },
    { species: 'slowbro', moves: ['slack-off', 'scald', 'psyshock', 'toxic'], item: 'mystic-water' },
    { species: 'skarmory', moves: ['roost', 'brave-bird', 'iron-defense', 'toxic'], item: 'rocky-helmet' },
    { species: 'toxapex', moves: ['recover', 'scald', 'toxic', 'protect'], item: 'silk-scarf' },
    { species: 'umbreon', moves: ['moonlight', 'body-slam', 'toxic', 'protect'], item: 'charcoal' },
  ],
};

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => {
  localStorage.setItem('arena.speed', '6');
  localStorage.setItem('arena.audioDebug', '1');
});
await p.goto(base);

const user = `perf_${Date.now().toString(36).slice(-6)}`;
await p.fill('#login-user', user);
await p.fill('#login-pass', 'password123');
await p.click('#btn-register');
await p.waitForSelector('text=My teams');
const made = await p.evaluate(async (team) => {
  const res = await fetch('/api/teams', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('arena.token')}` },
    body: JSON.stringify(team),
  });
  return res.status;
}, TEAM);
if (made !== 201) throw new Error(`team save failed: ${made}`);
await p.reload();
await p.waitForSelector('#btn-bot');

const rnd = (n) => Math.floor(Math.random() * n);
const battleStart = Date.now();

async function playBattle(label) {
  await p.click('#fmt-singles');
  await p.click('#bot-normal');
  await p.click('#btn-bot');
  await p.waitForSelector('#battle-canvas canvas');
  console.log(`[sound-perf] battle ${label} started`);
  const samples = [];
  const t0 = Date.now();
  while (!(await p.$('#result'))) {
    if (Date.now() - t0 > 12 * 60_000) throw new Error('battle too slow');
    const t = await p.$$('#controls .targetbtn:not([disabled])');
    const b = await p.$$('#controls .benchbtn');
    const m = await p.$$('#controls .movebtn:not([disabled])');
    if (t.length) await t[rnd(t.length)].click().catch(() => {});
    else if (b.length && !m.length) await b[rnd(b.length)].click().catch(() => {});
    else if (m.length) {
      // Prefer the first button half the time (our moves list recovery first) to drag the battle out.
      const idx = Math.random() < 0.5 ? 0 : rnd(m.length);
      await m[idx].click().catch(() => {});
    }
    const s = await p.evaluate(() => (window.__arenaAudio ? window.__arenaAudio.live() : -1));
    if (s >= 0) samples.push(s);
    await p.waitForTimeout(250);
  }
  console.log(`[sound-perf] battle ${label} over:`, (await p.textContent('#result')).trim());
  return samples.length;
}

let sampled = 0;
for (const label of ['1', '2', '3']) {
  sampled += await playBattle(label);
  const turns = await p.evaluate(() => window.__arenaAudio.events.filter((e) => e === 'turnTick').length);
  if (turns >= 40) break;
  const back = await p.$('#btn-back-lobby');
  if (back) { await back.click(); await p.waitForTimeout(800); }
}

const audio = await p.evaluate(() => ({
  maxNodes: window.__arenaAudio.max(),
  rmsPeak: window.__arenaAudio.rmsPeak(),
  turns: window.__arenaAudio.events.filter((e) => e === 'turnTick').length,
  maxContext: window.__arenaAudio.maxContext(),
}));
await browser.close();
console.log(`[sound-perf] turns covered: ~${audio.turns}`);
console.log(`[sound-perf] periodic live-node samples: ${sampled} (running max = ${audio.maxNodes} alive at any instant)`);
console.log(`[sound-perf] peak RMS at limiter output: ${audio.rmsPeak.toFixed(4)}`);
console.log('[sound-perf] events around the peak:', audio.maxContext.join(' | '));
if (audio.maxNodes < 30) console.log('PASS node budget < 30 across the whole run');
else { console.log('FAIL node budget'); process.exitCode = 1; }
if (errors.length) { console.log('Page errors:', errors); process.exitCode = 1; }
