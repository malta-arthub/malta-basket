// Offline support: the app shell is cached so it opens in shops with weak signal.
// Product lookups still need the internet; products you've scanned work offline.
const CACHE = 'malta-basket-v18';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/db.js', 'js/off.js', 'js/score.js', 'js/prices.js',
  'js/chart.js', 'js/scanner.js', 'js/receipts.js', 'js/category.js', 'js/alerts.js', 'js/nutrition.js', 'js/flyer.js', 'js/flyer-view.js', 'js/receipt-view.js', 'vendor/html5-qrcode.min.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API calls go straight to the network
  // network first so updates arrive; fall back to cache when offline
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
