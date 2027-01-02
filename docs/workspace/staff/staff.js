// The staff screen (#364, docs/staff-login.md). It shows what the server gives this account and decides nothing about permissions.
// What was received stays in memory only: nothing about work is written to this device.
import { fill } from "../ledgerview.js";
import { planner } from "../planner.js";
import { replay, seoul } from "../schedule.js";
import { badge, el, soft } from "../ui.js";
import { SCOPE, journal } from "./drive.js";
import { HOME, here } from "./origin.js";
import { picture } from "./qr.js";

const $ = id => document.getElementById(id), view = $("view");
const GATE = "ab-workspace.gate", SESSION = "ab-workspace.session", SHAPE = /^[\w-]{20,120}$/;
const store = (box, key, value) => { try { if (value === undefined) return box.getItem(key); if (value === null) box.removeItem(key); else box.setItem(key, value); } catch { /* refused: works until the page is closed */ } return null; };
const press = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };
const input = (value = "", more = {}) => { const i = el("input", { type: "text", autocomplete: "off", ...more }); i.value = value; return i; };
const key = () => crypto.randomUUID();

let gate = null, session = null, me = null, links = {}, mods = [], screen = "", turn = 0, clientId = "", beat = 0, misses = 0;
/** Grows with every change of account and of screen. An answer to an earlier one is thrown away. */
const still = mine => mine === turn;

// ---- Talking to the server ----
class Refused extends Error { constructor(answer) { super(answer.why); Object.assign(this, answer); } }
async function ask(what, more = {}) {
  let answer;
  try {
    // text/plain: Apps Script answers no preflight. omit: which Google account this browser is signed in with plays no part.
    const got = await fetch(`https://script.google.com/macros/s/${gate}/exec`, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ do: what, from: location.origin, session, ...more }),
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(45000) });
    answer = await got.json();
  } catch { throw new Error(navigator.onLine ? "서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요." : "인터넷에 연결되어 있지 않습니다."); }
  if (!answer.ok && !answer.all) throw new Refused(answer);
  return answer;
}
/** Answers after which nothing may stay on the screen. */
const ENDS = new Set(["login", "no", "closed"]);
/** For what a screen asks. Null when the person has meanwhile left it or lost the permission: then there is nothing left to show. */
async function fetchFor(mine, what, more) {
  try { const answer = await ask(what, more); return still(mine) ? answer : null; } catch (error) {
    if (!still(mine)) return null;
    if (ENDS.has(error.code)) { leave(error.message); return null; }
    if (error.code === "denied") { await renew(); return null; }
    throw error;
  }
}

// ---- Signing in ----
function wipe() {
  turn++; session = null; me = null; links = {}; mods = []; screen = ""; misses = 0;
  clearInterval(beat);
  view.replaceChildren(); view.hidden = false;
  $("tabs").replaceChildren(); $("tabs").hidden = true; $("out").hidden = true; $("who").textContent = "";
  document.title = "직원 화면 · AB WORKSPACE";
}
function forget() { store(sessionStorage, SESSION, null); store(localStorage, SESSION, null); }
function leave(why = "") { forget(); wipe(); signIn(why); }
/** Google's own script, only when somebody has to sign in or opens the journal. */
let google = null;
const library = () => google ??= new Promise((done, fail) => {
  const s = el("script", { src: "https://accounts.google.com/gsi/client" });
  s.addEventListener("load", () => done(self.google.accounts));
  s.addEventListener("error", () => { google = null; s.remove(); fail(new Error("Google 로그인 화면을 불러오지 못했습니다. 인터넷 연결이나 광고 차단 기능을 확인해 주세요.")); });
  document.head.append(s);
});
async function signIn(why = "") {
  const mine = ++turn, said = el("p", { class: why ? "notice" : "soft", role: "status" }, why || "로그인 화면을 준비하는 중입니다."), place = el("div", { class: "google" });
  const stay = el("input", { type: "checkbox" });
  stay.checked = matchMedia("(display-mode: standalone)").matches; // installed: the person's own device, unless they say otherwise
  view.replaceChildren(el("section", { class: "panel signin", "aria-label": "로그인" }, el("h2", {}, "직원 로그인"),
    el("p", {}, "관리자가 승인한 Google 계정으로 로그인하면 바로 쓸 수 있습니다."), place,
    el("label", { class: "check" }, stay, "내 기기에서 로그인 유지 (30일)"), soft("여럿이 쓰는 PC에서는 켜지 마세요. 켜지 않으면 이 창을 닫을 때 로그아웃됩니다."), said));
  try {
    const [hello, accounts] = await Promise.all([ask("hello"), library()]);
    if (!still(mine)) return;
    clientId = hello.clientId;
    accounts.id.initialize({ client_id: clientId, nonce: hello.nonce, auto_select: false, ux_mode: "popup", callback: async ({ credential }) => {
      if (!still(mine)) return;
      const now = ++turn;
      said.className = "soft"; said.textContent = "계정을 확인하는 중입니다.";
      try {
        const answer = await ask("login", { token: credential, stay: stay.checked });
        if (!still(now)) return;
        forget();
        store(stay.checked ? localStorage : sessionStorage, SESSION, answer.session);
        enter(answer);
      } catch (error) { if (still(now)) signIn(error.message); }
    } });
    accounts.id.renderButton(place, { theme: "outline", size: "large", text: "signin_with", locale: "ko" });
    if (!why) said.textContent = "";
    // The page's sign-in number lasts an hour.
    setTimeout(() => { if (still(mine)) signIn(why); }, 50 * 60e3);
  } catch (error) {
    if (still(mine)) { said.className = "notice"; said.textContent = error.message; place.replaceChildren(press("다시 시도", () => signIn())); }
  }
}
function enter(answer) {
  if (answer.session) session = answer.session;
  me = answer.me; links = answer.links ?? {}; mods = answer.mods ?? [];
  $("who").textContent = `${me.name} · ${me.email}${me.role === "admin" ? " · 관리자" : ""}`;
  $("out").hidden = false;
  history.replaceState({ screen: "home" }, "");
  show("home");
  clearInterval(beat);
  beat = setInterval(() => { if (!document.hidden) renew(); }, 60000);
}
/** Asks again who this is: a stopped account, a changed permission or a changed connection shows without anybody doing anything. */
async function renew() {
  if (!session) return;
  const mine = session;
  try {
    const answer = await ask("me");
    if (session !== mine) return;
    const now = answer.mods ?? [], menu = JSON.stringify(now) !== JSON.stringify(mods), changed = JSON.stringify([answer.me, answer.links ?? {}]) !== JSON.stringify([me, links]);
    misses = 0; view.hidden = false;
    me = answer.me; links = answer.links ?? {}; mods = now;
    if (!changed && !(menu && (screen === "home" || screen.startsWith("g.")))) return; // a new menu does not take away what somebody is typing
    show(screens().some(([id]) => id === screen) ? screen : screens()[0]?.[0]);
  } catch (error) {
    if (session !== mine) return;
    if (ENDS.has(error.code)) return leave(error.message);
    // Without an answer nobody knows whether this account may still see it.
    if (++misses >= 3) { view.hidden = true; $("who").textContent = "연결을 확인하는 중이라 내용을 가렸습니다. 연결되면 다시 나옵니다."; } else return;
  }
  if (!view.hidden && me) $("who").textContent = `${me.name} · ${me.email}${me.role === "admin" ? " · 관리자" : ""}`;
}
$("out").addEventListener("click", async () => {
  const last = session;
  self.google?.accounts?.id.disableAutoSelect();
  forget(); wipe();
  other?.postMessage("out");
  // The screen is empty already. The server forgets this sign-in too, so that a copy of it is worth nothing.
  let why = "로그아웃했습니다.";
  try { await ask("out", { session: last }); } catch (error) { if (error.code !== "login") why = "이 기기에서 로그아웃했습니다. 서버에는 알리지 못했습니다. 공용 PC이면 연결된 뒤 한 번 더 로그인하고 로그아웃해 주세요."; }
  if (!session) signIn(why);
});
/** Other windows of this browser: signing out in one signs out all. */
const other = "BroadcastChannel" in self ? new BroadcastChannel("ab-workspace-staff") : null;
other?.addEventListener("message", () => { if (session) leave("다른 창에서 로그아웃했습니다."); });
// Going back must not bring back a picture of the last person's screen.
addEventListener("pagehide", wipe);
addEventListener("pageshow", event => { if (event.persisted) start(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) renew(); });

