#!/usr/bin/env bash
# The fixed redeploy procedure behind the admin "Redeploy" menu entry. Takes no arguments;
# the server (server/src/redeploy.ts) launches it OUTSIDE its own cgroup and passes:
#   RD_REPO        checkout to deploy
#   RD_STATE_DIR   status.json, redeploy.log, lock, deployed-lock.sha256
#   RD_HEALTH_URL  polled after the restart
#   RD_ID RD_STARTED_AT   identify this run in status.json
#   RD_PRODUCTION=1       real `systemctl restart`, honoured for the production checkout only
#   RD_FAKE_RESTART       development stand-in for the restart
set -uo pipefail

PROD_REPO=/home/mendes/github/games/pokemon-arena
SERVICE=creature-arena

is_production() { [ "${RD_PRODUCTION:-}" = 1 ] && [ "$RD_REPO" = "$PROD_REPO" ]; }

restart_service() {
  if is_production; then
    systemctl restart "$SERVICE"
  elif [ -n "${RD_FAKE_RESTART:-}" ]; then
    bash -c "$RD_FAKE_RESTART"
  else
    echo 'No restart method: not the production checkout and no fake hook.'
    return 1
  fi
}

STATE=running
STEP=starting
FROM=''
TO=''

write_status() { # <state> <message>
  STATE=$1
  S_STATE=$1 S_MESSAGE=$2 S_STEP=$STEP S_FROM=$FROM S_TO=$TO node -e '
    const fs = require("node:fs"), e = process.env;
    const done = e.S_STATE !== "running";
    const file = e.RD_STATE_DIR + "/status.json";
    fs.writeFileSync(file + ".tmp", JSON.stringify({
      id: e.RD_ID, state: e.S_STATE, step: e.S_STEP, message: e.S_MESSAGE,
      from: e.S_FROM, to: e.S_TO, startedAt: Number(e.RD_STARTED_AT),
      finishedAt: done ? Date.now() : null,
    }));
    fs.renameSync(file + ".tmp", file);'
}

fail() {
  echo "FAILED: $1"
  write_status failed "$1"
  exit 1
}

step() { # <name> <message>
  STEP=$1
  printf '\n=== %s — %s\n' "$(date -u +%H:%M:%SZ)" "$2"
  write_status running "$2"
}

main() {
  mkdir -p "$RD_STATE_DIR"
  exec 9>"$RD_STATE_DIR/lock"
  flock -n 9 || exit 3 # another run owns the status file
  exec >"$RD_STATE_DIR/redeploy.log" 2>&1
  trap '[ "$STATE" = running ] && write_status failed "The redeploy job was interrupted during: $STEP"' EXIT

  export GIT_TERMINAL_PROMPT=0 NO_COLOR=1 CI=1
  cd "$RD_REPO" || fail 'Checkout directory is missing'
  is_production || [ -n "${RD_FAKE_RESTART:-}" ] || fail 'No restart method configured'

  step git 'Fetching and fast-forwarding to origin/main'
  local branch dirty
  branch=$(git symbolic-ref --short -q HEAD) || branch='(detached)'
  [ "$branch" = main ] || fail "Refusing: the checkout is on '$branch', not main"
  dirty=$(git status --porcelain) || fail 'git status failed'
  [ -z "$dirty" ] || fail "Refusing: the checkout has uncommitted changes: $(echo "$dirty" | head -n 5 | tr '\n' ' ')"
  FROM=$(git rev-parse --short HEAD)
  git fetch origin 9>&- || fail 'git fetch failed'
  git merge-base --is-ancestor HEAD origin/main || git merge-base --is-ancestor origin/main HEAD \
    || fail 'Refusing: local main and origin/main have diverged'
  git merge --ff-only origin/main 9>&- || fail 'git merge --ff-only failed'
  TO=$(git rev-parse --short HEAD)

  local hash_file="$RD_STATE_DIR/deployed-lock.sha256" hash
  hash=$(sha256sum package-lock.json | cut -d' ' -f1) || fail 'package-lock.json is missing'
  if [ ! -d node_modules ] || [ "$(cat "$hash_file" 2>/dev/null)" != "$hash" ]; then
    step install 'Installing dependencies (npm ci)'
    rm -f "$hash_file" # node_modules is about to change: trust no old hash if this run fails
    npm ci --include=dev --no-audit --no-fund 9>&- </dev/null || fail 'npm ci failed'
  fi

  step test 'Running the test suite (npm test)'
  npm test 9>&- </dev/null || fail 'Tests failed — nothing was deployed, the old version keeps running'

  step build 'Building (npm run build)'
  npm run build 9>&- </dev/null || fail 'Build failed — the service was not restarted'

  step restart 'Restarting the service'
  restart_service 9>&- </dev/null || fail 'The service restart failed'

  step health 'Waiting for the new server to answer'
  local i
  for i in $(seq 1 60); do
    if curl -fsS --max-time 2 "$RD_HEALTH_URL" >/dev/null 2>&1; then
      echo "$hash" >"$hash_file"
      STEP='done'
      write_status success "Redeployed $TO"
      return 0
    fi
    sleep 1
  done
  fail 'The server did not come back within 60s of the restart'
}

# Sourcing (tests) only defines the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main; fi
