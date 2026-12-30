// Takes the place of ../../web/api.js: the same screen, with Firestore instead of the private server.
// For Google's local emulators only (config.js). The screen starts after a login that the access rules accept.
import { initializeApp } from "./sdk/firebase-app.js";
import { GoogleAuthProvider, connectAuthEmulator, inMemoryPersistence, initializeAuth, onAuthStateChanged, signInWithCredential, signOut } from "./sdk/firebase-auth.js";
// The small version keeps no copy of records and only sends POST. The full one reads through a GET that browsers may keep on disk.
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, limit, orderBy, query, runTransaction, setLogLevel,
  startAfter } from "./sdk/firebase-firestore-lite.js";
import { local } from "./config.js";
import { fail } from "./model.js";
import { records } from "./records.js";

export const trial = false;

const PAGE = 50; // The rules' limit.
const view = document.getElementById("view");
let auth, db;

const at = key => doc(db, ...key), data = got => got.exists() ? got.data() : null;
const { answer } = records({
  get: async key => data(await getDoc(at(key))),
  change: work => runTransaction(db, tx => work({ get: async key => data(await tx.get(at(key))),
    set: (key, d) => tx.set(at(key), d), update: (key, d) => tx.update(at(key), d), delete: key => tx.delete(at(key)) })),
  /** 50 a request. */
  async list() {
    const all = [];
    for (let last = null; ;) {
      const got = await getDocs(query(collection(db, "videos"), orderBy("added", "desc"), ...last ? [startAfter(last)] : [], limit(PAGE)));
      all.push(...got.docs);
      if (got.size < PAGE) return all.map(x => ({ id: x.id, d: x.data() }));
      last = got.docs.at(-1);
    }
  },
}, "mock");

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
