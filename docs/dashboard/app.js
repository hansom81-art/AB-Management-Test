import { ago, build } from "./model.js";
import { Feed } from "./feed.js";
import { demo } from "./demo.js";

const TABS = [["active", "진행 중"], ["decide", "승인 필요"], ["trouble", "장애"], ["done", "완료"], ["all", "전체"]];
const EMPTY = {
  active: "지금 진행 중인 작업이 없습니다.", decide: "승인이 필요한 작업이 없습니다.",
  trouble: "실패하거나 멈춘 작업이 없습니다.",
  done: "완료된 작업이 없습니다.", all: "등록된 작업이 없습니다.",
};
const PULL = { open: "병합 전", merged: "병합됨", closed: "병합 없이 닫힘", unknown: "상태 확인 불가" };
const STAGE = { done: "확인됨", todo: "아직 기록 없음", none: "해당 없거나 기록 없음" };
const OLD = 5 * 60e3;

const $ = id => document.getElementById(id);
const isDemo = new URLSearchParams(location.search).has("demo");
const feed = new Feed({ fetch: isDemo ? demoFetch : (...args) => fetch(...args) });
let tab = null, timer = null, busy = false, nextAt = null;
const opened = new Set();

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
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", timeZone: "Asia/Seoul" });

function card(c, now) {
  const done = c.stages.filter(s => s.state === "done").length;
  const row = (name, ...value) => el("div", {}, el("dt", {}, name), el("dd", {}, ...value));
  const details = el("details", { open: opened.has(c.number) },
    el("summary", { id: `more-${c.number}` }, "단계와 근거"),
    el("ul", { className: "stages" }, ...c.stages.map(s =>
      el("li", { className: s.state }, `${s.name}: ${STAGE[s.state]}`))),
    c.steps.length ? el("ol", { className: "steps" }, ...c.steps.slice(-20).map(s =>
      el("li", { className: s.failed ? "failed" : "" },
        el("time", { dateTime: new Date(s.at).toISOString() }, clock(s.at)), ` ${s.text}`))) : null,
    el("dl", {},
      row("지시", `${c.from}${c.request ? ` · ${c.request}` : ""}`),
      c.parent ? row("이전 이슈", `#${c.parent}`) : null,
      c.attempts > 1 ? row("시도", `${c.attempts}회 (마지막 시도를 표시)`) : null));
  details.addEventListener("toggle", () =>
    details.open ? opened.add(c.number) : opened.delete(c.number));
  return el("article", { className: `card ${c.status.tone}` },
    el("p", { className: "top" }, el("strong", { className: "badge" }, c.status.label),
      el("span", {}, `${c.work} · #${c.number}`)),
    el("h2", {}, c.title),
    c.reason ? el("p", { className: "reason" }, `사유: ${c.reason}`) : null,
    c.lastStep ? el("p", { className: c.lastStep.failed ? "failed" : "" },
      `최근 기록: ${c.lastStep.text} (${ago(c.lastStep.at, now)})`) : null,
    ...c.warnings.map(w => el("p", { className: "warn" }, w)),
    el("p", { className: "small" }, `기록된 단계 ${done}/${c.stages.length}`,
      c.status.tab === "active" && c.beat ? ` · 작동 신호 ${ago(c.beat, now)}` : ""),
    el("p", { className: "links" }, link(c.url, "이슈"),
      c.session ? link(c.session, "Claude 세션") : null,
      c.pull ? link(c.pull.url, `PR #${c.pull.number} (${PULL[c.pull.state]})`) : null,
      c.evidence ? link(c.evidence.url, c.evidence.tested ? "테스트 결과" : "결과 댓글") : null),
    details);
}

function problemText(now) {
  const err = feed.error;
  const old = feed.readAt ? `아래는 ${clock(feed.readAt)}에 조회한 이전 상태입니다.`
    : "아직 상태를 확인하지 못했습니다.";
  if (err) {
    const why = err.kind === "limit" ? "GitHub 조회 한도에 도달했습니다."
      : err.kind === "network" ? "GitHub에 연결하지 못했습니다. 인터넷 연결을 확인하세요."
      : err.kind === "data" ? "GitHub 응답을 읽지 못했습니다."
      : `GitHub가 오류를 반환했습니다(${err.kind}).`;
    return `${why} ${old}`;
  }
  return feed.readAt && now - feed.readAt > OLD ? `오래된 정보입니다. ${old}` : null;
}

function show(id, message) { $(id).hidden = !message; $(id).textContent = message || ""; }

function render() {
  const now = Date.now(), problem = problemText(now);
  if ($("problem").textContent !== (problem || "")) show("problem", problem);
  document.body.classList.toggle("old", Boolean(problem));
  // GitHub asks clients not to keep calling while a limit is in force.
  $("refresh").disabled = busy || feed.error?.until > now;
  $("checked").textContent = busy ? "조회 중입니다."
    : `${feed.readAt ? `마지막 조회 성공 ${clock(feed.readAt)}` : "조회하지 못함"}${
      nextAt ? ` · 다음 조회 ${clock(nextAt)}` : ""} (한국 시각)`;
  if (!feed.readAt) return;

  const { cards, broken } = build(feed.issues, feed.comments.values(), now);
  show("missing", [broken ? `읽지 못한 실행 기록이 ${broken}건 있습니다.` : "",
    feed.truncated ? "기록이 많아 오래된 일부는 표시하지 않았습니다." : ""].join(" ").trim());
  const of = name => name === "all" ? cards : cards.filter(c => c.status.tab === name);
  tab ??= ["active", "decide", "trouble", "done", "all"].find(name => of(name).length) || "all";
  const focused = document.activeElement?.id;
  $("tabs").replaceChildren(...TABS.map(([name, label]) => {
    const button = el("button", { type: "button", id: `tab-${name}`,
      className: of(name).length ? name : "", "aria-pressed": String(name === tab) }, `${label} ${of(name).length}`);
    button.addEventListener("click", () => { tab = name; render(); });
    return button;
  }));
  $("cards").replaceChildren(...(of(tab).length ? of(tab).map(c => card(c, now))
    : [el("p", { className: "empty" }, EMPTY[tab])]));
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

$("refresh").addEventListener("click", () => load(true));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearTimeout(timer); nextAt = null; return; }
  // Returning to the app must not get around the pause that a limit asked for.
  const last = feed.error ? null : feed.readAt;
  if (!busy && last && Date.now() - last > 60e3) load(); else if (!busy) { plan(); render(); }
});
window.addEventListener("online", () => { if (feed.error?.kind === "network") load(); });
setInterval(() => { if (!document.hidden && !busy) render(); }, 30e3);

let prompt = null;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  prompt = event;
  $("install").hidden = false;
});
$("install").addEventListener("click", () => { prompt?.prompt(); $("install").hidden = true; });
window.addEventListener("appinstalled", () => { $("install").hidden = true; });

$("demo").hidden = !isDemo;
navigator.serviceWorker?.register("sw.js").catch(() => {}); // The page works without it.
load();
