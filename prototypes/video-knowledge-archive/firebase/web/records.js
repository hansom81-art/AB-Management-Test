// What may be done with the records, whatever keeps them: Firestore (api.js) or the owner's private sheet (../../sheet/store.js).
import * as model from "./model.js";

const LARGEST = 900_000; // Bytes of one document. Firestore's rules and its limit of 1 MiB ask for this; the sheet keeps to it as well.
const { fail } = model;
const bytes = text => new TextEncoder().encode(text).length;
const place = id => ["videos", id], part = (id, hash) => ["videos", id, "analyses", hash];
const row = (id, d) => ({ id, url: d.url, added: d.added, duration: d.duration ?? null, edit: d.edit ?? {}, about: d.card?.about ?? {} });
const known = d => d.card?.order ?? []; // The analyses' names, oldest first. Kept here since the access rules give an analysis no place for a date.

async function versions(read, id, d) {
  const found = await Promise.all(known(d).map(hash => read(part(id, hash))));
  return found.map((x, i) => x ? { hash: known(d)[i], body: JSON.parse(x.body), review: x.review } : fail("busy"));
}

/** The list's copy, made again from the analyses in the same change that touches them. */
function card(id, d, list) {
  const made = { about: d.card?.about ?? {}, at: d.card?.at ?? Date.now(), order: list.map(v => v.hash), made: model.brief(model.seen(row(id, d), list)) };
  if (bytes(JSON.stringify(made)) > LARGEST) fail("too_large");
  return made;
}

/**
 * store.get(key), store.list() -> [{id, d}] of all videos, and store.change(work) with work({get, set, update, delete}):
 * all of its changes or none, and again from the start if somebody else changed what it read. A key is a list of names; no document is null.
 * Where each request takes a second, store.together(work, all) runs work(another store) and saves everything it did at once.
 * all: the analyses will be read too. provider: which kind of program the screen says it is.
 */
