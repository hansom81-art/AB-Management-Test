import { ago, brief, build, kindOf } from "./model.js";
import { Feed, SHARED, SPENT, UNREACHED } from "./feed.js";
import { ofDevice, readOnce, Share } from "./share.js";
import { demo } from "./demo.js";
import { deliveries, entries, message, routeOf } from "./help.js";
import { clock, el, heading, link, tile } from "./dom.js";
import { chart } from "./map.js";
import { MAP } from "./map-data.js";
import { MapView } from "./map-view.js";
import { HomeMap } from "./home-map.js";
import { Vault } from "./vault.js";
import { Installs } from "./installs.js";
import { address, device, Guide, onPhone } from "./guide.js";
import { guideText } from "./guide-data.js";

// The four cards of the approved first screen (#134). "trouble" and "past" are quiet lines below them.
const TABS = [["active", "진행 중", "run"], ["done", "완료", "done"], ["decide", "조치 필요", "act"], ["verify", "검증 중", "check"]];
const TITLE = {
  active: "진행 중인 프로젝트", done: "완료된 프로젝트", decide: "조치가 필요한 프로젝트",
  verify: "검증 중인 프로젝트", trouble: "해결 중인 프로젝트", past: "정리된 기록",
};
const EMPTY = {
  active: "지금 진행 중인 작업이 없습니다.", decide: "사용자가 할 일이 없습니다.",
  trouble: "장애가 있는 작업이 없습니다.", verify: "검증 중인 작업이 없습니다.", done: "완료된 작업이 없습니다.",
  past: "정리된 기록이 없습니다.",
};
const PULL = { open: "병합 전", merged: "병합됨", closed: "병합 없이 닫힘", unknown: "상태 확인 불가" };
const STAGE = { done: "확인됨", todo: "아직 기록 없음", none: "해당 없거나 기록 없음" };
const WHY = {
  offline: ["인터넷 연결 없음", "기기가 오프라인 상태입니다."],
  network: ["네트워크 오류", "GitHub 서버까지 연결되지 않았습니다."],
  timeout: ["응답 시간 초과", "20초 안에 GitHub의 응답이 오지 않았습니다."],
  cors: ["브라우저가 응답을 차단함 (CORS)", "GitHub 서버에는 연결되지만 화면이 응답을 읽지 못했습니다."],
  limit: ["조회 한도 도달", "이 인터넷 주소에 GitHub가 허용한 1시간 조회 횟수를 다 썼습니다. 정해진 시각까지 쉽니다."],
  saving: ["조회 횟수를 다 씀", "한도를 넘기지 않으려고 횟수가 다시 찰 때까지 조회하지 않습니다."],
  slow: ["잠시 조회 제한", "짧은 시간에 요청이 몰려 GitHub가 쉬라고 했습니다. 1시간 한도와는 다릅니다."],
  denied: ["접근 거부", "조회 횟수와 관계없이 GitHub가 접근을 거부했습니다."],
  data: ["응답 내용 오류", "GitHub의 응답을 해석하지 못했습니다."],
  http: ["GitHub 오류 응답", "GitHub가 요청을 처리하지 못했습니다."],
};
const OLD = 5 * 60e3;
const FRESH = 15e3; // read this recently counts as checked just before an action
const TWICE = 5e3; // a second press or a second window this soon gets the same answer
const PRESS = 60e3; // the same while the shared state file works: it was looked at just now
const PAGE = 10; // cards shown before "더 보기"
const VERSION = document.querySelector('meta[name="version"]').content;

const $ = id => document.getElementById(id);
const isDemo = new URLSearchParams(location.search).has("demo");
const feed = new Feed({ fetch: isDemo ? demoFetch : (...args) => fetch(...args),
  online: () => navigator.onLine, shared: isDemo ? null : SHARED });
const share = isDemo ? new Share() : ofDevice();
const saved = history.state || {}; // survives the reload after an update
let tab = saved.tab in EMPTY ? saved.tab : null, shown = PAGE, timer = null, busy = null, nextAt = null;
const opened = new Set(saved.opened), marked = new Set(saved.marked);
const sent = new Map(saved.sent); // request ID → when its form was opened here. It proves no delivery.
const drafts = new Map(); // messages the user is editing, by issue number
const update = { at: null, text: "확인 전", okAt: null };
const keep = extra => history.replaceState({ ...history.state, tab, opened: [...opened],
  marked: [...marked], sent: [...sent], ...extra }, "");

async function demoFetch(url) {
  const data = demo(Date.now()), pull = /\/pulls\/(\d+)$/.exec(url);
  if (url.includes("/actions/runs")) return new Response(JSON.stringify({ workflow_runs: data.runs }));
  if (pull) return new Response(JSON.stringify(data.pulls.find(p => p.number === +pull[1])));
  return new Response(JSON.stringify(url.includes("/comments") ? data.comments : data.issues));
}

const row = (name, ...value) => el("div", {}, el("dt", {}, name), el("dd", {}, ...value));

