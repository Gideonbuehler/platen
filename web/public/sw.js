/*
 * Notifications in the browser, and nothing else: no page or photo is kept or
 * served from here. What arrives is what server/src/services/webPush.ts sends.
 */

// An updated worker takes over at once: there is no cache for it to disagree with.
self.skipWaiting();

/** Where tapping leads: the photo if there is one, else what was said, else the album. */
function target({ albumId, assetId, kind }) {
  if (!albumId) return '/albums';
  const album = `/albums/${encodeURIComponent(albumId)}`;
  if (assetId) return `${album}?photo=${encodeURIComponent(assetId)}${kind === 'comment' ? '&comments=1' : ''}`;
  return kind === 'added' ? album : `${album}?tab=activity`;
}

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data?.json() ?? {};
  } catch {
    // Still show something: a browser takes the permission back from a site
    // that receives a push and shows nothing.
  }
  event.waitUntil(
    self.registration.showNotification(notice.title || 'Platen', {
      body: notice.body || 'Something new in a shared album',
      icon: '/icon-192.png',
      data: { url: target(notice) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/albums';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Pages for people without an account stay as they are.
      const open = windows.find((client) => !/^\/[si]\//.test(new URL(client.url).pathname));
      if (!open) return self.clients.openWindow(url);
      // The page goes there itself: loading it anew would stop its uploads.
      open.postMessage({ type: 'open', url });
      await open.focus();
    })(),
  );
});
