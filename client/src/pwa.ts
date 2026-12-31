// PWA plumbing: service-worker registration and the "Install app" affordance.
// Progressive enhancement: without a service worker (or without the install prompt
// event) the game stays fully playable — the install button simply never shows.

/** True when the app is already running installed/standalone (no install chip needed). */
export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as { standalone?: boolean }).standalone === true;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners: ((e: BeforeInstallPromptEvent) => void)[] = [];

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Fires the listener with the captured install prompt (once one exists), so the lobby
 *  can show its affordance; returns an unregister function. */
export function onInstallAvailable(fn: (e: BeforeInstallPromptEvent) => void): () => void {
  if (deferred) fn(deferred);
  listeners.push(fn);
  return () => listeners.splice(listeners.indexOf(fn), 1);
}

/** Shows the browser's native install dialog. Resolves to whether the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') localStorage.setItem('arena.installed', '1');
  return outcome === 'accepted';
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('service worker unavailable', err);
    });
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data === 'arena:sw-updated') window.location.reload();
    });
  });
  // An update waits in `waiting` only if we told the SW not to skipWaiting; we do
  // skipWaiting, so a reload simply picks the newest version up.
}

export function initInstallButton(button: HTMLElement) {
  const evaluate = () => {
    // Hidden once installed (or when running standalone); a dismiss counts as
    // "don't ask again" until the next visit — never nag.
    button.hidden = !deferred || isStandalone() || localStorage.getItem('arena.installed') === '1';
  };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    for (const fn of listeners.splice(0)) fn(deferred);
    evaluate();
  });
  window.addEventListener('appinstalled', () => {
    localStorage.setItem('arena.installed', '1');
    deferred = null;
    button.hidden = true;
  });
  button.addEventListener('click', async () => {
    button.hidden = true; // one shot per visit; reappears on the next page load
    await promptInstall();
  });
  evaluate();
}
