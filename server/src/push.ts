import fs from 'node:fs';
import path from 'node:path';
import * as webpushModule from 'web-push';
import type { PushSubscriptionRecord } from './store/types';

// web-push is CommonJS: pick the namespace object itself or its default interop.
const webpush = ((webpushModule as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * VAPID keys: env wins (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT); when they are
 * absent, a fresh keypair is generated once and persisted to a server data file so the same
 * subscription keys keep working across restarts. The file lives under server/data/
 * (gitignored) — nothing in any .env is read or written.
 */
export function resolvePushConfig(env: NodeJS.ProcessEnv = process.env, dataDir = path.resolve(import.meta.dirname, '../data')): PushConfig | null {
  const file = path.join(dataDir, 'vapid.json');
  let privateKey = env.VAPID_PRIVATE_KEY?.trim();
  let publicKey = env.VAPID_PUBLIC_KEY?.trim();
  let subject = env.VAPID_SUBJECT?.trim() || 'mailto:admin@creature-arena.local';
  if (privateKey && publicKey) return { privateKey, publicKey, subject };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { publicKey?: string; privateKey?: string; subject?: string };
    publicKey ??= saved.publicKey;
    privateKey ??= saved.privateKey;
    if (saved.subject) subject = saved.subject;
    if (publicKey && privateKey) return { privateKey, publicKey, subject };
  } catch {
    /* no saved file yet */
  }
  const keys = webpush.generateVAPIDKeys();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...keys, subject }, null, 2) + '\n');
  console.log(`[push] generated VAPID keys -> ${path.relative(process.cwd(), file)}`);
  return { privateKey: keys.privateKey, publicKey: keys.publicKey, subject };
}

/** The server-side part of Web Push: stores nothing itself, only sends through the store. */
export class PushSender {
  /** Injectable for tests: the actual web-push send (a spy replaces it). */
  sendPush: (sub: PushSubscriptionRecord, payload: unknown) => Promise<void>;
  enabled: boolean;
  /** VAPID public key the API hands to browsers; null when push is disabled. */
  readonly publicKey: string | null;

  constructor(private store: StoreLike, cfg: PushConfig | null, options: { subject?: string; maxRetries?: number } = {}) {
    this.enabled = !!cfg;
    this.publicKey = cfg?.publicKey ?? null;
    if (cfg) {
      webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    this.sendPush = async (sub, payload) => {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
      );
    };
    } else {
      console.warn('[push] no VAPID keys; battle notifications are disabled');
      this.sendPush = async () => {};
    }
  }

  /** Lists the user's stored subscriptions and pushes to each; gone endpoints (404/410) are
   *  pruned from the store so stale subscriptions do not pile up. Failures never throw back
   *  into game flow — a notification may not be delivered, the battle must not care. */
  async notify(userId: string, payload: unknown) {
    if (!this.enabled) return;
    let subs: PushSubscriptionRecord[];
    try {
      subs = await this.store.listPushSubscriptions(userId);
    } catch (err) {
      console.error('[push] listing subscriptions failed', err);
      return;
    }
    await Promise.allSettled(subs.map(async (sub) => {
      try {
        await this.sendPush(sub, payload);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await this.store.deletePushSubscription(userId, sub.endpoint).catch(() => {});
        else console.error(`[push] send failed (${status ?? 'no status'}) endpoint=${sub.endpoint.slice(0, 48)}...`);
      }
    }));
  }
}

interface StoreLike {
  listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  deletePushSubscription(userId: string, endpoint: string): Promise<void>;
}
