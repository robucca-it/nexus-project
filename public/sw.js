// Penerima notifikasi chat (lib/push.ts). Sengaja tanpa cache dan tanpa mencegat permintaan halaman.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let p = {};
  try { p = e.data.json(); } catch { /* isi rusak: tetap tampilkan, karena Safari mencabut izin bila ada push tanpa notifikasi */ }
  const badge = p.unread > 0 && self.navigator.setAppBadge ? self.navigator.setAppBadge(p.unread).catch(() => {}) : undefined;
  e.waitUntil(Promise.all([
    self.registration.showNotification(p.title || "Back Office", {
      body: p.body || "",
      tag: p.id,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: p.url || "/chat", room: p.room },
    }),
    badge,
  ]));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/chat", self.location.origin).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = open.find((c) => c.url === url) || open.find((c) => c.focused) || open[0];
    if (win) {
      try {
        if (win.url !== url) await win.navigate(url);
        await win.focus();
        return;
      } catch { /* jendela sudah ditutup: buka yang baru */ }
    }
    await self.clients.openWindow(url);
  })());
});