// ---- The screens ----
const ALL = { home: ["홈", home], board: ["업무협조 현황판", board], ledger: ["경영지원 업무현황", ledger], status: ["업무현황", status], request: ["업무 요청", request], plan: ["공동 일정", plan], journal: ["내 일지", diary], admin: ["관리", admin] };
const screens = () => [...Object.entries(ALL).filter(([id]) => (id === "home" ? true : id === "ledger" ? links.ledger : id === "board" ? me.board : id === "admin" ? me.role === "admin" : me.can.includes(id))),
  ...mods.filter(g => g.kind !== "link").map(g => [`g.${g.id}`, [g.name, mine => (g.kind === "page" ? artifact : table)(mine, g)]])];
const TABS = new Set(["home", "status", "request", "plan", "journal", "admin"]); // the others are opened from the home screen
const go = id => { if (id !== screen) history.pushState({ screen: id }, ""); show(id); };
/** A way to another screen of this page. */
const way = (id, more, ...inside) => { const a = el("a", { href: location.hash || "#", ...more }, ...inside); a.addEventListener("click", event => { event.preventDefault(); go(id); }); return a; };
function show(id) {
  const mine = ++turn, found = screens().find(([k]) => k === id);
  screen = id;
  $("tabs").hidden = false;
  $("tabs").replaceChildren(...screens().filter(([k]) => TABS.has(k)).map(([k, [name]]) => way(k, k === (TABS.has(id) ? id : "home") ? { "aria-current": "page" } : {}, name)));
  document.title = `${found[1][0]} · AB WORKSPACE`;
  view.replaceChildren(el("p", { class: "soft", role: "status" }, "불러오는 중입니다."));
  found[1][1](mine).catch(error => { if (still(mine)) view.replaceChildren(head(found[1][0]), el("p", { class: "notice", role: "alert" }, error.message), press("다시 시도", () => show(id))); });
}
addEventListener("popstate", event => { if (me) show(screens().some(([k]) => k === event.state?.screen) ? event.state.screen : screens()[0]?.[0]); });
const head = (title, text = "") => el("div", { class: "head" }, el("h2", { class: "title" }, title), text ? soft(text) : null);
/** Runs one save. The button waits, and what was typed stays when it fails. */
async function saving(button, said, work) {
  if (button.disabled) return;
  button.disabled = true; said.className = "soft"; said.textContent = "저장하는 중입니다.";
  try { await work(); } catch (error) { said.className = "wrong"; said.textContent = error.message; }
  button.disabled = false;
}

