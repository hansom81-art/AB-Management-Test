// A Blob service on this computer for the real SDK (#385). Two parts, and only the first is somebody else's work:
// - Vercel's emulator (@emulators/vercel) keeps the Blobs, makes the ETags and decides on ifMatch and overwriting.
// - Everything about "private" is made up here, because the emulator refuses it: the token for reading, the cache that
//   ?cache=0 avoids, a closed store, and the failures. That the real service does the same is not shown by it.
import http from 'node:http';
import { createServer } from '@emulators/core';
import { getVercelStore, vercelPlugin } from '@emulators/vercel';

let app, blobs, fault = null;
const log = [], cache = new Map();
const find = (store, name) => blobs.findBy('pathname', name).find((b) => b.storeId === store);
const json = (status, body) => Response.json(body, { status });
const wrong = (status, code, message = code) => json(status, { error: { code, message } });

async function control(path, body) {
  if (path === '/test/fault') fault = body.fault;
  if (path === '/test/log') return json(200, log);
  if (path === '/test/blobs') return json(200, blobs.all().filter((b) => b.storeId === body.store).map((b) => [b.pathname, b.dataBase64, b.etag]));
  if (path === '/test/set') {
    const old = find(body.store, body.name);
    if (old) blobs.delete(old.id);
    if (body.raw !== null) blobs.insert({ storeId: body.store, pathname: body.name, dataBase64: body.raw, etag: body.etag, contentType: 'application/octet-stream', cacheControl: '', contentDisposition: '', size: 0, uploadedAt: new Date().toISOString() });
  }
  return json(200, null);
}

async function answer(request, url, raw) {
  const { method, headers } = request, reading = url.pathname.startsWith('/blob/');
  const token = headers.get('authorization') ?? '', store = token.split('_')[3];
  if (fault === 'closed') return reading ? new Response('Forbidden', { status: 403 }) : wrong(403, 'store_suspended');
  if (fault === 'busy') return wrong(429, 'rate_limited');
  if (fault === 'error') return wrong(500, 'internal_server_error', `failed for ${token}`);
  if (fault === 'chatty') return wrong(400, 'bad_request', `failed for ${token}`);
  if (fault === 'page') return new Response('<html>log in</html>', { headers: { 'content-type': 'text/html' } });
  if (fault === 'away') return new Response(null, { status: 302, headers: { location: `${url.origin}/caught` } });
  if (reading) {
    const [, , owner, name] = url.pathname.split('/'), blob = find(owner, name);
    if (store !== owner) return new Response('Forbidden', { status: 403 });
    if (!blob) return new Response('Not found', { status: 404 });
    if (!cache.has(url.pathname)) cache.set(url.pathname, blob);
    const kept = url.searchParams.get('cache') === '0' ? blob : cache.get(url.pathname);
    return new Response(Buffer.from(kept.dataBase64, 'base64'), { headers: fault === 'no etag' ? {} : { etag: kept.etag } });
  }
  const passed = new Headers(headers);
  if (method === 'PUT') {
    if (headers.get('x-vercel-blob-access') !== 'private') return wrong(400, 'bad_request', 'private only');
    passed.set('x-vercel-blob-access', 'public'); // Or the emulator refuses.
  }
  const got = await app.fetch(new Request(url, { method, headers: passed, body: raw.length ? raw : undefined }));
  if (fault !== 'no etag' || !got.ok) return got;
  const { etag, ...rest } = await got.json();
  return json(200, rest);
}

const server = http.createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  const raw = Buffer.concat(parts), url = new URL(req.url, base);
  if (url.pathname.startsWith('/test/')) {
    const got = await control(url.pathname, raw.length ? JSON.parse(raw) : {});
    return res.end(Buffer.from(await got.arrayBuffer()));
  }
  log.push({ method: req.method, path: req.url, headers: req.headers });
  if (fault === 'cut') return req.socket.destroy();
  if (fault === 'silent') return;
  const request = new Request(url, { method: req.method, headers: req.headers });
  // "real emulator": as it is, with nothing of ours in between.
  const got = fault === 'as it is' ? await app.fetch(new Request(url, { method: req.method, headers: req.headers, body: raw.length ? raw : undefined })) : await answer(request, url, raw);
  if (fault === 'lost' && req.method === 'PUT') return req.socket.destroy(); // Written, but nobody is told.
  const body = Buffer.from(await got.arrayBuffer());
  res.writeHead(got.status, { ...Object.fromEntries(got.headers), 'content-length': body.length });
  if (fault !== 'half') return res.end(body);
  res.write(body.subarray(0, body.length >> 1), () => req.socket.destroy());
});
let base;
server.listen(0, '127.0.0.1', () => {
  base = `http://127.0.0.1:${server.address().port}`;
  const made = createServer(vercelPlugin, { baseUrl: base });
  app = made.app;
  vercelPlugin.register(app, made.store, made.webhooks, base, made.tokenMap);
  blobs = getVercelStore(made.store).blobs;
  console.log(base);
});
