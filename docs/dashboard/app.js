import { ago, build } from "./model.js";
import { Feed, UNREACHED } from "./feed.js";
import { demo } from "./demo.js";
import { entries, message } from "./help.js";

const TABS = [["active", "AI 처리 중"], ["trouble", "미해결"], ["decide", "내 조치 필요"], ["done", "완료"], ["all", "전체"]];
const EMPTY = {
  active: "지금 진행 중인 작업이 없습니다.", decide: "사용자가 할 일이 없습니다.",
  trouble: "AI가 해결하지 못한 작업이 없습니다.",
  done: "완료된 작업이 없습니다.", all: "등록된 작업이 없습니다.",
};
const PULL = { open: "병합 전", merged: "병합됨", closed: "병합 없이 닫힘", unknown: "상태 확인 불가" };
const STAGE = { done: "확인됨", todo: "아직 기록 없음", none: "해당 없거나 기록 없음" };
const WHY = {
  offline: ["인터넷 연결 없음", "기기가 오프라인 상태입니다."],
  network: ["네트워크 오류", "GitHub 서버까지 연결되지 않았습니다."],
  timeout: ["응답 시간 초과", "20초 안에 GitHub의 응답이 오지 않았습니다."],
  cors: ["브라우저가 응답을 차단함 (CORS)", "GitHub 서버에는 연결되지만 화면이 응답을 읽지 못했습니다."],
  limit: ["조회 한도 도달", "GitHub가 정한 조회 횟수를 다 썼습니다. 정해진 시각까지 쉽니다."],
  data: ["응답 내용 오류", "GitHub의 응답을 해석하지 못했습니다."],
  http: ["GitHub 오류 응답", "GitHub가 요청을 처리하지 못했습니다."],
};
const OLD = 5 * 60e3;
const PAGE = 10; // cards shown before "더 보기"
const VERSION = document.querySelector('meta[name="version"]').content;

const $ = id => document.getElementById(id);
const isDemo = new URLSearchParams(location.search).has("demo");
const feed = new Feed({ fetch: isDemo ? demoFetch : (...args) => fetch(...args),
  online: () => navigator.onLine });
const saved = history.state || {}; // survives the reload after an update
let tab = saved.tab ?? null, shown = PAGE, timer = null, busy = false, nextAt = null;
const opened = new Set(saved.opened), marked = new Set(saved.marked);
const update = { at: null, text: "확인 전" };
const keep = extra => history.replaceState({ ...history.state, tab, opened: [...opened],
  marked: [...marked], ...extra }, "");

async function demoFetch(url) {
  const data = demo(Date.now());
  return new Response(JSON.stringify(url.includes("/comments") ? data.comments : data.issues));
}

/** All text goes through textContent, never through HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value; else node.setAttribute(key, value);
  }
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}
const link = (href, label) =>
  el("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
const clock = at => new Date(at).toLocaleString("ko-KR", {
  month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit",
  second: "2-digit", timeZone: "Asia/Seoul" });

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
  const first = links[c.next.to] ? c.next.to : "issue";
  const strong = { question: "질문과 답변 보기", evidence: `${links.evidence?.[1]} 보기`,
    pull: c.pull?.state === "open" ? `PR #${c.pull.number} 검토하기` : `PR #${c.pull?.number} 보기`,
    child: `후속 #${c.child?.number} 열기`,
    issue: c.status.tab === "decide" ? "이슈에서 조치하기" : "이슈 열기" };
  const make = (name, className) => {
    const a = link(links[name][0], className ? strong[name] : links[name][1]);
    a.className = className;
    return a;
  };
  return el("p", { className: "actions" }, make(first, "main"),
    ...Object.keys(links).filter(n => n !== first && links[n]).map(n => make(n, "")));
}

async function copy(c) {
  const words = message(c, feed.readAt, marked.has(c.ask.key));
  try {
    await navigator.clipboard.writeText(words);
    say(`#${c.number} 요청을 복사했습니다. GPT나 Claude에 붙여넣으세요.`);
  } catch {
    // Kept outside the cards: they are redrawn every 30 seconds and would lose the selection.
    $("words").value = words;
    $("manual").showModal();
    $("words").focus();
    $("words").select();
  }
}

let quiet = null;
function say(words) {
  $("said").textContent = words;
  clearTimeout(quiet);
  quiet = setTimeout(() => { $("said").textContent = ""; }, 6000);
}

/** Both AIs for every request. These open a page; nothing is sent from here. */
function helpers(c) {
  const button = el("button", { type: "button", id: `copy-${c.number}`, className: "copy" }, "요청 메시지 복사");
  button.addEventListener("click", () => copy(c));
  const to = entries(c), unknown = to.filter(e => !e.known).map(e => e.ai);
  const parts = [el("p", { className: "actions" }, button, ...to.map(e => link(e.url,
    e.known ? `${e.ai} ${e.ai === "GPT" ? "대화" : "세션"} 열기` : `${e.ai} 열기`)))];
  if (unknown.length) {
    parts.push(el("p", { className: "small" }, `${unknown.join("와 ")}: 관련 대화 주소가 기록되지 않아 첫 화면을 엽니다.`));
  }
  if (c.ask.kind && c.pull?.state !== "open") { // a merge shows up here by itself
    const on = marked.has(c.ask.key);
    const mark = el("button", { type: "button", id: `mark-${c.number}`, "aria-pressed": String(on) },
      on ? "표시 취소" : "조치했다고 표시");
    mark.addEventListener("click", () => {
      if (on) marked.delete(c.ask.key); else marked.add(c.ask.key);
      keep();
      render();
    });
    if (on) parts.push(el("p", { className: "warn" },
      "조치했다고 표시함 · 확인 전입니다. 요청을 복사해 GPT나 Claude에 붙여넣으면 확인하고 재개합니다."));
    parts.push(el("p", { className: "actions" }, mark));
  }
  return parts;
}

