import {
  precacheAndRoute,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
} from "workbox-precaching";

import {
  NavigationRoute,
  registerRoute,
} from "workbox-routing";

/*
 * Preserve the existing Workbox precache and offline navigation.
 */
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

const navigationHandler = createHandlerBoundToURL("/index.html");

registerRoute(
  new NavigationRoute(navigationHandler, {
    denylist: [/^\/api\//],
  })
);

/*
 * Preserve the existing prompt-based PWA update mechanism.
 * The app's existing update prompt sends SKIP_WAITING.
 */
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/*
 * Push notifications.
 * Never display financial figures, customer names,
 * product names, or other private business details.
 */
self.addEventListener("push", (event) => {
  const payload = (() => {
    try {
      return event.data ? event.data.json() : {};
    } catch {
      return {};
    }
  })();

  const category = String(payload.category || "").toLowerCase();

  const messages = {
    sales: "A sales update is available in your business.",
    expenses: "An expense update is available in your business.",
    inventory: "An inventory update is available in your business.",
    payments: "A payment update is available in your business.",
    suppliers: "A supplier update is available in your business.",
    targets: "You have a business target update.",
    security: "There is an account security update.",
  };

  const body =
    messages[category] ||
    "You have a new business notification.";

  let targetUrl = "/";

  if (
    typeof payload.url === "string" &&
    payload.url.startsWith("/") &&
    !payload.url.startsWith("//")
  ) {
    targetUrl = payload.url;
  }

  event.waitUntil(
    self.registration.showNotification("UpTrend", {
      body,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      data: { url: targetUrl },
      timestamp: Date.now(),
    })
  );
});

/*
 * Open or focus UpTrend when the user taps a notification.
 */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const target = new URL(
    event.notification.data?.url || "/",
    self.location.origin
  );

  if (target.origin !== self.location.origin) {
    target.pathname = "/";
    target.search = "";
    target.hash = "";
  }

  event.waitUntil(
    self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin)) {
          return client.navigate(target.href).then((windowClient) =>
            windowClient ? windowClient.focus() : undefined
          );
        }
      }

      return self.clients.openWindow(target.href);
    })
  );
});
