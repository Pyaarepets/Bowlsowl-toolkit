/* Bowl Sowl – push notifications for new orders (imported by the generated service worker). */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'Bowl Sowl', body: event.data ? event.data.text() : 'New update' };
  }
  const scope = self.registration.scope;
  const title = data.title || 'Bowl Sowl';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || 'bowlsowl',
      renotify: true,
      requireInteraction: false,
      icon: scope + 'icons/icon-192.png',
      badge: scope + 'icons/badge-96.png',
      vibrate: [200, 100, 200],
      data: { url: scope + (data.url || '#/orders') },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope + '#/orders';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url.startsWith(self.registration.scope) && 'focus' in w) {
          w.navigate(url).catch(() => {});
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
