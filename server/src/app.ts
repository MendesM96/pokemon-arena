import type { Redeployer } from './redeploy';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createApi } from './api';
import type { TeamRules } from '@arena/shared';
import { Hub, type HubOptions } from './hub';
import type { Store } from './store/types';
import { UserService } from './users';

export interface AppOptions {
  store: Store;
  secret: string;
  clientDist?: string;
  hub?: Partial<HubOptions>;
  authLimit?: number;
  rules?: TeamRules;
  /** VAPID public key served from /api/push/vapid-public-key (null/omitted = push off). */
  vapidPublicKey?: string | null;
  /** Admin self-service redeploy (null/absent = unavailable). */
  redeploy?: Redeployer | null;
}

/** Builds the HTTP server: /api (REST), /ws (WebSocket) and the built client. */
export function createAppServer(opts: AppOptions) {
  const users = new UserService(opts.store);
  const hub = new Hub({ store: opts.store, secret: opts.secret, rules: opts.rules, ...opts.hub });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use('/api', createApi({
    store: opts.store, users, secret: opts.secret, authLimit: opts.authLimit, rules: opts.rules,
    adminTraces: (battleId) => {
      const session = hub.battleById(battleId);
      return session ? session.damageTraces() : null;
    },
    redeploy: opts.redeploy,
    vapidPublicKey: opts.vapidPublicKey ?? opts.hub?.push?.publicKey ?? null,
  }));

  if (opts.clientDist && fs.existsSync(path.join(opts.clientDist, 'index.html'))) {
    app.use(express.static(opts.clientDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(opts.clientDist!, 'index.html')));
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws')) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws));
  });
  server.on('close', () => hub.close());
  return { server, hub, app, users };
}
