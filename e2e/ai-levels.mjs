// End-to-end proof of the AI challenge levels with a REAL LLM: the hand-built team of play.mjs
// plays a Rival battle (desktop, mouse) and then a Rookie battle (phone, touch). The server log
// prints [ai] (team + matchup) and [llm] (decision + latency) lines.
// Usage: node e2e/ai-levels.mjs <baseUrl> [outDir] [turns]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-ai-levels';
const turns = Number(process.argv[4] ?? 4);
fs.mkdirSync(out, { recursive: true });
const log = (...a) => console.log('[levels e2e]', ...a);
const name = `lv_${Date.now().toString(36).slice(-6)}`;

const picks = [
  ['charizard', ['flamethrower', 'fire-blast', 'earthquake', 'swords-dance'], 'charizardite-x'],
  ['blastoise', ['hydro-pump', 'surf', 'ice-beam', 'rain-dance'], 'mystic-water'],
  ['venusaur', ['solar-beam', 'razor-leaf', 'sleep-powder', 'sunny-day'], 'miracle-seed'],
  ['pikachu', ['thunderbolt', 'thunder-wave', 'quick-attack', 'agility'], 'magnet'],
  ['gengar', ['psychic', 'hypnosis', 'dream-eater', 'shadow-sneak'], 'spell-tag'],
  ['snorlax', ['body-slam', 'hyper-beam', 'rest', 'double-edge'], 'choice-band'],
];

const browser = await chromium.launch();
const errors = [];
async function open(options) {
  const p = await (await browser.newContext(options)).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
  await p.goto(base);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  return p;
}

/** Plays `turns` decisions, then forfeits. */
async function playSome(p, level, tap) {
  const click = (el) => (tap ? el.tap() : el.click()).catch(() => {});
  await p.waitForSelector('#battle-canvas canvas');
  log(level, 'opponent:', (await p.textContent('h2')).trim());
  let done = 0;
  let waiting = false;
  let since = Date.now();
  const latencies = [];
  let thinkingShot = false;
  while (done < turns && !(await p.$('#result'))) {
    if (Date.now() - since > 60_000) throw new Error('stuck');
    const w = await p.$('#waiting');
    if (w) {
      const text = await w.textContent().catch(() => '');
      if (text.includes('thinking') && !thinkingShot) {
        thinkingShot = true;
        await p.screenshot({ path: `${out}/${level}-thinking.png` });
      }
      waiting = true;
    } else {
      const targets = await p.$$('#controls .targetbtn:not([disabled])');
      const moves = await p.$$('#controls .movebtn:not([disabled])');
      const bench = await p.$$('#controls .benchbtn');
      const pick = targets[0] ?? moves[0] ?? bench[0];
      if (pick) {
        if (waiting) {
          latencies.push(Date.now() - since);
          waiting = false;
          done++;
          if (done === 2) await p.screenshot({ path: `${out}/${level}-battle.png` });
        }
        await click(pick);
        since = Date.now();
      }
    }
    await p.waitForTimeout(200);
  }
  log(level, `played ${done} decisions; choice-to-next-prompt ms (includes animation):`, latencies.join(', '));
  if (!(await p.$('#result'))) {
    await click(await p.$('#btn-forfeit'));
    const confirm = p.locator('button', { hasText: /^Forfeit$/ }).last();
    await (tap ? confirm.tap() : confirm.click());
    await p.waitForSelector('#result');
  }
}

// ---- desktop (mouse): register, build the team, Rival battle
const d = await open({ viewport: { width: 1280, height: 860 } });
await d.click('#btn-register');
await d.waitForSelector('text=Players online');
await d.click('text=My teams');
await d.click('#btn-new-team');
for (let i = 0; i < picks.length; i++) {
  const [sp, moves, item] = picks[i];
  await d.click(`#slot-${i}`);
  await d.click(`#pick-${sp}`);
  for (const m of moves) await d.click(`#move-${m}`);
  await d.click(`#item-${item}`);
}
await d.fill('#team-name', 'Hand Built');
await d.click('#btn-save-team');
await d.waitForSelector('text=Team saved');
await d.click('text=← Lobby');
await d.click('#ailevel-rival');
await d.locator('.ai-box').screenshot({ path: `${out}/selector-desktop.png` });
await d.reload();
await d.waitForSelector('#ailevel-rival.on');
log('level persisted across reload');
await d.click('#btn-ai');
await playSome(d, 'rival', false);
await d.context().close();

// ---- phone (touch): same account and team, Rookie battle
const m = await open({ ...devices['Pixel 7'] });
await m.tap('#btn-login');
await m.waitForSelector('text=Players online');
await m.tap('#ailevel-trainer');
await m.tap('#ailevel-rookie');
await m.locator('.ai-box').screenshot({ path: `${out}/selector-phone.png` });
await m.screenshot({ path: `${out}/lobby-phone.png`, fullPage: true });
await m.tap('#btn-ai');
await playSome(m, 'rookie', true);

if (errors.length) { console.log('Browser errors:', errors); process.exitCode = 1; }
await browser.close();
log('done');