export function records(store, provider) {
  let kept = null;
  const within = (work, all) => store.together ? store.together(inner => work(records(inner, provider)), all) : work(self);

  const change = work => { kept = null; return store.change(work).finally(() => { kept = null; }); };
  const need = async (tx, id) => await tx.get(place(id)) ?? fail("not_found");

  /** Only the first registration writes anything, however many screens try. */
  function register(id, url, { duration = null, title, channel, tall = false, edit = {}, added = model.now() } = {}) {
    return change(async tx => {
      const old = await tx.get(place(id));
      if (old) {
        if (duration && !old.duration) tx.update(place(id), { duration });
        return { id, created: false };
      }
      const d = { url, added, latest: null, edit, ...duration ? { duration } : {},
        card: { about: { ...title ? { title } : {}, ...channel ? { channel } : {}, ...tall ? { tall: true } : {} } } };
      tx.set(place(id), { ...d, card: card(id, d, []) });
      return { id, created: true };
    });
  }

  async function add({ url, title, duration = null }) {
    model.check(duration, { type: ["integer", "null"], minimum: 1, maximum: 86400 }, "duration");
    const name = typeof title === "string" ? [...title.trim()].slice(0, 200).join("") : "", found = await model.identify(url);
    return register(found.id, found.url, { duration, tall: found.tall, edit: name ? { title: name } : {} });
  }

  /** Files one analysis. The same analysis twice changes nothing. */
  async function take(body, first = {}) {
    model.readAnalysis(body);
    const hash = await model.fingerprint(body), text = JSON.stringify(body);
    if (bytes(text) > LARGEST) fail("too_large");
    let id, url = null;
    if (body.url === null) id = (await everything()).find(x => x.order.includes(hash))?.view.id ?? `held-${hash.slice(0, 16)}`;
    else ({ id, url } = await model.identify(body.url));
    await register(id, url, { duration: body.duration, ...first }); // The rules want the video to be there, without an analysis, first.
    return change(async tx => {
      const d = await need(tx, id);
      if (known(d).includes(hash)) return { id, created: false };
      const list = [...await versions(ref => tx.get(ref), id, d), { hash, body, review: null }];
      tx.set(part(id, hash), { body: text, observed: model.observed(body), review: null });
      tx.update(place(id), { latest: hash, card: card(id, d, list), ...body.duration && !d.duration ? { duration: body.duration } : {} });
      return { id, created: true };
    });
  }

  /** The server's rules refuse the same things again, whatever this screen does. */
  function review(answer) {
    model.check(answer, "review");
    return change(async tx => {
      const id = answer.video;
      if (!/^[\w-]+$/.test(id)) fail("not_found");
      const d = await need(tx, id);
      if (!d.latest || d.latest !== answer.analysis) fail("stale");
      const list = await versions(ref => tx.get(ref), id, d), last = list.at(-1);
      if (answer.decision === "approved" && !d.url) fail("no_url");
      if (answer.decision === "approved" && !model.observed(last.body)) fail("no_original");
      model.checkClaims(last.body, answer);
      last.review = answer;
      tx.update(part(id, d.latest), { review: answer });
      tx.update(place(id), { card: card(id, d, list) });
      return { id };
    });
  }

  /** A review from a file. Only the button on the screen may sign as the owner. */
  function bring(answer) {
    model.check(answer, "review");
    if (model.fold(answer.reviewer).trim().startsWith(model.OWNER)) fail("reviewer");
    return review(answer);
  }

  async function decide(id, decision) {
    const { list } = await open(id);
    if (!list.length) fail("no_analysis");
    const { hash, body, review: old } = list.at(-1), form = model.packet(id, hash, body).answer;
    const keep = Object.fromEntries(["notes", "plain", "use", "claims"].filter(k => old && k in old).map(k => [k, old[k]]));
    return review({ ...form, ...keep, reviewer: model.OWNER, decision });
  }

  function edit(id, asked) {
    model.check(asked, "edit");
    return change(async tx => {
      const d = await need(tx, id);
      tx.update(place(id), { edit: Object.fromEntries(Object.entries({ ...d.edit, ...asked }).filter(([, v]) => v !== null)) });
    });
  }

  /** The analyses are kept apart from their video, so they go in the same change. */
  const remove = id => change(async tx => {
    const d = await need(tx, id);
    for (const hash of known(d)) tx.delete(part(id, hash));
    tx.delete(place(id));
  });

  /** Gives a held analysis its video. A review of it was made without the original, so it starts again as not reviewed. */
  async function attach(id, address) {
    const target = await model.identify(address);
    if ((await open(id)).d.url) fail("has_url");
    await register(target.id, target.url, { tall: target.tall });
    return change(async tx => {
      const d = await need(tx, id), to = await need(tx, target.id), read = ref => tx.get(ref);
      const moved = await versions(read, id, d), list = await versions(read, target.id, to);
      for (const v of moved) {
        tx.delete(part(id, v.hash));
        if (list.some(x => x.hash === v.hash)) continue;
        list.push({ ...v, review: null });
        tx.set(part(target.id, v.hash), { body: JSON.stringify(v.body), observed: model.observed(v.body), review: null });
      }
      const duration = to.duration ?? d.duration ?? null;
      tx.update(place(target.id), { latest: list.at(-1)?.hash ?? null, card: card(target.id, { ...to, duration }, list), ...duration ? { duration } : {} });
      tx.delete(place(id));
      return { id: target.id };
    });
  }

  /** Adds what is not here yet; a record that already exists keeps its own edits. */
  async function restore(body) {
    model.check(body, "archive");
    for (const v of body.videos) {
      for (const { analysis, review: r } of v.analyses) {
        model.readAnalysis(analysis);
        if (r) model.checkClaims(analysis, r);
        if (r && r.analysis !== await model.fingerprint(analysis)) fail("stale");
      }
      if (v.url) await model.identify(v.url); else if (!v.analyses.length) fail("schema", "$.videos");
    }
    // Saved in parts, so that a large backup is not one enormous request. One that stopped half way can simply be put in again.
    const parts = [];
    let size = Infinity;
    for (const v of body.videos) {
      const more = JSON.stringify(v).length;
      if (size + more > 1_500_000 || parts.at(-1).length === 50) { parts.push([]); size = 0; }
      parts.at(-1).push(v);
      size += more;
    }
    let created = 0, unapproved = 0;
    for (const videos of parts) {
      const done = await within(inner => inner.put(videos)).finally(() => { kept = null; });
      created += done.created;
      unapproved += done.unapproved;
    }
    return { created, total: body.videos.length, unapproved };
  }

  async function put(videos) {
    let created = 0, unapproved = 0;
    for (const v of videos) {
      const edits = Object.fromEntries(Object.entries(v.edit).filter(([, x]) => x !== null));
      const first = { title: v.title, channel: v.channel, tall: Boolean(v.tall), edit: edits, ...v.added ? { added: v.added } : {}, ...v.duration ? { duration: v.duration } : {} };
      const found = v.url && await model.identify(v.url);
      let fresh = found ? (await register(found.id, found.url, first)).created : null;
      for (const { analysis, review: r } of v.analyses) {
        const got = await take({ ...analysis, url: v.url }, first);
        fresh ??= got.created;
        if (!got.created || !r) continue;
        if (model.standing(r, analysis, got.id, v.url)) await review({ ...r, video: got.id }); // Filed while it is the newest, as the rules ask.
        else unapproved += 1;
      }
      created += Boolean(fresh);
    }
    return { created, unapproved };
  }

  async function load(body) {
    const kind = body?.schema, work = { "video-analysis/1": take, "video-review/1": bring, "video-archive/1": restore };
    if (typeof kind !== "string" || !Object.hasOwn(work, kind)) fail("unknown_schema");
    return { kind, ...await work[kind](body) };
  }

  // Reading

  /** The small copies of all videos, newest first. */
  async function everything() {
    return (await store.list())
      .sort((a, b) => (a.d.added < b.d.added) - (a.d.added > b.d.added) || (b.d.card?.at ?? 0) - (a.d.card?.at ?? 0))
      .map(({ id, d }) => ({ order: known(d), words: d.card?.made?.words ?? "", view: model.view(row(id, d), d.card?.made ?? model.seen(row(id, d), [])) }));
  }

  async function open(id) {
    const d = await store.get(place(id)) ?? fail("not_found");
    return { d, list: await versions(store.get, id, d) };
  }

  async function one(id) {
    const { d, list } = await open(id);
    return { ...model.view(row(id, d), model.seen(row(id, d), list)), provider, categories: model.names(model.find(kept ?? []).categories) };
  }

  async function dump() {
    const videos = [];
    for (const { view: v } of (await everything()).reverse()) {
      const { d, list } = await open(v.id), about = d.card?.about ?? {};
      videos.push({ url: d.url, duration: d.duration ?? null, added: d.added, title: about.title ?? null, channel: about.channel ?? null,
        tall: about.tall ? 1 : 0, edit: d.edit ?? {}, analyses: list.map(x => ({ analysis: x.body, review: x.review })) });
    }
    return { schema: "video-archive/1", exported_at: model.now(), videos };
  }

  async function answer(path, method, body) {
    const [where, asked] = path.split("?"), [kind, id, what = ""] = where.split("/");
    const route = `${method} ${kind}${id ? "/id" : ""}${what && `/${what}`}`;
    switch (route) {
      case "GET videos":
        // A page reads the list again ("fresh"); typing in its search field only looks through what the page read.
        // All of it is in this page's memory by then, so it is answered whole and not in parts.
        if (asked === undefined || new URLSearchParams(asked).has("fresh") || !kept) kept = await everything();
        return { ...model.find(kept, Object.fromEntries(new URLSearchParams(asked))), provider, examples: [] };
      case "POST videos": return add(body);
      case "GET export": return within(inner => inner.dump(), true);
      case "POST import": return load(body);
      case "GET videos/id": return one(id);
      case "PATCH videos/id": await edit(id, body); return one(id);
      case "DELETE videos/id": await remove(id); return {};
      case "POST videos/id/url": return attach(id, body.url);
      case "POST videos/id/decision": await decide(id, body.decision); return one(id);
      case "GET videos/id/packet": {
        const last = (await open(id)).list.at(-1);
        return last ? model.packet(id, last.hash, last.body) : fail("no_analysis");
      }
      case "POST videos/id/analyze": return fail("not_analysing"); // Nothing here may send a video anywhere.
      default: return fail("not_found");
    }
  }

  const self = { answer, put, dump };
  return self;
}
