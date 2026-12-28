// Opens the installed app without a connection and replaces old screens after a deployment.
// Work status is never stored here (share.js keeps the last public records): requests to api.github.com are not handled.
// VERSION is written by scripts/dashboard_version.py. A new value is what makes browsers
// install this file again, so a change without it would not reach installed apps.
const VERSION = "20261228-a407d9a7";
const PREFIX = "ab-dashboard-";
const CACHE = PREFIX + VERSION;
const SHELL = ["./", "style.css", "theme.js", "app.js", "model.js", "feed.js", "share.js", "demo.js", "help.js", "flow.js",
  "dom.js", "map.js", "map-data.js", "map-view.js", "home-map.js", "vault.js", "installs.js", "guide.js", "guide-data.js",
  "studio.html", "studio.css", "studio.js", "studio-engine.js", "studio-words.js", "studio-svg.js", "studio-color.js",
  "icons/nexus-5-48.png", "icons/nexus-5-192.png"].map(p => new URL(p, self.location).href);

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" })));
  // A half-finished deployment must not be kept. The next update check tries again.
  if (!(await (await cache.match(SHELL[0])).text()).includes(VERSION)) {
    await caches.delete(CACHE);
    throw new Error("the page and the service worker differ");
  }
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  // Other pages may share this origin, so only this app's old caches are removed.
  const old = (await caches.keys()).filter(n => n.startsWith(PREFIX) && n !== CACHE);
  await Promise.all(old.map(n => caches.delete(n)));
  await self.clients.claim();
  for (const page of await self.clients.matchAll({ type: "window" })) {
    page.postMessage({ version: VERSION });
    // Screens from #57 and #63 do not know that message. Waiting here would block their reload.
    if (old.includes(`${PREFIX}v1`)) page.navigate(page.url).catch(() => {});
  }
})()));

self.addEventListener("message", event => event.source?.postMessage({ version: VERSION }));

// Every file comes from one version's cache, so a weak connection cannot mix two versions.
self.addEventListener("fetch", event => {
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== "GET" || !SHELL.includes(url)) return;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(url))
    .then(kept => kept || fetch(event.request)));
});