function asked(c, now) {
  const a = c.ask, state = c.status.tab === "trouble" ? "AI 미해결"
    : marked.has(a.key) ? "확인 대기" : "조치 대기";
  return el("dl", {}, row("원인", a.cause || "미확인 (기록 없음)"),
    row("할 일", a.action || c.next.text),
    a.pull ? row("PR", a.pull) : null,
    a.kind ? row("필요", a.kind) : null,
    row("요청", `${a.who || "요청한 AI 확인 안 됨"} · `, el("time", { dateTime: new Date(a.at).toISOString() },
      ago(a.at, now)), ` · ${state}`),
    a.also.length ? row("같은 조치", a.also.map(n => `#${n}`).join(", ")) : null);
}

function card(c, now) {
  const done = c.stages.filter(s => s.state === "done").length;
  const details = el("details", { open: opened.has(c.number) },
    el("summary", { id: `more-${c.number}` }, `단계와 근거 · 기록 ${done}/${c.stages.length}`),
    el("ul", { className: "stages" }, ...c.stages.map(s =>
      el("li", { className: s.state }, `${s.name}: ${STAGE[s.state]}`))),
    c.steps.length ? el("ol", { className: "steps" }, ...c.steps.slice(-20).map(s =>
      el("li", { className: s.failed ? "failed" : "" },
        el("time", { dateTime: new Date(s.at).toISOString() }, clock(s.at)), ` ${s.text}`))) : null,
    el("dl", {},
      row("지시", `${c.from}${c.request ? ` · ${c.request}` : ""}`),
      c.pull ? row("PR", `#${c.pull.number} ${PULL[c.pull.state]}`) : null,
      c.question ? row("GPT에게 질문", c.question.text) : null,
      c.question?.answer ? row("GPT 답변", link(c.question.answer, c.question.name)) : null,
      c.session ? row("작업 기록", link(c.session, "Claude 세션 (근거 확인용)")) : null,
      c.parent ? row("이전 이슈", `#${c.parent}`) : null,
      c.attempts > 1 ? row("시도", `${c.attempts}회 (마지막 시도를 표시)`) : null));
  details.addEventListener("toggle", () => {
    if (details.open) opened.add(c.number); else opened.delete(c.number);
    keep();
  });
  return el("article", { className: `card ${c.status.tone}` },
    el("p", { className: "top" }, el("strong", { className: "badge" }, c.status.label),
      el("span", {}, `${c.work} · #${c.number}`)),
    el("h2", {}, c.title.replace(/^\[GPT[^\]]*\]\s*/, "")),
    c.ask ? asked(c, now) : el("dl", {},
      c.reason && c.status.tab !== "done" ? row("사유", c.reason) : null,
      c.lastStep ? row("최근 진척", el("span", { className: c.lastStep.failed ? "failed" : "" },
        c.lastStep.text), el("time", {}, ` · ${ago(c.lastStep.at, now)}`)) : null,
      c.next.text ? row("다음", c.next.text) : null),
    ...c.warnings.map(w => el("p", { className: "warn" }, w)),
    c.status.tab === "active" && c.beat
      ? el("p", { className: "small" }, `작동 신호 ${ago(c.beat, now)}`) : null,
    actions(c), ...(c.ask ? helpers(c) : []), details);
}

const code = () => feed.status ? `HTTP ${feed.status}` : "HTTP 응답 없음";

