// Reads the public GitHub REST API without a token and decides when to ask again.
import { decisions, PASSING, readCheck, REPO, readComment } from "./model.js";

const API = `https://api.github.com/repos/${REPO}`;
const MAX_PAGES = 5;
const EVERY = 60e3;          // shortest pause while nothing is running
const FAST = 30e3;           // pause while work is running, until SPARE requests are left
const SPARE = 30;            // half of the hourly limit, spread over the rest of the hour
const MAX_WAIT = 30 * 60e3;
const QUICK = 15e3;          // first retry when the request did not get through
const MAX_QUICK = 5 * 60e3;
const PROBE = "https://api.github.com/rate_limit"; // does not use up the hourly limit
export const UNREACHED = ["offline", "network", "timeout"];
const COST = 2;              // requests per automatic read: changed comments, changed issues and PRs
const FULL_EVERY = 30 * 60e3; // notices deleted comments
const OVERLAP = 2 * 60e3;    // a merge may appear in the list later than a newer change
const RECHECK = 5 * 60e3;    // a conflict or a failed check can end without a change to the PR

export class FeedError extends Error {
  constructor(kind, until = null) { super(kind); this.kind = kind; this.until = until; }
}

export class Feed {
  constructor({ fetch, now = Date.now, online = () => true }) {
    Object.assign(this, { fetch, now, online, issues: [], comments: new Map(), checks: new Map(), since: null,
      truncated: false, readAt: null, fullAt: 0, failures: 0, error: null,
      remaining: null, resetAt: null, limit: null, status: null });
  }

  /** null when the browser gives no reason, which it also does for a CORS refusal. */
  async ask(url, options) {
    try {
      return await this.fetch(url, { credentials: "omit", signal: AbortSignal.timeout(20e3), ...options });
    } catch (err) {
      if (!this.online()) throw new FeedError("offline");
      if (err?.name === "TimeoutError") throw new FeedError("timeout");
      return null;
    }
  }

  async page(url) {
    const options = { cache: "no-cache", headers: { Accept: "application/vnd.github+json" } };
    this.status = null;
    let reply = await this.ask(url, options);
    if (!reply) {
      // An opaque reply proves the server is reachable, so only then can CORS be the cause.
      if (!await this.ask(PROBE, { mode: "no-cors", cache: "no-store" })) throw new FeedError("network");
      reply = await this.ask(url, options);
      if (!reply) throw new FeedError("cors");
    }
    this.status = reply.status;
    const head = name => reply.headers.get(name);
    const number = name => head(name) === null || head(name) === "" ? null : Number(head(name));
    this.remaining = number("x-ratelimit-remaining");
    this.limit = number("x-ratelimit-limit");
    this.resetAt = number("x-ratelimit-reset") && number("x-ratelimit-reset") * 1000;
    if (reply.status === 403 || reply.status === 429) {
      const after = number("retry-after");
      throw new FeedError("limit", after ? this.now() + after * 1000
        : this.remaining === 0 ? this.resetAt : null);
    }
    if (!reply.ok) throw new FeedError("http");
    let data;
    try { data = await reply.json(); } catch { throw new FeedError("data"); }
    return { data, more: /rel="next"/.test(head("link") || "") };
  }

  async pages(path) {
    const all = [];
    for (let n = 1; n <= MAX_PAGES; n++) {
      const { data, more } = await this.page(`${API}/${path}&per_page=100&page=${n}`);
      if (!Array.isArray(data)) throw new FeedError("data");
      all.push(...data);
      if (!more) return { all, cut: false };
    }
    return { all, cut: true };
  }

  /** Asks GitHub about each PR that would become a request to the user: the list has no conflicts. */
  async checkPulls(force) {
    const pulls = new Map(this.issues.filter(i => i.pull_request).map(i => [i.number, i]));
    // Any merge into main can create or remove a conflict in the others.
    const merged = [...pulls.values()].map(p => p.pull_request.merged_at || "").sort().at(-1);
    const asked = decisions(this.issues, this.comments.values(), this.now());
    for (const number of this.checks.keys()) if (!asked.includes(number)) this.checks.delete(number);
    for (const number of asked) {
      const key = `${pulls.get(number).updated_at} ${merged}`, old = this.checks.get(number);
      const age = old ? this.now() - old.at : Infinity;
      if (force !== number && old?.key === key && age < (old.hold ? RECHECK : FULL_EVERY)
        && !PASSING.includes(old.hold)) continue;
      const { data } = await this.page(`${API}/pulls/${number}`);
      // Only these two states need the runs: the hourly limit is small.
      const runs = data?.mergeable === true && ["unstable", "blocked"].includes(data.mergeable_state)
        && /^[0-9a-f]{40}$/.test(data.head?.sha)
        ? (await this.page(`${API}/commits/${data.head.sha}/check-runs?per_page=100`)).data?.check_runs : null;
      const check = readCheck(data, runs);
      if (check?.number !== number) throw new FeedError("data");
      this.checks.set(number, { ...check, key, at: this.now() });
    }
  }

  /**
   * `readAt` moves only when every request succeeded, so it is true for issues, PRs and comments alike.
   * `check`: a PR to ask about again even if it was just checked.
   */
  async read({ check = null } = {}) {
    try {
      const full = !this.since || this.now() - this.fullAt > FULL_EVERY;
      const began = this.now();
      const notes = await this.pages(`issues/comments?sort=updated&direction=desc${
        full ? "" : `&since=${encodeURIComponent(this.since)}`}`);
      // After the comments, so a PR is never older than the record that names it. A merge changes no
      // comment: reading this list less often left finished requests on the screen (#113).
      const seen = this.issues.map(i => i.updated_at || "").sort().at(-1);
      const issues = await this.pages(full || !seen ? "issues?state=all&sort=created&direction=desc"
        : `issues?state=all&sort=updated&direction=desc&since=${
          encodeURIComponent(new Date(Date.parse(seen) - OVERLAP).toISOString())}`);
      if (full) { this.comments = new Map(); this.fullAt = began; this.truncated = notes.cut; }
      for (const raw of notes.all) {
        const rec = readComment(raw);
        if (rec) this.comments.set(raw.id, rec); else this.comments.delete(raw.id);
        if (!this.since || raw.updated_at > this.since) this.since = raw.updated_at;
      }
      // Too many changes for one catch-up: start over next time instead of missing some.
      if (!full && notes.cut) this.since = null;
      const changed = new Set(issues.all.map(i => i.number));
      this.issues = full || !seen ? issues.all
        : [...issues.all, ...this.issues.filter(i => !changed.has(i.number))];
      this.truncated ||= issues.cut;
      await this.checkPulls(check);
      Object.assign(this, { readAt: this.now(), failures: 0, error: null });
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
      const [first, most] = UNREACHED.includes(this.error.kind) ? [QUICK, MAX_QUICK] : [EVERY, MAX_WAIT];
      const backoff = Math.min(first * 2 ** (this.failures - 1), most);
      return Math.max(backoff, this.error.until ? this.error.until - now + 1000 : 0);
    }
    if (this.remaining === null || !reset) return EVERY;
    const soon = active || [...this.checks.values()].some(c => PASSING.includes(c.hold));
    if (soon && this.remaining > SPARE) return FAST;
    if (this.remaining < 3) return Math.max(EVERY, reset);
    return Math.max(EVERY, Math.ceil(reset / (this.remaining / COST)));
  }
}
