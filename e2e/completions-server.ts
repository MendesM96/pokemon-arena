// DEV-ONLY launcher for e2e/completions.mjs (never run in production): the real server
// (createAppServer, memory store) on PORT plus a localhost control endpoint on CONTROL_PORT whose
// only capability is force-completing a gauntlet run THROUGH THE STORE API (the same
// store.saveCompletion the hub calls on a won run) so the proof does not have to autopilot five
// Hard battles. The token is verified with this launcher's own secret, so a completion can only
// be forced for the user that owns the token.
import crypto from 'node:crypto';
import http from 'node:http';
import { createAppServer } from '../server/src/app';
import { verifyToken } from '../server/src/auth';
import { MemoryStore } from '../server/src/store/memory';

const PORT = Number(process.env.PORT ?? 2567);
const CONTROL_PORT = Number(process.env.CONTROL_PORT ?? 2568);

const store = new MemoryStore();
await store.init();
const secret = crypto.randomBytes(32).toString('hex');

const { server } = createAppServer({ store, secret });
server.listen(PORT, '127.0.0.1', () => console.log(`[proof-server] arena on http://127.0.0.1:${PORT} (memory store)`));

const control = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/complete') {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    try {
      const { token, challengeId, difficulty } = JSON.parse(body) as { token?: string; challengeId?: string; difficulty?: 'easy' | 'medium' | 'hard' };
      const payload = verifyToken(secret, token ?? '');
      if (!payload || !challengeId || !['easy', 'medium', 'hard'].includes(difficulty ?? '')) {
        res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"bad request"}');
        return;
      }
      await store.saveCompletion({ userId: payload.uid, challengeId, difficulty, completedAt: Date.now() });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(`{"error":"${String(err).slice(0, 80)}"}`);
    }
  });
});
control.listen(CONTROL_PORT, '127.0.0.1', () => console.log(`[proof-server] control on http://127.0.0.1:${CONTROL_PORT} (localhost only)`));

const shutdown = async () => {
  server.close();
  control.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
