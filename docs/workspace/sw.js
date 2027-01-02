// Opens the installed app without a connection. VERSION is written by scripts/dashboard_version.py.
// NEXUS and other apps share this origin, so only this app's folder and cache names are touched.
const VERSION = "20270102-17b472ba";
const PREFIX = "ab-workspace-";
const CACHE = PREFIX + VERSION;
const SHELL = ["./", "base.css", "style.css", "ledger.css", "ledgerview.js", "app.js", "source.js", "model.js", "systems.js", "schedule.js", "planner.js", "links.js", "records.js", "recordview.js", "topicview.js", "recordplan.js", "ui.js", "work.js", "update.js", "alert/door.js",
  "manifest.webmanifest", "icons/ab-3-48.png", "icons/ab-3-192.png"].map(p => new URL(p, self.location).href);

// A complete new version waits until the page says that nothing would be lost (update.js), and that page then loads again. One screen never mixes versions.
// Versions before #377 cannot say so. Theirs is replaced at once if at most one window is open: that window has all its files and stays as it is,
// and the next time the app is opened or loaded it is the new one. With more windows it waits until all are closed, as it always did.
self.addEventListener("install", event => event.waitUntil((async () => {
  const kept = await caches.has(CACHE), cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" }))).catch(async error => {
    if (!kept) await caches.delete(CACHE); // an interrupted download leaves nothing behind (#379)
    throw error;
  });
  // A half-finished deployment must not be kept. The next update check tries again.
  if (!(await (await cache.match(SHELL[0])).text()).includes(VERSION)) {
    await caches.delete(CACHE);
    throw new Error("the page and the service worker differ");
  }
  const before = (await caches.keys()).filter(n => n.startsWith(PREFIX) && n !== CACHE);
  const asks = await Promise.all(before.map(async n => (await caches.open(n)).match(new URL("update.js", self.location).href)));
  if (before.length && !asks.some(Boolean) && (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(c => c.url.startsWith(self.registration.scope)).length <= 1) await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  const old = (await caches.keys()).filter(n => n.startsWith(PREFIX) && n !== CACHE);
  await Promise.all(old.map(n => caches.delete(n)));
})()));

self.addEventListener("message", event => {
  if (event.data === "apply") event.waitUntil(self.skipWaiting());
  if (event.data === "version") event.source?.postMessage({ version: VERSION });
});

self.addEventListener("fetch", event => {
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== "GET" || !SHELL.includes(url)) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(url))
    .then(kept => kept || fetch(event.request)));
});
