// Admin self-service redeploy. The server only LAUNCHES deploy/redeploy.sh (a fixed procedure
// with no request input) and reads the status file it writes. State lives on disk because the
// procedure restarts this very process.
//
// systemd: the unit's default KillMode=control-group would kill a child of this service in the
// middle of `systemctl restart creature-arena`, so production starts the script as its own
// transient unit with systemd-run (the service runs as root: no sudo rule is needed).
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const PROD_REPO = '/home/mendes/github/games/pokemon-arena';
export const PROD_UNIT = 'creature-arena-redeploy';
/** Minimum time between two accepted triggers in production. */
export const MIN_INTERVAL_MS = 60_000;
/** How long a launched job may take to grab its lock before it counts as dead. */
const LAUNCH_GRACE_MS = 15_000;

export interface RedeployStatus {
  id: string;
  state: 'running' | 'success' | 'failed';
  step: string;
  message: string;
  from: string;
  to: string;
  startedAt: number;
  finishedAt: number | null;
}

export interface RedeployTarget {
  repoDir: string;
  stateDir: string;
  script: string;
  healthUrl: string;
  production: boolean;
  /** Set: launch as a transient systemd unit of this name. Unset: a detached child. */
  unit?: string;
  fakeRestart?: string;
  minIntervalMs: number;
}

/** What this process may redeploy. Production is recognised by NODE_ENV AND the checkout path,
 *  and ignores every REDEPLOY_DEV_* variable. Development needs a throwaway checkout plus a fake
 *  restart command. Anything else: null (the endpoint answers 503). */
export function resolveTarget(
  opts: { root: string; isProd: boolean; host: string; port: number },
  env: NodeJS.ProcessEnv = process.env,
): RedeployTarget | null {
  const script = path.join(opts.root, 'deploy', 'redeploy.sh');
  const healthUrl = `http://${opts.host}:${opts.port}/api/health`;
  if (opts.isProd && opts.root === PROD_REPO) {
    return {
      repoDir: PROD_REPO, stateDir: path.join(PROD_REPO, 'server', 'data', 'redeploy'),
      script, healthUrl, production: true, unit: PROD_UNIT, minIntervalMs: MIN_INTERVAL_MS,
    };
  }
  const repo = env.REDEPLOY_DEV_REPO;
  const fakeRestart = env.REDEPLOY_DEV_RESTART;
  if (!repo || !fakeRestart || !fs.existsSync(repo) || fs.realpathSync(repo) === PROD_REPO) return null;
  return {
    repoDir: path.resolve(repo), stateDir: env.REDEPLOY_DEV_STATE ?? path.join(opts.root, 'server', 'data', 'redeploy'),
    script, healthUrl, production: false, fakeRestart, unit: env.REDEPLOY_DEV_UNIT,
    minIntervalMs: Number(env.REDEPLOY_DEV_MIN_INTERVAL_MS ?? MIN_INTERVAL_MS),
  };
}

export type TriggerResult =
  | { ok: true; status: RedeployStatus }
  | { ok: false; code: 409 | 429 | 500; error: string };

export class Redeployer {
  private launching = false;

  constructor(private target: RedeployTarget, private secrets: string[] = []) {}

  private file(name: string) {
    return path.join(this.target.stateDir, name);
  }

  private read(): RedeployStatus | null {
    try {
      return JSON.parse(fs.readFileSync(this.file('status.json'), 'utf8')) as RedeployStatus;
    } catch {
      return null;
    }
  }

  private write(s: RedeployStatus) {
    fs.mkdirSync(this.target.stateDir, { recursive: true });
    fs.writeFileSync(this.file('status.json.tmp'), JSON.stringify(s));
    fs.renameSync(this.file('status.json.tmp'), this.file('status.json'));
  }

  private async lockHeld(): Promise<boolean> {
    try {
      await run('flock', ['-n', '-E', '75', this.file('lock'), 'true']);
      return false;
    } catch (e) {
      return (e as { code?: unknown }).code === 75;
    }
  }

  /** The last run, with a job that died silently reported as failed. */
  async status(): Promise<RedeployStatus | null> {
    const s = this.read();
    if (s?.state !== 'running' || Date.now() - s.startedAt < LAUNCH_GRACE_MS || (await this.lockHeld())) return s;
    const again = this.read(); // it may have finished between the read and the lock probe
    if (again?.state !== 'running') return again;
    return { ...again, state: 'failed', message: `The redeploy job stopped without reporting a result (step: ${again.step})` };
  }

  /** The end of the job's output, without colour codes or this server's secrets. */
  logTail(bytes = 4000): string {
    try {
      let text = fs.readFileSync(this.file('redeploy.log'), 'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
      for (const secret of this.secrets) if (secret) text = text.replaceAll(secret, '***');
      return text.slice(-bytes);
    } catch {
      return '';
    }
  }

  async trigger(): Promise<TriggerResult> {
    const busy = { ok: false, code: 409, error: 'A redeploy is already running' } as const;
    if (this.launching) return busy;
    this.launching = true; // set before the first await: the in-process half of the lock
    try {
      const last = await this.status();
      if (last?.state === 'running') return busy;
      const wait = last ? last.startedAt + this.target.minIntervalMs - Date.now() : 0;
      if (wait > 0) return { ok: false, code: 429, error: `Wait ${Math.ceil(wait / 1000)}s before redeploying again` };

      const status: RedeployStatus = {
        id: crypto.randomUUID(), state: 'running', step: 'starting', message: 'Starting the redeploy job',
        from: '', to: '', startedAt: Date.now(), finishedAt: null,
      };
      this.write(status);
      fs.rmSync(this.file('redeploy.log'), { force: true });
      try {
        await this.launch(status);
      } catch (e) {
        console.error('[redeploy] launch failed', e);
        const failed: RedeployStatus = { ...status, state: 'failed', message: 'Could not start the redeploy job (see the server journal)', finishedAt: Date.now() };
        this.write(failed);
        return { ok: false, code: 500, error: failed.message };
      }
      return { ok: true, status };
    } finally {
      this.launching = false;
    }
  }

  private async launch(status: RedeployStatus): Promise<void> {
    const t = this.target;
    // A fresh environment: none of the server's secrets or NODE_ENV=production reach the job.
    const env: Record<string, string> = {
      HOME: process.env.HOME || '/root', // git credential helper and the npm cache
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      RD_REPO: t.repoDir, RD_STATE_DIR: t.stateDir, RD_HEALTH_URL: t.healthUrl,
      RD_ID: status.id, RD_STARTED_AT: String(status.startedAt),
      ...(t.production ? { RD_PRODUCTION: '1' } : { RD_FAKE_RESTART: t.fakeRestart! }),
    };
    if (t.unit) {
      // A unit name can only be running once, so systemd is a second lock.
      await run('systemd-run', [
        `--unit=${t.unit}`, '--collect', '--quiet', '--property=RuntimeMaxSec=1800',
        ...Object.entries(env).map(([k, v]) => `--setenv=${k}=${v}`),
        '/bin/bash', t.script,
      ]);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn('/bin/bash', [t.script], { env, detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
  }
}
