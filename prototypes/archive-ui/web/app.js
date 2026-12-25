import { byDay, read, search } from "./model.js";
import { Session } from "./session.js";

const $ = id => document.getElementById(id);
const TABS = [["days", "연대기"], ["repeats", "반복"], ["search", "찾기"],
  ["reflections", "성찰"], ["phrases", "간직한 말"]];
const WHY = {
  expired: "사용 시간이 끝나 잠갔습니다. 다시 열어 주세요.",
  ended: "로그아웃했습니다.",
  unconfirmed: "화면은 지웠지만 서버에 연결하지 못해 로그아웃을 확인하지 못했습니다. 연결된 뒤 다시 열어 로그아웃해 주세요.",
};
const OFFLINE = "서버에 연결하지 못했습니다. 기록은 이 기기에 저장하지 않으므로 인터넷이 필요합니다.";
const AUTHOR = { user: "나", assistant: "AI 답변" };

// Records live only in these variables and in the page itself.
let archive = null, tab = "days", words = "", passage = "", label = "", doomed = null, prompt = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}
const button = (text, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, text);
const longDay = d => !d ? "날짜 없음" : new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short", timeZone: "UTC" })
  .format(new Date(`${d}T00:00:00Z`)).replace(/ ([월화수목금토일])$/, " ($1)");

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

function wipe(reason) {
  archive = null;
  words = passage = label = "";
  tab = "days";
  doomed = null;
  $("ask").close();
  $("view").replaceChildren();
  $("tabs").replaceChildren();
  $("opened").hidden = true;
  $("locked").hidden = false;
  $("why").textContent = WHY[reason] || "잠겨 있습니다.";
  notice("");
}

const session = new Session({ onLock: wipe });

const source = record => record
  ? button(`${longDay(record.day)} 원문`, () => jump(record.id), { className: "link" })
  : el("p", { className: "soft" }, "원문은 지금 연대기에 없습니다.");
const who = record => (record && AUTHOR[record.author]) || "작성자 알 수 없음";

function chips(names, all, current, pick) {
  const list = ["", ...names].map(name => {
    const chip = button(name || all, () => {
      for (const c of list) c.setAttribute("aria-pressed", String(c === chip));
      pick(name);
    });
    chip.setAttribute("aria-pressed", String(name === current));
    return chip;
  });
  return el("div", { className: "row chips" }, ...list);
}

function jump(id) {
  show("days");
  const target = $(`record-${id}`);
  target.scrollIntoView({ block: "center" });
  target.focus({ preventScroll: true });
}

function entry(record) {
  return el("article", { className: `entry ${record.author === "user" ? "mine" : "reply"}`, id: `record-${record.id}`, tabIndex: -1 },
    el("p", { className: "who" }, who(record)),
    el("p", { className: "text" }, record.text),
    record.omitted ? el("p", { className: "soft" }, `첨부 ${record.omitted}개는 보관하지 않았습니다.`) : null,
    el("div", { className: "row foot" },
      el("span", { className: "soft" }, record.passages.join(" · ")),
      session.readOnly ? null
        : button("삭제", () => { doomed = record.id; $("ask").showModal(); }, { className: "link quiet" })));
}

const dayList = records => byDay(records).map(d =>
  el("section", { className: "day" }, el("h2", {}, longDay(d.day)), ...d.records.map(entry)));

