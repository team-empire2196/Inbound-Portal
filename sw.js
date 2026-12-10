/* sw.js - Genex Performance Portal service worker
 * Network-first for data/html; cache-first for static assets; offline fallback.
 * Bump CACHE_VERSION on every release.
 */
const CACHE_VERSION = 'genex-portal-v1-2026-11-26';
const SHELL_CACHE = CACHE_VERSION + '-shell';
const DATA_CACHE = CACHE_VERSION + '-data';

const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './login-anim.css',
  './config.js',
  './fx.js',
  './login-anim.js',
  './forms.js',
  './updater.js',
  './app.js',
  './config.json',
  './users.json',
  './manifest.webmanifest',
  './logo.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.allSettled(SHELL_FILES.map(url => cache.add(url).catch(()=>null)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => {
      if (k !== SHELL_CACHE && k !== DATA_CACHE) return caches.delete(k);
    }));
    self.clients.claim();
  })());
});

function isDataRequest(url) {
  return url.pathname.includes('/data/') || url.pathname.endsWith('.json');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // don't cache cross-origin

  // For data files, ignore query string for cache matching
  if (isDataRequest(url)) {
    event.respondWith(networkFirst(req, DATA_CACHE, true));
    return;
  }
  // For navigation
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, SHELL_CACHE, false));
    return;
  }
  // Static assets: stale-while-revalidate-ish
  event.respondWith(staleWhileRevalidate(req, SHELL_CACHE));
});

async function networkFirst(req, cacheName, ignoreSearch) {
  const cache = await caches.open(cacheName);
  const key = ignoreSearch ? new Request(new URL(req.url).pathname, { method: 'GET' }) : req;
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) {
      cache.put(key, fresh.clone());
    }
    return fresh;
  } catch (e) {
    const cached = await cache.match(key);
    if (cached) return cached;
    // try matching original req
    const cached2 = await cache.match(req);
    if (cached2) return cached2;
    if (req.mode === 'navigate') {
      const shell = await caches.match('./index.html');
      if (shell) return shell;
    }
    return new Response('Offline. Please reconnect.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  const fetchPromise = fetch(req).then(res => {
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  return cached || fetchPromise || new Response('Offline', {status:503});
}