/** [heading, text] of what is wrong with the data on screen, or null. */
function problemText(now) {
  const old = feed.readAt ? "아래는 이전 정보입니다." : "아직 상태를 확인하지 못했습니다.";
  if (feed.error) {
    const [name, why] = WHY[feed.error.kind] || WHY.http;
    return [`${name} · ${code()}`, ` ${why} ${old} 자동으로 다시 조회합니다.`];
  }
  return feed.readAt && now - feed.readAt > OLD ? ["오래된 정보", ` ${old}`] : null;
}

function facts() {
  const left = feed.remaining === null ? "확인 안 됨"
    : `${feed.remaining}회${feed.limit ? ` / ${feed.limit}회` : ""}${
      feed.resetAt ? ` (${clock(feed.resetAt)} 초기화)` : ""}`;
  $("facts").replaceChildren(
    row("GitHub 응답", isDemo ? "합성 데이터" : feed.error ? `${(WHY[feed.error.kind] || WHY.http)[0]} · ${code()}`
      : feed.status ? `정상 · ${code()}` : "조회 전"),
    row("남은 조회", left),
    row("마지막 성공", feed.readAt ? clock(feed.readAt) : "없음"),
    row("화면 버전", VERSION),
    row("새 버전 확인", `${update.text}${update.at ? ` · ${clock(update.at)}` : ""}`),
    row("저장된 정보", "화면 파일만 저장하고 작업 상태는 저장하지 않습니다."));
}

function show(id, message) { $(id).hidden = !message; $(id).textContent = message || ""; }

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
    ? `${problem ? "이전 정보 · " : ""}${clock(feed.readAt)} 기준${busy ? " · 조회 중"
      : nextAt ? ` · 다음 ${clock(nextAt).split(" ").slice(-2).join(" ")}` : ""}`
    : busy ? "조회 중입니다." : `조회하지 못했습니다.${nextAt ? ` 다음 ${clock(nextAt)}` : ""}`;
  if (!feed.readAt) return;

  const { cards, broken } = build(feed.issues, feed.comments.values(), now);
  show("missing", [broken ? `읽지 못한 실행 기록이 ${broken}건 있습니다.` : "",
    feed.truncated ? "기록이 많아 오래된 일부는 표시하지 않았습니다." : ""].join(" ").trim());
  const of = name => name === "all" ? cards : cards.filter(c => c.status.tab === name);
  tab ??= ["active", "trouble", "decide", "done", "all"].find(name => of(name).length) || "all";
  const focused = document.activeElement?.id;
  $("tabs").replaceChildren(...TABS.map(([name, label]) => {
    const button = el("button", { type: "button", id: `tab-${name}`, "aria-pressed": String(name === tab),
      className: ["done", "all"].includes(name) ? "lesser" : of(name).length ? name : "" },
    el("b", {}, String(of(name).length)), el("span", {}, label));
    button.addEventListener("click", () => { tab = name; shown = PAGE; keep(); render(); });
    return button;
  }));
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

function plan() {
  clearTimeout(timer);
  const active = build(feed.issues, feed.comments.values(), Date.now())
    .cards.some(c => c.status.tab === "active");
  nextAt = document.hidden ? null : Date.now() + feed.wait(active);
  if (nextAt) timer = setTimeout(load, nextAt - Date.now());
}

async function load(manual = false) {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  render();
  await feed.read({ manual });
  busy = false;
  plan();
  render();
}

$("close").addEventListener("click", () => $("manual").close());
$("refresh").addEventListener("click", () => { checkUpdate(); load(true); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(timer); nextAt = null; return; }
  checkUpdate();
  if (busy) return;
  // Returning to the app must not get around the pause that a limit asked for.
  const now = feed.error ? UNREACHED.includes(feed.error.kind)
    : feed.readAt && Date.now() - feed.readAt > 60e3;
  if (now) load(); else { plan(); render(); }
});
window.addEventListener("online", () => { if (UNREACHED.includes(feed.error?.kind)) load(); });
setInterval(() => { if (!document.hidden && !busy) render(); }, 30e3);

let prompt = null;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  prompt = event;
  $("install").hidden = false;
});
$("install").addEventListener("click", () => { prompt?.prompt(); $("install").hidden = true; });
window.addEventListener("appinstalled", () => { $("install").hidden = true; });

// An installed app can stay open for days, so it asks for a new version by itself.
const workers = navigator.serviceWorker;
let registration = null;
async function checkUpdate() {
  if (!registration) return;
  try {
    await registration.update();
    update.text = registration.installing || registration.waiting ? "새 버전을 받는 중" : "최신";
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

$("demo").hidden = !isDemo;
load();
