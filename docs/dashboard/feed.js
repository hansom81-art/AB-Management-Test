// Reads the shared state file first, and the public GitHub REST API (without a token) only where that is not enough.
import { mask } from "./help.js";
import { readRuns } from "./map.js";
import { decisions, PASSING, readCheck, readIssue, REPO, readComment } from "./model.js";

const API = `https://api.github.com/repos/${REPO}`;
const MAX_PAGES = 5;
const EVERY = 60e3;          // shortest pause while nothing is running
const FAST = 30e3;           // pause while work is running, until SPARE requests are left
const SPARE = 30;            // from here on, the rest is spread over the remaining time
const RESERVE = 6;           // kept back for what the user does: refresh, open, copy
const MAX_WAIT = 30 * 60e3;
const QUICK = 15e3;          // first retry when the request did not get through
const MAX_QUICK = 5 * 60e3;
const PROBE = "https://api.github.com/rate_limit"; // does not use up the hourly limit
export const UNREACHED = ["offline", "network", "timeout"];
export const SPENT = ["limit", "saving"]; // the hourly limit is used up
const FULL_EVERY = 3 * 3600e3; // notices deleted comments; costs a request per 100 records
const CHECK_EVERY = 30 * 60e3;
const UNSURE = 3;            // reads in a row that ask again about a state that ends by itself
const LATER = 2 * 60e3;      // after that, because each question costs one or two requests
const KEEP = 24 * 3600e3;    // older saved records are read again from the start
const SCHEMA = 1;            // of pack(); another number is not read
const OVERLAP = 2 * 60e3;    // a merge may appear in the list later than a newer change
const RUNS_EVERY = 30 * 60e3; // for the map only, and only while it is open: one request
/** Made by GitHub Actions after every change (docs/dashboard.md, #205). Not the API: it does not use up the hourly limit. */
export const SHARED = `https://raw.githubusercontent.com/${REPO}/nexus-status/nexus.json`;
const POLL = 60e3;           // between two looks at that file while the screen is visible
const GAP = 15e3;            // sooner than this, no window looks at it again
const LIVE = 3 * 60e3;       // while it works, only a state older than this is asked from the API
const RECENT = 5 * 60e3;     // a state this recent is no problem, even if the API refuses right now
const LATE = 10 * 60e3;      // a change that is missing in the file for this long: the file is not kept up to date
const RECHECK = 5 * 60e3;    // a conflict or a failed check can end without a change to the PR

export class FeedError extends Error {
  constructor(kind, until = null) { super(kind); this.kind = kind; this.until = until; }
}

export class Feed {
  constructor({ fetch, now = Date.now, online = () => true, shared = null, pages = MAX_PAGES }) {
    Object.assign(this, { fetch, now, online, shared, most: pages, issues: [], comments: new Map(), checks: new Map(), runs: {}, runsAt: 0, since: null,
      truncated: false, readAt: null, fullAt: 0, failures: 0, error: null,
      remaining: null, resetAt: null, limit: null, status: null,
      at: 0, spent: 0, cost: 2, fullCost: 2, others: 0, again: false, probedAt: 0,
      directAt: 0, pausedUntil: 0, lookedAt: 0, sharedAt: 0, sharedOk: false });
  }

  /** Requests left in the current hour, or null when unknown. */
  left() { return this.remaining !== null && this.resetAt > this.now() ? this.remaining : null; }

