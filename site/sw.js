// Flourish service worker: shows group messages and reminders when the app is closed.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (d.type === "message" && wins.some((w) => w.visibilityState === "visible" && w.focused)) return;
    await self.registration.showNotification(d.title || "Flourish", {
      body: d.body || "", icon: "/icon-192.png", badge: "/icon-192.png",
      tag: d.tag || "flourish", renotify: true, vibrate: [200, 100, 200], data: { url: d.url || "/" },
    });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "/";
  const g = new URL(url, self.location.origin).searchParams.get("g");
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) { await w.focus(); if (g) w.postMessage({ openGroup: g }); w.postMessage({ openUrl: url }); return; } }
    return self.clients.openWindow(url);
  })());
});
// Network first; fall back to the last saved copy when offline.
const CACHE = "flourish-v1";
self.addEventListener("fetch", (e) => {
  const req = e.request; if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(fetch(req).then((res) => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then((x) => x.put(req, c)).catch(() => {}); } return res; })
    .catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? caches.match("/") : Response.error())));
});
