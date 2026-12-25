// Talks to the private server. The public demo swaps this one file (docs/archive/api.js).
export const readOnly = false;

/** The server's answer. Fails with the server's short code, or "offline" when it cannot be reached. */
export async function ask(path, method = "GET", body) {
  let reply;
  try {
    reply = await fetch(`api/${path}`, { method, headers: { "X-Archive": "1" }, cache: "no-store", body: body && JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error("offline"), { code: "offline" });
  }
  const got = await reply.json();
  if (!reply.ok) throw Object.assign(new Error(got.error), { code: got.error, where: got.where });
  return got;
}
