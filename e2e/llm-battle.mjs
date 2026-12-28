// End-to-end: one browser window registers, makes a random team and plays an "AI challenge"
// battle whose opponent brain is a real LLM (GLM via the opencode gateway, or Qwen via local
// Ollama). Screenshots go to e2e/shots-llm/. The server prints one [llm] debug line per
// decision (brain, ms, choice, fallback) — run it and capture the server log.
// Usage: node e2e/llm-battle.mjs <baseUrl> [glm|qwen] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const brain = process.argv[3] === 'qwen' ? 'qwen' : 'glm';
const out = process.argv[4] ?? 'e2e/shots-llm';
fs.mkdirSync(out, { recursive: true });
const log = (...a) => console.log(`[llm e2e ${brain}]`, ...a);

const browser = await chromium.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));

await p.goto(base);
await p.fill('#login-user', `ai_${brain}_${Date.now().toString(36).slice(-6)}`);
await p.fill('#login-pass', 'password123');
await p.click('#btn-register');
await p.waitForSelector('text=Players online');
await p.click('text=My teams');
await p.click('#btn-random-team');
await p.waitForSelector('text=Random team saved');
await p.click('text=← Lobby');

// Pick the brain in the "AI challenge" section of the lobby.
await p.click(`#brain-${brain}`);
await p.click('#btn-ai');
await p.waitForSelector('#battle-canvas canvas');
log('battle started; opponent name:', (await p.textContent('h2')).trim());

const oppName = await p.textContent('h2');
if (!oppName.includes('Arena AI ·')) throw new Error(`opponent name lacks the AI label: ${oppName}`);
await p.screenshot({ path: `${out}/${brain}-lobby.png`, fullPage: true });

// Play manually (mouse): click any enabled control each tick until the battle ends.
const rnd = (n) => Math.floor(Math.random() * n);
let sawThinking = false;
const waitingSeen = new Set();
const start = Date.now();
let shots = 0;
while (!(await p.$('#result'))) {
  if (Date.now() - start > 12 * 60_000) throw new Error('battle too slow');
  const w = await p.$('#waiting');
  const waitText = w ? await w.textContent() : null;
  if (waitText) waitingSeen.add(waitText.trim());
  if (waitText?.includes('thinking')) {
    if (!sawThinking) {
      sawThinking = true;
      await p.screenshot({ path: `${out}/${brain}-thinking.png` }).catch(() => {});
      log('saw the "Opponent is thinking…" cue');
    }
  }
  const t = await p.$$('#controls .targetbtn:not([disabled])');
  const b = await p.$$('#controls .benchbtn');
  const m = await p.$$('#controls .movebtn:not([disabled])');
  if (t.length) await t[rnd(t.length)].click().catch(() => {});
  else if (b.length && !m.length) await b[rnd(b.length)].click().catch(() => {});
  else if (m.length) await m[rnd(m.length)].click().catch(() => {});
  if (!shots && Date.now() - start > 8000) {
    shots = 1;
    await p.screenshot({ path: `${out}/${brain}-battle.png` });
  }
  await p.waitForTimeout(150);
}
const turns = await p.$$eval('#battle-log .turn', (x) => x.length).catch(() => '?');
log('result:', (await p.textContent('#result')).trim());
await p.screenshot({ path: `${out}/${brain}-result.png` });
if (errors.length) { console.log('Browser errors:', errors); process.exitCode = 1; }
await browser.close();
log('done', { sawThinking, turns, waitingTexts: [...waitingSeen] });
