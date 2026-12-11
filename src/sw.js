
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
 * Preserve existing Workbox precache and offline navigation.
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
 * Preserve prompt-based PWA updates.
 */
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/*
 * Safely convert notification content to text.
 */
function safeText(value, maxLength = 500) {
  if (typeof value !== "string") return "";

  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, maxLength);
}

/*
 * Detailed push notifications.
 *
 * The server supplies the actual event title and details.
 * Private details are intentionally supported because
 * the account owner has requested full phone notifications.
 */
self.addEventListener("push", (event) => {
  let payload = {};

  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const category = safeText(
    payload.category,
    40
  ).toLowerCase();

  const title =
    safeText(payload.title, 100) ||
    "UpTrend Business Update";

  const body =
    safeText(payload.body, 1500) ||
    "A new business event has occurred. Open UpTrend to view the details.";

  let targetUrl = "/";

  if (
    typeof payload.url === "string" &&
    payload.url.startsWith("/") &&
    !payload.url.startsWith("//")
  ) {
    targetUrl = payload.url;
  }

  const notificationOptions = {
    body,
    icon: "/favicon.svg",
    badge: "/favicon.svg",
    tag: payload.notification_id
      ? `uptrend-${safeText(payload.notification_id, 100)}`
      : `uptrend-${category || "update"}`,
    data: {
      url: targetUrl,
      notificationId: safeText(
        payload.notification_id,
        100
      ),
    },
    timestamp: Date.now(),
    renotify: false,
    requireInteraction: true,
  };

  event.waitUntil(
    self.registration.showNotification(
      title,
      notificationOptions
    )
  );
});

/*
 * Open or focus UpTrend when a notification is tapped.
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
    }).then(async (clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin)) {
          const windowClient = await client.navigate(target.href);

          if (windowClient) {
            return windowClient.focus();
          }

          return client.focus();
        }
      }

      return self.clients.openWindow(target.href);
    })
  );
});
