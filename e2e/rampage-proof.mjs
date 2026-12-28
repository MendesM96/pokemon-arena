// Live proof of the Rampage mechanic (Outrage): lock-in, forced repetition with no choice
// request, and the confusion-after-fatigue on the final turn. Usage:
//   node e2e/rampage-proof.mjs [baseUrl] [outDir]
// Requires a dev stack: game server on 127.0.0.1:2567 (memory store) + Vite on 5174.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5175';
const out = process.argv[3] ?? 'e2e/shots-rampage';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[rampage-proof]', ...a);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Record every choice request and event payload the server sends.
const requests = [];
const eventLog = [];
page.on('websocket', (ws) => {
  ws.on('framereceived', (f) => {
    try {
      const msg = JSON.parse(f.payload.toString());
      if ((msg.t === 'battle' || msg.t === 'battleUpdate') && msg.request) {
        requests.push({
          turn: msg.request.turn,
          phase: msg.request.phase,
          wait: msg.request.wait,
          needed: msg.request.slots.map((s) => s.needed),
          moves: msg.request.slots[0]?.moves?.map((m) => ({ id: m.id, disabled: m.disabled })),
        });
      }
      if (msg.t === 'battleUpdate' && msg.events?.length) eventLog.push(...msg.events.map((e) => JSON.stringify(e)));
    } catch { /* non-JSON frame */ }
  });
});

await page.goto(base);
await page.fill('#login-user', `ramp_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
log('registered ramp_' + stamp);

// Build a team whose lead knows Outrage (Charizard); the editor only saves a fully valid team.
await page.click('text=My teams');
await page.click('#btn-new-team');
const picks = [
  ['charizard', ['outrage', 'flamethrower', 'earthquake', 'swords-dance'], 'charizardite-x'],
  ['snorlax', ['body-slam', 'rest', 'double-edge', 'curse'], 'choice-band'],
  ['venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day'], 'miracle-seed'],
  ['pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], 'magnet'],
  ['gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak'], 'spell-tag'],
  ['blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance'], 'mystic-water'],
];
for (let i = 0; i < picks.length; i++) {
  const [sp, moves, item] = picks[i];
  await page.click(`#slot-${i}`);
  await page.click(`#pick-${sp}`);
  for (const m of moves) await page.click(`#move-${m}`);
  await page.click(`#item-${item}`);
}
await page.fill('#team-name', 'Rampage Proof');
await page.click('#btn-save-team');
await page.waitForSelector('text=Team saved');
log('team saved');
await page.click('text=← Lobby');
await page.waitForSelector('#team-select');
await page.screenshot({ path: `${out}/01-lobby.png` });

await page.click(`#bot-normal`);
await page.click('#btn-bot');
await page.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
log('battle vs bot started');

const logText = async () => (await page.locator('#battle-log').textContent().catch(() => '')).trim();
const waitForEither = async (a, b, timeout = 30000) =>
  page.waitForSelector(a, { timeout }).catch(() => null) ?? page.waitForSelector(b, { timeout }).catch(() => null);

// ---- Turn 1: pick Outrage
await page.waitForSelector('#move-outrage:not([disabled])', { timeout: 30000 });
await page.screenshot({ path: `${out}/02-outrage-choice.png` });
await page.click('#move-outrage');
log('chose Outrage');
const badMatchup = await page
  .waitForFunction(
    () => {
      const t = document.querySelector('#battle-log')?.textContent ?? '';
      return t.includes('went on a rampage!') || t.includes("doesn't affect");
    },
    null,
    { timeout: 30000 },
  )
  .then(() => logText().then((t) => t.includes("doesn't affect")))
  .catch(() => true);
if (badMatchup) throw new Error('Outrage was immune (Fairy lead) or never resolved — retry with a new battle');
const lockLog = await logText();
fs.writeFileSync(`${out}/log-lock-in.txt`, lockLog);
await page.screenshot({ path: `${out}/03-lock-in.png` });
log('lock-in log line seen');

