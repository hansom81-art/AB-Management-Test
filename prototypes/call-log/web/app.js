import { byDay, companies, contacts, dueNote, openGroups, read, search, today, warnings } from "./model.js";
import { Session } from "./session.js";

const $ = id => document.getElementById(id);
const TABS = [["days", "통화"], ["open", "미결"], ["search", "찾기"]];
const WHY = {
  expired: "사용 시간이 끝나 잠갔습니다. 다시 열어 주세요.",
  ended: "로그아웃했습니다.",
  unconfirmed: "화면은 지웠지만 서버에 연결하지 못해 로그아웃을 확인하지 못했습니다. 연결된 뒤 다시 열어 로그아웃해 주세요.",
};
const OFFLINE = "서버에 연결하지 못했습니다. 기록은 이 기기에 저장하지 않으므로 인터넷이 필요합니다.";
const PROBLEM = {
  ref: "참조 ID 형식 오류", time: "통화 시각 오류", due: "기한 형식 오류", field: "항목 형식 오류", format: "통화 형식 오류",
  conflict: "같은 수정 번호에 다른 내용", private: "개인·보류 통화에 내용이 들어 있어 뺌",
};
const STATE = { open: "미결", done: "완료", moved: "후속 조치로 이어짐" };

// Calls live only in these variables and in the page itself.
let data = null, got = 0, tab = "days", asked = {}, prompt = null, busy = false;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter(c => c !== null && c !== undefined));
  return node;
}
const button = (text, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, text);
const soft = text => el("p", { className: "soft" }, text);
const format = (options, value) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", ...options }).format(new Date(value));
const longDay = day => format({ month: "long", day: "numeric", weekday: "short" }, `${day}T12:00:00+09:00`)
  .replace(/ ?\(?([월화수목금토일])\)?$/, " ($1)");
const moment = value => format({ month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, value);
const clock = value => format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, value);

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function wipe(reason) {
  data = null;
  asked = {};
  tab = "days";
  for (const id of ["view", "tabs", "fresh"]) $(id).replaceChildren();
  $("opened").hidden = true;
  $("locked").hidden = false;
  $("why").textContent = WHY[reason] || "잠겨 있습니다.";
  notice("");
}

const session = new Session({ onLock: wipe });

const who = call => [call.company || "업체 미상", call.contact || "담당자 미상"].join(" · ");

function dueLine({ due, state }) {
  if (!due) return el("span", {}, "기한 없음");
  const note = state === "open" ? dueNote(due, today(Date.now())) : ""; // Finished work is never late.
  const parts = [due.date ? longDay(due.date) : null, due.said ? `“${due.said}”` : null].filter(Boolean).join(" ");
  return el("span", {}, `${due.status === "confirmed" ? "확정 기한" : "미확정 기한"} ${parts} `,
    note ? el("span", { className: `badge ${note.endsWith("지남") ? "late" : ""}` }, note) : null);
}

const owner = task => task.owner ? el("span", { className: "whole" }, ` · 할 사람: ${task.owner}`) : null;

const section = (name, items) => items.length
  ? el("section", {}, el("h3", {}, name), el("ul", {}, items.map(i => el("li", {}, i)))) : null;

const taskLine = (task, lead) => [
  el("span", { className: task.state === "open" ? "" : "done" }, [lead, task.text].filter(Boolean).join(" ")), " ",
  el("span", { className: "badge" }, STATE[task.state]),
  task.state === "open" || task.due ? el("div", { className: "soft" }, dueLine(task), owner(task)) : null];

function row(call) {
  const open = [...call.requests, ...call.followups].filter(t => t.state === "open").length;
  return el("details", { className: "call", id: `call-${call.ref}` },
    el("summary", {},
      el("span", { className: "row" }, el("strong", {}, call.time), who(call),
        call.kind === "mixed" ? el("span", { className: "badge" }, "혼합") : null,
        open ? el("span", { className: "badge" }, `미결 ${open}`) : null),
      el("span", {}, call.summary || "요약 없음")),
    el("div", { className: "body" },
      call.outdated ? el("p", { className: "warn" }, "최신 수정본에 오류가 있어 이전 내용을 표시합니다.") : null,
      section("결정사항", call.decisions),
      section("요청사항", call.requests.map(t => el("div", {}, taskLine(t, t.by === "us" ? "[우리가 요청]" : "[요청받음]")))),
      section("후속 조치", call.followups.map(t => el("div", {}, taskLine(t)))),
      call.withheld ? soft(`개인 또는 민감정보로 분류된 항목 ${call.withheld}개를 뺐습니다.`) : null,
      soft(`원본 참조 ${call.ref}`)));
}

const dayList = calls => byDay(calls).map(d => el("section", { className: "day" }, el("h2", {}, longDay(d.day)), d.calls.map(row)));

function jump(call) {
  show("days");
  const target = $(`call-${call.ref}`);
  target.open = true;
  target.scrollIntoView({ block: "center" });
  target.querySelector("summary").focus({ preventScroll: true });
}