/** Links only: this page has no right to start or approve anything. */
function actions(c) {
  const links = {
    issue: [c.url, "이슈 열기"],
    question: c.question && [c.question.url, "GPT 질문"],
    pull: c.pull && [c.pull.url, `PR #${c.pull.number}`],
    evidence: c.evidence && [c.evidence.url, c.evidence.tested ? "검증 결과" : "결과 댓글"],
    child: c.child && [c.child.url, `후속 #${c.child.number}`],
  };
  const first = c.task ? null : links[c.next.to] ? c.next.to : "issue"; // their one filled button is above
  const strong = { question: "질문과 답변 보기", evidence: `${links.evidence?.[1]} 보기`,
    pull: c.pull?.state === "open" ? `PR #${c.pull.number} 검토하기` : `PR #${c.pull?.number} 보기`,
    child: `후속 #${c.child?.number} 열기`,
    issue: "이슈 열기" };
  const make = (name, className) => {
    const a = link(links[name][0], className ? strong[name] : links[name][1]);
    a.className = className;
    if (name === "pull") guarded(a, c);
    return a;
  };
  return el("p", { className: "actions" }, first ? make(first, "main") : null,
    ...Object.keys(links).filter(n => n !== first && links[n]).map(n => make(n, "")));
}

const cards = () => build(feed.issues, feed.comments.values(), Date.now(),
  { checks: feed.checks, stale: Boolean(problemText(Date.now())) });

/** Reads the original state again right before the user acts on a request. False: nothing left to act on. */
async function verified(c, opened = false) {
  if (!c.ask) return true;
  if (busy) await busy;
  // Only looking at a card asks the API no more often than an open app does.
  if (opened && feed.works()) await load({ auto: true });
  else
  // While a limit is in force nothing may be asked; the card is then already shown as unverified.
  if (!(feed.error?.until > Date.now()) && (feed.error || Date.now() - feed.readAt > FRESH)) {
    await load({ check: c.pull?.number, gap: FRESH });
  }
  const now = cards().cards.find(x => x.number === c.number);
  if (now?.ask?.key === c.ask.key) return true;
  render();
  const words = problemText(Date.now()) ? "최신 상태를 확인하지 못했습니다. 아직 조치하지 마세요. 연결되면 다시 확인합니다."
    : `#${c.number}의 상태가 바뀌었습니다. 이전 요청은 더 유효하지 않습니다.`;
  if (guide.card?.number === c.number) guide.stop(words); // the notice below is behind the open guide
  say(words);
  return false;
}

async function copy(c) {
  if (!await verified(c)) return;
  const box = $(`words-${c.number}`);
  try {
    await navigator.clipboard.writeText(box.value);
    say(`#${c.number} 메시지를 복사했습니다. GPT나 Claude에 붙여넣으세요.`);
  } catch {
    box.focus(); // while it has the focus, the cards are not redrawn and the selection stays
    box.select();
    say("자동으로 복사하지 못했습니다. 선택된 글을 길게 눌러 복사하세요. PC에서는 Ctrl+C를 누르세요.");
  }
}

let quiet = null, acted = false; // acted: a page was opened where the user can settle a request
function say(words) {
  $("said").textContent = words;
  clearTimeout(quiet);
  quiet = setTimeout(() => { $("said").textContent = ""; }, 6000);
}

/** Opens a link only after the original state was read again. The browser allows a new page only right after the press. */
function guarded(a, c, after = () => {}) {
  a.addEventListener("click", async event => {
    if (!c.ask || (!feed.error && Date.now() - feed.readAt <= FRESH)) { acted = true; return after(); } // just checked: a normal link
    event.preventDefault();
    if (!await verified(c)) return;
    const page = window.open(a.href, "_blank");
    if (page) { page.opener = null; acted = true; after(); } else say("최신 상태 확인 완료. 한 번 더 누르면 열립니다.");
  });
  return a;
}

const AT = { Claude: "GitHub", GPT: "ChatGPT" }, SEND = { Claude: "등록", GPT: "전송" };
const HANDY = 90e3; // the shared state file is read every minute: a press then opens at once, without a wait that the browser would punish
const DOUBLE = 1500; // a second press this soon is the same press
const pressed = new Map(); // request ID → what happened to the last press: "copied", "shut" (no page opened) or "refused" (nothing copied)
let pressedAt = 0, sending = false;

/** Copies within the press itself. The newer way ends after the press, and by then the page that opens has taken the focus from it. */
function copyNow(words) {
  const back = document.activeElement, box = el("textarea", { value: words, readOnly: true, className: "aside", tabIndex: -1 });
  let taken = false, ok = false;
  const put = event => { event.clipboardData.setData("text/plain", words); event.preventDefault(); taken = true; };
  (document.querySelector("dialog[open]") ?? document.body).append(box);
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, words.length);
  document.addEventListener("copy", put, true);
  try { ok = document.execCommand("copy"); } catch { /* not offered here */ }
  document.removeEventListener("copy", put, true);
  box.remove();
  back?.focus?.({ preventScroll: true });
  return ok && taken;
}

/** The same request as the newest state on this screen has it, or null when it is no longer to be sent. */
function due(number, ai, id) {
  const c = cards().cards.find(x => x.number === number), way = c && !["done", "past"].includes(c.status.tab)
    && deliveries(c, marked.has(c.ask?.key), feed.readAt).find(w => w.ai === ai);
  return way && way.id === id && !way.live && !way.settled ? { ...way, pull: c.pull?.number } : null;
}

