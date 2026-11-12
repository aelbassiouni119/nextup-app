/*
 * Next Up service worker: shows push notifications and opens the right screen when one is
 * tapped. It deliberately caches nothing: every screen is private to the signed-in person.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || "Next Up";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { link: data.link },
    }),
  );
});

/** Only paths inside the app; never another site ("//host/…"). */
function safeLink(link) {
  return typeof link === "string" && /^\/(?!\/)/.test(link) ? link : "/";
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = safeLink(event.notification.data && event.notification.data.link);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Prefer a window of the app that is already open: bring it forward and send it to the screen.
      for (const client of windows) {
        try {
          const focused = "focus" in client ? await client.focus() : client;
          if (focused && "navigate" in focused) {
            await focused.navigate(link);
            return;
          }
        } catch {
          // This window cannot be steered (not controlled by this worker): try the next, or open a new one.
        }
      }
      await self.clients.openWindow(link);
    })(),
  );
});