const facts = r => el("dl", { class: "facts" }, [["부서", r.dept], ["요청일", r.date], ["위치", r.place], ["희망일", r.due], ["분류", r.category], ["요청자", r.person], ["내선", r.ext], ["상세", r.detail]].filter(([, v]) => v)
  .map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
const askLine = a => el("li", {}, el("details", {}, el("summary", {}, el("span", { class: "words" }, badge([{ 완료: "원본 등록됨", 대기: "원본 등록 대기", "쓰는 중": "원본 등록 확인 중" }[a.sent] ?? "접수", a.sent === "완료" ? "ok" : a.sent ? "ask" : "go"]), el("strong", {}, a.title),
  soft([a.dept, a.person, seoul(Date.parse(a.at))].filter(Boolean).join(" · ")))), el("div", { class: "body" }, facts({ place: a.place, due: a.due, detail: a.detail }))));

/** Everything this account may open, one press each (#398). What the owner adds or takes away for all appears here by itself. */
const TEXTS = { status: "부서별 요청 목록과 내가 등록한 요청", request: "시설·구매 등 협조 요청 등록", plan: "함께 쓰는 달력", journal: "내 Google Drive에만 저장" };
async function home() {
  const words = (name, text) => el("span", { class: "words" }, el("strong", {}, name), text ? soft(text) : null);
  const out = (url, name, text) => el("a", { class: "item", href: url, target: "_blank", rel: "noopener noreferrer" }, words(name, text));
  const part = (title, text, items) => (items.length ? [el("section", { class: "menu", "aria-label": title }, el("h3", {}, title), text ? soft(text) : null, el("div", { class: "menu-items" }, items))] : []);
  const inside = id => way(id, { class: "item" }, words(ALL[id][0], TEXTS[id])), made = list => list.map(g => (g.kind === "link" ? out(g.url, g.name, g.text) : way(`g.${g.id}`, { class: "item" }, words(g.name, g.text))));
  // One press, and the board is there (#402): the owner's own with names and numbers, or the one of this account's departments.
  const desk = (id, name) => way(id, { class: "item" }, words(name, id === "ledger" || !links.ledger ? "업무협조 현황판과 전체 대장" : "신청자와 내선이 없는 화면"));
  const office = [...(links.ledger ? [desk("ledger", "경영지원 업무현황")] : []), ...(me.board ? [desk("board", links.ledger ? "직원이 보는 현황판" : "경영지원 업무현황")] : []), ...(me.can.includes("status") ? [inside("status")] : []), ...made(mods.filter(g => g.kind === "page" && !g.own))];
  const shared = [...me.can.filter(id => id !== "journal" && id !== "status").map(inside), ...made(mods.filter(g => g.kind !== "page" && !g.own))];
  const own = [...(links.days ? [out(links.days, "이과장", "날짜별 업무·통화 기록")] : []), ...made(mods.filter(g => g.own)),
    ...(me.can.includes("journal") ? [way("journal", { class: "item" }, words("내 일지", TEXTS.journal))] : []),
    ...(links.sheet ? [out(links.sheet, "원본 업무 시트", "Google 시트")] : []), ...(links.plan ? [out(links.plan, "공동 일정 웹 앱", "별도 화면")] : [])];
  view.replaceChildren(head("홈"), ...(office.length + shared.length + own.length ? [] : [el("p", { class: "panel" }, "아직 쓸 수 있는 기능이 없습니다. 관리자에게 권한을 요청해 주세요.")]),
    ...part("경영지원", "", office), ...part("공용 업무", "", shared), ...part("나만 보는 자료", me.owner ? "이 계정에만 나옵니다. 다른 관리자와 직원에게는 주소도 가지 않습니다." : "본인만 볼 수 있습니다.", own), installer());
}
/** Some columns of a sheet that the owner chose for everybody. Only to read: there is nothing here that could change it. */
async function table(mine, g) {
  const got = await fetchFor(mine, "table", { id: g.id });
  if (!got) return;
  const find = input("", { type: "search" }), count = el("p", { class: "soft", role: "status" }), list = el("ul", { class: "list" });
  const draw = () => {
    const words = find.value.trim().toLowerCase(), rows = got.rows.filter(r => !words || r.join(" ").toLowerCase().includes(words));
    count.textContent = `${rows.length}건${rows.length > 200 ? " 중 200건을 보여 줍니다. 찾기로 좁혀 주세요." : ""}${got.total > got.rows.length ? ` 시트의 ${got.total}줄 중 앞의 ${got.rows.length}줄에서 찾았습니다.` : ""}`;
    list.replaceChildren(...rows.slice(0, 200).map(r => el("li", { class: "panel" }, el("strong", {}, r[0] || "(비어 있음)"), r.length > 1 ? el("dl", { class: "facts" }, got.cols.slice(1).map((c, i) => [c, r[i + 1]]).filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))) : null)));
  };
  find.addEventListener("input", draw); draw();
  view.replaceChildren(head(g.name, `${g.text ? `${g.text} · ` : ""}보기 전용, ${seoul(got.now).slice(11, 16)} 기준`), el("label", {}, "찾기", find), count, list, press("새로 고침", () => show(screen)));
}

/** A screen of its own over the whole window, with the way back above it. Alone in the window, as the ledger is. */
function whole(frame) {
  const up = way("home", { class: "up always" }, "‹ 홈");
  view.replaceChildren(el("section", { class: "whole shown" }, up, frame));
  return frame;
}
/** The board, and the whole ledger behind its button, with what this account may see of it (#402). It asks through this function, so it knows neither the server nor the sign-in. */
async function board(mine) {
  self.staffBoard = async () => {
    const got = still(mine) ? await fetchFor(mine, "board") : null;
    if (!got) throw Object.assign(new Error("볼 수 있는 권한이 바뀌었습니다"), { gone: 1 });
    return got;
  };
  whole(el("iframe", { src: "board.html", title: "업무협조 현황판" }));
}
/** A screen made by Claude and registered by the owner (#402), without claude.ai. The frame has no origin: it gets the chosen columns and can reach nothing else. */
async function artifact(mine, g) {
  const data = () => (g.live ? fetchFor(mine, "table", { id: g.id }) : null), [got, first] = await Promise.all([fetchFor(mine, "page", { id: g.id }), data()]);
  if (!got || (g.live && !first)) return;
  const frame = el("iframe", { src: "page.html", title: g.name, sandbox: "allow-scripts" }), plain = d => d && { cols: d.cols, rows: d.rows, total: d.total, now: d.now }, mark = d => JSON.stringify([d?.cols, d?.rows]);
  let seen = mark(first), busy = false;
  const hear = event => { if (!still(mine)) return removeEventListener("message", hear); if (event.source !== frame.contentWindow || event.data?.page !== "ready") return; removeEventListener("message", hear); frame.contentWindow.postMessage({ html: got.html, data: plain(first) }, "*"); };
  addEventListener("message", hear);
  whole(frame);
  if (!g.live) return;
  const timer = setInterval(async () => {
    if (!still(mine)) return clearInterval(timer);
    if (document.hidden || busy) return;
    busy = true;
    try { const next = await data(); if (next && mark(next) !== seen) { seen = mark(next); frame.contentWindow.postMessage({ data: plain(next) }, "*"); } } catch { /* the regular check of the account tells when the connection is gone */ }
    busy = false;
  }, 60000);
}

