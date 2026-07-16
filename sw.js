/* CaseBoard — service worker.
 *
 * Versioning: the page registers this file as `sw.js?v=<APP_VERSION>`, so the
 * version lives in our own URL. A version bump changes the registration URL,
 * which the browser treats as a new worker → install fires → the page shows
 * its "Update ready" toast. The cache name carries the same version so
 * activate() can drop every older cache.
 *
 * Strategy: network-first for navigations, cache-first for assets. The app is
 * one self-contained HTML file: if the shell itself were cache-first, a cached
 * page would re-register the old ?v= forever and no update could ever land.
 * Network-first keeps deploys instant while the cache copy still guarantees
 * full offline operation.
 *
 * v2.11.1 auth resilience: the staff host sits behind HTTP basic auth. A
 * navigation fetch that hits a 401 used to hand the raw "Unauthorized" body to
 * the window — or hang forever behind Chromium's auth dialog in a standalone
 * PWA window (the 2026-07-16 "upgrade crashed" incident). Navigations now race
 * the network against a short timer and fall back to the cached shell on
 * 401/403, other non-200s, errors, or a hung dialog. The worker tells the page
 * when auth is the blocker so it can show a deliberate "Sign in" banner.
 */
'use strict';

const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'ptm-' + VERSION;
const NAV_NET_WAIT_MS = 3500; // how long a navigation waits on the network before the cached shell wins

let AUTH_NEEDED = false; // last observed auth state; pages query it via 'AUTH_STATUS?'
function authBroadcast(needed) {
  AUTH_NEEDED = needed;
  self.clients.matchAll({ type: 'window' }).then((cs) =>
    cs.forEach((c) => c.postMessage({ type: needed ? 'ptm-auth-needed' : 'ptm-auth-ok' })));
}
const ASSETS = [
  './',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  // No skipWaiting here: the page decides when to activate (update toast).
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ptm-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  // Boot race: the page may attach its listener after a broadcast fired — let it ask.
  else if (e.data === 'AUTH_STATUS?' && e.source)
    e.source.postMessage({ type: AUTH_NEEDED ? 'ptm-auth-needed' : 'ptm-auth-ok' });
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  // Navigations: network-first (so a deployed update is picked up on the next
  // online load), falling back to the cached shell when offline, when the host
  // answers 401/403 (basic auth, no cached credentials), or when the fetch hangs
  // behind a pending auth dialog. A late 200 still gets cached and clears the
  // auth banner, so completing the login heals everything without a re-wedge.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      caches.match('./', { ignoreSearch: true }).then((cached) => {
        const net = fetch(e.request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./', copy));
            authBroadcast(false);
            return res;
          }
          if (res && (res.status === 401 || res.status === 403)) authBroadcast(true);
          return cached || res; // any non-200: prefer the working saved shell
        }).catch(() => cached || Response.error());
        if (!cached) return net; // nothing saved yet (first-ever visit): let the network decide
        return Promise.race([net, new Promise((r) => setTimeout(() => r(cached), NAV_NET_WAIT_MS))]);
      })
    );
    return;
  }

  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((res) => {
        // Opportunistically cache same-origin 200s (e.g. future assets).
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      });
    })
  );
});