  /** Notes what GitHub says about the limit. Whatever this app did not use, others on the same address did. */
  meter(head) {
    const number = name => head(name) === null || head(name) === "" ? null : Number(head(name));
    const before = this.left(), resetAt = number("x-ratelimit-reset") && number("x-ratelimit-reset") * 1000;
    this.remaining = number("x-ratelimit-remaining");
    this.limit = number("x-ratelimit-limit");
    // The same hour can be reported a few seconds apart.
    if (before === null || Math.abs(resetAt - this.resetAt) > 60e3) this.others = 0;
    else if (this.remaining !== null) this.others += Math.max(0, before - 1 - this.remaining);
    this.resetAt = resetAt;
    return number;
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
    // GitHub asks clients to stop, not to keep trying, once nothing is left.
    if (this.left() === 0) throw new FeedError("saving", this.resetAt);
    this.status = null;
    this.spent += 1;
    let reply = await this.ask(url, options);
    if (!reply) {
      // An opaque reply proves the server is reachable, so only then can CORS be the cause.
      if (!await this.ask(PROBE, { mode: "no-cors", cache: "no-store" })) throw new FeedError("network");
      reply = await this.ask(url, options);
      if (!reply) throw new FeedError("cors");
    }
    this.status = reply.status;
    const head = name => reply.headers.get(name);
    const number = this.meter(head);
    if (reply.status === 403 || reply.status === 429) {
      const after = number("retry-after"), until = after ? this.now() + after * 1000 : null;
      // Its text can contain the user's address, so it is only compared, never shown or kept.
      const words = await reply.text().catch(() => "");
      if (this.remaining === 0) throw new FeedError("limit", Math.max(until, this.resetAt) || null);
      if (after || reply.status === 429 || /rate limit|abuse/i.test(words)) throw new FeedError("slow", until);
      throw new FeedError("denied");
    }
    if (!reply.ok) throw new FeedError("http");
    let data;
    try { data = await reply.json(); } catch { throw new FeedError("data"); }
    return { data, more: /rel="next"/.test(head("link") || "") };
  }

  async pages(path) {
    const all = [];
    for (let n = 1; n <= this.most; n++) {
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
      const age = old ? this.now() - old.at : Infinity, same = old?.key === key;
      const enough = PASSING.includes(old?.hold) ? (old.tries < UNSURE ? 0 : LATER) : old?.hold ? RECHECK : CHECK_EVERY;
      if (force !== number && same && age < enough) continue;
      if (this.left() !== null && this.left() <= (force === number ? 0 : RESERVE)) {
        if (!same) this.checks.delete(number); // shown as "not checked" instead of an old answer
        continue;
      }
      const { data } = await this.page(`${API}/pulls/${number}`);
      // Only these two states need the runs: the hourly limit is small.
      const runs = data?.mergeable === true && ["unstable", "blocked"].includes(data.mergeable_state)
        && /^[0-9a-f]{40}$/.test(data.head?.sha)
        ? (await this.page(`${API}/commits/${data.head.sha}/check-runs?per_page=100`)).data?.check_runs : null;
      const check = readCheck(data, runs);
      if (check?.number !== number) throw new FeedError("data");
      this.checks.set(number, { ...check, key, at: this.now(),
        tries: PASSING.includes(check.hold) ? (same ? old.tries || 0 : 0) + 1 : 0 });
    }
  }

  /**
   * `readAt` moves only when every request succeeded, so it is true for issues, PRs and comments alike.
   * `check`: a PR to ask about again even if it was just checked. `runs`: the map is open.
   */
  async read({ check = null, runs = false } = {}) {
    this.spent = 0;
    this.at = this.directAt = this.now();
    try {
      const due = !this.since || !this.issues.length || this.now() - this.fullAt > FULL_EVERY;
      // With something to show, a full read waits until it fits into the limit.
      const full = due && !(this.since && this.issues.length && this.left() !== null
        && this.left() < this.fullCost + RESERVE);
      if (full) await this.readAll(); else await this.readChanges();
      await this.checkPulls(check);
      if (full) this.fullCost = this.spent; else this.cost = (this.cost + this.spent) / 2;
      Object.assign(this, { readAt: this.now(), failures: 0, error: null });
      if (runs && this.runsDue()) await this.readRuns();
    } catch (err) {
      this.failures += 1;
      this.error = err instanceof FeedError ? err : new FeedError("data");
      if (["limit", "slow"].includes(this.error.kind)) {
        this.error.until ??= this.now() + Math.min(EVERY * 2 ** (this.failures - 1), MAX_WAIT);
        this.pausedUntil = this.error.until; // stays in force when the shared file takes the error off the screen
      }
    }
    return this.error;
  }