/** The owner's ledger over the whole window, on every device with nothing to register (#394). Its address comes from the server, for the owner's account only, and is not kept here. */
async function ledger() {
  const box = el("section");
  view.replaceChildren(box);
  fill(box, `${links.ledger}?v=ledger`, { href: location.hash, name: "홈", go: () => go("home") });
}
async function status(mine) {
  const got = await fetchFor(mine, "status");
  if (!got) return;
  const depts = [...new Set(got.rows.map(r => r.dept).filter(Boolean))].sort(), pick = { words: input("", { type: "search" }), dept: el("select", {}, el("option", { value: "" }, "모든 부서"), depts.map(d => el("option", {}, d))), open: el("select", {}, el("option", { value: "open" }, "진행 중"), el("option", { value: "" }, "전체")) };
  const list = el("ul", { class: "list" }), count = el("p", { class: "soft", role: "status" });
  const draw = () => {
    const words = pick.words.value.trim().toLowerCase(), rows = got.rows.filter(r => (!pick.open.value || !r.done) && (!pick.dept.value || r.dept === pick.dept.value) && (!words || Object.values(r).join(" ").toLowerCase().includes(words)));
    count.textContent = `${rows.length}건${rows.length > 200 ? " 중 200건을 보여 줍니다. 찾기나 부서로 좁혀 주세요." : ""}`;
    list.replaceChildren(...rows.slice(0, 200).map(r => el("li", {}, el("details", {}, el("summary", {}, el("span", { class: "words" }, badge([r.status || "상태 없음", r.done ? "ok" : r.hot ? "bad" : "go"]), el("strong", {}, r.title), soft([r.hot && "긴급", r.dept, r.date, r.place].filter(Boolean).join(" · ")))), el("div", { class: "body" }, facts(r))))));
  };
  for (const p of Object.values(pick)) p.addEventListener("input", draw);
  draw();
  const scope = got.scope === "all" ? "전체 부서" : got.scope.length ? got.scope.join(", ") : "본인이 등록한 요청";
  const mineOnly = got.asks ?? got.mine;
  view.replaceChildren(head("업무현황", `볼 수 있는 범위: ${scope}`),
    ...(!got.set ? [el("p", { class: "notice" }, "업무 협조 시트가 아직 연결되지 않았습니다. 이 화면에서 등록한 요청만 나옵니다.")] : got.scope.length ? [el("section", { class: "panel" }, el("h3", {}, "업무 협조 요청"), el("div", { class: "filters" }, el("label", {}, "찾기", pick.words), el("label", {}, "부서", pick.dept), el("label", {}, "상태", pick.open)), count), list] : []),
    el("h3", {}, got.asks ? "직원 화면으로 들어온 요청" : "내가 등록한 요청"), mineOnly.length ? el("ul", { class: "list" }, [...mineOnly].reverse().slice(0, 200).map(askLine)) : el("p", { class: "panel soft" }, "아직 없습니다."),
    press("새로 고침", () => show("status")));
}
async function request(mine) {
  const got = await fetchFor(mine, "asked");
  if (!got) return;
  let id = key();
  const f = { title: input("", { maxlength: "100" }), place: input("", { maxlength: "100" }), detail: el("textarea", { rows: "4", maxlength: "1000" }), due: input("", { type: "date" }), urgent: el("input", { type: "checkbox" }) };
  const said = el("p", { class: "soft", role: "status" }), go = el("button", { type: "submit", class: "main" }, "요청 등록"), list = el("ul", { class: "list" });
  const draw = all => list.replaceChildren(...(all.length ? [...all].reverse().map(askLine) : [el("li", { class: "panel soft" }, "아직 등록한 요청이 없습니다.")]));
  const form = el("form", { class: "panel staff-form", novalidate: "" }, el("label", {}, "제목", f.title), el("label", {}, "위치", f.place), el("label", {}, "상세 내용", f.detail), el("label", {}, "희망일", f.due), el("label", { class: "check" }, f.urgent, "긴급"),
    soft("환자 이름, 등록번호 같은 개인정보는 적지 마세요."), said, el("div", { class: "bar" }, go));
  form.addEventListener("submit", event => {
    event.preventDefault();
    saving(go, said, async () => {
      const done = await fetchFor(mine, "ask", { ask: { id, title: f.title.value, place: f.place.value, detail: f.detail.value, due: f.due.value, urgent: f.urgent.checked } });
      if (!done) return;
      id = key(); // the same one until it is surely kept, so that pressing again makes no second request
      form.reset(); draw(done.mine); said.textContent = "등록했습니다.";
    });
  });
  draw(got.mine);
  view.replaceChildren(head("업무 요청"), form, el("h3", {}, "내가 등록한 요청"), list);
}