const VIEWS = {
  days: () => dayList(archive.records),
  repeats: () => [
    ...archive.repeats.map(r => el("section", { className: "card" },
      el("h2", {}, r.text),
      el("p", { className: "soft" }, `같은 질문을 ${r.days}일에 걸쳐 했습니다.`),
      el("div", { className: "compare" }, ...r.records.map(({ record, next }) => el("blockquote", {},
        source(record),
        next ? el("p", { className: "who" }, `이어진 글 · ${who(next)}`) : null,
        next ? el("p", { className: "text" }, next.text) : null))))),
    archive.passages.length ? el("h2", { className: "part" }, "다시 찾은 본문") : null,
    ...archive.passages.map(p => el("section", { className: "card" },
      el("h2", {}, `${p.name}장`),
      el("p", { className: "soft" }, `질문이나 글에서 언급한 날 ${p.days}일`),
      el("div", { className: "row" }, ...p.records.map(source)))),
  ],
  search: () => {
    const results = el("div", { id: "results" });
    const fill = () => {
      const found = search(archive.records, words, passage);
      results.replaceChildren(el("p", { className: "soft", role: "status" }, `기록 ${found.length}개`), ...dayList(found));
    };
    // Kept out of the address bar, browser history and the online spell checker.
    const box = el("input", { type: "search", value: words, autocomplete: "off", spellcheck: false,
      placeholder: "낱말로 찾기", oninput: e => { words = e.target.value; fill(); } });
    box.setAttribute("aria-label", "낱말로 찾기");
    fill();
    return [box, chips(archive.passages.map(p => p.name), "모든 본문", passage, p => { passage = p; fill(); }), results];
  },
  reflections: () => [
    ...archive.marks.filter(m => m.reflection).map(m => el("section", { className: "card" },
      el("p", { className: "who" }, `내가 적은 성찰 · ${longDay(m.day)}`),
      el("p", { className: "text" }, m.reflection), source(m.record))),
    archive.inferences.length ? el("h2", { className: "part" }, "AI의 추론") : null,
    archive.inferences.length ? el("p", { className: "soft" }, "사실이 아니라 기록을 읽은 한 가지 추측입니다. 근거를 직접 확인해 주세요.") : null,
    ...archive.inferences.map(i => el("section", { className: "card note" },
      el("p", { className: "text" }, i.text),
      i.stale ? el("p", { className: "soft" }, "근거 원문이 바뀌어 지금은 맞지 않을 수 있습니다.") : null,
      ...i.evidence.map(e => el("blockquote", {}, el("p", {}, `“${e.quote}”`), source(e.record))))),
  ],
  phrases: () => {
    const list = el("div", { id: "phrases" });
    const fill = () => list.replaceChildren(...archive.marks.filter(m => m.quote && (!label || m.label === label))
      .map(m => el("section", { className: "card phrase" },
        el("p", { className: "text" }, m.quote),
        el("p", { className: "who" }, [who(m.record), m.label].filter(Boolean).join(" · ")),
        m.source_changed ? el("p", { className: "soft" }, "표시한 뒤 원문이 바뀌었습니다.") : null,
        source(m.record))));
    fill();
    return archive.marks.some(m => m.quote)
      ? [archive.labels.length ? chips(archive.labels, "모두", label, l => { label = l; fill(); }) : null, list] : [];
  },
};

function show(next) {
  tab = next;
  $("tabs").replaceChildren(...TABS.map(([id, name]) => {
    const b = button(name, () => { show(id); scrollTo(0, 0); });
    if (id === tab) b.setAttribute("aria-current", "page");
    return b;
  }));
  const parts = VIEWS[tab]().filter(Boolean);
  $("view").className = tab;
  $("view").replaceChildren(...(parts.length ? parts : [el("p", { className: "soft" }, "아직 없습니다.")]));
}

async function enter() {
  let data;
  try {
    data = await session.load();
  } catch {
    session.lock();
    notice(OFFLINE);
    return false;
  }
  if (!data) return false;
  try {
    archive = read(data);
    $("locked").hidden = true;
    $("opened").hidden = false;
    notice("");
    show(tab);
    return true;
  } catch (error) {
    session.lock();
    // Only messages written in model.js are shown; anything else could quote the data.
    notice(/^[가-힣]/.test(error.message) ? error.message : "기록을 표시하지 못했습니다.");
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
$("keep").onclick = () => $("ask").close();
$("erase").onclick = async () => {
  const id = doomed;
  $("ask").close();
  try {
    // Reloaded rather than edited here, so the screen shows what the server really kept.
    if (await session.remove(id)) await enter();
  } catch {
    notice("삭제를 확인하지 못했습니다. 다시 열어 기록이 남아 있는지 확인해 주세요.");
  }
};

// Hidden pages are covered, and stay covered until the server confirms the session again.
document.addEventListener("visibilitychange", async () => {
  if (!archive) return;
  if (document.hidden) { document.body.classList.add("covered"); return; }
  await session.check();
  if (!document.hidden) document.body.classList.remove("covered");
});
for (const kind of ["pointerdown", "keydown", "scroll"]) {
  addEventListener(kind, () => session.touch(), { passive: true, capture: true });
}
setInterval(() => session.tick(), 1000);
// The browser may keep a left page in memory for the back button.
addEventListener("pagehide", () => { if (archive) session.lock(); });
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