/** One press: the request is copied and the place opens where the user sends it. Nothing is sent from here (#366). */
function sender(c, { ai, id, url }, main, spot) {
  const a = link(url, `${sent.has(id) || pressed.get(id) === "shut" ? "다시 " : ""}복사하고 ${ai} 열기`);
  Object.assign(a, { id: `${spot}send-${ai}-${c.number}`, className: main ? "main send" : "send" });
  a.addEventListener("click", event => {
    const now = Date.now();
    if (sending || now - pressedAt < DOUBLE) return event.preventDefault();
    pressedAt = now;
    const way = !feed.error && now - feed.readAt <= (feed.works() ? HANDY : FRESH) ? due(c.number, ai, id) : null;
    if (way && copyNow(way.text)) { // the link itself opens the page, so no pop-up blocker is asked
      a.href = way.url;
      return went(id, "copied");
    }
    event.preventDefault();
    sending = true;
    slower(c, ai, id, way, spot).finally(() => { sending = false; });
  });
  return a;
}

function went(id, how) {
  pressed.set(id, how);
  if (how === "copied") { acted = true; sent.set(id, Date.now()); keep(); }
  setTimeout(render);
}

/** The state was too old, or the first way to copy was refused. */
async function slower(c, ai, id, way, spot) {
  if (!way) {
    if (busy) await busy;
    if (!(feed.error?.until > Date.now())) await load({ check: c.pull?.number, gap: FRESH });
    way = problemText(Date.now()) ? null : due(c.number, ai, id);
    if (!way) {
      render();
      return say(problemText(Date.now()) ? "최신 상태를 확인하지 못해 복사하지 않았습니다. 연결되면 다시 누르세요."
        : `#${c.number}의 상태가 바뀌었습니다. 이전 요청은 복사하지 않았습니다.`);
    }
  }
  const ok = copyNow(way.text) || await Promise.resolve().then(() => navigator.clipboard.writeText(way.text)).then(() => true, () => false);
  if (!ok) {
    pressed.set(id, "refused");
    render();
    const box = $(`${spot}raw-${ai}-${c.number}`);
    box?.focus();
    box?.select();
    return;
  }
  const page = window.open(way.url, "_blank");
  if (page) page.opener = null;
  went(id, page ? "copied" : "shut");
}

/** What is proven about each request, and what to do when a press did not work. */
function proofs(c, ways, now, spot) {
  const notes = [], note = (kind, badge, ...rest) => notes.push(el("p", { className: `k-${kind} delivery` }, el("span", { className: "dot-mark" }),
    el("span", {}, el("strong", { className: "badge" }, badge), ...rest)));
  for (const { ai, id, live, url, text, filled, settled } of ways) {
    const failed = c.sent.filter(s => s.ai === ai && s.failed).at(-1), how = pressed.get(id);
    if (live) {
      note(live.kind, `${ai} · ${live.label}`, live.beat ? ` · 신호 ${ago(live.beat, now)}` : "", " · ",
        link(live.url, live.number === c.number ? "근거 댓글" : `이슈 #${live.number}`), live.session ? " · " : null, live.session ? link(live.session, "실행 세션") : null);
    } else if (settled) continue;
    else if (how === "refused") {
      note("check", `${ai} · 복사되지 않음`, " · 아래 글을 길게 눌러 모두 복사한 뒤 여세요. PC에서는 Ctrl+C를 누르세요.");
      const open = link(url, `${AT[ai]} 열기`);
      open.addEventListener("click", () => { acted = true; sent.set(id, Date.now()); keep(); });
      notes.push(el("textarea", { id: `${spot}raw-${ai}-${c.number}`, rows: 5, readOnly: true, value: text, "aria-label": `${ai}에게 보낼 글` }), el("p", { className: "actions" }, open));
    } else if (how === "shut") note("check", `${ai} · 복사됨 · 화면이 열리지 않음`, " · 위의 버튼을 한 번 더 누르세요.");
    else if (sent.has(id)) {
      note("wait", `${ai} · 전달 미확인`, ` · ${how ? "지시를 복사했습니다. " : ""}${AT[ai]}에서 ${filled ? "" : "붙여넣고 "}${SEND[ai]}을 눌러야 전달됩니다.${
        filled ? ` 비어 있으면 붙여넣으세요.${ai === "Claude" ? " 제목은 ‘조치 요청’이면 됩니다." : ""}` : ""}`);
    } else if (failed) note("check", `${ai} · ${failed.label}`, " · ", link(failed.url, "근거"));
  }
  return notes;
}

/**
 * The one big button of a card (#366). The user's own step comes first; otherwise the request goes to whoever the state calls for.
 * `spot`: the same work can be on the map panel and in the list at once, so IDs differ.
 */