async function plan(mine) {
  let stamp = "", ahead = 0, calendar = null, busy = false;
  const data = { events: new Map(), odd: [], me: null, team: [], now: () => seoul(Date.now() + ahead),
    async save(op) {
      const done = await fetchFor(mine, "planSave", { op });
      if (!done) return { ok: false, why: "로그인이나 권한이 바뀌어 저장하지 않았습니다." };
      use(done.all);
      return done;
    },
    can: e => data.me.role === "admin" || data.mine.includes(e.id),
    /** Which accounts a schedule belongs to. Names say nothing about it, so an administrator chooses. */
    tie(e, again) {
      const now = data.ties?.[e.id];
      if (!now) return null;
      const missing = !now.by || (e.who && !now.who), said = el("p", { class: "soft", role: "status" });
      const pick = value => { const box = el("select", {}, el("option", { value: "" }, "확인 안 됨 (관리자만 수정)"), data.people.map(p => el("option", { value: p.id }, p.name))); if (value && !data.people.some(p => p.id === value)) box.append(el("option", { value }, "지금 쓸 수 없는 계정")); box.value = value; return box; };
      const by = pick(now.by), who = pick(now.who), go = press("계정 연결 저장", () => saving(go, said, async () => {
        const sent = { event: e.id, base: e.rev };
        if (by.value !== now.by) sent.by = by.value;
        if (e.who && who.value !== now.who) sent.who = who.value;
        if (!("by" in sent || "who" in sent)) { said.textContent = "바뀐 내용이 없습니다."; return; }
        const done = await fetchFor(mine, "planTie", sent);
        if (!done) return;
        use(done.all); calendar.refresh(); again(done.ok ? "계정을 연결했습니다." : done.why);
      }));
      return el("details", { class: "tie" }, el("summary", {}, missing ? "계정 확인 필요" : "연결된 계정"), el("div", { class: "body staff-form" },
        soft("이름은 표시용입니다. 여기서 고른 계정만 이 일정을 고칠 수 있습니다. 본인에게 확인한 뒤 고르세요."),
        el("label", {}, `등록한 계정 (적힌 이름: ${e.by})`, by), e.who ? el("label", {}, `담당 계정 (적힌 이름: ${e.who})`, who) : null, said, el("div", { class: "bar" }, go)));
    } };
  const use = all => { ahead = all.now - Date.now(); if (all.same) return false; stamp = all.stamp; Object.assign(data, replay(all.ops), { me: all.me, team: all.team, people: all.people, mine: all.mine, ties: all.ties }); return true; };
  const all = await fetchFor(mine, "planRead", { stamp });
  if (!all) return;
  use(all);
  calendar = planner({ store: data });
  view.replaceChildren(head("공동 일정", "승인된 팀원이 함께 씁니다. 열려 있는 동안 30초마다 확인합니다."), calendar);
  const timer = setInterval(async () => {
    if (!still(mine)) return clearInterval(timer);
    if (document.hidden || busy) return;
    busy = true;
    try { const next = await fetchFor(mine, "planRead", { stamp }); if (next && use(next)) calendar.refresh("새 내용을 받았습니다."); } catch { /* the regular check of the account tells when the connection is gone */ }
    busy = false;
  }, 30000);
}

async function diary(mine) {
  const said = el("p", { class: "soft", role: "status" }), body = el("div", { class: "split" });
  const open = press("내 일지 열기", () => saving(open, said, async () => {
    const accounts = await library(), hello = clientId || (await ask("hello")).clientId;
    clientId = hello;
    const token = await new Promise((done, fail) => accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE, login_hint: me.email, prompt: "",
      callback: r => (r.access_token && accounts.oauth2.hasGrantedAllScopes(r, SCOPE) ? done(r.access_token) : fail(new Error("Google Drive 사용을 허용하지 않아 일지를 열지 못했습니다."))), error_callback: () => fail(new Error("Google 창이 닫혔습니다. 다시 눌러 주세요.")) }).requestAccessToken());
    if (!still(mine)) return;
    const drive = journal({ email: me.email, token }), entries = await drive.read();
    if (!still(mine)) return;
    said.textContent = "";
    write(drive, entries);
  }), { class: "main" });
  function write(drive, first) {
    const day = input(seoul(Date.now()).slice(0, 10), { type: "date" }), text = el("textarea", { rows: "6", maxlength: "4000" }), go = el("button", { type: "submit", class: "main" }, "저장"), list = el("ul", { class: "list" }), note = el("p", { class: "soft", role: "status" });
    let id = key();
    const draw = entries => list.replaceChildren(...entries.filter(e => !e.gone).sort((a, b) => b.day.localeCompare(a.day) || b.at.localeCompare(a.at)).map(e => {
      let sure = false;
      const told = el("p", { class: "soft", role: "status" }), drop = press("지우기", () => {
        if (!sure) { sure = true; drop.textContent = "정말 지우기"; return; }
        saving(drop, told, async () => { const after = await drive.write({ id: e.id, day: e.day, at: new Date().toISOString(), text: "", gone: true }); if (still(mine)) draw(after); });
      }, { class: "danger" });
      return el("li", {}, el("details", {}, el("summary", {}, el("span", { class: "words" }, el("strong", {}, e.day), soft(e.text.slice(0, 60)))), el("div", { class: "body" }, el("p", { class: "plan-text" }, e.text),
        el("div", { class: "bar" }, press("고치기", () => { id = e.id; day.value = e.day; text.value = e.text; text.focus(); }), drop), told)));
    }));
    const form = el("form", { class: "panel staff-form", novalidate: "" }, el("label", {}, "날짜", day), el("label", {}, "내용", text), note, el("div", { class: "bar" }, go));
    form.addEventListener("submit", event => {
      event.preventDefault();
      saving(go, note, async () => {
        if (!text.value.trim() || !day.value) throw new Error("날짜와 내용을 넣어 주세요.");
        const after = await drive.write({ id, day: day.value, at: new Date().toISOString(), text: text.value.trim() });
        if (!still(mine)) return;
        id = key(); text.value = ""; draw(after); note.textContent = "저장했습니다.";
      });
    });
    draw(first);
    body.replaceChildren(form, list);
    open.hidden = true;
  }
  view.replaceChildren(head("내 일지", "본인의 Google Drive에만 저장됩니다. 관리자를 포함해 다른 사람은 이 앱에서 볼 수 없습니다."), open, said, body);
}

