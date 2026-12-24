/**
 * Service Worker — Workbox offline caching + background sync for outbox
 * Scope: /chat-app/ (adjust if deployed to subpath)
 */
importScripts('https://storage.googleapis.com/workbox-cdn/releases/7.1.0/workbox-sw.js');

const CACHE_NAME = 'chat-app-v1';
const OFFLINE_URL = '/chat-app/offline.html';

// Precache static assets
workbox.precaching.precacheAndRoute([
  { url: '/chat-app/', revision: '1' },
  { url: '/chat-app/index.html', revision: '1' },
  { url: '/chat-app/manifest.json', revision: '1' },
  { url: '/chat-app/css/styles.css', revision: '1' },
  { url: '/chat-app/js/app.js', revision: '1' },
  { url: '/chat-app/js/auth.js', revision: '1' },
  { url: '/chat-app/js/chat.js', revision: '1' },
  { url: '/chat-app/js/ui.js', revision: '1' },
  { url: '/chat-app/js/utils.js', revision: '1' },
], {
  ignoreURLParametersMatching: [/.*/],
});

// Runtime caching strategies
workbox.routing.registerRoute(
  ({ request }) => request.destination === 'image' ||
                   request.destination === 'video' ||
                   request.destination === 'audio',
  new workbox.strategies.CacheFirst({
    cacheName: 'media-cache',
    plugins: [
      new workbox.expiration.ExpirationPlugin({
        maxEntries: 100,
        maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
      }),
    ],
  })
);

workbox.routing.registerRoute(
  ({ request }) => request.destination === 'script' ||
                   request.destination === 'style' ||
                   request.destination === 'font',
  new workbox.strategies.StaleWhileRevalidate({
    cacheName: 'static-resources',
  })
);

workbox.routing.registerRoute(
  ({ url }) => url.origin.includes('firebasestorage.googleapis.com'),
  new workbox.strategies.CacheFirst({
    cacheName: 'firebase-storage-cache',
    plugins: [
      new workbox.expiration.ExpirationPlugin({
        maxEntries: 50,
        maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
      }),
    ],
  })
);

// Network-first for HTML/navigation requests
workbox.routing.registerRoute(
  ({ request }) => request.mode === 'navigate',
  new workbox.strategies.NetworkFirst({
    cacheName: 'pages-cache',
    networkTimeoutSeconds: 3,
    plugins: [
      new workbox.expiration.ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 60 * 60 * 24, // 1 day
      }),
    ],
  })
);

// Offline fallback
workbox.routing.setCatchHandler(({ event }) => {
  if (event.request.mode === 'navigate') {
    return caches.match(OFFLINE_URL);
  }
  return Response.error();
});

// Background Sync for outbox (IndexedDB queue)
const OUTBOX_STORE = 'outbox';
const SYNC_TAG = 'send-messages';

self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(processOutbox());
  }
});

async function processOutbox() {
  const db = await openDB();
  const tx = db.transaction(OUTBOX_STORE, 'readwrite');
  const store = tx.objectStore(OUTBOX_STORE);
  const messages = await getAll(store);

  for (const msg of messages) {
    try {
      await sendMessage(msg);
      await deleteFromStore(store, msg.id);
    } catch (err) {
      console.error('[SW] Failed to send queued message:', err);
      // Keep in outbox for next sync
    }
  }
  await tx.done;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('chat-app-db', 1);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getAll(store) {
  return new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function deleteFromStore(store, id) {
  return new Promise((resolve, reject) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function sendMessage(msg) {
  const response = await fetch('/chat-app/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(msg),
  });
  if (!response.ok) throw new Error('Send failed');
  return response.json();
}

// Notify clients when SW takes control
self.addEventListener('activate', (event) => {
  event.waitUntil(clients.claim());
});

// Skip waiting on new SW
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') {
    self.skipWaiting();
  }
});