// Battle notifications: the client side of Web Push.
// The flow is progressive enhancement, fully optional:
//   settings toggle ON  -> permission asked (only then) -> pushManager.subscribe with the
//   server's VAPID public key -> POST /api/push/subscribe (a stored subscription IS the opt-in)
//   settings toggle OFF -> DELETE /api/push/unsubscribe for this device only.
// The game never depends on any of this succeeding.
import { api, ApiError, session } from './net/api';

const TOGGLE_KEY = 'arena.battlenotify';

/** The persisted settings toggle (what the user last chose; the actual server-side opt-in
 *  is the subscription row). */
export function battleNotifyToggle(): boolean {
  return localStorage.getItem(TOGGLE_KEY) === '1';
}

function base64UrlToBytes(v: string): Uint8Array<ArrayBuffer> {
  const s = v.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface SubscribeResult {
  ok: boolean;
  /** A short human explanation when it failed (permission denied, no support, server off). */
  why?: string;
}

/** Asks permission only when needed, then subscribes and registers with the server. */
export async function subscribeBattleNotifications(): Promise<SubscribeResult> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, why: 'This browser does not support push notifications.' };
  }
  if (typeof Notification === 'undefined') {
    return { ok: false, why: 'This browser does not support notifications.' };
  }
  let permission = Notification.permission;
  if (permission === 'denied') {
    return { ok: false, why: 'Notifications are blocked for this site — re-enable them in the browser settings, then switch this on again.' };
  }
  if (permission === 'default') {
    permission = await Notification.requestPermission();
    if (permission !== 'granted') return { ok: false, why: 'No permission granted — battle notifications stay off.' };
  }
  try {
    const { publicKey } = await api.vapidPublicKey();
    if (!publicKey) return { ok: false, why: 'The server does not send battle notifications right now.' };
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub = existing ?? await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey),
    });
    await api.pushSubscribe(sub.toJSON());
    return { ok: true };
  } catch (e) {
    return { ok: false, why: e instanceof ApiError ? e.message : 'Could not subscribe to battle notifications.' };
  }
}

/** Toggle-off: forget this device's subscription server-side (best effort). */
export async function unsubscribeBattleNotifications(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.pushUnsubscribe(sub.toJSON());
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    /* the toggle is client state first; the stale server row is pruned on the next push */
  }
}

/** The whole toggle flow used by the settings row. Returns the resulting state + note. */
export async function setBattleNotifications(on: boolean): Promise<{ ok: boolean; why?: string }> {
  localStorage.setItem(TOGGLE_KEY, on ? '1' : '0');
  if (!session.token) return { ok: on }; // logged-out: toggle persisted, nothing else to do
  if (!on) {
    await unsubscribeBattleNotifications();
    return { ok: true };
  }
  const r = await subscribeBattleNotifications();
  if (!r.ok) localStorage.setItem(TOGGLE_KEY, '0'); // keep the switch honest with reality
  return r;
}
