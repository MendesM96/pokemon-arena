import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerWithTeam, startServer, TestClient, type TestServer } from './helpers';
import { PushSender, resolvePushConfig } from '../src/push';
import * as webpushModule from 'web-push';
import type { PushSubscriptionRecord } from '../src/store/types';

// Real-shaped VAPID keys for the tests (web-push validates them on setVapidDetails).
const webpush = ((webpushModule as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;
const VAPID = webpush.generateVAPIDKeys();

let srv: TestServer;
let clients: TestClient[] = [];
const cleanups: (() => void)[] = [];

beforeEach(async () => {
  srv = await startServer();
  clients = [];
});
afterEach(async () => {
  for (const c of clients) c.close();
  await srv.close();
  for (const fn of cleanups.splice(0)) fn();
  vi.restoreAllMocks();
});

function fakeSub(endpointPath: string) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${endpointPath}`,
    keys: { p256dh: `key-${endpointPath}`, auth: `auth-${endpointPath}` },
  };
}

async function player(name: string) {
  const { token, teamId } = await registerWithTeam(srv, name, 1);
  const c = new TestClient(srv.port);
  clients.push(c);
  await c.login(token);
  return { c, token, teamId };
}

// ---------------------------------------------------------------- store

describe('push subscription store (memory)', () => {
  it('inserts, dedupes (update), lists per user and unsubscribes only that endpoint', async () => {
    const users = new Map((await srv.store.listPushSubscriptions('nope')).map(() => []));
    void users;
    const { token } = await registerWithTeam(srv, 'pushstore_a');
    const me = await srv.api('GET', '/me', undefined, token);
    const user = await srv.store.getUserByName(me.body.username);
    const ep1 = fakeSub('device-1');
    const ep2 = fakeSub('device-2');

    await srv.api('POST', '/push/subscribe', { endpoint: ep1.endpoint, keys: ep1.keys }, token);
    await srv.api('POST', '/push/subscribe', { endpoint: ep2.endpoint, keys: ep2.keys }, token);
    let subs = await srv.store.listPushSubscriptions(user!.id);
    expect(subs.map((s) => s.endpoint).sort()).toEqual([ep1.endpoint, ep2.endpoint].sort());

    // Re-subscribing the same endpoint updates it (dedupe, keys replaced, no duplicate row).
    const updated = fakeSub('device-1');
    updated.keys = { p256dh: 'key-rotated', auth: 'auth-rotated' };
    await srv.api('POST', '/push/subscribe', { endpoint: updated.endpoint, keys: updated.keys }, token);
    subs = await srv.store.listPushSubscriptions(user!.id);
    expect(subs).toHaveLength(2);
    const mine = subs.find((s) => s.endpoint === ep1.endpoint)!;
    expect(mine.p256dh).toBe('key-rotated');
    expect(mine.auth).toBe('auth-rotated');

    // Unsubscribing removes ONLY that endpoint.
    await srv.api('DELETE', '/push/unsubscribe', { endpoint: ep1.endpoint, keys: ep1.keys }, token);
    subs = await srv.store.listPushSubscriptions(user!.id);
    expect(subs.map((s) => s.endpoint)).toEqual([ep2.endpoint]);

    // Subscriptions are strictly per user.
    const other = await registerWithTeam(srv, 'pushstore_b');
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('other').endpoint, keys: fakeSub('other').keys }, other.token);
    expect((await srv.store.listPushSubscriptions(user!.id)).map((s) => s.endpoint)).toEqual([ep2.endpoint]);
  });

  it('requires auth and validates the subscription shape', async () => {
    const bad = await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('x').endpoint, keys: fakeSub('x').keys });
    expect(bad.status).toBe(401);
    const { token } = await registerWithTeam(srv, 'pushvalid_a');
    const http = await srv.api('POST', '/push/subscribe', { endpoint: 'http://insecure/x', keys: { p256dh: 'k', auth: 'a' } }, token);
    expect(http.status).toBe(400);
    const nokeys = await srv.api('POST', '/push/subscribe', { endpoint: 'https://fcm/x' }, token);
    expect(nokeys.status).toBe(400);
    const keyRes = await srv.api('GET', '/push/vapid-public-key');
    expect('publicKey' in keyRes.body).toBe(true);
  });
});

// ---------------------------------------------------------------- invite path

describe('battle-invite push', () => {
  it('sends only to subscribed users, with a tiny payload, when no battle is open', async () => {
    const sent: { sub: PushSubscriptionRecord; payload: unknown }[] = [];
    const sender = new PushSender(srv.store, { publicKey: VAPID.publicKey, privateKey: VAPID.privateKey, subject: 'mailto:t' });
    sender.sendPush = async (sub, payload) => { sent.push({ sub, payload }); };
    srv.hub['opts'].push = sender;

    const a = await player('pushinvite_a'); // gets challenged
    const b = await player('pushinvite_b'); // challenges
    // a is NOT subscribed: no push must happen.
    await b.c.send({ t: 'challenge', to: 'pushinvite_a', format: 'singles', teamId: b.teamId });
    await a.c.next('challengeReceived');
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(0);

    // Subscribe a's device, then a second device; re-challenge must push to both.
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('a-1').endpoint, keys: fakeSub('a-1').keys }, a.token);
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('a-2').endpoint, keys: fakeSub('a-2').keys }, a.token);
    b.c.send({ t: 'cancelChallenge' });
    await a.c.next('challengeClosed');
    b.c.send({ t: 'challenge', to: 'pushinvite_a', format: 'doubles', teamId: b.teamId });
    await a.c.next('challengeReceived');
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(2);
    expect(sent.map((s) => s.sub.endpoint).sort()).toEqual([fakeSub('a-1').endpoint, fakeSub('a-2').endpoint].sort());
    for (const { payload } of sent) {
      expect(payload).toMatchObject({ title: 'Battle invite', body: 'pushinvite_b challenges you to Doubles!', url: '/' });
      expect(JSON.stringify(payload).length).toBeLessThan(200); // tiny
    }

    // b was never subscribed and must never receive anything.
    expect(sent.every((s) => s.sub.endpoint.includes('a-'))).toBe(true);
  });

  it('does not push when the target is already in a battle', async () => {
    const sent: unknown[] = [];
    const sender = new PushSender(srv.store, { publicKey: VAPID.publicKey, privateKey: VAPID.privateKey, subject: 'mailto:t' });
    sender.sendPush = async (sub, payload) => { sent.push({ sub, payload }); };
    srv.hub['opts'].push = sender;

    const a = await player('pushbusy_a');
    const b = await player('pushbusy_b');
    const c = await player('pushbusy_c');
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('busy').endpoint, keys: fakeSub('busy').keys }, a.token);
    // b and c both queue -> they get matched into a battle.
    b.c.send({ t: 'queue', format: 'singles', teamId: b.teamId });
    c.c.send({ t: 'queue', format: 'singles', teamId: c.teamId });
    await b.c.next('battle');
    await c.c.next('battle');
    await new Promise((r) => setTimeout(r, 30));
    const countBefore = sent.length;
    expect(countBefore).toBe(0); // queue matching itself never pushes

    // a challenges the busy b -> the hub errors out and no push is attempted.
    await a.c.send({ t: 'challenge', to: 'pushbusy_b', format: 'singles', teamId: a.teamId });
    await a.c.next('error', (m) => /battle/.test(m.message));
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- VAPID config

describe('VAPID key resolution', () => {
  it('uses env keys when present', () => {
    const cfg = resolvePushConfig({ VAPID_PUBLIC_KEY: 'pub-env', VAPID_PRIVATE_KEY: 'priv-env' }, path.join(os.tmpdir(), 'unused-vapid'));
    expect(cfg).toEqual({ publicKey: 'pub-env', privateKey: 'priv-env', subject: 'mailto:admin@creature-arena.local' });
  });

  it('generates and persists a keypair to a data file when env is absent, and reuses it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vapid-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const first = resolvePushConfig({}, dir);
    expect(first).not.toBeNull();
    expect(first!.publicKey).toMatch(/^[A-Za-z0-9_-]+$/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'vapid.json'), 'utf8'));
    expect(saved.publicKey).toBe(first!.publicKey);
    const second = resolvePushConfig({}, dir); // no env, same file -> same keys
    expect(second!.publicKey).toBe(first!.publicKey);
    expect(second!.privateKey).toBe(first!.privateKey);
  });

  it('web-push send failures prune gone subscriptions (404/410) but keep live ones', async () => {
    const { token } = await registerWithTeam(srv, 'pushprune_a');
    const me = await srv.api('GET', '/me', undefined, token);
    const user = await srv.store.getUserByName(me.body.username);
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('gone').endpoint, keys: fakeSub('gone').keys }, token);
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('live').endpoint, keys: fakeSub('live').keys }, token);
    const sender = new PushSender(srv.store, { publicKey: VAPID.publicKey, privateKey: VAPID.privateKey, subject: 'mailto:t' });
    sender.sendPush = async (sub) => {
      if (sub.endpoint.includes('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    };
    await sender.notify(user!.id, { title: 'Battle invite', body: 'x', url: '/' });
    const subs = await srv.store.listPushSubscriptions(user!.id);
    expect(subs.map((s) => s.endpoint)).toEqual([fakeSub('live').endpoint]);
  });

  it('a disabled sender (no VAPID config) never sends', async () => {
    const sender = new PushSender(srv.store, null);
    expect(sender.enabled).toBe(false);
    expect(sender.publicKey).toBeNull();
    const { token } = await registerWithTeam(srv, 'pushdisabled_a');
    await srv.api('POST', '/push/subscribe', { endpoint: fakeSub('d').endpoint, keys: fakeSub('d').keys }, token);
    await expect(sender.notify('whatever', { title: 'x' })).resolves.toBeUndefined();
  });
});