// ---- Administration ----
async function admin(mine) {
  const got = await fetchFor(mine, "members"), set = got && me.owner ? await fetchFor(mine, "settings") : null, menu = set && await fetchFor(mine, "mods");
  if (!got || (me.owner && !menu)) return;
  const said = el("p", { class: "soft", role: "status" }), list = el("ul", { class: "list" }), form = el("div"), address = `${location.origin}${location.pathname}#${gate}`;
  const draw = all => { got.list = all; list.replaceChildren(...all.map(m => el("li", {}, el("div", { class: "panel" }, el("span", { class: "words" }, badge(m.wait ? ["본인 확인 필요", "ask"] : !m.on ? ["정지", "bad"] : m.joined ? ["사용 중", "ok"] : ["승인됨, 첫 로그인 전", "go"]), el("strong", {}, m.name),
    soft([m.email, m.dept, m.owner ? "소유자" : m.role === "admin" ? "관리자" : m.can.map(c => got.cans[c]).join("·") || "권한 없음"].filter(Boolean).join(" · "))),
    el("div", { class: "bar" }, press("고치기", () => edit(m), { "aria-label": `${m.name} 고치기` }), m.wait && !m.owner ? press("본인 확인", async event => {
      const b = event.currentTarget; // the administrator has asked the person: did you just sign in?
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "직원에게 확인했음"; said.className = "notice"; said.textContent = `${m.name}님에게 방금 로그인했는지 직접 물어본 뒤 한 번 더 누르세요.`; return; }
      saving(b, said, async () => { const done = await fetchFor(mine, "member", { id: m.id, confirm: true }); if (done) { draw(done.list); said.textContent = "확인했습니다. 직원이 다시 로그인하면 바로 쓸 수 있습니다."; } });
    }) : null))))); };
  function edit(m = null) {
    const f = { email: input(m?.email, { type: "email", inputmode: "email", maxlength: "120" }), name: input(m?.name, { maxlength: "40" }), dept: input(m?.dept, { maxlength: "40" }),
      role: el("select", {}, el("option", { value: "member" }, "직원"), el("option", { value: "admin" }, "관리자")), on: el("select", {}, el("option", { value: "1" }, "승인"), el("option", { value: "" }, "정지 (모든 기기에서 바로 로그아웃)")),
      all: el("select", {}, el("option", { value: "" }, "적은 부서만"), el("option", { value: "all" }, "모든 부서")), depts: input(Array.isArray(m?.scope) ? m.scope.join(", ") : "", { placeholder: "비우면 본인이 등록한 요청만" }) };
    f.role.value = m?.role ?? "member"; f.on.value = !m || m.on ? "1" : ""; f.all.value = !m || m.scope === "all" ? "all" : ""; // a new colleague sees the shared ledger of all departments, without names and details (#398)
    if (m?.owner) for (const k of ["email", "role", "on"]) f[k].disabled = true;
    if (!me.owner) f.role.disabled = true;
    const cans = Object.entries(got.cans).map(([id, name]) => { const box = el("input", { type: "checkbox", value: id }); box.checked = m ? m.can.includes(id) : true; return { id, box, row: el("label", { class: "check" }, box, name) }; });
    const note = el("p", { class: "soft", role: "status" }), go = el("button", { type: "submit", class: "main" }, "저장");
    const panel = el("form", { class: "panel staff-form", novalidate: "" }, el("h3", { tabindex: "-1" }, m ? `${m.name} 고치기` : "직원 등록"), el("label", {}, "Google 계정 (메일 주소)", f.email), el("label", {}, "이름", f.name), soft("화면에 보이는 이름입니다. 일정의 권한은 이름이 아니라 계정으로 정합니다."), el("label", {}, "부서", f.dept),
      el("div", { class: "pair" }, el("label", {}, "역할", f.role), el("label", {}, "상태", f.on)), el("fieldset", {}, el("legend", {}, "쓸 수 있는 기능 (관리자는 전부)"), cans.map(c => c.row)),
      el("div", { class: "pair" }, el("label", {}, "업무현황 범위", f.all), el("label", {}, "볼 수 있는 부서 (쉼표로 구분)", f.depts)), note, el("div", { class: "bar" }, go, press("취소", () => form.replaceChildren())));
    panel.addEventListener("submit", event => {
      event.preventDefault();
      saving(go, note, async () => {
        const done = await fetchFor(mine, "member", { id: m?.id, member: { email: f.email.value, name: f.name.value, dept: f.dept.value, role: f.role.value, on: f.on.value === "1", can: cans.filter(c => c.box.checked).map(c => c.id), scope: f.all.value || f.depts.value.split(",").map(d => d.trim()).filter(Boolean) } });
        if (done) { form.replaceChildren(); draw(done.list); said.className = "soft"; said.textContent = "저장했습니다. 다음 요청부터 바로 적용됩니다."; }
      });
    });
    form.replaceChildren(panel);
    panel.querySelector("h3").focus();
  }
  draw(got.list);
  const copy = press("시작 주소 복사", async () => { try { await navigator.clipboard.writeText(address); said.textContent = "복사했습니다."; } catch { said.textContent = "복사하지 못했습니다. 주소를 길게 눌러 복사해 주세요."; } });
  view.replaceChildren(head("관리"), el("section", { class: "panel", "aria-label": "시작 주소" }, el("h3", {}, "모든 직원과 기기에서 쓰는 시작 주소"), soft("새 기기에서 이 QR을 찍거나 주소를 열고 Google로 로그인하면 끝납니다. 승인된 계정이 아니면 자료가 나오지 않습니다."), picture(address, "직원 시작 주소 QR"), el("p", { class: "soft start" }, address), copy),
    el("h3", {}, "계정"), press("직원 등록", () => edit(), { class: "main" }), said, form, list, ...(set ? [menus(mine, menu.list), connections(mine, set)] : []));
}
/** The shared menu, set by the owner for every approved account (#398). */
function menus(mine, all) {
  const said = el("p", { class: "soft", role: "status" }), list = el("ul", { class: "list" }), form = el("div");
  const sent = async (more, text) => { const done = await fetchFor(mine, "mod", more); if (!done) return; form.replaceChildren(); draw(done.list); said.className = "soft"; said.textContent = text; };
  const draw = now => { all = now; list.replaceChildren(...all.map(g => el("li", {}, el("div", { class: "panel" }, el("span", { class: "words" }, badge(g.on ? ["보임", "ok"] : ["숨김", "ask"]), el("strong", {}, g.name), soft([g.kind === "link" ? "바로가기" : `${g.kind === "page" ? "아티팩트" : "표"}${g.cols ? `: ${g.cols.join("·")}` : ""}`, g.who === "all" ? "모든 직원" : g.who === "own" ? "소유자만" : g.who.join("·")].join(" · "))),
    el("div", { class: "bar" }, press("고치기", () => edit(g), { "aria-label": `${g.name} 메뉴 고치기` })))))); };
  function edit(g = null) {
    const plain = { autocapitalize: "off", spellcheck: "false" }, split = i => i.value.split(",").map(d => d.trim()).filter(Boolean);
    const f = { name: input(g?.name, { maxlength: "40" }), text: input(g?.text, { maxlength: "100" }), kind: el("select", {}, el("option", { value: "table" }, "시트의 열을 이 앱에서 보기"), el("option", { value: "page" }, "Claude 아티팩트 (HTML 파일)"), el("option", { value: "link" }, "바로가기")),
      url: input(g?.url, { ...plain, inputmode: "url", placeholder: g?.sheet ? "연결됨. 바꿀 때만 새 주소" : "https://" }), tab: input(g?.tab, { placeholder: "비우면 첫 번째 탭" }), cols: input(g?.cols?.join(", ")),
      all: el("select", {}, el("option", { value: "all" }, "모든 직원"), el("option", { value: "" }, "적은 부서만"), el("option", { value: "own" }, "나만 (소유자)")), html: el("input", { type: "file", accept: ".html,text/html" }), who: input(Array.isArray(g?.who) ? g.who.join(", ") : ""), on: el("input", { type: "checkbox" }) };
    f.kind.value = g?.kind ?? "table"; f.all.value = !g ? "all" : Array.isArray(g.who) ? "" : g.who; f.on.checked = g?.on ?? true;
    const sheet = el("div", { class: "staff-form" }, el("label", {}, "탭 이름", f.tab), el("label", {}, "보여 줄 열 (쉼표로 구분, 첫 열이 제목)", f.cols), soft("적은 열만 직원에게 갑니다. 시트를 공유할 필요가 없고, 나중에 더한 열도 나오지 않습니다. 환자 정보나 개인정보가 있는 열은 적지 마세요."));
    const link = soft("여는 사람의 Google 권한이 그대로 적용됩니다. 공유하지 않은 문서는 메뉴에 나와도 열리지 않습니다."), depts = el("label", {}, "볼 수 있는 부서 (쉼표로 구분)", f.who);
    const page = el("div", { class: "staff-form" }, el("label", {}, g?.kind === "page" ? "새 HTML 파일 (화면을 바꿀 때만)" : "HTML 파일", f.html), soft("claude.ai의 대화창 없이 이 앱에서 전체 화면으로 나옵니다. 업무 자료가 적혀 있지 않은 파일만 넣으세요. 자료는 아래 시트에서 고른 열만 열 때마다 읽습니다. 자료가 필요 없으면 주소를 비우고, 연결을 끊으려면 - 를 적습니다."));
    const fit = () => { const kind = f.kind.value; sheet.hidden = kind === "link"; link.hidden = kind !== "link"; page.hidden = kind !== "page"; depts.hidden = f.all.value !== ""; };
    f.kind.addEventListener("change", fit); f.all.addEventListener("change", fit); fit();
    const note = el("p", { class: "soft", role: "status" }), save = el("button", { type: "submit", class: "main" }, "메뉴 저장");
    const drop = g && press("메뉴에서 빼기", () => { if (drop.dataset.sure !== "1") { drop.dataset.sure = "1"; drop.textContent = "정말 빼기 (원본은 그대로)"; return; } saving(drop, note, () => sent({ id: g.id, drop: true }, "뺐습니다. 모든 직원의 화면에서 사라집니다.")); }, { class: "danger" });
    const panel = el("form", { class: "panel staff-form", novalidate: "" }, el("h3", { tabindex: "-1" }, g ? `${g.name} 고치기` : "공용 메뉴 추가"), el("label", {}, "메뉴 이름", f.name), el("label", {}, "짧은 설명", f.text), el("label", {}, "종류", f.kind), page, el("label", {}, "주소", f.url), sheet, link,
      el("label", {}, "볼 수 있는 사람", f.all), depts, el("label", { class: "check" }, f.on, "직원에게 보이기"), note, el("div", { class: "bar" }, save, press("취소", () => form.replaceChildren()), drop));
    panel.addEventListener("submit", event => {
      event.preventDefault();
      saving(save, note, async () => sent({ id: g?.id, mod: { ...(f.kind.value === "page" && f.html.files[0] ? { html: await f.html.files[0].text() } : {}), name: f.name.value, text: f.text.value, kind: f.kind.value, url: f.url.value, tab: f.tab.value, cols: split(f.cols), who: f.all.value || split(f.who), on: f.on.checked } }, "저장했습니다. 직원이 따로 할 일 없이 1분 안에 나옵니다."));
    });
    form.replaceChildren(panel);
    panel.querySelector("h3").focus();
  }
  draw(all);
  return el("section", { class: "shared-menu", "aria-label": "공용 메뉴" }, el("h3", {}, "공용 메뉴"), soft("한 번 넣으면 승인된 직원의 모든 기기에 나옵니다."), press("공용 메뉴 추가", () => edit(), { class: "main" }), said, form, list);
}
function connections(mine, set) {
  const plain = { inputmode: "url", autocapitalize: "off", spellcheck: "false" }, box = el("section", { class: "panel", "aria-label": "공통 연동" });
  const names = { ledger: "업무 대장 웹 앱", dashboard: "Claude 대시보드", sheet: "원본 업무 시트", plan: "공동 일정 웹 앱", days: "개인 업무자료 웹 앱" };
  function draw(message = "") {
    const f = { requests: input("", { ...plain, placeholder: set.requests ? "연결됨. 바꿀 때만 새 주소, 끊으려면 -" : "Google 시트 주소" }), plan: input("", { ...plain, placeholder: set.plan ? "연결됨. 바꿀 때만 새 주소, 끊으려면 -" : "Google 시트 주소" }), forward: el("input", { type: "checkbox" }) };
    f.forward.checked = set.forward;
    const more = Object.entries(names).map(([id, name]) => { const i = input(set.links[id], plain); return { id, i, row: el("label", {}, name, i) }; });
    const said = el("p", { class: "soft", role: "status" }, message), go = el("button", { type: "submit", class: "main" }, "연동 저장");
    const form = el("form", { class: "staff-form", novalidate: "" }, el("label", {}, "업무 협조 시트", f.requests), el("label", {}, "공동 일정 시트", f.plan), el("label", { class: "check" }, f.forward, "직원 요청을 원본 업무 협조 시트에도 등록 (기존 대장과 알림에 나옴)"),
      el("details", { class: "history" }, el("summary", {}, "내 비공개 바로가기 (소유자에게만 나옴)"), el("div", { class: "body" }, more.map(m => m.row))), said, el("div", { class: "bar" }, go));
    form.addEventListener("submit", event => {
      event.preventDefault();
      saving(go, said, async () => {
        const done = await fetchFor(mine, "connect", { requests: f.requests.value, plan: f.plan.value, forward: f.forward.checked, links: Object.fromEntries(more.map(m => [m.id, m.i.value.trim()])) });
        if (!done) return;
        set = done; links = done.links;
        draw("저장했습니다. 모든 기기에 다음 요청부터 적용됩니다.");
      });
    });
    box.replaceChildren(el("h3", {}, "공통 연동"), soft("여기서 한 번 설정하면 모든 기기에 적용됩니다. 시트를 직원에게 공유하지 않습니다."), form);
  }
  draw();
  return box;
}

