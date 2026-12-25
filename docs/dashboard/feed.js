// Reads the public GitHub REST API without a token and decides when to ask again.
import { REPO, readComment } from "./model.js";

const API = `https://api.github.com/repos/${REPO}`;
const MAX_PAGES = 5;
const EVERY = 60e3;          // shortest pause while nothing is running
const FAST = 30e3;           // pause while work is running, until SPARE requests are left
const SPARE = 30;            // half of the hourly limit, spread over the rest of the hour
const MAX_WAIT = 30 * 60e3;
const COST = 1.5;            // average requests per automatic read
const ISSUES_EVERY = 4;      // issues and PRs change less often than comments
const FULL_EVERY = 30 * 60e3; // notices deleted comments

export class FeedError extends Error {
  constructor(kind, until = null) { super(kind); this.kind = kind; this.until = until; }
}

export class Feed {
  constructor({ fetch, now = Date.now }) {
    Object.assign(this, { fetch, now, issues: [], comments: new Map(), since: null,
      truncated: false, readAt: null, fullAt: 0, turn: 0, failures: 0, error: null,
      remaining: null, resetAt: null });
  }

  async page(url) {
    let reply;
    try {
      reply = await this.fetch(url, { cache: "no-cache", credentials: "omit",
        headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20e3) });
    } catch { throw new FeedError("network"); }
    const head = name => reply.headers.get(name);
    const number = name => head(name) === null || head(name) === "" ? null : Number(head(name));
    this.remaining = number("x-ratelimit-remaining");
    this.resetAt = number("x-ratelimit-reset") && number("x-ratelimit-reset") * 1000;
    if (reply.status === 403 || reply.status === 429) {
      const after = number("retry-after");
      throw new FeedError("limit", after ? this.now() + after * 1000
        : this.remaining === 0 ? this.resetAt : null);
    }
    if (!reply.ok) throw new FeedError(`http ${reply.status}`);
    let items;
    try { items = await reply.json(); } catch { throw new FeedError("data"); }
    if (!Array.isArray(items)) throw new FeedError("data");
    return { items, more: /rel="next"/.test(head("link") || "") };
  }

  async pages(path) {
    const all = [];
    for (let n = 1; n <= MAX_PAGES; n++) {
      const { items, more } = await this.page(`${API}/${path}&per_page=100&page=${n}`);
      all.push(...items);
      if (!more) return { all, cut: false };
    }
    return { all, cut: true };
  }

  /** Nothing is stored unless every request of this read succeeded. */
  async read({ manual = false } = {}) {
    try {
      const full = !this.since || this.now() - this.fullAt > FULL_EVERY;
      const began = this.now();
      const notes = await this.pages(`issues/comments?sort=updated&direction=desc${
        full ? "" : `&since=${encodeURIComponent(this.since)}`}`);
      const unknown = notes.all.some(c => !this.issues.some(
        i => c.issue_url?.endsWith(`/issues/${i.number}`)));
      const issues = full || manual || unknown || this.turn % ISSUES_EVERY === 0
        ? await this.pages("issues?state=all&sort=created&direction=desc") : null;
      if (full) { this.comments = new Map(); this.fullAt = began; this.truncated = notes.cut; }
      for (const raw of notes.all) {
        const rec = readComment(raw);
        if (rec) this.comments.set(raw.id, rec); else this.comments.delete(raw.id);
        if (!this.since || raw.updated_at > this.since) this.since = raw.updated_at;
      }
      // Too many changes for one catch-up: start over next time instead of missing some.
      if (!full && notes.cut) this.since = null;
      if (issues) { this.issues = issues.all; this.truncated ||= issues.cut; }
      Object.assign(this, { readAt: this.now(), turn: this.turn + 1, failures: 0, error: null });
    } catch (err) {
      this.failures += 1;
      this.error = err instanceof FeedError ? err : new FeedError("data");
    }
    return this.error;
  }

  /** Milliseconds until the next automatic read. `active`: some work is running. */
  wait(active = false) {
    const now = this.now();
    const reset = this.resetAt > now ? this.resetAt - now + 1000 : null;
    if (this.error) {
      const backoff = Math.min(EVERY * 2 ** (this.failures - 1), MAX_WAIT);
      return Math.max(backoff, this.error.until ? this.error.until - now + 1000 : 0);
    }
    if (this.remaining === null || !reset) return EVERY;
    if (active && this.remaining > SPARE) return FAST;
    if (this.remaining < 3) return Math.max(EVERY, reset);
    return Math.max(EVERY, Math.ceil(reset / (this.remaining / COST)));
  }
}
