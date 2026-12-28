// Takes the place of ../../web/api.js: the same screen, with Firestore instead of the private server.
// For Google's local emulators only (config.js). The screen starts after a login that the access rules accept.
import { initializeApp } from "./sdk/firebase-app.js";
import { GoogleAuthProvider, connectAuthEmulator, inMemoryPersistence, initializeAuth, onAuthStateChanged, signInWithCredential, signOut } from "./sdk/firebase-auth.js";
// The small version keeps no copy of records and only sends POST. The full one reads through a GET that browsers may keep on disk.
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, limit, orderBy, query, runTransaction, setLogLevel,
  startAfter } from "./sdk/firebase-firestore-lite.js";
import { local } from "./config.js";
import * as model from "./model.js";

export const trial = false;

const PAGE = 50, LARGEST = 900_000; // The rules' limits. A document may hold 1 MiB.
const { fail } = model;
const view = document.getElementById("view");
const bytes = text => new TextEncoder().encode(text).length;
let auth, db, kept = null;

// Storing

const place = id => doc(db, "videos", id), part = (id, hash) => doc(db, "videos", id, "analyses", hash);
const row = (id, d) => ({ id, url: d.url, added: d.added, duration: d.duration ?? null, edit: d.edit ?? {}, about: d.card?.about ?? {} });
const known = d => d.card?.order ?? []; // The analyses' names, oldest first. Kept here since the rules give an analysis no place for a date.

async function versions(read, id, d) {
  const found = await Promise.all(known(d).map(hash => read(part(id, hash))));
  return found.map((x, i) => x.exists() ? { hash: known(d)[i], body: JSON.parse(x.data().body), review: x.data().review } : fail("busy"));
}

/** The list's copy, made again from the analyses in the same change that touches them. */
function card(id, d, list) {
  const made = { about: d.card?.about ?? {}, at: d.card?.at ?? Date.now(), order: list.map(v => v.hash), made: model.brief(model.seen(row(id, d), list)) };
  if (bytes(JSON.stringify(made)) > LARGEST) fail("too_large");
  return made;
}

const change = work => { kept = null; return runTransaction(db, work).finally(() => { kept = null; }); };
const need = async (tx, id) => { const got = await tx.get(place(id)); return got.exists() ? got.data() : fail("not_found"); };

