// Voxo Service Worker — Offline Shell + Media Cache + Closed-App Web Push
const CACHE_NAME = 'voxo-v89';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json?v=89',
  './favicon.png?v=89',
  './icon-192.png?v=89',
  './icon-512.png?v=89',
  './assets/wallpapers/wp-velvet-roses.jpg?v=83',
  './assets/wallpapers/wp-heart-bokeh.jpg?v=83',
  './assets/wallpapers/wp-moonlit-petals.jpg?v=83',
  './css/styles.css?v=89',
  './js/firebase-config.js?v=89',
  './js/firebase.js?v=89',
  './js/auth.js?v=89',
  './js/chat.js?v=89',
  './js/app.js?v=89'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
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
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Skip Firestore/Auth API requests
  if (url.origin.includes('googleapis.com') && !url.origin.includes('firebasestorage')) {
    return;
  }

  // Network-first (no-cache) for app shell, fallback to cache when offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // Cache-first for Firebase Storage media
  if (url.origin.includes('firebasestorage.googleapis.com')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return res;
        });
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Voxo', body: event.data ? event.data.text() : 'New message' };
  }
  const title = data.title || 'Voxo';
  const opts = {
    body: data.body || 'New message',
    icon: './icon-192.png?v=89',
    badge: './favicon.png?v=89',
    tag: data.chatId || 'voxo-msg',
    renotify: true,
    vibrate: [180, 80, 180],
    data: { chatId: data.chatId || '' }
  };
  event.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return clients.openWindow('./');
    })
  );
});
