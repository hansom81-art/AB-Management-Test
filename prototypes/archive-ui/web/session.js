// Talks to the server and locks the screen when the session is over.
// Nothing is written to storage, the address bar or the browser log.
const HEADERS = { "X-Archive": "1" };
const PING = 60_000;

export class Session {
  constructor({ onLock, fetch = globalThis.fetch.bind(globalThis), now = Date.now }) {
    Object.assign(this, { onLock, fetch, now, deadline: 0, pinged: 0, locks: 0 });
  }

  get open() { return this.now() < this.deadline; }

  lock(reason) {
    this.deadline = 0;
    this.locks += 1;
    this.onLock(reason);
  }

  async call(path, method = "GET") {
    const asked = this.now(), locks = this.locks;
    // "manual": a gateway's redirect to its login page must read as "logged out".
    const reply = await this.fetch(path, {
      method, headers: HEADERS, cache: "no-store", credentials: "same-origin", redirect: "manual",
    });
    if (reply.type === "opaqueredirect" || reply.status === 401 || reply.status === 403) return null;
    if (!reply.ok) throw new Error("server");
    const data = await reply.json();
    if (locks !== this.locks) return null; // Locked while waiting: a late answer must not reopen it.
    // Counted from before the request, so the screen never outlives the server's session.
    if (data.expires_in) this.deadline = asked + data.expires_in * 1000;
    return data;
  }

  start() { return this.call("api/session", "POST"); }

  load() { return this.call("api/archive"); }

  /** True when the server still accepts the session. Locks when it does not. */
  async check() {
    if (!this.deadline) return false;
    if (!this.open) { this.lock("expired"); return false; }
    this.pinged = this.now();
    try {
      if (await this.call("api/session")) return true;
      this.lock("expired");
      return false;
    } catch {
      return this.open; // Offline: readable only until the time the server last allowed.
    }
  }

  /** Reading keeps the session alive, at most one request a minute. */
  touch() {
    if (this.open && this.now() - this.pinged > PING) return this.check();
  }

  tick() {
    if (this.deadline && !this.open) this.lock("expired");
  }

  async remove(id) {
    const done = await this.call(`api/records/${encodeURIComponent(id)}`, "DELETE");
    if (!done) this.lock("expired");
    return Boolean(done);
  }

  /** The screen is cleared first, so it works even when the server cannot be reached. */
  async end() {
    this.lock("ended");
    try {
      if (!await this.call("api/session", "DELETE")) throw new Error("refused");
    } catch {
      this.onLock("unconfirmed");
    }
  }
}
