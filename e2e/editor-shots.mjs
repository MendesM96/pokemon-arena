// Screenshots of the rebranded team editor: desktop + phone, picker / detail / mega forme.
// Usage (dev server + Vite running): node e2e/editor-shots.mjs [baseUrl] [outDir]
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-editor';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);

const browser = await chromium.launch();
const desktop = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const phone = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();

async function login(p, name) {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
  await p.click('button:has-text("My teams")');
  await p.click('#btn-new-team');
  await p.waitForSelector('#species-search');
}

await login(desktop, `shot_d_${stamp}`);

// 1. Desktop: fresh editor, creature picker open (region tabs visible).
await desktop.screenshot({ path: `${out}/01-desktop-picker.png` });

// 2. Desktop: picker filtered by search + type.
await desktop.fill('#species-search', 'char');
await desktop.selectOption('select', 'Fire');
await desktop.waitForTimeout(400);
await desktop.screenshot({ path: `${out}/02-desktop-picker-filtered.png` });

// 3. Desktop: creature chosen — pick Charizard, ability, two moves, an item.
await desktop.click('#pick-charizard');
await desktop.waitForSelector('[id^="ability-"]');
await desktop.click('#ability-blaze');
await desktop.click('#move-flamethrower');
await desktop.click('#move-protect');
await desktop.click('#itemtab-offense');
await desktop.click('#item-life-orb');
await desktop.waitForTimeout(400);
await desktop.screenshot({ path: `${out}/03-desktop-detail-full.png`, fullPage: true });

// 4. Desktop: Mega forme preview tab.
await desktop.click('#forme-charizard-mega-x').catch(() => desktop.click('[id^="forme-"][id$="x"]'));
await desktop.waitForTimeout(400);
await desktop.screenshot({ path: `${out}/04-desktop-mega-forme.png`, fullPage: true });

// 5. Phone: fresh editor with picker.
await login(phone, `shot_p_${stamp}`);
await phone.screenshot({ path: `${out}/05-phone-picker.png` });

// 6. Phone: chosen creature, full page.
await phone.fill('#species-search', 'char');
await phone.waitForTimeout(300);
await phone.tap('#pick-charizard');
await phone.waitForSelector('[id^="ability-"]');
await phone.tap('#ability-blaze');
await phone.tap('#move-flamethrower');
await phone.tap('#move-protect');
await phone.tap('#item-life-orb');
await phone.waitForTimeout(400);
await phone.screenshot({ path: `${out}/06-phone-detail-full.png`, fullPage: true });

// 7. Phone: moves section in view (scroll down to it).
await phone.evaluate(() => document.getElementById('sec-moves')?.scrollIntoView({ block: 'start' }));
await phone.waitForTimeout(200);
await phone.screenshot({ path: `${out}/07-phone-moves.png` });

// 8. Phone: item section with Mega tab selected.
await phone.evaluate(() => document.getElementById('sec-item')?.scrollIntoView({ block: 'start' }));
await phone.tap('#itemtab-mega');
await phone.waitForTimeout(300);
await phone.screenshot({ path: `${out}/08-phone-item-mega-tab.png` });

console.log('screenshots saved to', out);
await browser.close();
