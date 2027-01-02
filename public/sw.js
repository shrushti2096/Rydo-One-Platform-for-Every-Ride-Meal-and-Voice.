// Rydo Service Worker for Web Push bus trip alerts
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Rydo Bus Update',
    body: 'A campus bus trip has started.',
    url: '/student/bus',
    tag: 'rydo-bus-trip',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: typeof parsed.title === 'string' ? parsed.title : payload.title,
        body: typeof parsed.body === 'string' ? parsed.body : payload.body,
        url:
          typeof parsed.url === 'string' && parsed.url.startsWith('/')
            ? parsed.url
            : '/student/bus',
        tag:
          typeof parsed.tripId === 'string'
            ? `rydo-trip-${parsed.tripId}`
            : typeof parsed.menuDate === 'string'
              ? `rydo-menu-${parsed.menuDate}`
              : payload.tag,
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    event.notification.data &&
    typeof event.notification.data.url === 'string' &&
    event.notification.data.url.startsWith('/')
      ? event.notification.data.url
      : '/student/bus';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            client.navigate(targetUrl).catch(() => {});
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
