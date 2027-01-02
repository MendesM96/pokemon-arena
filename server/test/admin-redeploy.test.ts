// Admin self-service redeploy: the HTTP gate, the lock and rate limit, the production gate, and
// deploy/redeploy.sh run for real against a throwaway checkout with a fake restart command.
// Nothing here can reach the real service.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JS fixture shared with the e2e probe
import { makeRedeployFixture } from '../../tools/redeploy-fixture.mjs';
import { PROD_REPO, Redeployer, resolveTarget, type RedeployTarget } from '../src/redeploy';
import { startServer, type TestServer } from './helpers';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'deploy', 'redeploy.sh');
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

let fx: ReturnType<typeof makeRedeployFixture>;
let srv: TestServer;
let target: RedeployTarget;

beforeEach(async () => {
  fx = makeRedeployFixture();
  target = {
    repoDir: fx.repo, stateDir: path.join(fx.dir, 'state'), script: SCRIPT, healthUrl: '',
    production: false, fakeRestart: fx.fakeRestart, minIntervalMs: 0,
  };
  srv = await startServer({ redeploy: new Redeployer(target, ['hunter2']) });
  target.healthUrl = `${srv.base}/api/health`;
});
afterEach(async () => {
  await srv.close();
  fs.rmSync(fx.dir, { recursive: true, force: true });
});

async function token(username: string) {
  return (await srv.api('POST', '/register', { username, password: 'secret123' })).body.token as string;
}

async function finished(admin: string) {
  return vi.waitFor(async () => {
    const r = await srv.api('GET', '/admin/redeploy', undefined, admin);
    expect(r.body.status.state).not.toBe('running');
    return r.body as { status: { state: string; message: string; step: string }; log: string };
  }, { timeout: 60_000, interval: 100 });
}

async function redeploy(admin: string) {
  expect((await srv.api('POST', '/admin/redeploy', {}, admin)).status).toBe(202);
  return finished(admin);
}

describe('redeploy endpoint', () => {
  it('is admin only, and a non-admin cannot start anything', async () => {
    const bob = await token('regularbob');
    for (const method of ['GET', 'POST']) {
      expect((await srv.api(method, '/admin/redeploy')).status).toBe(401);
      const r = await srv.api(method, '/admin/redeploy', undefined, bob);
      expect(r).toEqual({ status: 403, body: { error: 'Forbidden' } });
    }
    expect(fs.existsSync(target.stateDir)).toBe(false);
  });

  it('matches the admin name case-insensitively', async () => {
    expect((await srv.api('GET', '/admin/redeploy', undefined, await token('MendesM96'))).status).toBe(200);
  });

  it('answers 503 to the admin when this server has nothing to redeploy', async () => {
    const plain = await startServer();
    const r = await plain.api('POST', '/register', { username: 'mendesm96', password: 'secret123' });
    expect((await plain.api('POST', '/admin/redeploy', {}, r.body.token)).status).toBe(503);
    await plain.close();
  });

  it('runs one redeploy at a time: concurrent triggers get 409', async () => {
    const admin = await token('mendesm96');
    fx.setTests('sleep 1500');
    const codes = await Promise.all([1, 2, 3].map(() => srv.api('POST', '/admin/redeploy', {}, admin).then((r) => r.status)));
    expect(codes.sort()).toEqual([202, 409, 409]);
    expect((await srv.api('POST', '/admin/redeploy', {}, admin)).status).toBe(409);
    expect((await finished(admin)).status.state).toBe('success');
    expect(fx.restartCount()).toBe(1);
  });

  it('rate-limits back-to-back triggers', async () => {
    const admin = await token('mendesm96');
    target.minIntervalMs = 60_000;
    await redeploy(admin);
    expect((await srv.api('POST', '/admin/redeploy', {}, admin)).status).toBe(429);
  });

  it('reports a job that died without writing a result', async () => {
    const admin = await token('mendesm96');
    fs.mkdirSync(target.stateDir, { recursive: true });
    fs.writeFileSync(path.join(target.stateDir, 'status.json'), JSON.stringify({ id: 'x', state: 'running', step: 'test', startedAt: Date.now() - 60_000 }));
    const r = await srv.api('GET', '/admin/redeploy', undefined, admin);
    expect(r.body.status).toMatchObject({ state: 'failed', message: expect.stringContaining('without reporting') });
  });

  it('redacts server secrets from the log tail', () => {
    fs.mkdirSync(target.stateDir, { recursive: true });
    fs.writeFileSync(path.join(target.stateDir, 'redeploy.log'), 'password=hunter2\n');
    expect(new Redeployer(target, ['hunter2']).logTail()).toBe('password=***\n');
  });
});