/** Only the first registration writes anything, however many screens try. */
function register(id, url, { duration = null, title, channel, tall = false, edit = {}, added = model.now() } = {}) {
  return change(async tx => {
    const old = await tx.get(place(id));
    if (old.exists()) {
      if (duration && !old.data().duration) tx.update(place(id), { duration });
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

/** Firestore does not delete what lies below a document, so the analyses go in the same change. */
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
  let created = 0, unapproved = 0;
  for (const v of body.videos) {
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
  return { created, total: body.videos.length, unapproved };
}

async function load(body) {
  const kind = body?.schema, work = { "video-analysis/1": take, "video-review/1": bring, "video-archive/1": restore };
  if (typeof kind !== "string" || !Object.hasOwn(work, kind)) fail("unknown_schema");
  return { kind, ...await work[kind](body) };
}

// Reading

/** The small copies of all videos, newest first, 50 a request. */
async function everything() {
  const all = [];
  for (let last = null; ;) {
    const got = await getDocs(query(collection(db, "videos"), orderBy("added", "desc"), ...last ? [startAfter(last)] : [], limit(PAGE)));
    all.push(...got.docs);
    if (got.size < PAGE) break;
    last = got.docs.at(-1);
  }
  return all.map(x => ({ id: x.id, d: x.data() }))
    .sort((a, b) => (a.d.added < b.d.added) - (a.d.added > b.d.added) || (b.d.card?.at ?? 0) - (a.d.card?.at ?? 0))
    .map(({ id, d }) => ({ order: known(d), words: d.card?.made?.words ?? "", view: model.view(row(id, d), d.card?.made ?? model.seen(row(id, d), [])) }));
}

async function open(id) {
  const got = await getDoc(place(id));
  if (!got.exists()) fail("not_found");
  return { d: got.data(), list: await versions(getDoc, id, got.data()) };
}

async function one(id) {
  const { d, list } = await open(id);
  return { ...model.view(row(id, d), model.seen(row(id, d), list)), provider: "mock", categories: model.names(model.find(kept ?? []).categories) };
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
      // A page reads the list again; typing in its search field only looks through what the page read.
      if (asked === undefined || !kept) kept = await everything();
      return { ...model.find(kept, Object.fromEntries(new URLSearchParams(asked))), provider: "mock", examples: [] };
    case "POST videos": return add(body);
    case "GET export": return dump();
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

export async function ask(path, method = "GET", body) {
  if (!auth.currentUser) return lock();
  try {
    return await answer(path, method, body);
  } catch (error) {
    if (["permission-denied", "unauthenticated"].includes(error.code)) {
      if (!await mine()) return lock();
      fail("refused");
    }
    // Only our own short codes go on: the database's messages can name records.
    fail({ unavailable: "offline", unknown: "offline" /* the request itself failed */, "deadline-exceeded": "offline", "not-found": "not_found", aborted: "busy" }[error.code] ?? (error.where === undefined ? "internal" : error.code), error.where);
  }
}

// Logging in

const channel = new BroadcastChannel("video-archive-login");

/** A new page, so that nothing already read stays in memory or on screen. */
function lock() {
  view.replaceChildren();
  location.replace("./");
  return new Promise(() => {});
}

/** Whether the rules let this account in. Asks for one record at most. */
async function mine() {
  try { await getDocs(query(collection(db, "videos"), limit(1))); return true; } catch (error) {
    if (["permission-denied", "unauthenticated"].includes(error.code)) return false;
    throw error;
  }
}

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function login() {
  const name = el("input", { required: true, maxLength: 40, pattern: "[a-z0-9\\-]+", autocomplete: "off", placeholder: "owner" });
  const said = el("p", { className: "soft", role: "status" }), go = el("button", { className: "main" }, "로그인");
  const form = el("form", { className: "panel", id: "login" }, el("h2", {}, "로그인"),
    el("p", { className: "soft" }, "이 컴퓨터 안의 시험용 로그인입니다. 실제 Google 계정과 비밀번호를 쓰지 않습니다."),
    el("label", {}, "시험 계정 이름", name), go, said);
  view.replaceChildren(form);
  await new Promise(done => {
    form.onsubmit = async event => {
      event.preventDefault();
      go.disabled = true;
      said.textContent = "";
      try {
        // The emulator takes made-up Google accounts written like this; the real service refuses them.
        await signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: name.value, email: `${name.value}@example.com`, email_verified: true })));
        if (await mine()) return done();
        await signOut(auth);
        said.textContent = "이 계정은 이 보관함을 열 수 없습니다.";
      } catch {
        await signOut(auth).catch(() => {});
        said.textContent = "로그인하지 못했습니다. 로컬 에뮬레이터가 켜져 있는지 확인해 주세요.";
      } finally { go.disabled = false; }
    };
  });
  view.replaceChildren();
}

async function start() {
  const config = local(await fetch("config.json", { cache: "no-store" }).then(r => r.json()).catch(() => null), location.hostname);
  if (!config) {
    view.replaceChildren(el("p", { className: "notice", id: "closed" }, "이 컴퓨터 안의 시험 설정이 없거나 잘못되어 아무 데도 연결하지 않았습니다."));
    return new Promise(() => {});
  }
  setLogLevel("silent"); // The database's own log can name records.
  const app = initializeApp({ projectId: config.projectId, apiKey: "demo-local-only" });
  // Kept in memory only: closing or reloading the page logs out, and no login or record is written to the browser.
  auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, config.auth, { disableWarnings: true });
  db = getFirestore(app);
  connectFirestoreEmulator(db, config.firestore.host, config.firestore.port);
  await login();
  const out = el("button", { type: "button", id: "logout" }, "로그아웃");
  out.onclick = async () => { view.replaceChildren(); channel.postMessage("out"); await signOut(auth).catch(() => {}); };
  document.querySelector(".brand").append(out);
  channel.onmessage = () => signOut(auth).catch(() => {}); // Another tab logged out.
  onAuthStateChanged(auth, user => user || lock());
}

await start();