function act(c, now, spot = "") {
  if (["done", "past"].includes(c.status.tab)) return null;
  const on = marked.has(c.ask?.key), route = routeOf(c, on), ways = deliveries(c, on, feed.readAt), small = [];
  const quiet = (name, press) => { const b = el("button", { type: "button", className: "quiet" }, name); b.addEventListener("click", press); return b; };
  let main = null, about = null;
  if (route.ai === "사용자") {
    const { guide: g, action } = c.ask, away = g.device === "laptop" && onPhone();
    main = el("button", { type: "button", id: `${spot}do-${c.number}`, className: "main" }, away ? "노트북용 지시 복사" : "바로 조치하기");
    main.addEventListener("click", away ? () => carry(c, guideText(g, action, address(c.number))) : () => explain(c));
    if (away) small.push(quiet("순서 보기", () => explain(c)));
  } else if (route.ai) {
    const way = ways.find(w => w.ai === route.ai);
    if (!ways.some(w => w.live && (!w.live.over || w === way))) { // somebody has it already: a second request would be the same work twice
      main = sender(c, way, true, spot);
      about = el("p", { className: "small" }, route.partner ? el("strong", { className: "with" }, `${route.partner} 협업`) : null, `${route.why} · ${AT[way.ai]}에서 ${SEND[way.ai]} 한 번`);
    }
  }
  if (canMark(c)) small.push(markButton(c, `${spot}done-${c.number}`));
  return el("div", { className: "act" }, main ? el("p", { className: "actions" }, main) : null, about, ...proofs(c, ways, now, spot),
    small.length ? el("p", { className: "actions" }, ...small) : null);
}

/** The steps for the other device. Reading them needs no check; the guide itself checks when it opens there. */
async function carry(c, words) {
  if (copyNow(words) || await Promise.resolve().then(() => navigator.clipboard.writeText(words)).then(() => true, () => false)) {
    return say("지시와 안내 주소를 복사했습니다. 노트북으로 보내 그대로 따라 하세요.");
  }
  explain(c);
  guide.say("자동으로 복사하지 못했습니다. 아래의 안내 주소를 노트북에서 여세요.");
}

/** For the rare case that the user wants the other AI. Folded: the choice is normally made for them. */
function pick(c) {
  const on = marked.has(c.ask?.key), route = routeOf(c, on), ways = deliveries(c, on, feed.readAt), settled = ways.filter(w => w.settled).map(w => w.ai);
  const rest = ways.filter(w => w.ai !== route.ai && !w.live && !w.settled);
  return [rest.length ? el("p", { className: "actions" }, ...rest.map(w => sender(c, w, false, "pick-"))) : null,
    settled.length ? el("p", { className: "small" }, `${settled.join("와 ")}: 이미 다시 확인했고 본인만 할 수 있는 일입니다. ${
      canMark(c) ? "조치한 뒤 ‘조치했다고 표시’를 누르면 다시 요청할 수 있습니다." : "PR을 병합하거나 닫으면 자동으로 반영됩니다."}`) : null,
    !rest.length && !settled.length ? el("p", { className: "small" }, "이미 전달된 요청이 있습니다.") : null].filter(Boolean);
}

const canMark = c => Boolean(c.ask?.kind) && c.pull?.state !== "open"; // a merge shows up here by itself

function markButton(c, id) {
  const on = marked.has(c.ask.key);
  const mark = el("button", { type: "button", ...(id ? { id } : {}), "aria-pressed": String(on) }, on ? "표시 취소" : "조치했다고 표시");
  mark.addEventListener("click", () => {
    if (on) marked.delete(c.ask.key); else marked.add(c.ask.key);
    keep();
    render();
  });
  return mark;
}

/** Why it stopped and what to do now, then the one button. `short`: on the folded card. */
function summary(c, now, { short = false, spot = "" } = {}) {
  let facts = brief(c);
  if (c.status.tab === "decide" && marked.has(c.ask?.key)) facts = facts.map(([name, value]) => name === "내가 할 일" ? [name, "조치 결과의 확인 요청 보내기"] : [name, value]);
  if (short) facts = facts.filter(([name]) => name !== "조치 목적");
  return [facts.length ? el("dl", { className: "brief" }, ...facts.map(([name, value]) => row(name, value))) : null, act(c, now, spot)].filter(Boolean);
}

/** Where it can be done, seen before anything is opened. */
function deviceOf(c, id) {
  return c.status.tab === "decide" && c.ask ? el("p", { id, className: `device d-${c.ask.guide.device}` }, ...device(c.ask.guide)) : null;
}

function explain(c) {
  guide.open(c);
  verified(c, true);
}

