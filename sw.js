/* Lu’s Lounge service worker: makes the app installable, loads fast, and shows lock-screen alerts. */
const CACHE = "nightshop-shell-81";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
// network first (so updates arrive right away), cached copy only when offline
self.addEventListener("fetch", event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
      return res;
    } catch (e) {
      const hit = await caches.match(req, { ignoreSearch: false }) || await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw e;
    }
  })());
});

// a push from the server: deliberately generic text, since lock screens are visible to others
self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  const title0 = data.title || "Lu’s Lounge";
  event.waitUntil((async () => {
    // if the app is open on screen the in-app alert is enough: don't leave a notification behind to count on the icon
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (wins.some(c => c.visibilityState === "visible")) return;
    // like any ordinary app: just the app's name (the member's disguise name if they chose one), no text
    let title = title0;
    try { const hit = await (await caches.open("nightshop-prefs")).match("/alert-name"); const n = hit ? (await hit.text()).trim() : ""; if (n) title = n; } catch (e) { /* default name */ }
    await self.registration.showNotification(title, {
    body: "",
    icon: "icons/icon-192.png",
    badge: "icons/badge-72.png",
    tag: data.tag || "nightshop",
    renotify: true,
    requireInteraction: Boolean(data.call),                             // an incoming call stays up until it is tapped
    vibrate: data.call ? [600, 250, 600, 250, 600, 250, 600] : undefined,
    data: { go: data.go || "" }
    });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const go = (event.notification.data && event.notification.data.go) || "";
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      open.postMessage({ type: "nightshop-go", go });
    } else {
      await self.clients.openWindow("./index.html" + (go ? "?go=" + encodeURIComponent(go) : ""));
    }
  })());
});