  /** Looks at the shared state file. It costs nothing of the hourly limit. True: something changed. */
  async look() {
    if (!this.shared || this.now() - this.lookedAt < GAP) return false;
    this.at = this.lookedAt = this.now();
    this.sharedOk = false;
    try {
      // "no-cache" asks whether the file changed; GitHub itself answers from a copy that is up to five minutes old.
      const reply = await this.fetch(this.shared, { credentials: "omit", cache: "no-cache", signal: AbortSignal.timeout(10e3) });
      return reply.ok && this.take(await reply.json());
    } catch { return false; } // the API is still there
  }

  /** Takes the shared state over if it is newer than what is known. A pause that GitHub asked for stays in force. */
  take(from) {
    const data = from?.schema === SCHEMA ? from.data : null;
    if (!(data?.readAt > 0) || !data.since || !data.issues?.length || !Array.isArray(data.comments) || !Array.isArray(data.checks)) return false;
    this.sharedOk = true;
    this.sharedAt = data.readAt;
    const readAt = Math.min(data.readAt, this.now()); // the clock of this device may be behind
    if (readAt <= this.readAt) return false;
    const { runs, runsAt, ...rest } = data;
    Object.assign(this, rest, { readAt, comments: new Map(data.comments), checks: new Map(data.checks), fullAt: this.now() });
    if (runsAt > this.runsAt) Object.assign(this, { runs, runsAt });
    this.settle();
    return true;
  }

  /** A refused direct read is no problem for the user while the shared file keeps the screen up to date. */
  settle() {
    if (this.error && this.sharedOk && this.now() - this.readAt <= RECENT) Object.assign(this, { error: null, failures: 0 });
  }

  /** The shared file can be read and holds every change that is old enough to be in it. */
  works() {
    return this.sharedOk && !this.issues.some(i => Date.parse(i.updated_at) > this.sharedAt
      && this.now() - Date.parse(i.updated_at) > LATE);
  }

  /**
   * Whether to ask the API. `auto`: nobody asked for it, the app was only opened, shown or left open. Then the time since
   * the last direct read decides, never the number of times. `first`: nothing was remembered on this device.
   */
  due({ gap = 0, auto = false, first = false, active = false } = {}) {
    const age = this.readAt ? this.now() - this.readAt : Infinity;
    if (this.pausedUntil > this.now()) return false;
    if (!this.readAt || !this.online()) return true;
    if (!auto) return Boolean(this.error) || age >= gap;
    if (UNREACHED.includes(this.error?.kind)) return true;
    if (this.works() && (first || age < LIVE)) return false;
    return this.now() - this.directAt >= this.wait(active);
  }

  /** Milliseconds until the next look at the shared file, or at the API where that file is missing. */
  next(active = false) {
    return !this.shared ? this.wait(active) : this.sharedOk ? POLL : Math.min(this.wait(active), RECENT);
  }

  /** Worth a request: the last look is old and enough is left for what the user does. */
  runsDue() {
    return this.now() - this.runsAt > RUNS_EVERY && !(this.pausedUntil > this.now()) && !(this.left() !== null && this.left() <= RESERVE);
  }

  /** Verification, deployment and Gemini leave no comments. Without this list the map shows older proof, so a failure is no error. */
  async readRuns() {
    this.at = this.runsAt = this.now(); // newer than what the other windows have
    const status = this.status;
    try {
      const { data } = await this.page(`${API}/actions/runs?per_page=50`);
      if (Array.isArray(data?.workflow_runs)) this.runs = readRuns(data.workflow_runs, this.runs);
    } catch { this.status = status; }
  }

