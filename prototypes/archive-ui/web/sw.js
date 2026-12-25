// Stores only the empty screen files. Records come from api/, which this never touches.
const PREFIX = "archive-ui-";
const CACHE = `${PREFIX}v1`;
const SHELL = ["./", "style.css", "app.js", "model.js", "session.js",
  "manifest.webmanifest", "icons/icon-192.png"].map(p => new URL(p, self.location).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => Promise.all(SHELL.map(async url => {
      const reply = await fetch(url, { cache: "reload", credentials: "same-origin" });
      if (!storable(reply)) throw new Error("screen file unavailable");
      await cache.put(url, reply);
    })))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith(PREFIX) && n !== CACHE)
      .map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// An access gateway answers an expired login with a redirect to its own page.
// Storing that would replace the app with a login page while offline.
function storable(reply) {
  return reply.ok && reply.type === "basic" && !reply.redirected;
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || !SHELL.includes(event.request.url)) return;
  event.respondWith(fetch(event.request).then(async reply => {
    if (storable(reply)) {
      const copy = reply.clone();
      await caches.open(CACHE).then(cache => cache.put(event.request.url, copy)).catch(() => {});
    }
    return reply;
  }).catch(async () => (await caches.match(event.request.url)) || Response.error()));
});
