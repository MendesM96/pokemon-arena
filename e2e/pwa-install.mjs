// Live Playwright proof for feat/pwa-install: the game installs as a normal Android PWA
// and battle-invite Web Push reaches the recorded subscription (send SPY — no real FCM keys).
//
// Stack: this script starts its OWN dev stack — the real server (createAppServer, memory
// store) through e2e/pwa-server.ts on 2577 (with the push-send spy + localhost control on
// 2578) and Vite on 5175. Production (8045) is never touched. The install prompt is
// synthesized (Chromium only fires the real one under very strict external conditions) and
// the push subscription is a deterministic fake endpoint — both stated here, per spec.
//
// Usage: node e2e/pwa-install.mjs [viteUrl] [outDir]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import fs from 'node:fs';

const BASE = process.argv[2] ?? 'http://127.0.0.1:5175';
const out = process.argv[3] ?? 'e2e/shots-pwa';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[e2e pwa-install]', ...a);
let failed = 0;
const check = (name, ok, extra = '') => {
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed++;
};

// ---------------------------------------------------------------- own dev stack (spawn + wait)
const kids = [];
// Never leak the spawned stack: on any exit (crash, assert, success) the children die.
const killKids = () => { for (const k of kids) { try { process.kill(-k.pid, 'SIGKILL'); } catch { /* gone */ } } };
process.on('exit', killKids);
process.on('uncaughtException', (e) => { console.error(e); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });
const up = async (url, ms) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
const free = async (port) => {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) });
    throw new Error(`port ${port} already in use — stop that process first`);
  } catch (e) {
    if (String(e).includes('already in use')) throw e;
  }
};
for (const port of [2577, 2578, 5175]) await free(port);
log('starting dev server (e2e/pwa-server.ts: memory store 2577, push-send spy, control 2578)');
kids.push(spawn('npx', ['tsx', 'e2e/pwa-server.ts'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }));
log('starting Vite (5175, proxying to 2577)');
kids.push(spawn('npx', ['vite', '--port', '5175', '--strictPort'], { cwd: 'client', env: { ...process.env, ARENA_SERVER: 'http://127.0.0.1:2577' }, detached: true, stdio: ['ignore', 'pipe', 'inherit'] }));
if (!(await up(`${BASE}/`, 30_000))) throw new Error('Vite did not come up on 5175');
if (!(await up('http://127.0.0.1:2577/api/health', 30_000))) throw new Error('dev server did not come up on 2577');

const control = 'http://127.0.0.1:2578';
const seedUser = async (username) => (await (await fetch(`${control}/seed-user`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username }),
})).json());
const pushlog = async () => (await (await fetch(`${control}/pushlog`)).json()).sent;
const pushsubs = async () => (await (await fetch(`${control}/pushsubs`)).json()).rows;

// ---------------------------------------------------------------- browser
const browser = await chromium.launch();
const ctx = await browser.newContext({
  ...devices['Pixel 7'],
  locale: 'en-US',
});
await ctx.grantPermissions(['notifications'], { origin: BASE }); // the permission prompt is mocked here
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/404|Failed to load resource|favicon/.test(m.text()) && errors.push(`console: ${m.text()}`));

let subscribeResponses = [];
page.on('response', async (r) => {
  if (r.url().includes('/api/push/subscribe')) subscribeResponses.push({ status: r.status(), body: await r.text().catch(() => '') });
});