/** A copied address of a guide opens it on the other device, once the newest state is known. */
function linked() {
  const number = Number(/^#guide-(\d+)$/.exec(location.hash)?.[1]);
  if (!number || !feed.readAt || guide.card) return;
  const c = cards().cards.find(x => x.number === number);
  if (c?.status.tab === "decide" && c.ask) return explain(c);
  if (busy) return; // still reading: it may appear
  history.replaceState(history.state, "", location.pathname + location.search);
  say(problemText(Date.now()) ? `#${number}의 최신 상태를 확인하지 못해 안내를 열지 않았습니다.` : `#${number}에는 지금 할 조치가 없습니다.`);
}

const folds = new Set();
function fold(id, name, ...children) {
  const box = el("details", { className: "fold", open: folds.has(id) }, el("summary", { id: `fold-${id}` }, name), ...children);
  // On the press, not on "toggle": that comes later, and a redraw in between would fold it again.
  box.firstChild.addEventListener("click", () => { if (box.open) folds.delete(id); else folds.add(id); });
  return box;
}

/** The message and both AIs, on every card. These open a page; nothing is sent from here. */
function helpers(c) {
  const words = message(c, feed.readAt, marked.has(c.ask?.key)), edited = drafts.has(c.number);
  const box = el("textarea", { id: `words-${c.number}`, rows: 8, value: drafts.get(c.number) ?? words });
  const reset = el("button", { type: "button", id: `reset-${c.number}`, hidden: !edited }, "자동 글로 되돌리기");
  box.addEventListener("input", () => { drafts.set(c.number, box.value); reset.hidden = false; });
  reset.addEventListener("click", () => { drafts.delete(c.number); render(); });
  const button = el("button", { type: "button", id: `copy-${c.number}`, className: "copy" }, "메시지 복사");
  button.addEventListener("click", () => copy(c));
  const to = entries(c), unknown = to.filter(e => !e.known).map(e => e.ai);
  const parts = [el("label", { htmlFor: box.id }, "직접 고쳐 보낼 때 쓰는 예비 수단"), box,
    el("p", { className: "actions" }, button, ...to.map(e => link(e.url,
      e.known ? `${e.ai} ${e.ai === "GPT" ? "대화" : "세션"} 열기` : `${e.ai} 열기`)), reset)];
  if (unknown.length) {
    parts.push(el("p", { className: "small" }, `${unknown.join("와 ")}: 관련 대화 주소가 기록되지 않아 첫 화면을 엽니다.`));
  }
  if (canMark(c)) {
    const on = marked.has(c.ask.key);
    if (on) parts.push(el("p", { className: "warn" },
      "조치했다고 표시함 · 확인 전입니다. 메시지를 복사해 GPT나 Claude에 붙여넣으면 확인하고 재개합니다."));
    parts.push(el("p", { className: "actions" }, markButton(c, `mark-${c.number}`)));
  }
  return parts;
}

function asked(c, now) {
  const a = c.ask, state = c.status.tab === "trouble" ? "AI 해결 필요"
    : marked.has(a.key) ? "확인 대기" : "조치 대기";
  return el("dl", {}, row("원인", a.cause || "미확인 (기록 없음)"),
    row("할 일", a.action || c.next.text),
    a.pull ? row("PR", a.pull) : null,
    a.kind ? row("필요", a.kind) : null,
    row("요청", `${a.who || "요청한 AI 확인 안 됨"} · `, el("time", { dateTime: new Date(a.at).toISOString() },
      ago(a.at, now)), ` · ${state}`),
    a.also.length ? row("같은 조치", a.also.map(n => `#${n}`).join(", ")) : null);
}

const when = (at, now) => el("time", { dateTime: new Date(at).toISOString() }, now ? ago(at, now) : clock(at));
const span = ms => ms < 3600e3 ? `${Math.round(ms / 60e3)}분` : `${Math.floor(ms / 3600e3)}시간 ${Math.round(ms % 3600e3 / 60e3)}분`;
const section = (name, ...children) => el("section", {}, el("h3", {}, name), ...children);

function role(r, now) {
  return section(r.ai, el("dl", {}, row("지금", r.now),
    row("근거", ...(r.last ? [link(r.last.url, clock(r.last.at)), ` · ${ago(r.last.at, now)}`] : ["없음"])),
    row("장애", r.trouble || "기록 없음"), row("시도", r.tries || "기록 없음"),
    row("다음 행동", r.next || "없음")));
}

function details(c, now) {
  const done = c.stages.filter(s => s.state === "done").length, id = c.number;
  return [
    ...summary(c, now),
    ...c.warnings.map(w => el("p", { className: "warn" }, w)),
    ["active", "verify"].includes(c.status.tab) && c.beat ? el("p", { className: "small" }, `작동 신호 ${ago(c.beat, now)}`) : null,
    actions(c),
    fold(`${id}-why`, "원인과 조치 기록", c.ask ? asked(c, now) : null, ...c.roles.map(r => role(r, now)),
      c.stops.length ? section("멈춘 시간", el("ul", { className: "steps" }, ...c.stops.map(s => el("li", {},
        when(s.at), s.until ? ` 멈춤 → ${span(s.until - s.at)} 뒤 재개` : " 멈춤 → 재개 기록 없음")))) : null),
    fold(`${id}-flow`, "협업 기록", ...c.flow.filter(f => !f.bad).map(flow),
      section("오간 요청", el("ul", { className: "requests" }, ...c.requests.map(r => el("li", {},
        link(r.url, r.id), ` ${r.from} → ${r.to} · `, el("strong", { className: r.state === "stalled" ? "failed" : "" }, r.label),
        r.parent ? ` · 상위 ${r.parent}` : "", r.text ? el("p", { className: "small" }, r.text) : null)))),
      section("시간순 기록", el("ol", { className: "steps" }, ...c.timeline.slice(-30).map(e => el("li", {},
        when(e.at), ` ${e.from} → ${e.to} · `, link(e.url, `${e.kind} ${e.id}`)))))),
    fold(`${id}-steps`, `전체 단계 ${done}/${c.stages.length}`,
      el("ul", { className: "stages" }, ...c.stages.map(s =>
        el("li", { className: s.state }, `${s.name}: ${STAGE[s.state]}`))),
      c.steps.length ? el("ol", { className: "steps" }, ...c.steps.slice(-20).map(s =>
        el("li", { className: s.failed ? "failed" : "" }, when(s.at), ` ${s.text}`))) : null,
      el("dl", {},
        row("지시", `${c.from}${c.request ? ` · ${c.request}` : ""}`),
        c.pull ? row("PR", `#${c.pull.number} ${PULL[c.pull.state]}`) : null,
        c.question?.answer ? row("GPT 답변", link(c.question.answer, c.question.name)) : null,
        c.parent ? row("이전 이슈", `#${c.parent}`) : null)),
    ["done", "past"].includes(c.status.tab) ? null : fold(`${id}-pick`, "담당 직접 고르기", ...pick(c)),
    fold(`${id}-words`, "메시지 직접 수정", ...helpers(c)),
  ].filter(Boolean);
}

const flow = f => el("p", { className: f.bad ? "flow failed" : "flow" }, `${f.from} → ${f.to} ${f.text}`);

function card(c, now) {
  const open = opened.has(c.number);
  const box = el("details", { open }, el("summary", { id: `more-${c.number}` },
    tile(kindOf(c.status)), el("div", {},
      el("h2", {}, heading(c)),
      el("p", { className: "about" }, el("strong", { className: "badge" }, c.status.label),
        ` · #${c.number}`),
      ...c.flow.filter(f => f.bad).map(flow), // a lost request must be seen without opening the row
      c.progress ? el("p", { className: "progress" }, el("progress", { max: c.progress.of, value: c.progress.done,
        "aria-label": "기록된 단계" }), `단계 ${c.progress.done}/${c.progress.of}`) : null)),
  ...(open ? details(c, now) : []));
  box.addEventListener("toggle", () => {
    if (box.open === opened.has(c.number)) return; // also fires when a card is drawn already open
    if (box.open) opened.add(c.number); else opened.delete(c.number);
    keep();
    render();
    if (box.open && c.ask) verified(c, true);
  });
  // On a folded card too: nothing has to be opened to act (#366). Work that needs no one stays a single line.
  const quick = !open && c.task && c.status.tab !== "verify" ? el("div", { className: "quick" }, ...summary(c, now, { short: true })) : null;
  return el("article", { className: `card k-${kindOf(c.status)}` }, deviceOf(c, `device-${c.number}`), box, quick);
}

const code = () => feed.error?.kind === "saving" ? "초기화 대기" : feed.status ? `HTTP ${feed.status}` : "HTTP 응답 없음";

/** [heading, text] of what is wrong with the data on screen, or null. */
function problemText(now) {
  const old = feed.readAt ? "아래는 이전 정보입니다." : "아직 상태를 확인하지 못했습니다.";
  if (feed.error) {
    const [name, why] = WHY[feed.error.kind] || WHY.http;
    return [`${name} · ${code()}`, ` ${why} ${old} 자동으로 다시 조회합니다.`];
  }
  if (!feed.readAt || now - feed.readAt <= OLD) return null;
  return ["오래된 정보", ` ${busy ? "새로 조회하고 있습니다." : feed.pausedUntil > now
    ? `GitHub 직접 조회가 ${clock(feed.pausedUntil)}까지 막혀 자동 갱신 파일만 읽고 있습니다.` : nextAt - now > OLD
    ? "남은 조회 횟수가 적어 간격을 늘렸습니다." : ""} ${old}`];
}

function facts() {
  const left = feed.remaining === null ? "확인 안 됨"
    : `${feed.remaining}회${feed.limit ? ` / ${feed.limit}회` : ""}${
      feed.resetAt ? ` (${clock(feed.resetAt)} 초기화)` : ""}`;
  $("facts").replaceChildren(...[
    row("GitHub 응답", isDemo ? "합성 데이터" : feed.error ? `${(WHY[feed.error.kind] || WHY.http)[0]} · ${code()}`
      : feed.status ? `정상 · ${code()}` : "조회 전"),
    row("자동 갱신 파일", isDemo ? "합성 데이터" : !feed.sharedAt ? "아직 없음 · 직접 조회로 대신함"
      : `${clock(feed.sharedAt)} 생성 · ${!feed.sharedOk ? "지금 읽지 못해 직접 조회함" : feed.works() ? "정상" : "늦어져 직접 조회함"}`),
    feed.pausedUntil > Date.now() ? row("직접 조회", `${clock(feed.pausedUntil)}까지 쉼`) : null,
    row("남은 조회", left),
    row("다른 곳에서 사용", feed.remaining === null ? "확인 안 됨"
      : `약 ${feed.others}회 (같은 인터넷 주소의 다른 기기나 사람)`),
    row("마지막 성공", feed.readAt ? clock(feed.readAt) : "없음"),
    row("화면 버전", VERSION),
    row("새 버전 확인", `${update.text}${update.at ? ` · ${clock(update.at)}` : ""}`),
    row("저장된 정보", "화면 파일과, 조회를 줄이기 위한 마지막 공개 기록(이 기기에만, 24시간까지)")].filter(Boolean));
}

function show(id, message) { $(id).hidden = !message; $(id).textContent = message || ""; }

/** The map uses the same records as the list. It adds no judgement of its own about a piece of work. */
function showMap(all, now, problem) {
  const e = feed.error, why = e && (WHY[e.kind] || WHY.http);
  const trouble = e && { name: `${why[0]} · ${code()}`, why: why[1], broken: ![...SPENT, "slow"].includes(e.kind) };
  const model = chart(MAP, { cards: all, records: [...feed.comments.values()].filter(r => !r.broken), runs: feed.runs,
    readAt: feed.readAt, stale: Boolean(problem), trouble, screenAt: update.okAt }, now);
  home.update(model, all, Boolean(problem));
  map.update(model, all, problem ? `${problem[0]} · ${feed.readAt ? `${clock(feed.readAt)}의 이전 정보` : "아직 확인하지 못함"}`
    : feed.readAt ? `${clock(feed.readAt)} 기준` : "불러오는 중입니다.");
}

/** The four cards. A number that is not known is a dash, never 0. */
function counts(all, old) {
  $("tabs").replaceChildren(...TABS.map(([name, label, kind]) => {
    const unknown = !all || (old && name === "decide");
    const button = el("button", { type: "button", id: `tab-${name}`, "aria-pressed": String(name === tab), className: name },
      tile(kind), el("b", {}, unknown ? "–" : String(all.filter(c => c.status.tab === name).length)),
      el("span", {}, unknown ? `${label} · 미확인` : label));
    // The map is between the numbers and the list, so a choice has to show its result.
    button.addEventListener("click", () => { go(name); $("list-title").scrollIntoView(); });
    return button;
  }));
}

function render() {
  const now = Date.now(), problem = problemText(now);
  // Rewriting the same words would make a screen reader announce them again.
  if ($("problem").textContent !== (problem || []).join("")) {
    $("problem").hidden = !problem;
    $("problem").replaceChildren(...(problem ? [el("strong", {}, problem[0]), problem[1]] : []));
  }
  facts();
  document.body.classList.toggle("old", Boolean(problem));
  // GitHub asks clients not to keep calling while a limit is in force.
  $("refresh").disabled = busy || feed.error?.until > now;
  $("checked").classList.toggle("old", Boolean(problem));
  $("checked").textContent = feed.readAt
    ? `${problem ? "이전 정보 · " : "연결됨 · "}${clock(feed.readAt)} 기준${busy ? " · 조회 중"
      : nextAt ? ` · 다음 ${clock(nextAt).split(" ").slice(-2).join(" ")}` : ""}`
    : busy ? "조회 중입니다." : `조회하지 못했습니다.${nextAt ? ` 다음 ${clock(nextAt)}` : ""}`;
  tab ??= "active";
  $("list-title").textContent = TITLE[tab];
  const focused = document.activeElement?.id;
  if (!feed.readAt) {
    counts(null);
    showMap([], now, problem);
    return;
  }

  const { cards: all, broken } = cards();
  show("missing", [broken ? `읽지 못한 실행 기록이 ${broken}건 있습니다.` : "",
    feed.truncated ? "기록이 많아 오래된 일부는 표시하지 않았습니다." : ""].join(" ").trim());
  const of = name => all.filter(c => c.status.tab === name);
  counts(all, Boolean(problem));
  showMap(all, now, problem);
  // Not among the four: work that stopped or waits for an answer, and work that was replaced, repeated or closed.
  $("tab-trouble").hidden = !of("trouble").length && tab !== "trouble";
  $("tab-trouble").textContent = `해결 중 ${of("trouble").length}건 (멈춤 · 답변 대기)`;
  $("tab-past").textContent = `정리된 기록 ${of("past").length}건 (중복 · 후속으로 이어짐 · 닫힘)`;
  for (const name of ["trouble", "past"]) $(`tab-${name}`).setAttribute("aria-pressed", String(tab === name));
  // Redrawing would move the cursor or drop the selection of someone who is writing.
  if (document.activeElement?.matches("#cards textarea")) return;
  const list = of(tab), more = list.length - shown;
  $("cards").replaceChildren(...(list.length ? list.slice(0, shown).map(c => card(c, now))
    : [el("p", { className: "empty" }, EMPTY[tab])]));
  if (more > 0) {
    const button = el("button", { type: "button", id: "more" }, `${more}건 더 보기`);
    button.addEventListener("click", () => { shown = Infinity; render(); });
    $("cards").append(button);
  }
  if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
}

function go(name) {
  document.activeElement?.blur(); // some browsers leave the focus in the text box
  tab = name; shown = PAGE;
  keep();
  render();
}

/** Shows the card of one piece of work, wherever it is in the lists. */
function reach(number) {
  const all = cards().cards, c = all.find(x => x.number === number);
  if (!c) return;
  opened.add(number);
  go(c.status.tab);
  if (all.filter(x => x.status.tab === tab).indexOf(c) >= PAGE) { shown = Infinity; render(); }
  $(`more-${number}`)?.focus();
  verified(c, true); // the same check as opening the card by hand
}

const active = () => cards().cards.some(c => ["go", "wait"].includes(c.status.tone));

function plan() {
  clearTimeout(timer);
  nextAt = document.hidden ? null : Date.now() + feed.next(active());
  if (nextAt) timer = setTimeout(() => load({ auto: true, runs: map.open }), nextAt - Date.now());
}

/** One read at a time. Whoever asks meanwhile waits for the same one. */
function load(options) {
  if (busy) return busy;
  clearTimeout(timer);
  busy = readOnce(feed, share, { ...options, active, seen: () => render() }).then(asked => {
    busy = null;
    if (options?.manual && !asked && !feed.error) say("방금 조회한 정보입니다.");
    plan();
    render();
    linked();
  });
  render();
  return busy;
}

const map = new MapView({ saved: saved.map, keep: state => keep({ map: state }), opened: () => {
  if (feed.runsDue() && !(feed.error?.until > Date.now())) load({ gap: FRESH, runs: true });
} });
const guide = new Guide({ guarded, closed: render, mark: c => canMark(c)
  ? { on: marked.has(c.ask.key), button: markButton(c, "guide-mark") } : null });
window.addEventListener("hashchange", linked);
const home = new HomeMap({ saved: saved.spot, summary: (c, now) => [deviceOf(c, `where-device-${c.number}`), ...summary(c, now, { spot: "where-" })].filter(Boolean), keep: spot => keep({ spot }), open: reach,
  flow: number => map.show("flow", String(number)), all: name => { go(name); $("list-title").scrollIntoView(); } });
new Vault();
const installs = new Installs({ own: () => { const offer = prompt; prompt = null; $("install").hidden = true; return offer; } });
for (const name of ["trouble", "past"]) $(`tab-${name}`).addEventListener("click", () => go(name));
$("open-settings").addEventListener("click", () => $("settings").showModal());
$("settings").addEventListener("click", event => { if (event.target === $("settings")) $("settings").close(); }); // outside the panel
$("refresh").addEventListener("click", () => { checkUpdate(); load({ gap: feed.works() ? PRESS : TWICE, manual: true }); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(timer); nextAt = null; return; }
  checkUpdate();
  if (busy) return;
  // Returning to the app must not get around the pause that a limit asked for.
  // Someone who comes back from GitHub may just have done what a card still asks for.
  feed.adopt(share.load()); // another window may have read meanwhile
  if (acted && !feed.error) load({ gap: 3e3 });
  else load({ auto: true, runs: map.open }).then(resume);
  acted = false;
});
/** Another network has its own limit. Asking for it costs nothing. */
async function resume() {
  if (!(SPENT.includes(feed.error?.kind) || feed.pausedUntil > Date.now()) || busy || !await feed.recheck() || busy) return;
  feed.at = Date.now(); // newer than the limit that other windows wrote down
  load();
}
window.addEventListener("online", () => { if (UNREACHED.includes(feed.error?.kind)) load(); else resume(); });
window.addEventListener("storage", event => {
  if (busy || !share.owns(event) || !feed.adopt(share.load())) return;
  plan();
  render();
});
setInterval(() => { if (!document.hidden && !busy) render(); }, 30e3);

