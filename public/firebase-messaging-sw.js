/**
 * Firebase Messaging Service Worker — FCM background handler
 * Handles push notifications when app is in background/closed
 */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

// Firebase config will be injected at runtime via initFirebaseMessaging()
// This SW is registered separately by the main app after Firebase init

// Placeholder - actual config set by main app via postMessage
let firebaseConfig = null;

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'FIREBASE_CONFIG') {
    firebaseConfig = event.data.config;
    initializeFirebase();
  }
});

function initializeFirebase() {
  if (!firebaseConfig) return;

  firebase.initializeApp(firebaseConfig);
  const messaging = firebase.messaging();

  // Background message handler
  messaging.onBackgroundMessage((payload) => {
    console.log('[FCM SW] Background message received:', payload);

    const { notification, data } = payload;
    const title = notification?.title || data?.title || 'New Message';
    const body = notification?.body || data?.body || 'You have a new message';
    const icon = notification?.icon || data?.icon || '/chat-app/icon-192.png';
    const badge = '/chat-app/badge-72.png';
    const tag = data?.chatId || 'chat-notification';
    const renotify = true;

    const options = {
      body,
      icon,
      badge,
      tag,
      renotify,
      requireInteraction: true,
      data: {
        chatId: data?.chatId,
        messageId: data?.messageId,
        senderId: data?.senderId,
        url: `/chat-app/?chat=${data?.chatId}`,
      },
      actions: [
        { action: 'reply', title: 'Reply' },
        { action: 'view', title: 'View' },
      ],
    };

    return self.registration.showNotification(title, options);
  });
}

// Notification click handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const { action, data } = event.notification;
  let targetUrl = data?.url || '/chat-app/';

  if (action === 'reply' && data?.chatId) {
    targetUrl = `/chat-app/?chat=${data.chatId}&reply=true`;
  } else if (action === 'view' && data?.chatId) {
    targetUrl = `/chat-app/?chat=${data.chatId}`;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Focus existing window if open
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'NAVIGATE', url: targetUrl });
          return client.focus();
        }
      }
      // Open new window
      return clients.openWindow(targetUrl);
    })
  );
});

// Notification close handler
self.addEventListener('notificationclose', (event) => {
  console.log('[FCM SW] Notification closed:', event.notification.tag);
});

// Push subscription change (re-subscribe)
self.addEventListener('pushsubscriptionchange', (event) => {
  console.log('[FCM SW] Push subscription changed');
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(firebaseConfig?.vapidKey || ''),
    })
  );
});

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}