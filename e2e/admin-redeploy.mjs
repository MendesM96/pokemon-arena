// Live proof for the admin redeploy (feat/admin-redeploy) against a dev stack whose "production"
// is a throwaway checkout with a fake restart command — the real service is never involved.
//   fixture=$(mktemp -d)
//   node tools/redeploy-fixture.mjs $fixture > $fixture/env
//   (set -a; . $fixture/env; ENV_FILE=/dev/null STORE=memory PORT=2587 REDEPLOY_DEV_MIN_INTERVAL_MS=0 \
//      npx tsx server/src/index.ts) &
//   (cd client && ARENA_SERVER=http://127.0.0.1:2587 npx vite --port 5194 --strictPort) &
//   node e2e/admin-redeploy.mjs http://127.0.0.1:5194 $fixture
// Asserts: (a) non-admin 403; (b) admin trigger → status flow reaches success (and a red test run
// shows failure); (c) a concurrent trigger is rejected; (d) the ☰ entry exists for the admin only.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const fixture = process.argv[3];
if (!fixture) throw new Error('usage: node e2e/admin-redeploy.mjs <base URL> <fixture dir> [shots dir]');
const out = process.argv[4] ?? 'e2e/shots-admin-redeploy';
fs.mkdirSync(out, { recursive: true });
const ADMIN = 'mendesm96';
const USER = `redeploy_${Date.now().toString(36).slice(-6)}`;
const PASSWORD = 'password123';
const setTests = (mode) => fs.writeFileSync(path.join(fixture, 'control'), mode);
const restarts = () => (fs.existsSync(path.join(fixture, 'restarts'))
  ? fs.readFileSync(path.join(fixture, 'restarts'), 'utf8').trim().split('\n').length : 0);

let failed = false;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

async function api(method, url, token) {
  const r = await fetch(`${base}/api${url}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: await r.json() };
}
async function tokenFor(username) {
  const post = (url) => fetch(`${base}/api/${url}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }),
  });
  await post('register');
  return (await (await post('login')).json()).token;
}

const admin = await tokenFor(ADMIN);
const user = await tokenFor(USER);
const errors = [];
const browser = await chromium.launch({ args: ['--disable-gpu'] });

async function open(username, phone) {
  const ctx = await browser.newContext(phone
    ? { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 800 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  const press = (sel) => (phone ? pg.tap(sel) : pg.click(sel));
  await pg.goto(base, { waitUntil: 'domcontentloaded' });
  await pg.waitForSelector('#login-user');
  // Before login the entry must not be offered.
  await press('#topmenu');
  check(`${username}: no Redeploy entry on the login screen`, !(await pg.isVisible('#menu-redeploy')));
  await press('#topmenu');
  await pg.fill('#login-user', username);
  await pg.fill('#login-pass', PASSWORD);
  await press('#btn-login');
  await pg.waitForSelector('text=Players online', { timeout: 30000 });
  await press('#topmenu');
  await pg.waitForSelector('#topmenu-list', { state: 'visible' });
  return { pg, press };
}

const shot = (pg, name) => pg.screenshot({ path: `${out}/${name}.png` });
const stateIs = (pg, kind) => pg.waitForSelector(`.redeploy-state[data-state="${kind}"]`, { timeout: 60000 });

// (a) + (c) over the API
check('(a) unauthenticated POST → 401', (await api('POST', '/admin/redeploy')).status === 401);
check('(a) non-admin POST → 403', (await api('POST', '/admin/redeploy', user)).status === 403);
check('(a) non-admin GET → 403', (await api('GET', '/admin/redeploy', user)).status === 403);
setTests('sleep 3000');
const first = await api('POST', '/admin/redeploy', admin);
check('(b) admin POST → 202', first.status === 202, JSON.stringify(first));
const second = await api('POST', '/admin/redeploy', admin);
check('(c) concurrent trigger → 409', second.status === 409, JSON.stringify(second));
let status;
for (let i = 0; i < 200; i++) {
  status = (await api('GET', '/admin/redeploy', admin)).body.status;
  if (status.state !== 'running') break;
  await new Promise((r) => setTimeout(r, 200));
}
check('(b) status reaches success', status.state === 'success' && status.id === first.body.status.id, JSON.stringify(status));

// (d) + the UI flow, desktop (mouse) and phone (touch)
for (const phone of [false, true]) {
  const size = phone ? 'phone' : 'desktop';
  const other = await open(USER, phone);
  check(`(d) ${size}: non-admin menu has no Redeploy entry`, !(await other.pg.isVisible('#menu-redeploy')));
  await shot(other.pg, `${size}-menu-user`);
  await other.pg.context().close();

  const { pg, press } = await open(ADMIN, phone);
  check(`(d) ${size}: admin menu has the Redeploy entry`, await pg.isVisible('#menu-redeploy'));
  await shot(pg, `${size}-menu-admin`);
  await press('#menu-redeploy');
  await pg.waitForSelector('#redeploy-start:not([disabled])');

  setTests('sleep 4000');
  const before = restarts();
  await press('#redeploy-start');
  await pg.waitForSelector('.redeploy-state:has-text("Running the test suite")', { timeout: 30000 });
  check(`(c) ${size}: the button is disabled while running`, await pg.isDisabled('#redeploy-start'));
  await shot(pg, `${size}-running`);

  // The restart window: every API call fails, and the panel has to ride it out.
  await pg.route('**/api/**', (r) => r.abort());
  await pg.waitForSelector('.redeploy-state:has-text("restarting")', { timeout: 15000 });
  await shot(pg, `${size}-restarting`);
  await pg.unroute('**/api/**');

  await stateIs(pg, 'success');
  check(`(b) ${size}: success shown, with a reload button`, await pg.isVisible('#redeploy-reload'));
  check(`(b) ${size}: the fake restart ran once`, restarts() === before + 1, `${before} → ${restarts()}`);
  await shot(pg, `${size}-success`);

  setTests('fail');
  await press('#redeploy-start');
  await stateIs(pg, 'failed');
  check(`(b) ${size}: a red test run is reported with its log`, (await pg.textContent('.redeploy-state')).includes('Tests failed')
    && (await pg.textContent('.redeploy-log')).includes('1 test failed'));
  check(`(b) ${size}: a failed run does not restart`, restarts() === before + 1);
  await shot(pg, `${size}-failure`);
  await press('#redeploy-close');
  check(`${size}: Done closes the panel`, (await pg.locator('.redeploy-box').count()) === 0);
  await pg.context().close();
}

setTests('ok');
check('no page errors', errors.length === 0, errors.join('; '));
await browser.close();
console.log(failed ? 'FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
