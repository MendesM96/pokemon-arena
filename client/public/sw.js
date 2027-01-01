// Creature Arena service worker.
// - Precaches the app shell (offline-capable start page).
// - Cache-first ONLY for content-addressed assets (Vite's hashed bundles; sprite/item icons
//   carry a `?v=` content-hash query — a cached hit is always the same bytes).
// - Network-first for the unhashed mutable root files (style.css, manifest, icons) so a
//   deployed change actually reaches installed PWAs (see UNHASHED below).
// - Network-only for /api and everything else: API data must be fresh, and WebSocket
//   handshakes are never intercepted by a service worker.
// Bump VERSION whenever the shell or this file changes: the new worker activates with
// skipWaiting + clients.claim() on the very next load, so one reload applies an update
// (the old "reload twice" came from the app shell being served with an HTTP cache of 1h —
// the first reload fetched a stale shell from the browser cache, only the second got the
// new files; the SW replaces that with its own versioned cache and network-first pages).
const VERSION = 'v2';
const SHELL_CACHE = `arena-shell-${VERSION}`;
const ASSET_CACHE = `arena-assets-${VERSION}`;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/style.css',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-192.png', '/icons/icon-maskable-512.png'];
// Root files whose names carry NO content hash (the stylesheet, the manifest, the icons):
// the browser can never tell a new copy from an old one by name, so these are REVALIDATED
// on every load (network-first with a cached fallback) — cache-first here would pin an
// installed PWA to yesterday's stylesheet for as long as the cache lives.
const UNHASHED = new Set(['', '/index.html', '/manifest.webmanifest', '/style.css',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-192.png', '/icons/icon-maskable-512.png']);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== SHELL_CACHE && name !== ASSET_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // API writes go straight to the network
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache API responses
  // WebSocket handshakes are not routed through fetch handlers; nothing to skip here.
  if (req.mode === 'navigate') {
    // App shell: network first (updates apply on the next load), cached copy offline.
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(SHELL_CACHE);
        cache.put(req, res.clone());
        return res;
      } catch {
        const cached = await caches.match(req);
        return cached ?? caches.match('/index.html');
      }
    })());
    return;
  }
  // Unhashed mutable files (see UNHASHED): network-first, cache updated on success,
  // cached copy only as the offline fallback.
  if (UNHASHED.has(url.pathname)) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch {
        const cached = await caches.match(req);
        return cached ?? new Response('', { status: 504, statusText: 'offline' });
      }
    })());
    return;
  }
  // Hashed same-origin static assets: cache-first (hashed names / ?v= queries make this safe).
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const cache = await caches.open(ASSET_CACHE);
        cache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response('', { status: 504, statusText: 'offline' });
    }
  })());
});

// ---------------------------------------------------------------- battle notifications
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    /* keep the default text */
  }
  const title = typeof payload.title === 'string' ? payload.title : 'Creature Arena';
  const body = typeof payload.body === 'string' ? payload.body : 'Something happened in the arena.';
  const url = typeof payload.url === 'string' ? payload.url : '/';
  event.waitUntil((async () => {
    // A visible, focused app window already shows invites in the lobby — do not nag.
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (clients.some((c) => c.visibilityState === 'visible' && c.focused)) return;
    await self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-maskable-192.png',
      tag: 'arena-invite', // one notification per pending invite, newest wins
      data: { url },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clients) {
      if ('focus' in c) {
        await c.focus();
        if (c.navigate) await c.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