describe('redeploy.sh', () => {
  const head = () => execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: fx.repo }).toString().trim();
  const hashFile = () => path.join(target.stateDir, 'deployed-lock.sha256');

  it('fast-forwards, installs, tests, builds and restarts; installs again only on a new lock file', async () => {
    const admin = await token('mendesm96');
    const before = head();
    fx.publish('feature');
    const first = await redeploy(admin);
    expect(first.status).toMatchObject({ state: 'success', step: 'done' });
    expect(head()).not.toBe(before);
    expect(fx.restartCount()).toBe(1);
    const steps = ['Fetching', 'npm ci', 'npm test', 'npm run build', 'Restarting', 'Waiting'];
    const at = steps.map((s) => first.log.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    const second = await redeploy(admin); // nothing new: a no-op merge, no reinstall
    expect(second.status.state).toBe('success');
    expect(second.log).not.toContain('npm ci');
  });

  it('a red test run aborts before build and restart', async () => {
    const admin = await token('mendesm96');
    fx.setTests('fail');
    const r = await redeploy(admin);
    expect(r.status).toMatchObject({ state: 'failed', step: 'test', message: expect.stringContaining('Tests failed') });
    expect(r.log).toContain('1 test failed');
    expect(fs.existsSync(path.join(fx.repo, 'dist'))).toBe(false);
    expect(fx.restartCount()).toBe(0);
    expect(fs.existsSync(hashFile())).toBe(false);
  });

  it.each([
    ['a dirty checkout', () => fx.write(fx.repo, 'stray', 'x'), 'uncommitted changes'],
    ['another branch', () => fx.git(fx.repo, 'checkout', '-qb', 'wip'), 'not main'],
    ['a diverged main', () => {
      fx.publish('theirs');
      fx.write(fx.repo, 'ours', 'x');
      fx.git(fx.repo, 'add', '-A');
      fx.git(fx.repo, 'commit', '-qm', 'ours');
    }, 'diverged'],
  ])('refuses %s', async (_name, arrange, message) => {
    const admin = await token('mendesm96');
    arrange();
    const before = head();
    const r = await redeploy(admin);
    expect(r.status).toMatchObject({ state: 'failed', step: 'git', message: expect.stringContaining(message) });
    expect(head()).toBe(before);
    expect(fx.restartCount()).toBe(0);
  });

  it('is a no-op merge when local main is ahead of origin', async () => {
    const admin = await token('mendesm96');
    fx.write(fx.repo, 'ours', 'x');
    fx.git(fx.repo, 'add', '-A');
    fx.git(fx.repo, 'commit', '-qm', 'ours');
    const before = head();
    expect((await redeploy(admin)).status.state).toBe('success');
    expect(head()).toBe(before);
  });
});

describe('the production gate', () => {
  /** Sources the script and calls restart_service with `systemctl` shadowed by a shell
   *  function (functions win over PATH, so the real one cannot run). */
  const restart = (env: Record<string, string>) => {
    try {
      return execFileSync('bash', ['-c', 'systemctl() { echo "systemctl $*"; }; source "$1"; restart_service', 'bash', SCRIPT],
        { env: { PATH: process.env.PATH!, ...env } }).toString().trim();
    } catch (e) {
      return `exit ${(e as { status: number }).status}`;
    }
  };

  it('restarts the real service only for RD_PRODUCTION=1 on the production checkout', () => {
    expect(restart({ RD_REPO: PROD_REPO, RD_PRODUCTION: '1' })).toBe('systemctl restart creature-arena');
    expect(restart({ RD_REPO: '/tmp/x', RD_PRODUCTION: '1', RD_FAKE_RESTART: 'echo fake' })).toBe('fake');
    expect(restart({ RD_REPO: PROD_REPO, RD_FAKE_RESTART: 'echo fake' })).toBe('fake');
    expect(restart({ RD_REPO: '/tmp/x', RD_PRODUCTION: '1' })).toContain('exit 1');
  });

  it('is chosen by the server only for NODE_ENV=production in the production checkout', () => {
    const base = { host: '127.0.0.1', port: 8045 };
    const dev = { REDEPLOY_DEV_REPO: fx.repo, REDEPLOY_DEV_RESTART: 'true' };
    // Production ignores every development override.
    expect(resolveTarget({ ...base, root: PROD_REPO, isProd: true }, dev))
      .toMatchObject({ production: true, repoDir: PROD_REPO, unit: 'creature-arena-redeploy', minIntervalMs: 60_000 });
    // A non-production root stays null even with isProd: production is keyed on the PROD_REPO
    // path, not on "the checkout the suite runs in" (which IS the production repo in prod).
    for (const opts of [{ root: PROD_REPO, isProd: false }, { root: fx.repo, isProd: true }]) {
      expect(resolveTarget({ ...base, ...opts }, {})).toBeNull();
      expect(resolveTarget({ ...base, ...opts }, dev)).toMatchObject({ production: false, repoDir: fx.repo });
    }
    expect(resolveTarget({ ...base, root: ROOT, isProd: false }, { ...dev, REDEPLOY_DEV_REPO: PROD_REPO })).toBeNull();
    expect(resolveTarget({ ...base, root: ROOT, isProd: false }, { REDEPLOY_DEV_REPO: fx.repo })).toBeNull();
  });
});