const VIEWS = {
  days: () => dayList(data.calls),
  open: () => openGroups(data.open).map(group => el("section", { className: "group" },
    el("h2", {}, `${group.name} ${group.tasks.length}`),
    group.tasks.map(task => el("article", { className: "card" },
      el("p", { className: "soft" }, `${task.type} · ${who(task.call)}`),
      el("p", {}, task.text),
      el("p", { className: "soft" }, dueLine(task), owner(task)),
      button(`${longDay(task.call.day)} 통화 보기`, () => jump(task.call), { className: "link" }))))),
  search: () => {
    const results = el("div", { id: "results" });
    const fill = () => {
      const found = search(data.calls, asked);
      results.replaceChildren(el("p", { className: "soft", role: "status" }, `통화 ${found.length}건`), ...dayList(found));
    };
    // Kept out of the address bar, browser history and the online spell checker.
    const box = el("input", { type: "search", value: asked.words || "", autocomplete: "off", spellcheck: false,
      placeholder: "낱말로 찾기", oninput: e => { asked.words = e.target.value; fill(); } });
    box.setAttribute("aria-label", "낱말로 찾기");
    const choice = (key, all, options) => {
      const list = el("select", { onchange: e => { asked[key] = e.target.value; fill(); } },
        el("option", { value: "" }, all), options.map(o => el("option", { value: o.value }, o.label)));
      list.setAttribute("aria-label", all);
      // A choice that a refresh removed must not keep filtering unseen.
      if (!options.some(o => o.value === asked[key])) asked[key] = "";
      list.value = asked[key];
      return list;
    };
    const pick = el("div", { className: "pick" }, box,
      choice("company", "모든 업체", companies(data.calls).map(c => ({ value: c, label: c }))),
      choice("contact", "모든 담당자", contacts(data.calls)));
    fill();
    return [pick, results];
  },
};

function show(next) {
  tab = next;
  $("tabs").replaceChildren(...TABS.map(([id, name]) => {
    const b = button(id === "open" ? `${name} ${data.open.length}` : name, () => { show(id); scrollTo(0, 0); }, { id: `tab-${id}` });
    if (id === tab) b.setAttribute("aria-current", "page");
    return b;
  }));
  const parts = VIEWS[tab]();
  $("view").replaceChildren(...(parts.length ? parts : [soft(tab === "open" ? "미결 항목이 없습니다." : "표시할 통화가 없습니다.")]));
}

function freshness(failed) {
  const doubts = [data.problems.length ? `갱신 오류 ${data.problems.length}건` : null,
    data.held.length ? `분류 보류 ${data.held.length}건` : null].filter(Boolean);
  $("fresh").replaceChildren(
    el("div", { className: "row" },
      el("span", { id: "asof" }, `마지막 갱신 ${data.data_at ? moment(data.data_at) : "없음"}`),
      button("새로고침", refresh, { id: "refresh" })),
    ...[failed ? `새로고침하지 못했습니다. ${clock(got)}에 불러온 내용입니다.` : null, ...warnings(data, Date.now())]
      .filter(Boolean).map(text => el("p", { className: "warn", role: "status" }, text)),
    ...(doubts.length ? [el("details", { id: "doubts" }, el("summary", {}, doubts.join(" · ")), el("div", {},
      section("갱신 오류", data.problems.map(p => `${PROBLEM[p.code] || "알 수 없는 오류"}${p.ref ? ` (${p.ref})` : ""}`)),
      section("분류 보류: 업무인지 정해지지 않아 내용을 숨김", data.held.map(h => `${moment(h.at)} (${h.ref})`))))] : []));
}

async function refresh() {
  if (!data || busy) return;
  busy = true;
  $("refresh").disabled = true;
  try {
    const reply = await session.load();
    if (reply) accept(reply);
    else if (data) session.lock("expired");
  } catch {
    if (data) freshness(true); // Still allowed until the session's own end.
  } finally {
    busy = false;
    if ($("refresh")) $("refresh").disabled = false;
  }
}

function accept(reply) {
  try {
    data = read(reply);
    got = Date.now();
    $("locked").hidden = true;
    $("opened").hidden = false;
    notice("");
    const opened = [...document.querySelectorAll("details[open]")].map(d => d.id);
    freshness(false);
    show(tab);
    for (const id of opened) if ($(id)) $(id).open = true; // A refresh must not close what is being read.
    return true;
  } catch (error) {
    session.lock();
    // Only messages written in model.js are shown; anything else could quote the data.
    notice(/^[가-힣]/.test(error.message) ? error.message : "기록을 표시하지 못했습니다.");
    return false;
  }
}

async function enter() {
  try {
    const reply = await session.load();
    return reply ? accept(reply) : false;
  } catch {
    session.lock();
    notice(OFFLINE);
    return false;
  }
}

$("login").onclick = async () => {
  $("login").disabled = true;
  try {
    await session.start();
    if (!await enter() && $("notice").hidden) notice("열지 못했습니다. 다시 로그인해 주세요.");
  } catch {
    notice(OFFLINE);
  } finally {
    $("login").disabled = false;
  }
};
$("logout").onclick = () => session.end();

// Hidden pages are covered, and stay covered until the server confirms the session again.
document.addEventListener("visibilitychange", async () => {
  if (!data) return;
  if (document.hidden) { document.body.classList.add("covered"); return; }
  if (await session.check()) refresh();
  if (!document.hidden) document.body.classList.remove("covered");
});
for (const kind of ["pointerdown", "keydown", "scroll"]) {
  addEventListener(kind, () => session.touch(), { passive: true, capture: true });
}
setInterval(() => session.tick(), 1000);
// The browser may keep a left page in memory for the back button.
addEventListener("pagehide", () => { if (data) session.lock(); });
addEventListener("pageshow", event => { if (event.persisted) enter(); });

addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  prompt = event;
  $("install").hidden = false;
});
$("install").onclick = async () => {
  $("install").hidden = true;
  await prompt?.prompt();
  prompt = null;
};
addEventListener("appinstalled", () => { $("install").hidden = true; });

navigator.serviceWorker?.register("sw.js").catch(() => {});
enter();
