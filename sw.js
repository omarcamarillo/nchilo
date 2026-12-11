const CACHE_NAME = 'novedades-chilo-v23';
const ASSETS = [
  './',
  './index.html',
  './login.html',
  './dashboard.html',
  './manifest.json',
  './assets/css/global.css',
  './assets/css/login.css',
  './assets/css/dashboard.css',
  './assets/js/pwa.js',
  './assets/js/firebase.js',
  './assets/js/auth.js',
  './assets/js/dashboard.js',
  './assets/images/logo-nc.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request);
    })
  );
});