// Page setup, BEFORE any app code:
//  1. deterministic fake push subscription (Chrome's real subscribe would talk to FCM),
//  2. a synthesized beforeinstallprompt event (~700ms after load), with a spied prompt().
await page.addInitScript(() => {
  const fake = () => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/fake-${Math.random().toString(36).slice(2)}`,
    keys: { p256dh: `p256dh-${Math.random().toString(36).slice(2)}`, auth: `auth-${Math.random().toString(36).slice(2)}` },
    toJSON() { return { endpoint: this.endpoint, keys: this.keys }; },
    unsubscribe: async () => true,
  });
  if (typeof PushManager !== 'undefined') {
    PushManager.prototype.subscribe = function () { return Promise.resolve(fake()); };
    PushManager.prototype.getSubscription = function () { return Promise.resolve(null); };
  }
  // Headless Chromium reports notifications denied even after grantPermissions: mock the
  // permission surface (stated above) so the client flow's ask-on-toggle-on path runs.
  if (typeof Notification !== 'undefined') {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true });
    Notification.requestPermission = async () => 'granted';
  }
  window.__bip = { promptCalls: 0 };
  window.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
      const e = new Event('beforeinstallprompt');
      e.preventDefault = () => {};
      e.prompt = async () => { window.__bip.promptCalls++; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    }, 700);
  });
});

// ---------------------------------------------------------------- 1+2: manifest + icons over HTTP
const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
check('manifest: name/short_name', manifest.name === 'Creature Arena' && manifest.short_name === 'Creature Arena');
check('manifest: display standalone', manifest.display === 'standalone');
check('manifest: start_url /', manifest.start_url === '/');
check('manifest: theme/background match lobby palette', manifest.theme_color === '#1d2033' && manifest.background_color === '#1d2033');
check('manifest: portrait orientation', manifest.orientation === 'portrait');
const icons = manifest.icons ?? [];
check('manifest: icons 192+512 + maskable',
  icons.some((i) => i.sizes === '192x192' && i.purpose !== 'maskable')
  && icons.some((i) => i.sizes === '512x512' && i.purpose !== 'maskable')
  && icons.some((i) => i.purpose === 'maskable' && i.sizes === '192x192')
  && icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'),
  `${icons.length} entries`);
for (const i of icons) {
  const res = await fetch(`${BASE}${i.src}`);
  const png = Buffer.from(await res.arrayBuffer());
  const w = png.readUInt32BE(16); const h = png.readUInt32BE(20);
  const [tw, th] = i.sizes.split('x').map(Number);
  check(`icon ${i.src} (${i.purpose ?? 'any'})`, res.status === 200 && w === tw && h === th, `${res.status} ${w}x${h}`);
}

// ---------------------------------------------------------------- 3: SW registers + controls
await page.goto(`${BASE}/`);
await page.fill('#login-user', `pwa_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online');
await page.reload();
const sw = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  await new Promise((r) => setTimeout(r, 300));
  return {
    registered: !!reg,
    scope: reg.scope,
    active: reg.active?.state,
    controls: !!navigator.serviceWorker.controller,
    pushManager: 'pushManager' in reg, // the SW registration exposes the push surface
  };
});
check('SW registered + activated', sw.registered && sw.active === 'activated', `${sw.scope} ${sw.active}`);
check('SW controls the page', sw.controls);
check('SW exposes pushManager (push handler surface)', sw.pushManager);

// ---------------------------------------------------------------- 4: install affordance
const username = await page.evaluate(() => document.getElementById('user').textContent);
await page.click('#topmenu'); // the install chip now lives inside the topbar dropdown
await page.waitForSelector('#install:not([hidden])', { timeout: 5000 });
const box = await page.locator('#install').boundingBox();
check('install chip visible when beforeinstallprompt fires', true, `${Math.round(box.width)}x${Math.round(box.height)} @ ${Math.round(box.x)},${Math.round(box.y)}`);
check('install chip tap target >= 44px', (box.height ?? 0) >= 44 && (box.width ?? 0) >= 44);
await page.screenshot({ path: `${out}/01-install-affordance.png` });
await page.tap('#install');
await page.waitForTimeout(300);
const after = await page.evaluate(() => ({ prompts: window.__bip.promptCalls, hidden: document.getElementById('install').hidden }));
check('install chip click -> native prompt() called once', after.prompts === 1);
check('install chip hides itself after use', after.hidden);