// ---- As an app of its own ----
const APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let offer = null;
addEventListener("beforeinstallprompt", event => { event.preventDefault(); offer = event; document.querySelector(".install")?.replaceWith(installer()); });
addEventListener("appinstalled", () => { offer = null; document.querySelector(".install")?.replaceWith(installer()); });
/** No file of it is kept on the device, so an installed app is never older than the address. */
function installer() {
  const box = el("div", { class: "install", ...(offer ? {} : { hidden: "" }) });
  if (offer) box.append(press("이 기기에 앱으로 설치", () => { const now = offer; offer = null; now.prompt(); box.hidden = true; }));
  return box;
}

// ---- Start ----
/** On an address shared with other apps, or before one is approved: no sign-in, no question to the server, and nothing left in the storage. */
function shut() {
  const kept = location.hash.slice(1);
  forget(); store(localStorage, GATE, null);
  view.replaceChildren(el("section", { class: "panel signin" }, el("h2", {}, HOME ? "직원 화면의 주소가 바뀌었습니다" : "이 주소에서는 로그인하지 않습니다"),
    el("p", {}, HOME ? "이 주소에서는 로그인할 수 없습니다. 아래의 직원 전용 주소에서 로그인해 주세요." : "로그인 정보를 다른 앱과 나누어 보관하려고 직원 화면은 전용 주소에서만 엽니다. 관리자가 보낸 시작 주소나 QR로 열어 주세요."),
    HOME ? el("a", { class: "button", href: `${HOME}/staff/${SHAPE.test(kept) ? `#${kept}` : ""}` }, "직원 전용 주소 열기") : null));
}
async function start() {
  if (!here(location.origin)) return shut();
  const given = location.hash.slice(1), kept = store(localStorage, GATE);
  gate = SHAPE.test(given) ? given : SHAPE.test(kept ?? "") ? kept : null;
  if (!gate) return view.replaceChildren(el("section", { class: "panel signin" }, el("h2", {}, "시작 주소로 열어 주세요"), el("p", {}, "관리자가 보낸 시작 주소나 QR로 한 번 열면 이 기기에서 계속 쓸 수 있습니다. 주소를 붙여 넣거나 설치할 것은 없습니다.")));
  // A link to somebody else's server must not quietly take the place of the known one.
  if (kept && SHAPE.test(kept) && kept !== gate) return view.replaceChildren(el("section", { class: "panel signin" }, el("h2", {}, "시작 주소가 바뀌었습니다"), el("p", { class: "notice" }, "이 기기에서 쓰던 주소와 다릅니다. 관리자가 주소를 바꿨다고 직접 알린 경우에만 새 주소를 쓰세요."),
    el("div", { class: "bar" }, press("쓰던 주소로 열기", () => { history.replaceState(null, "", `#${kept}`); start(); }, { class: "main" }), press("새 주소 쓰기", () => { forget(); store(localStorage, GATE, gate); start(); }))));
  store(localStorage, GATE, gate);
  // Only on the approved address. An iPhone gives a home screen app a storage of its own: without a manifest its shortcut keeps the whole start address.
  if (!APPLE && !document.querySelector("link[rel=manifest]")) document.head.append(el("link", { rel: "manifest", href: "app.webmanifest" }));
  if (location.hash !== `#${gate}`) history.replaceState(null, "", `#${gate}`); // a shortcut made now holds the whole address
  session = store(sessionStorage, SESSION) ?? store(localStorage, SESSION);
  if (!session) return signIn();
  const mine = ++turn;
  view.replaceChildren(el("p", { class: "soft", role: "status" }, "계정을 확인하는 중입니다."));
  try { const answer = await ask("me"); if (still(mine)) enter(answer); } catch (error) {
    if (!still(mine)) return;
    if (ENDS.has(error.code)) return leave(error.message);
    view.replaceChildren(el("section", { class: "panel signin" }, el("p", { class: "notice", role: "alert" }, error.message), press("다시 시도", start, { class: "main" })));
  }
}
addEventListener("hashchange", () => { wipe(); start(); });
// Shown inside another site, a press could be meant for something else there.
if (self === top) start(); else view.replaceChildren(el("a", { class: "button", href: location.href, target: "_blank", rel: "noopener noreferrer" }, "새 창에서 열기"));