  async readAll() {
    const began = this.now();
    // After the comments, so a PR is never older than the record that names it.
    const notes = await this.pages("issues/comments?sort=updated&direction=desc");
    const issues = await this.pages("issues?state=all&sort=created&direction=desc");
    if (!notes.cut) this.comments = new Map(); // else what is already known is more than a new read can bring
    this.since = null;
    this.note(notes.all);
    this.merge(issues.all, issues.cut);
    Object.assign(this, { fullAt: began, truncated: notes.cut || issues.cut, again: false });
  }

  /**
   * One request when nothing happened. A new or edited comment moves `updated_at` of its issue or PR, so this
   * list also tells whether the comments need a look. A merge changes no comment, so it is read every time (#113).
   */
  async readChanges() {
    const known = new Map(this.issues.map(i => [i.number, i.updated_at]));
    const seen = [...known.values()].map(at => at || "").sort().at(-1);
    const issues = await this.pages(`issues?state=all&sort=updated&direction=desc${seen
      ? `&since=${encodeURIComponent(new Date(Date.parse(seen) - OVERLAP).toISOString())}` : ""}`);
    const changed = issues.all.some(i => !i.updated_at || known.get(i.number) !== i.updated_at);
    if (changed || this.again) {
      const notes = await this.pages(
        `issues/comments?sort=updated&direction=desc&since=${encodeURIComponent(this.since)}`);
      this.note(notes.all);
      if (notes.cut) this.fullAt = 0; // too many changes for one catch-up: start over next time
    }
    this.again = changed; // once more, in case the comment list was behind
    this.merge(issues.all, true);
    if (issues.cut) this.fullAt = 0;
  }

  note(all) {
    for (const raw of all) {
      const rec = readComment(raw);
      if (rec) this.comments.set(raw.id, rec); else this.comments.delete(raw.id);
      if (!this.since || raw.updated_at > this.since) this.since = raw.updated_at;
    }
  }

  merge(all, keep) {
    const fresh = new Set(all.map(i => i.number));
    this.issues = keep ? [...all, ...this.issues.filter(i => !fresh.has(i.number))] : all;
  }

  /**
   * After coming back or changing networks the limit can be another one. This address reports it
   * without using it up. True: reading makes sense again.
   */
  async recheck() {
    if (!(SPENT.includes(this.error?.kind) || this.left() === 0) || this.now() - this.probedAt < EVERY) return false;
    this.probedAt = this.now();
    try {
      const reply = await this.ask(PROBE, { cache: "no-store" });
      const core = reply?.ok ? (await reply.json())?.resources?.core : null;
      if (!(core?.remaining > RESERVE) || !(core.reset > 0)) return false;
      Object.assign(this, { remaining: core.remaining, limit: core.limit, resetAt: core.reset * 1000, others: 0,
        error: null, pausedUntil: 0 });
      return true;
    } catch { return false; }
  }

  /** What another window or the next start needs: only fields that the screen uses, without issue texts. */
  pack() {
    const same = ["fullAt", "failures", "remaining", "resetAt", "limit", "status", "at", "cost", "fullCost", "others", "probedAt",
      "directAt", "pausedUntil", "lookedAt", "sharedAt", "sharedOk"];
    const out = { schema: SCHEMA, error: this.error && { kind: this.error.kind, until: this.error.until } };
    for (const name of same) out[name] = this[name];
    if (!this.readAt) return out;
    const secret = new Set(this.issues.filter(i => !shown(i)).map(i => i.number));
    return { ...out, data: { readAt: this.readAt, since: this.since, truncated: this.truncated, again: this.again,
      issues: this.issues.map(slim), comments: [...this.comments].map(([id, rec]) => [id, trim(rec, secret.has(rec.issue))]),
      checks: [...this.checks], runs: this.runs, runsAt: this.runsAt } };
  }

  /** Takes over newer results from pack(). True: something changed. */
  adopt(from) {
    if (from?.schema !== SCHEMA || !(from.at > this.at) || from.at > this.now()) return false;
    const { schema, error, ...rest } = from;
    // Records that are too old are dropped, but a limit that is still in force counts.
    const data = from.data && this.now() - from.data.readAt <= KEEP ? from.data : null;
    delete rest.data;
    if (from.data && !data && !(error?.until > this.now())) return false;
    if (data) {
      Object.assign(this, data, { comments: new Map(data.comments), checks: new Map(data.checks) });
    } else if (this.readAt) return false; // the other window knows less
    else rest.fullAt = 0;
    Object.assign(this, rest, { error: error ? new FeedError(error.kind, error.until) : null });
    return true;
  }

