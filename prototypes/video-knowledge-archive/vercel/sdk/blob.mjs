// The one place that uses Vercel's own SDK: a single get or put of a private Blob for sdk_blob.py, which starts it. (#385)
// In:  one line {op, name, etag, seconds}, then the bytes to put.   Out: one line {etag} | {missing} | {error, why}, then the bytes read.
// Only to an address on this computer. A real store needs the owner's approval first, and then the marked places changed.
import { BlobError, BlobPreconditionFailedError, BlobStoreSuspendedError, get, head, put } from '@vercel/blob';

class Refused extends Error {}
const need = (ok) => { if (!ok) throw new Refused(); };

const all = [];
for await (const part of process.stdin) all.push(part);
const sent = Buffer.concat(all), line = sent.indexOf(10);

let base, link, options;
const read = async () => {
  // A link, not the name: given a name, get() asks the real host whatever VERCEL_BLOB_API_URL says. (LIVE: the name.)
  const got = await get(link, { ...options, useCache: false });
  if (!got) return null;
  need(got.statusCode === 200 && /^"[^"]+"$/.test(got.blob.etag)); // Without an ETag nothing could be written back safely.
  return { etag: got.blob.etag, raw: Buffer.from(await new Response(got.stream).arrayBuffer()) };
};

async function run({ op, name, etag, seconds }) {
  base = new URL(process.env.VERCEL_BLOB_API_URL);
  const token = process.env.BLOB_READ_WRITE_TOKEN ?? '', store = /^vercel_blob_rw_([A-Za-z0-9]+)_[A-Za-z0-9]+$/.exec(token)?.[1];
  need(base.protocol === 'http:' && base.hostname === '127.0.0.1' && store && /^[\w-]+$/.test(name)); // LIVE: refuses it.
  const real = globalThis.fetch;
  globalThis.fetch = async (to, init) => { // Whatever the SDK or an answer says, nothing goes anywhere else.
    need(new URL(to).origin === base.origin);
    return real(to, { ...init, redirect: 'error' });
  };
  // Trying again is left to cloud.py: it counts writes, and the SDK's own ten rounds may take many minutes.
  process.env.VERCEL_BLOB_RETRIES = '0';
  link = `${base.origin}/blob/${store}/${name}`;
  options = { access: 'private', token, abortSignal: AbortSignal.timeout(seconds * 1000) };
  if (op === 'get') {
    try {
      return (await read()) ?? { missing: true };
    } catch (error) {
      await head(link, options); // get() says only "failed". This one says so when the store was closed.
      throw error;
    }
  }
  const raw = sent.subarray(line + 1);
  // An empty ETag must stop here: the SDK leaves an empty ifMatch out, and the write would replace anything.
  need(op === 'put' && raw.length && (etag === null || /^"[^"]+"$/.test(etag)));
  const how = etag === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: etag };
  try {
    const done = await put(name, raw, { ...options, ...how, addRandomSuffix: false, contentType: 'application/octet-stream' });
    need(done.pathname === name && /^"[^"]+"$/.test(done.etag));
    return { etag: done.etag };
  } catch (error) {
    // "Already exists" has no class of its own, only a sentence. So it is looked up instead of read from the sentence.
    if (etag === null && error.constructor === BlobError && await read()) return { error: 'changed' };
    throw error;
  }
}

let out;
try {
  out = await run(JSON.parse(sent.subarray(0, line)));
} catch (error) {
  // The kind only. A message may repeat what the server sent.
  out = { error: error instanceof BlobPreconditionFailedError ? 'changed' : error instanceof BlobStoreSuspendedError ? 'blocked' : 'failed', why: error?.constructor?.name };
}
const { raw = Buffer.alloc(0), ...first } = out;
process.stdout.write(Buffer.concat([Buffer.from(`${JSON.stringify({ ...first, size: raw.length })}\n`), raw]), () => process.exit());
