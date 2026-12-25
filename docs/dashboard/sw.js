// Lets the installed app open without a connection. Work status is never stored here:
// requests to api.github.com are not handled, so old data cannot look current.
const PREFIX = "ab-dashboard-";
const CACHE = `${PREFIX}v1`;
const SHELL = ["./", "style.css", "app.js", "model.js", "feed.js", "demo.js",
  "manifest.webmanifest", "icons/icon-192.png"].map(p => new URL(p, self.location).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  // Other pages may share this origin, so only this app's old caches are removed.
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith(PREFIX) && n !== CACHE)
      .map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== "GET" || !SHELL.includes(url)) return;
  event.respondWith(fetch(event.request, { cache: "no-cache" }).then(async reply => {
    if (reply.ok) await (await caches.open(CACHE)).put(url, reply.clone());
    return reply;
  }).catch(async () => (await caches.match(url)) || Response.error()));
});
