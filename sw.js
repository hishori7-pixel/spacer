// ============================================
// Spacer — Service Worker
// Offline Caching & Push Notification Handler
// ============================================

const CACHE_NAME = 'spacer-cache-v2';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
];

// ---- Install: Pre-cache all core assets for offline use ----
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS_TO_CACHE))
      .then(() => self.skipWaiting())
  );
});

// ---- Activate: Purge stale caches from previous versions ----
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ---- Fetch: Stale-while-revalidate strategy ----
// Serve from cache immediately, update cache in background
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      // Start network fetch in background to refresh cache
      const networkFetch = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const cloned = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, cloned);
            });
          }
          return networkResponse;
        })
        .catch(() => cachedResponse); // If network fails, we already have cached

      // Return cached immediately if available, otherwise wait for network
      return cachedResponse || networkFetch;
    })
  );
});

// ---- Message: Receive notification requests from main thread ----
self.addEventListener('message', (event) => {
  if (!event.data) return;

  // Main thread sends notification payloads
  if (event.data.type === 'SHOW_NOTIFICATION') {
    self.registration.showNotification(event.data.title, {
      body: event.data.body,
      vibrate: [200, 100, 200, 100, 200],
      tag: event.data.tag || 'spacer-review',
      renotify: true,
      requireInteraction: false,
      data: { url: './' },
    });
  }

  // Force update
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ---- Notification Click: Open or focus the app ----
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Try to focus an existing app window
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        // Otherwise open a new window
        return self.clients.openWindow('./');
      })
  );
});
