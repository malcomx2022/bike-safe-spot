// Web Push handlers, imported into the Workbox service worker (see vite.config.ts
// `workbox.importScripts`). Displays incoming reservation reminders; on click, focuses a tab
// already on the target page, or opens a new one (never navigates away from another tab).

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data && event.data.text() };
  }
  const title = data.title || 'BikeConciergerie';
  const options = {
    body: data.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: { url: data.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  const targetUrl = new URL(target, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Lot AF (F8) : un onglet déjà sur la page visée est mis au premier plan. Aucun autre onglet
      // n'est redirigé : il peut contenir un paiement ou une saisie en cours, qui serait perdu.
      for (const client of clientList) {
        if (client.url === targetUrl && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
