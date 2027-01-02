#!/usr/bin/env bash
# Dev-stack helper for e2e/supreme-pressure.mjs: restarts the memory-store server + vite
# client on 2567/5174 (falls back to 2597/5204 if taken), waits for both ports, runs the probe.
set -u
cd "$(dirname "$0")/.."
S_PORT=2567; C_PORT=5174
if ss -ltn | grep -q ":$S_PORT "; then S_PORT=2597; fi
if ss -ltn | grep -q ":$C_PORT "; then C_PORT=5204; fi
echo "ports: server $S_PORT client $C_PORT"
pkill -f "tsx server/src/index.ts" 2>/dev/null
pkill -f "vite" 2>/dev/null
sleep 2
ENV_FILE=/dev/null STORE=memory PORT=$S_PORT npx tsx server/src/index.ts > /tmp/opencode/server.log 2>&1 &
S_PID=$!
echo "server pid $S_PID"
(cd client && ARENA_SERVER=http://127.0.0.1:$S_PORT npx vite --port $C_PORT --strictPort > /tmp/opencode/client.log 2>&1) &
C_PID=$!
echo "client pid $C_PID"
for i in $(seq 1 30); do
  sleep 1
  if ss -ltn | grep -q ":$S_PORT " && ss -ltn | grep -q ":$C_PORT "; then break; fi
done
ss -ltn | grep -E ":$S_PORT |:$C_PORT " || { echo "stack failed to come up"; exit 1; }
node e2e/supreme-pressure.mjs "http://127.0.0.1:$C_PORT" "${1:-e2e/shots-supreme-pressure}"
STATUS=$?
kill $S_PID $C_PID 2>/dev/null
sleep 1
pkill -f "tsx server/src/index.ts" 2>/dev/null
pkill -f "vite" 2>/dev/null
echo "probe exit: $STATUS"
exit $STATUS
