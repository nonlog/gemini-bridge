// Gemini Bridge PWA Service Worker (Web Push completion notifications)
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { body: event.data ? event.data.text() : "" };
  }

  const title = data.title || "Gemini Bridge";
  const options = {
    body: data.body || "Task finished.",
    icon: "/icon-192.png?v=3.13.15",
    badge: "/icon-badge-96.png?v=3.13.15",
    tag: data.tag || "gemini-bridge-run",
    renotify: true,
    data: {
      url: data.url || "/",
      conversationId: data.conversationId || null,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const payload = event.notification.data || {};
  const targetUrl = payload.url || "/";
  const conversationId = payload.conversationId || null;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.focus();
          if (conversationId) {
            client.postMessage({ type: "open_conversation", conversationId });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
