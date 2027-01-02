// A THROWAWAY "production" for exercising deploy/redeploy.sh: a bare origin, a checkout on
// main with trivial install/test/build steps, and a control file that steers the test step
// ("ok", "fail", or "sleep <ms>"). Nothing here touches a real service.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function makeRedeployFixture(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-redeploy-'))) {
  const origin = path.join(dir, 'origin.git');
  const repo = path.join(dir, 'checkout');
  const control = path.join(dir, 'control');
  const restarts = path.join(dir, 'restarts');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, stdio: 'pipe' });
  const write = (root, file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };

  fs.mkdirSync(repo, { recursive: true });
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, '.gitignore', 'node_modules/\ndist/\n');
  write(repo, 'dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }));
  write(repo, 'package.json', JSON.stringify({
    name: 'fixture', version: '1.0.0', dependencies: { dep: 'file:dep' },
    scripts: { test: 'node test.cjs', build: 'node build.cjs' },
  }));
  write(repo, 'test.cjs', `const c = require('node:fs').readFileSync(${JSON.stringify(control)}, 'utf8').trim();
const ms = /^sleep (\\d+)$/.exec(c);
if (ms) setTimeout(() => console.log('tests passed'), Number(ms[1]));
else if (c === 'fail') { console.log('1 test failed'); process.exit(1); }
else console.log('tests passed');\n`);
  write(repo, 'build.cjs', "require('node:fs').mkdirSync('dist', { recursive: true });\n");
  execFileSync('npm', ['install', '--package-lock-only', '--no-audit', '--no-fund'], { cwd: repo, stdio: 'pipe' });
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'one');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  fs.writeFileSync(control, 'ok');

  /** Publishes a new commit on origin/main without moving the checkout. */
  const publish = (name) => {
    const other = fs.mkdtempSync(path.join(dir, 'other-'));
    git(dir, 'clone', '-q', origin, other);
    write(other, name, name);
    git(other, 'add', '-A');
    git(other, 'commit', '-qm', name);
    git(other, 'push', '-q', 'origin', 'main');
  };

  return {
    dir, repo, origin, control, restarts, git, write, publish,
    setTests: (mode) => fs.writeFileSync(control, mode),
    fakeRestart: `echo restart >> '${restarts}'`,
    restartCount: () => (fs.existsSync(restarts) ? fs.readFileSync(restarts, 'utf8').trim().split('\n').length : 0),
  };
}

// `node tools/redeploy-fixture.mjs <dir>` prints the environment for a dev server.
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const dir = path.resolve(process.argv[2]);
  fs.mkdirSync(dir, { recursive: true });
  const f = makeRedeployFixture(dir);
  console.log(`REDEPLOY_DEV_REPO=${f.repo}\nREDEPLOY_DEV_RESTART="${f.fakeRestart}"\nREDEPLOY_DEV_STATE=${path.join(dir, 'state')}`);
}