  /**
   * Begins with the public records that were published with the app (scripts/nexus_snapshot.mjs), when this device has
   * none. They come from the app's own address, so they show even while GitHub's limit is used up, and the first read
   * asks only for what changed since. A limit that is already known stays in force. True: something can be shown.
   */
  begin(from) {
    const data = from?.schema === SCHEMA ? from.data : null;
    if (this.readAt || !(data?.readAt <= this.now()) || !data.since || !data.issues?.length) return false;
    Object.assign(this, data, { comments: new Map(data.comments), checks: new Map(data.checks), fullAt: this.now() });
    return true;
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
    // A full read that falls into this hour is paid from the same limit.
    const cost = Math.max(1, this.cost), due = this.fullAt + FULL_EVERY < this.resetAt ? this.fullCost : 0;
    // Less is kept back as the hour ends, because unused requests are lost then.
    let left = this.remaining - Math.min(RESERVE, Math.ceil(reset / 600e3));
    if (left - due >= cost) left -= due; // else read() puts the full read off as well
    const soon = active || [...this.checks.values()].some(c => PASSING.includes(c.hold) && c.tries < UNSURE);
    if (soon && left > SPARE) return FAST;
    if (left < cost) return Math.max(EVERY, reset);
    return Math.max(EVERY, Math.ceil(reset / (left / cost)));
  }
}

const shown = raw => ["시험", "개발"].includes(readIssue(raw).scope);

/**
 * A record without anything that looks like a secret. `secret`: the screen hides what this work is about,
 * so only what decides its state is written to the device.
 */
function trim(rec, secret) {
  const out = { ...rec };
  for (const name of ["reason", "action", "question"]) if (out[name]) out[name] = mask(out[name]);
  if (!secret) return out;
  if (out.reason) out.reason = /^중복/.test(out.reason) ? "중복" : "숨김";
  if (out.action) out.action = /병합|merge|PR/i.test(out.action) ? "PR" : "숨김";
  if (out.question) out.question = "숨김";
  if (out.text) out.text = "숨김";
  if (out.history) out.history = out.history.map(h => ({ at: h.at,
    event: /^[a-z]+$/.test(h.event) ? h.event : `단계${/: 종료 코드 \d+, /.exec(h.event)?.[0] ?? ""}` }));
  return out;
}

/** An issue or PR without its text. The lines that readIssue() understands stay. */
export function slim(raw) {
  const body = (raw.body || "").replaceAll("\r\n", "\n");
  const lines = [/^\s*#\d+의 후속/.exec(body)?.[0], ...body.match(
    /^[ \t]*(?:업무|후속|요청|구분|대화)[ \t]*[:：].*$/gm) || [], ...body.match(/\b(?:C-\d+|Q-\d+-\d+)\b/g) || []];
  const secret = !shown(raw), kept = lines.filter(l => l && !(secret && /^\s*(?:요청|구분|대화)/.test(l)));
  if (secret) kept.push("구분: 숨김");
  return { number: raw.number, title: secret ? /^#\d+ 후속/.exec(raw.title)?.[0] ?? "숨김" : mask(raw.title), state: raw.state, state_reason: raw.state_reason,
    user: { login: raw.user?.login }, created_at: raw.created_at, updated_at: raw.updated_at,
    body: kept.map(l => l.replace(/^(\s*요청.*)$/, (_, l) => mask(l))).join("\n"),
    ...(raw.pull_request ? { pull_request: { merged_at: raw.pull_request.merged_at } } : {}),
    performed_via_github_app: raw.performed_via_github_app && { slug: raw.performed_via_github_app.slug } };
}
