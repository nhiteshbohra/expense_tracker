// Money Manager Service Worker
const CACHE_NAME = 'mm-cache-v7';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/assets/css/styles.css',
  '/assets/js/state.js',
  '/assets/js/localStore.js',
  '/assets/js/api.js',
  '/assets/js/calculator.js',
  '/assets/js/charts.js',
  '/assets/js/modals.js',
  '/assets/js/app.js',
  '/assets/js/vendor/chart.umd.min.js',
  '/assets/js/vendor/qrcode.min.js',
  '/assets/js/vendor/jsqr.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((k) => (k !== CACHE_NAME ? caches.delete(k) : null)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.url.includes('/api/')) {
    return;
  }
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