let prompt = null;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  if (installs.take(event)) return; // it is about the app that was just pressed
  prompt = event;
  $("install").hidden = false;
});
$("install").addEventListener("click", () => { prompt?.prompt(); prompt = null; $("install").hidden = true; });
window.addEventListener("appinstalled", () => { if (installs.installed()) $("install").hidden = true; });

// An installed app can stay open for days, so it asks for a new version by itself.
const workers = navigator.serviceWorker;
let registration = null;
async function checkUpdate() {
  if (!registration) return;
  try {
    await registration.update();
    update.text = registration.installing || registration.waiting ? "새 버전을 받는 중" : "최신";
    update.okAt = Date.now();
  } catch { update.text = "확인하지 못함"; }
  update.at = Date.now();
  workers.controller?.postMessage("version");
  facts();
}
workers?.addEventListener("message", event => {
  const version = event.data?.version;
  // Once per version, so a broken deployment cannot cause an endless reload.
  if (!version || version === VERSION || history.state?.reloaded === version) return;
  keep({ reloaded: version });
  location.reload();
});
workers?.register("sw.js").then(r => { registration = r; return checkUpdate(); })
  .catch(() => { update.text = "이 브라우저에서는 쓸 수 없음"; facts(); });
setInterval(() => { if (!document.hidden) checkUpdate(); }, 10 * 60e3);

const themes = ["light", "dark"];
function showTheme() {
  for (const t of themes) $(`theme-${t}`).setAttribute("aria-pressed", String(window.nexusTheme.get() === t));
}
for (const t of themes) $(`theme-${t}`).addEventListener("click", () => { window.nexusTheme.set(t); showTheme(); });
showTheme();

/** Without it the first read costs the same as before, so a failure changes nothing. */
async function published() {
  if (isDemo || feed.readAt) return;
  try {
    const reply = await fetch("../status/nexus.json", { signal: AbortSignal.timeout(5e3) });
    if (reply.ok && feed.begin(await reply.json())) render();
  } catch { /* no published records */ }
}

$("demo").hidden = !isDemo;
if (feed.adopt(share.load())) plan(); // shown at once, with its real time, while the new read runs
map.restore();
published().then(() => load({ auto: true, runs: map.open })).then(resume);
