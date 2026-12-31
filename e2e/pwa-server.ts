// DEV-ONLY launcher for e2e/pwa-install.mjs (never run in production): the real server
// (createAppServer, memory store) on PORT with Web Push enabled, but the actual
// web-push send is replaced by a recorder (no real FCM keys are touched), plus a
// localhost control endpoint on CONTROL_PORT that can (1) seed a user + team for the
// challenger side of the invite path, (2) dump the recorded push sends (/pushlog) and
// (3) dump the stored subscriptions (/pushsubs).
import crypto from 'node:crypto';
import http from 'node:http';
import * as webpushModule from 'web-push';
import { createAppServer } from '../server/src/app';
import { signToken } from '../server/src/auth';
import { PushSender } from '../server/src/push';
import { MemoryStore } from '../server/src/store/memory';
import { DEX, randomTeam } from '../shared/src/index';

const webpush = ((webpushModule as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;
const PORT = Number(process.env.PORT ?? 2577);
const CONTROL_PORT = Number(process.env.CONTROL_PORT ?? 2578);

const store = new MemoryStore();
await store.init();
const secret = crypto.randomBytes(32).toString('hex');

// Real-shaped VAPID keys (the browser needs a valid key for pushManager.subscribe); the
// SEND itself is the spy below — nothing ever leaves the machine.
const keys = webpush.generateVAPIDKeys();
const push = new PushSender(store, { ...keys, subject: 'mailto:e2e@creature-arena.local' });
const sent: { endpoint: string; payload: unknown; at: number }[] = [];
push.sendPush = async (sub, payload) => { sent.push({ endpoint: sub.endpoint, payload, at: Date.now() }); };

const { server } = createAppServer({ store, secret, vapidPublicKey: push.publicKey, hub: { push } });
server.listen(PORT, '127.0.0.1', () => console.log(`[pwa-proof] arena on http://127.0.0.1:${PORT} (memory store, push send SPY)`));

const control = http.createServer(async (req, res) => {
  const send = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  if (req.method === 'GET' && req.url === '/pushlog') return send(200, { sent });
  if (req.method === 'GET' && req.url === '/pushsubs') {
    const rows: Record<string, unknown>[] = [];
    const map = (store as unknown as { pushSubscriptions: Map<string, Map<string, unknown>> }).pushSubscriptions;
    for (const [userId, subs] of map) {
      const username = (await store.getUser(userId))?.username;
      for (const endpoint of subs.keys()) rows.push({ userId, username, endpoint });
    }
    return send(200, { rows });
  }
  if (req.method === 'POST' && req.url === '/seed-user') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      try {
        const { username } = JSON.parse(body) as { username?: string };
        if (!username || !/^[a-zA-Z0-9_]{3,24}$/.test(username)) return send(400, { error: 'bad username' });
        const existing = await store.getUserByName(username);
        const userId = existing?.id ?? crypto.randomUUID();
        if (!existing) await store.insertUser({ id: userId, username, passwordHash: 'seeded', createdAt: Date.now() });
        const team = randomTeam(DEX, 1, `${username} team`, { blockLegendary: true, blockMythical: true });
        const teamId = crypto.randomUUID();
        const now = Date.now();
        await store.putTeam({ id: teamId, userId, name: team.name, members: team.members, createdAt: now, updatedAt: now });
        send(200, { token: signToken(secret, userId), teamId, username, userId });
      } catch (err) {
        send(500, { error: String(err) });
      }
    });
    return;
  }
  send(404, { error: 'not found' });
});
control.listen(CONTROL_PORT, '127.0.0.1', () => console.log(`[pwa-proof] control on http://127.0.0.1:${CONTROL_PORT}`));