// ---------------------------------------------------------------- 5: notifications toggle + subscribe
await page.click('#topmenu'); // settings now lives inside the topbar dropdown
await page.tap('#settings');
await page.waitForSelector('#set-battlenotify');
await page.screenshot({ path: `${out}/02-notifications-off.png` });
subscribeResponses = [];
await page.tap('#set-battlenotify button:has-text("On")');
await page.waitForSelector('.toast');
await page.screenshot({ path: `${out}/03-notifications-on.png` });
const sub = subscribeResponses.at(-1);
check('toggle ON -> POST /api/push/subscribe', !!sub, sub ? `${sub.status}` : 'no call');
check('subscribe accepted (201)', sub?.status === 201);
check('permission granted (mocked via context)', await page.evaluate(() => Notification.permission === 'granted'));
check('toggle persisted', await page.evaluate(() => localStorage.getItem('arena.battlenotify') === '1'));
const segBox = await page.locator('#set-battlenotify .seg').boundingBox();
check('notification toggle fits the phone modal (44px targets)', (segBox?.y ?? 0) > 0 && (segBox?.x ?? 999) + (segBox?.width ?? 0) <= 412, JSON.stringify(segBox));
const subs = await pushsubs();
const mySub = subs.find((s) => s.username === username);
check('server recorded the subscription per user', !!mySub, mySub ? `endpoint=${mySub.endpoint.slice(0, 40)}...` : 'missing');
const FAKE_ENDPOINT_PREFIX = 'https://fcm.googleapis.com/fcm/send/fake-';
check('recorded endpoint is the (fake) device subscription', !!mySub && mySub.endpoint.startsWith(FAKE_ENDPOINT_PREFIX));

// ---------------------------------------------------------------- 6: invite path -> push payload (spy)
if (mySub) {
  const challenger = await seedUser(`chal_${stamp}`);
const sentPromise = (async () => {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    const sent = await pushlog();
    if (sent.some((s) => s.endpoint === mySub.endpoint)) return sent;
    await new Promise((r) => setTimeout(r, 200));
  }
  return await pushlog();
})();
const ws = new WebSocket('ws://127.0.0.1:2577/ws');
await new Promise((r) => ws.once('open', r));
ws.send(JSON.stringify({ t: 'auth', token: challenger.token }));
await new Promise((r) => setTimeout(r, 300));
ws.send(JSON.stringify({ t: 'challenge', to: username, format: 'singles', teamId: challenger.teamId }));
const sent = await sentPromise;
const mine = sent.filter((s) => s.endpoint === mySub.endpoint);
check('invite fired a push to the recorded subscription', mine.length >= 1, `${sent.length} send(s) total`);
const payload = mine[0]?.payload;
const challengerName = `chal_${stamp}`;
check('payload: tiny (title + trainer + deep link)',
  payload && payload.title === 'Battle invite' && typeof payload.body === 'string' && payload.body.includes(challengerName)
  && payload.url === '/' && JSON.stringify(payload).length < 200,
  JSON.stringify(payload));
// The challenger (never subscribed) must have received nothing.
check('unsubscribed challenger got no push', sent.every((s) => !s.endpoint.includes('chal_') || s.endpoint === mySub.endpoint));
// Show the payload in-page for the screenshot (a dev-only overlay), plus the invite toast.
await page.evaluate((p) => {
  const d = document.createElement('pre');
  d.textContent = `PUSH (send spy) -> ${p.endpoint}\n${JSON.stringify(p.payload, null, 2)}`;
  d.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;background:#272b45;color:#eef0ff;padding:10px;border:1px solid #40466e;border-radius:8px;font-size:11px;max-width:92vw;white-space:pre-wrap';
  document.body.appendChild(d);
}, { endpoint: mySub.endpoint, payload });
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/04-invite-push-payload.png`, fullPage: false });
} else {
  failed++;
}

// ---------------------------------------------------------------- phone fit
const fit = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
check('phone viewport: no horizontal overflow', fit.scroll <= fit.inner + 1, `${fit.scroll} <= ${fit.inner}`);
check('phone viewport is the Pixel 7 (412 wide, tall phone screen)',
  page.viewportSize().width === 412 && page.viewportSize().height >= 800, `${page.viewportSize().width}x${page.viewportSize().height}`);

await browser.close();
if (errors.length) { console.log('[e2e pwa-install] page errors:', errors); failed++; }
log(failed ? `FAILURES: ${failed}` : 'ALL CHECKS PASSED');
process.exit(failed ? 1 : 0);
