/**
 * TipSplit — sw.js  (Service Worker)
 * ─────────────────────────────────────────────────────────────
 * Implements a Cache-First offline strategy.
 *
 * Strategy:
 *   1. On INSTALL  → pre-cache every app shell asset.
 *   2. On ACTIVATE → delete old caches from previous versions.
 *   3. On FETCH    → serve from cache first; fall back to
 *                    the network only when the asset isn't
 *                    cached yet, then cache the response for
 *                    next time.
 *
 * This guarantees the app loads instantly in the diner's
 * basement even after the browser cache has been cleared.
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

/* ── Cache identity ─────────────────────────────────────────── */

// Bump CACHE_VERSION whenever you deploy updated assets so the
// old cache is automatically cleaned up on the next visit.
const CACHE_VERSION = 'tipsplit-v1';

/* ── App shell — every file the app needs to run offline ─────── */
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './script.js',
  './manifest.json',
];

/* ============================================================
   INSTALL — Pre-cache the entire app shell
   ============================================================ */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => {
        // Cache all app shell assets up-front so the app works
        // offline from the very first visit.
        return cache.addAll(APP_SHELL);
      })
      .then(() => {
        // Skip the waiting phase so the new SW activates
        // immediately without requiring a second page load.
        return self.skipWaiting();
      })
      .catch((err) => {
        // A failed pre-cache install is logged but should not
        // brick the page — the app still works online.
        console.warn('[SW] Pre-cache failed:', err);
      })
  );
});

/* ============================================================
   ACTIVATE — Clean up stale caches from old versions
   ============================================================ */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_VERSION) // anything not current
            .map((name) => {
              console.log('[SW] Deleting old cache:', name);
              return caches.delete(name);
            })
        );
      })
      .then(() => {
        // Claim all open clients so they immediately use this SW
        // without requiring a reload.
        return self.clients.claim();
      })
  );
});

/* ============================================================
   FETCH — Cache-First strategy
   ============================================================ */
self.addEventListener('fetch', (event) => {
  // Only intercept GET requests — skip POST, PUT, etc.
  if (event.request.method !== 'GET') return;

  // Only intercept same-origin requests (our own app files).
  // Let cross-origin requests (e.g. Google Fonts) fall through
  // naturally so we don't accidentally block them.
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // ✅ Cache HIT — serve immediately, no network needed.
        return cachedResponse;
      }

      // ❌ Cache MISS — fetch from network, then cache it.
      return fetch(event.request)
        .then((networkResponse) => {
          // Only cache valid responses (status 200, basic type).
          if (
            !networkResponse ||
            networkResponse.status !== 200 ||
            networkResponse.type !== 'basic'
          ) {
            return networkResponse;
          }

          // Clone the response — a Response can only be consumed once,
          // so we need one copy for the cache and one for the browser.
          const responseToCache = networkResponse.clone();

          caches.open(CACHE_VERSION).then((cache) => {
            cache.put(event.request, responseToCache);
          });

          return networkResponse;
        })
        .catch(() => {
          // Network also failed (fully offline, asset not cached).
          // For HTML navigation requests, return the cached index
          // as a fallback so the user sees the app, not a browser
          // error page.
          if (event.request.destination === 'document') {
            return caches.match('./index.html');
          }
          // For other asset types there is no meaningful fallback.
          return new Response('Offline — asset not cached.', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain' },
          });
        });
    })
  );
});
