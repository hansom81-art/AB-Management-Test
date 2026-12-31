// What the SDK itself would send, caught at fetch. Nothing is sent. (#385)
import { get, put } from '@vercel/blob';

const asked = [];
globalThis.fetch = async (to, init) => {
  asked.push({ to: String(to), method: init.method, headers: Object.fromEntries(new Headers(init.headers)) });
  return Response.json({ pathname: 'state', etag: '"2"' }, { headers: { etag: '"1"' } });
};
const token = 'vercel_blob_rw_synthetic_fake', access = 'private';
await get('state', { access, token, useCache: false });
await get('state', { access, token });
await put('state', 'x', { access, token, allowOverwrite: true, ifMatch: '"1"' });
await put('state', 'x', { access, token, allowOverwrite: true, ifMatch: '' });
await put('state', 'x', { access, token, allowOverwrite: false });
console.log(JSON.stringify(asked));
