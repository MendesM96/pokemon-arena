// Before/after evidence for the phone-first team display redesign.
// Usage: node e2e/teams-pretty-shots.mjs <before|after> [baseUrl]
// Saves Pixel 7 (412px) screenshots to e2e/shots-teams/<mode>-*.png and runs the
// visual assertions (truncation, overflow, sprite loading, nature discoverability).
import { chromium, devices } from 'playwright';

const mode = process.argv[2] ?? 'before';
const base = process.argv[3] ?? 'http://127.0.0.1:5194';
const SHOTS = 'e2e/shots-teams';
const stamp = Date.now().toString(36).slice(-6);
const user = `pp_${mode}_${stamp}`.slice(0, 16);
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext(devices['Pixel 7']);
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${base}/?debug`);
await page.fill('#login-user', user);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
try {
  await page.waitForSelector('text=Players online', { timeout: 15000 });
} catch {
  console.log('LOGIN STUCK. user=', user);
  console.log('BODY:', (await page.textContent('body')).slice(0, 500));
  await page.screenshot({ path: `${SHOTS}/debug-login-stuck.png` });
  await browser.close();
  process.exit(1);
}

// seed 3 teams so the cards and the lobby preview have real content
await page.click('button:has-text("My teams")');
await page.waitForSelector('#btn-random-team');
for (let i = 1; i <= 3; i++) {
  await page.click('#btn-random-team');
  await page.waitForSelector('text=Random team saved');
  await page.waitForTimeout(200);
}

// give sprites a moment, then wait until every <img> has finished decoding
const imgStatus = async () => page.evaluate(() => {
  const imgs = [...document.querySelectorAll('img')];
  return {
    total: imgs.length,
    broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
    pending: imgs.filter((i) => !i.complete).length,
  };
});
await page.waitForTimeout(800);
for (let i = 0; i < 10; i++) {
  const s = await imgStatus();
  if (s.pending === 0) break;
  await page.waitForTimeout(300);
}

// ---- My Teams: collapsed ----
await page.screenshot({ path: `${SHOTS}/${mode}-teams-collapsed.png` });

// ---- My Teams: expanded (tap first card) ----
await page.tap('.team-card:first-child .team-head');
await page.waitForTimeout(300);
await page.screenshot({ path: `${SHOTS}/${mode}-teams-expanded.png`, fullPage: true });
await page.tap('.team-card:first-child .team-head');
await page.waitForTimeout(300);

// ---- Lobby: battle panel with the selected-team preview ----
await page.click('button:has-text("← Lobby")');
await page.waitForSelector('text=Players online');
await page.waitForTimeout(600);
for (let i = 0; i < 10; i++) {
  const s = await imgStatus();
  if (s.pending === 0) break;
  await page.waitForTimeout(300);
}
const battle = page.locator('.grid2 > .panel').first();
await battle.screenshot({ path: `${SHOTS}/${mode}-lobby-preview.png` });

// ---- assertions (Pixel 7 / 412px) ----
const audit = await page.evaluate(() => {
  const vw = window.innerWidth;
  const doc = document.documentElement.scrollWidth;
  const body = document.body.scrollWidth;
  const preview = document.querySelector('.grid2 > .panel');
  const chips = preview ? [...preview.querySelectorAll('.member')] : [];
  const cut = (el) => !!el && el.scrollHeight > 0 && el.scrollWidth > el.clientWidth + 1;
  const itemTexts = chips.flatMap((c) => [...c.querySelectorAll('.mline')].slice(0, 1).map((s) => ({
    text: s.textContent?.trim(), cut: cut(s.querySelector('span')),
  })));
  const abilityTexts = chips.flatMap((c) => [...c.querySelectorAll('.mline')].slice(1, 2).map((s) => ({
    text: s.textContent?.trim(), cut: cut(s.querySelector('span')),
  })));
  const nameTexts = chips.map((c) => ({ text: c.querySelector('.mname')?.textContent, cut: cut(c.querySelector('.mname')) }));
  const anyTextCut = (root) => [...root.querySelectorAll('.member *')].filter((el) => el.children.length === 0 && cut(el)).length;
  const imgs = [...document.querySelectorAll('img')];
  return {
    vw, doc, body,
    overflowX: doc > vw || body > vw,
    chipCount: chips.length,
    chipColumns: chips.length ? getComputedStyle(chips[0].parentElement).display : null,
    itemTexts, abilityTexts, nameTexts,
    truncatedItems: itemTexts.filter((t) => t.cut).map((t) => t.text),
    truncatedAbilities: abilityTexts.filter((t) => t.cut).map((t) => t.text),
    truncatedNames: nameTexts.filter((t) => t.cut).map((t) => t.text),
    clippedLeaves: preview ? anyTextCut(preview) : 0,
    imgsTotal: imgs.length,
    imgsBroken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
    natureTitleAttr: (() => {
      const n = preview?.querySelector('.npill');
      return n ? { title: n.getAttribute('title'), text: n.textContent?.trim() } : null;
    })(),
    chipTitle: preview ? preview.querySelector('.member')?.getAttribute('title') : null,
    miniNatureTitle: (() => {
      const m = document.querySelector('.mmini');
      return m ? m.getAttribute('title') : null;
    })(),
  };
});
console.log(`[${mode}] audit @412px:`, JSON.stringify(audit, null, 2));

console.log(`[${mode}] screenshots:`);
console.log(`  ${SHOTS}/${mode}-teams-collapsed.png`);
console.log(`  ${SHOTS}/${mode}-teams-expanded.png`);
console.log(`  ${SHOTS}/${mode}-lobby-preview.png`);

if (errors.length) { console.log('PAGE ERRORS:', errors); await browser.close(); process.exit(1); }
await browser.close();
