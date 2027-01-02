// Doubles target prompt: opponents grouped on top, ally on the bottom. Two human players
// (A desktop mouse, B phone touch) play random doubles battles until the prompt has been
// seen with two foes + ally, one foe + ally AND two foes alone; every prompt is checked for group order.
// Usage: node e2e/target-groups.mjs <baseUrl> [outDir] [shotPrefix]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:2567';
const out = process.argv[3] ?? 'e2e/shots-target-groups';
const prefix = process.argv[4] ?? 'after';
fs.mkdirSync(out, { recursive: true });

const NEEDED = ['2foes-ally', '1foe-ally', '2foes'];
const SIZES = { desktop: { width: 1280, height: 860 }, phone: { width: 412, height: 915 } };
const captured = new Set();
const failures = new Set();
const errors = [];
const checked = { prompts: 0, A: { foe: 0, ally: 0, back: 0 }, B: { foe: 0, ally: 0, back: 0 } };

const browser = await chromium.launch();
const ctxA = await browser.newContext({ viewport: SIZES.desktop });
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
const [A, B] = [await ctxA.newPage(), await ctxB.newPage()];
for (const [n, p] of [['A', A], ['B', B]]) {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
}

const stamp = Date.now().toString(36).slice(-6);
const names = { A: `tga_${stamp}`, B: `tgb_${stamp}` };
for (const [n, p] of [['A', A], ['B', B]]) {
  await p.goto(base);
  await p.fill('#login-user', names[n]);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  await p.click('text=My teams');
  await p.click('#btn-random-team');
  await p.waitForSelector('text=Random team saved');
  await p.click('text=← Lobby');
  await p.waitForSelector('#team-select');
}

const rnd = (n) => Math.floor(Math.random() * n);
const press = (n, el) => (n === 'B' ? el.tap() : el.click());

/** Group order and membership, measured from what is actually painted. */
const inspect = (p) => p.evaluate(() => {
  const box = (e) => e?.getBoundingClientRect();
  const foes = document.querySelector('#controls .tgt-foes');
  const ally = document.querySelector('#controls .tgt-ally');
  const all = [...document.querySelectorAll('#controls .targetbtn')];
  const foeBtns = all.filter((b) => b.id !== 'target-ally');
  const allyBtn = document.getElementById('target-ally');
  return {
    foeCount: foeBtns.length,
    hasAlly: !!allyBtn,
    problems: [
      !foes && 'no opponents group',
      allyBtn && !ally && 'no ally group',
      !allyBtn && ally && 'ally group without an ally',
      foes && !/opponent/i.test(foes.textContent) && 'opponents group unlabelled',
      ally && !/ally/i.test(ally.textContent) && 'ally group unlabelled',
      foes && !foeBtns.every((b) => foes.contains(b)) && 'foe button outside opponents group',
      ally && !ally.contains(allyBtn) && 'ally button outside ally group',
      foes && ally && box(foes).bottom > box(ally).top && 'opponents group not above ally group',
      allyBtn && foeBtns.some((b) => box(b).bottom > box(allyBtn).top) && 'a foe button is not above the ally button',
      all.some((b) => box(b).height < 44) && 'target button under 44px',
      document.documentElement.scrollWidth > innerWidth && 'horizontal overflow',
      !document.querySelector('#controls .prompt .timer') && 'timer missing',
    ].filter(Boolean),
  };
});

async function check(n, p, shape) {
  for (const [device, size] of Object.entries(SIZES)) {
    await p.setViewportSize(size);
    await p.waitForTimeout(150);
    const { problems } = await inspect(p);
    for (const x of problems) failures.add(`${device} ${shape}: ${x}`);
    const key = `${shape}-${device}`;
    if (!captured.has(key)) {
      await p.$eval('#controls', (e) => e.scrollIntoView({ block: 'end' }));
      await p.screenshot({ path: `${out}/${prefix}-${key}.png` });
      captured.add(key);
    }
  }
  await p.setViewportSize(n === 'A' ? SIZES.desktop : devices['Pixel 7'].viewport);
  checked.prompts++;
}

async function act(n, p) {
  if (await p.$('#result')) return 'done';
  const targets = await p.$$('#controls .targetbtn:not([disabled])');
  if (targets.length) {
    const { foeCount, hasAlly } = await inspect(p);
    const shape = `${foeCount}${foeCount === 1 ? 'foe' : 'foes'}${hasAlly ? '-ally' : ''}`;
    await check(n, p, shape);
    if (!checked[n].back) {
      await press(n, await p.$('#controls .prompt button:has-text("Back")'));
      if (await p.$('#controls .targetbtn')) failures.add(`${n}: Back did not leave the target prompt`);
      checked[n].back++;
      return 'acted';
    }
    // Make sure each player picks from both groups at least once; foes otherwise.
    const ally = await p.$('#target-ally');
    const pickAlly = ally && (!checked[n].ally || Math.random() < 0.15);
    const foes = await p.$$('#controls .targetbtn:not(#target-ally)');
    await press(n, pickAlly ? ally : foes[rnd(foes.length)]);
    if (await p.$('#controls .targetbtn')) failures.add(`${n}: picking a target left the prompt up`);
    checked[n][pickAlly ? 'ally' : 'foe']++;
    return 'acted';
  }
  const moves = await p.$$('#controls .movebtn:not([disabled])');
  if (moves.length) return press(n, moves[rnd(moves.length)]).then(() => 'acted');
  const bench = await p.$$('#controls .benchbtn');
  if (bench.length) return press(n, bench[rnd(bench.length)]).then(() => 'acted');
  return 'wait';
}

const complete = () => NEEDED.every((s) => Object.keys(SIZES).every((d) => captured.has(`${s}-${d}`)));
const start = Date.now();
for (let battle = 1; battle <= 6 && !complete(); battle++) {
  for (const p of [A, B]) await p.click('#fmt-doubles');
  await A.waitForSelector(`#challenge-${names.B}:not([disabled])`);
  await A.click(`#challenge-${names.B}`);
  await B.tap(`#accept-${names.A}`);
  await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);
  console.log(`battle ${battle} started`);
  for (;;) {
    if (Date.now() - start > 15 * 60_000) throw new Error(`timed out; captured ${[...captured]}`);
    // One page at a time: a viewport resize must not race the other player's actions.
    const ra = await act('A', A).catch((e) => e.message);
    const rb = await act('B', B).catch((e) => e.message);
    if (ra === 'done' && rb === 'done') break;
    await A.waitForTimeout(150);
  }
  for (const p of [A, B]) {
    await p.click('#btn-back-lobby');
    await p.waitForSelector('#team-select');
  }
}
await browser.close();

console.log(`prompts checked: ${checked.prompts}; A (mouse): ${JSON.stringify(checked.A)}; B (touch): ${JSON.stringify(checked.B)}`);
console.log(`captured: ${[...captured].sort().join(', ')}`);
if (!complete()) failures.add(`never saw every required shape: ${NEEDED.join(', ')}`);
for (const n of ['A', 'B']) for (const k of ['foe', 'ally', 'back']) if (!checked[n][k]) failures.add(`${n}: never exercised ${k}`);
for (const f of [...failures, ...errors]) console.log(`FAIL ${f}`);
console.log(failures.size || errors.length ? 'target-groups: FAILED' : 'target-groups: PASS');
process.exitCode = failures.size || errors.length ? 1 : 0;
