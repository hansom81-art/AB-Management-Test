// Keeps only the empty screen files, so the app opens without a connection.
// Records come from api/, which this never touches or stores.
const PREFIX = "video-archive-app-";
const CACHE = `${PREFIX}v1`;
const SHELL = ["./", "base.css", "style.css", "app.js", "api.js", "manifest.webmanifest", "icons/bch-1-48.png", "icons/bch-1-192.png"]
  .map(p => new URL(p, self.location).href);

// An access gateway answers an expired login with a redirect to its own page. That must not be kept.
const storable = reply => reply.ok && reply.type === "basic" && !reply.redirected;

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL.map(async url => {
    const reply = await fetch(url, { cache: "reload", credentials: "same-origin" });
    if (!storable(reply)) throw new Error("screen file unavailable");
    await cache.put(url, reply);
  }));
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  // NEXUS and LOGOS may share this origin, so only this app's old caches are removed.
  const old = (await caches.keys()).filter(n => n.startsWith(PREFIX) && n !== CACHE);
  await Promise.all(old.map(n => caches.delete(n)));
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  // A link shared from another app arrives after "?". The page reads it; the server need not see it.
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== "GET" || !SHELL.includes(url)) return;
  event.respondWith((async () => {
    try {
      const request = event.request.url === url ? event.request : new Request(url, { credentials: "same-origin", redirect: "manual" });
      const reply = await fetch(request);
      if (storable(reply)) await caches.open(CACHE).then(cache => cache.put(url, reply.clone())).catch(() => {});
      return reply;
    } catch {
      return (await (await caches.open(CACHE)).match(url)) || Response.error();
    }
  })());
});
