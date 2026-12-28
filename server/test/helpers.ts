import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { DEX, randomTeam, type ServerMessage, type ClientMessage } from '@arena/shared';
import { createAppServer, type AppOptions } from '../src/app';
import { MemoryStore } from '../src/store/memory';

export const SECRET = 'test-secret-test-secret-test-secret-0123';

export async function startServer(extra: Partial<AppOptions> = {}) {
  const store = new MemoryStore();
  const app = createAppServer({ store, secret: SECRET, authLimit: 1000, ...extra });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const port = (app.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  return {
    ...app,
    store,
    base,
    port,
    async api(method: string, path: string, body?: unknown, token?: string) {
      const res = await fetch(base + '/api' + path, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    async close() {
      app.hub.close();
      await new Promise((r) => app.server.close(r));
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;

export async function registerWithTeam(srv: TestServer, username: string, seed = 1) {
  const r = await srv.api('POST', '/register', { username, password: 'secret123' });
  const token = r.body.token as string;
  const team = randomTeam(DEX, seed, `${username} team`, { blockLegendary: true, blockMythical: true });
  const teamRes = await srv.api('POST', '/teams', team, token);
  if (teamRes.status !== 200 && teamRes.status !== 201) throw new Error(`registerWithTeam: ${JSON.stringify(teamRes.body)}`);
  return { token, teamId: teamRes.body.id as string };
}

/** Minimal WebSocket test client with a message inbox. */
export class TestClient {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  private waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];
  closed = false;

  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      const w = this.waiters.find((x) => x.pred(m));
      if (w) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      } else this.inbox.push(m);
    });
    this.ws.on('close', () => (this.closed = true));
  }
  open() {
    return new Promise<void>((r) => (this.ws.readyState === WebSocket.OPEN ? r() : this.ws.once('open', () => r())));
  }
  send(m: ClientMessage) {
    this.ws.send(JSON.stringify(m));
  }
  next<T extends ServerMessage['t']>(t: T, pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true, ms = 5000) {
    const p = (m: ServerMessage) => m.t === t && pred(m as Extract<ServerMessage, { t: T }>);
    const i = this.inbox.findIndex(p);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0] as Extract<ServerMessage, { t: T }>);
    return new Promise<Extract<ServerMessage, { t: T }>>((resolve, reject) => {
      const w: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void } = {
        pred: p,
        resolve: (m: ServerMessage) => { clearTimeout(timer); resolve(m as Extract<ServerMessage, { t: T }>); },
      };
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timeout waiting for ${t}`));
      }, ms);
      this.waiters.push(w);
    });
  }
  async login(token: string) {
    await this.open();
    this.send({ t: 'auth', token });
    return this.next('authed');
  }
  close() {
    this.ws.close();
  }
}
