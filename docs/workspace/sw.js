// Opens the installed app without a connection. VERSION is written by scripts/dashboard_version.py.
// NEXUS and other apps share this origin, so only this app's folder and cache names are touched.
const VERSION = "20261230-6d14c95a";
const PREFIX = "ab-workspace-";
const CACHE = PREFIX + VERSION;
const SHELL = ["./", "base.css", "style.css", "ledger.css", "app.js", "model.js", "demo.js", "journal.js", "systems.js", "schedule.js", "planner.js", "links.js", "records.js", "recordview.js", "recordplan.js", "recorddemo.js", "ui.js", "work.js", "alert/door.js",
  "manifest.webmanifest", "icons/ab-3-48.png", "icons/ab-3-192.png"].map(p => new URL(p, self.location).href);

// No skipWaiting: a new version starts after the app is closed, so one screen never mixes versions.
self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" })));
  // A half-finished deployment must not be kept. The next update check tries again.
  if (!(await (await cache.match(SHELL[0])).text()).includes(VERSION)) {
    await caches.delete(CACHE);
    throw new Error("the page and the service worker differ");
  }
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  const old = (await caches.keys()).filter(n => n.startsWith(PREFIX) && n !== CACHE);
  await Promise.all(old.map(n => caches.delete(n)));
})()));

self.addEventListener("fetch", event => {
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== "GET" || !SHELL.includes(url)) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(url))
    .then(kept => kept || fetch(event.request)));
});
