// RP-57: the application shell only. The service worker never stores API
// responses, pages with query strings (invite and room links), rooms, or
// anything private. Navigations always go to the network; when the network is
// gone the offline page is shown, and it says meetings do not work offline.
const VERSION = 'openroom-shell-v1';
const SHELL = ['/offline.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
const STATIC = /^\/assets\/[^/]+$|^\/icon-\d+\.png$|^\/manifest\.webmanifest$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never intercepted: API, signaling, MCP, anything with a query string.
  if (url.search) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname === '/mcp') return;

  if (request.mode === 'navigate') {
    // Network only, and no HTTP cache either: a page (or an invite link) is
    // never replayed from a store. A failure shows the offline page.
    event.respondWith(
      fetch(request.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow' })
        .catch(() => caches.match('/offline.html'))
    );
    return;
  }

  if (STATIC.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) => {
        if (hit) return hit;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