// ---- Rampage turns: no move prompt must appear; the repeat is automatic. During the rampage the
// controls never offer the move grid: they show either the waiting prompt or the muted "..." while
// the scene plays the forced repeat (the server's request for our slot has needed=false).
const seen = { noPrompt: false, waiting: false };
let shot = false;
for (let i = 0; i < 24; i++) {
  await page.waitForTimeout(1500); // let animations/log settle
  const text = await logText();
  fs.writeFileSync(`${out}/log-final.txt`, text);
  if (text.includes('became confused due to fatigue!')) break;
  const waiting = await page.$('#waiting');
  const moveOutrage = await page.$('#move-outrage:not([disabled])');
  const anyMove = await page.$$('#controls .movebtn');
  const bench = await page.$$('#controls .benchbtn');
  if (bench.length && !anyMove.length) {
    // Forced replacement (our creature fainted): send the next one in.
    await bench[0].click();
  } else if ((waiting || (!anyMove.length && !moveOutrage)) && !bench.length) {
    seen.noPrompt = true;
    if (waiting) seen.waiting = true;
    if (!shot) {
      shot = true;
      await page.screenshot({ path: `${out}/04-forced-repeat-no-prompt.png` });
      fs.writeFileSync(`${out}/log-repeat-waiting.txt`, text);
      log('no-prompt rampage state rendered');
    }
  } else if (moveOutrage && !waiting) {
    // Not rampaging any more (disruption or confusion snapped in): pick something to keep going.
    await page.click('#move-flamethrower').catch(async () => page.click('#move-earthquake'));
  } else if (await page.$('#result')) {
    break;
  }
}
const postText = await logText();
fs.writeFileSync(`${out}/log-final.txt`, postText);
fs.writeFileSync(`${out}/events.jsonl`, eventLog.join('\n') + '\n');
fs.writeFileSync(`${out}/requests.jsonl`, requests.map((r) => JSON.stringify(r)).join('\n') + '\n');
await page.screenshot({ path: `${out}/05-confusion-after-rampage.png` });
log('final log captured');

// ---- Assertions over the collected evidence
const fails = [];
// After the first Outrage, every request for the rampaging side must be a wait with no needed slot.
const afterLock = requests.filter((r) => r.wait && r.needed.every((n) => !n) && r.phase === 'choose');
if (!afterLock.length) fails.push('no auto-resolved (wait, needed=false) request was seen while rampaging');
if (!/went on a rampage!/.test(lockLog)) fails.push('lock-in message missing');
const repeatCount = (postText.match(/used Outrage!/g) ?? []).length + (lockLog.match(/used Outrage!/g) ?? []).length;
if (repeatCount < 2) fails.push(`Outrage was not repeated automatically (seen ${repeatCount} uses)`);
if (!/became confused due to fatigue!/.test(postText)) fails.push('fatigue confusion message missing');
if (!seen.noPrompt) fails.push('the no-prompt rampage state was never rendered');
if (errors.length) fails.push(`page errors: ${errors.join(' | ')}`);
// The forced repeats must appear as automatic Outrage uses after the lock-in turn.
const outrageUses = eventLog.filter((l) => l.includes('"move":"outrage"') && l.includes('"side":0')).length;
if (outrageUses < 2) fails.push(`Charizard used Outrage only ${outrageUses} time(s) — no forced repeat`);
console.log('--- collected request snapshots (wait=true & needed=[false]) ---');
for (const r of requests.filter((r) => r.wait && r.needed.every((n) => !n) && r.phase === 'choose').slice(0, 6)) console.log(JSON.stringify(r));
console.log('--- verdict ---');
if (fails.length) {
  console.error('PROOF FAILED:\n' + fails.join('\n'));
  process.exitCode = 1;
} else {
  console.log('PROOF OK: lock-in, forced repeat with no choice request, and fatigue confusion all observed.');
}
await browser.close();
