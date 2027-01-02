import { snapshot, plans, records } from "./source.js";
import { AREAS, HUBS, days, place, when } from "./model.js";
import { badge, el, soft } from "./ui.js";
import { links } from "./links.js";
import { planner } from "./planner.js";
import { RECORDS, card, connect, handed, ledgerLink, lent, planApp, receiveBoard, recordApp, systems } from "./systems.js";
import * as work from "./work.js";

const $ = id => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
// One set of thin line icons, drawn for this app on a 24px grid.
const ICONS = {
  work: "M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6v4H9zM8.5 14l2.5 2.5 4.5-5",
  projects: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  lab: "M9.5 3h5M10.5 3v6.5L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L13.5 9.5V3M7.8 15h8.4",
  library: "M12 6.5C10 5 7 4.5 3.5 4.5v13.5c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2V4.5C17 4.5 14 5 12 6.5zM12 6.5V20",
  status: "M4 4.5h16v11H4zM9 20h6M12 15.5V20M4 8.5h16M9.5 8.5v7",
  mine: "M3.5 4.5h17v4h-17zM5 8.5v11h14v-11M9.5 12.5h5",
  manage: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
};
let offer = null;
const MINE = "이과장";
const chosen = { who: "", origin: "" };

function icon(name) {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" })) svg.setAttribute(key, value);
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** The owner's private records (#392): one press opens the owner's own web app in this window. Google asks who it is; nothing of it is shown or kept here. */
function mineCard(said) {
  const app = () => recordApp("");
  return straight(el("a", { class: "item own", href: app() ?? "#mine" }, icon("mine"), el("span", { class: "words" }, el("strong", {}, MINE),
    soft(app() ? "내 통화 요약, 업무 기록, 자료, 일정" : "내 업무 아카이브 · 이 기기에서 한 번 연결"))), app, "#mine", `${MINE} 자료를`, said);
}
/** A card that opens an address of this device in this window, or the place to register it. */
function straight(card, address, otherwise, what, said) {
  card.addEventListener("click", event => {
    const now = address(); // it may have been registered or taken away in another window since
    card.setAttribute("href", now ?? otherwise);
    said.hidden = !now || navigator.onLine;
    if (said.hidden) return;
    event.preventDefault();
    said.textContent = `인터넷에 연결되어 있지 않아 ${what} 열지 못했습니다. 연결한 뒤 다시 눌러 주세요.`;
  });
  return card;
}
/** Where this device does not know the owner's records yet. No example stands in for them. */
function mine() {
  const other = lent(), state = el("p", { class: "notice" }), how = soft("주소는 이미 연결된 기기의 ‘이과장’ 연결 화면에서 ‘다른 기기로 주소 보내기’로 보내거나, 비공개 앱을 열고 주소창에서 복사합니다.");
  const tell = ({ days }) => {
    how.hidden = !!days;
    state.textContent = days ? "이 기기에 연결되어 있습니다. 홈에서 ‘이과장’을 한 번 누르면 바로 열립니다."
      : "이 기기에는 아직 연결되지 않았습니다. 자료가 없다는 뜻이 아닙니다. 이미 쓰고 있는 비공개 앱의 주소를 한 번만 등록하면 됩니다. 다시 설치하지 않습니다.";
  };
  return [el("div", { class: "head" }, el("a", { class: "up", href: "#home" }, "‹ 홈"), el("h2", { class: "title" }, MINE),
      soft("업무 통화 요약, 날짜별 업무 기록, 자료와 사진의 출처, 업무 지식, 할 일과 일정을 날짜와 낱말로 찾는 본인 전용 공간입니다.")),
    ...(other ? [] : [state]), card(RECORDS, tell, givenMine), ...(other ? [] : [how]),
    el("p", { class: "soft" }, "본인의 Google 계정으로 로그인해야 열립니다. ‘본인만 볼 수 있습니다’나 권한이 없다는 화면이 나오면 다른 계정으로 로그인된 것이니 계정을 바꿔 주세요. 이 공개 화면에는 자료가 표시되거나 저장되지 않습니다.")];
}
/** One press hands the ledger to the owner's other device, where one press keeps and opens it (#394). Only where this device knows the ledger. */
function shareLedger() {
  const button = el("button", { type: "button" }, "내 다른 기기로 대장 보내기"), said = el("div", { role: "status", class: "soft" }), box = el("div", { class: "bar share-ledger", hidden: "" }, button, said);
  let url = null;
  ledgerLink().then(link => { url = link; box.hidden = !link; });
  button.addEventListener("click", async () => {
    try {
      if (navigator.share) await navigator.share({ url }); else await navigator.clipboard.writeText(url);
      said.textContent = `${navigator.share ? "보냈습니다" : "링크를 복사했습니다"}. 다른 기기에서 열고 ‘저장하고 대장 열기’를 한 번 누르면 대장이 나옵니다. 비공개 주소가 들어 있으니 본인에게만 보내세요.`;
    } catch (error) {
      if (error.name === "AbortError") return;
      const field = el("input", { type: "text", readonly: "", "aria-label": "대장 링크" });
      field.value = field.defaultValue = url; // nothing typed here could be lost (update.js)
      said.replaceChildren("복사해서 본인에게만 보내세요.", field);
      field.select();
    }
  });
  return box;
}

function home() {
  const shown = snapshot(), all = days(shown.cases), real = planApp(), said = el("p", { class: "notice", role: "status", hidden: "" });
  const others = month => [...all].filter(([d]) => d.startsWith(month)).flatMap(([d, list]) => list.filter(e => e.plan && e.case.stage !== "done")
    .map(e => ({ day: d, id: e.case.id, title: e.plan.text === e.case.title ? e.case.title : `${e.case.title}: ${e.plan.text}`, href: `#work/cases/${e.case.id}` })));
  return [el("div", { class: "home" },
    el("div", { class: "head" }, el("p", { class: "eyebrow" }, "AI FACILITY CREW"), el("h2", { class: "title" }, "함께 만드는 더 나은 업무.")),
    el("div", { class: "cards" }, ...Object.entries(HUBS).map(([id, h]) =>
      // The ledger alone, over the whole window of this app (#360). claude.ai would show its chat beside it, so no press leads there (#394).
      el("a", { class: "item", href: id === "status" ? "#ledger" : `#${id}` }, icon(id), el("span", { class: "words" }, el("strong", {}, h.name), soft(id === "status" ? "부서별 업무 요청 대장" : h.text))))),
    el("div", { class: "cards" }, mineCard(said)),
    said,
    el("div", { class: "main-plan" }, planner({ store: plans, others, cases: shown.cases, hint: "업무 통화와 업무 채팅에서 확인한 일정은 비공개 업무자료에서 확인하세요.",
      under: d => el("a", { class: "more", href: `#records/${d}` }, "이 날의 개인 업무자료") }),
      el("a", { class: "button", href: "#records" }, "내 업무 통화·채팅 기록"),
      el("a", { class: "button", href: "#status" }, "업무일지·프로젝트"),
      real ? el("a", { class: "button", href: real, target: "_blank", rel: "noopener noreferrer" }, "실제 공동 일정 열기") : el("a", { class: "button", href: "plan/" }, "실제 공동 일정 준비하기")),
    shareLedger(),
    el("a", { class: "button staff-door", href: "staff/" }, "직원 로그인 (Google)"))];
}
const menu = list => el("ul", { class: "list" }, list.map(([href, name, text]) => el("li", {}, el("a", { class: "row", href }, el("span", { class: "words" }, el("strong", {}, name), soft(text))))));
const hub = id => [el("div", { class: "head" }, el("h2", { class: "title" }, HUBS[id].name), el("p", { class: "soft" }, HUBS[id].text)),
  ...(id === "status" ? systems(given) : links()), el("h3", {}, "하위 메뉴"), menu(HUBS[id].list)];

function record(r) {
  return el("li", {}, el("details", {},
    el("summary", {}, el("span", { class: "words" }, badge([r.kind ?? "공유 승인됨", ""]), el("strong", {}, r.title), soft(`담당 ${r.owner}`))),
    el("div", { class: "body" }, el("p", {}, r.summary),
      r.approved ? el("p", { class: "soft" }, `공유 승인: ${r.approved.by} · ${when(r.approved.at)}`) : null,
      r.updated ? el("p", { class: "soft" }, `고친 시각: ${when(r.updated)}`) : null)));
}
const none = id => el("div", { class: "panel empty" }, icon(id), el("p", {}, AREAS[id].none));

function area(where) {
  const shown = snapshot(), { area: id, view } = where;
  if (view === "case") {
    return work.detail(shown, where.id, id === "projects" ? { href: "#projects", name: AREAS.projects.name } : { href: "#work/cases", name: "안건" });
  }
  const [up, { tab }] = Object.entries(HUBS).find(([, h]) => h.under.includes(id));
  const head = el("div", { class: "head" }, el("a", { class: "up", href: `#${up}` }, `‹ ${tab}`), el("h2", { class: "title" }, AREAS[id].name), el("p", { class: "soft" }, AREAS[id].text));
  if (id === "work" && view === "requests") return [head, ...work.requests(shown)];
  if (id === "work") {
    const change = (key, value) => { chosen[key] = value; draw(); $("view").querySelector(`[data-key="${key}"]`).focus(); };
    return [head, ...(view === "cases" ? work.cases(shown, chosen, change) : work.calendar(shown, where, chosen, change))];
  }
  // A project is a case of the kind "dev", so its progress is written once and is on the calendar too.
  const list = id === "projects" ? shown.cases.filter(c => c.kind === "dev").map(c => work.item(c, shown.today, `#projects/${c.id}`)) : shown[id].map(record);
  return [head, list.length ? el("ul", { class: "list" }, list) : none(id)];
}

let given = null, givenMine = null, before = { href: "#home", name: "홈" }; // where the ledger was opened from
function draw() {
  const distribution = receiveBoard(location.hash);
  if (distribution !== null) history.replaceState(history.state, "", "#home");
  given = handed(location.hash);
  if (given !== null) history.replaceState(null, "", "#status"); // the addresses do not stay in the address bar
  givenMine = handed(location.hash, "mine");
  if (givenMine !== null) history.replaceState(null, "", "#mine");
  const sent = handed(location.hash, "ledger");
  if (sent !== null) history.replaceState(null, "", "#ledger");
  const where = location.hash === "#mine" ? { area: "mine" } : location.hash === "#ledger" ? { area: "ledger" } : place(location.hash), now = where.area; // not in model.js: the private apps carry a copy of it
  $("tabs").replaceChildren(el("a", { href: "#home", ...(now === "home" ? { "aria-current": "page" } : {}) }, "홈"));
  $("view").replaceChildren(...(now === "home" ? home() : now === "records" ? records(where) : now === "mine" ? mine() : now === "ledger" ? [connect(before, sent)] : HUBS[now] ? hub(now) : area(where)));
  if (distribution) $("view").prepend(el("p", { class: "notice", role: "alert" }, distribution));
  if (now !== "ledger") before = { href: location.hash || "#home", name: AREAS[now]?.name ?? HUBS[now]?.tab ?? (now === "records" ? "개인 업무자료" : now === "mine" ? MINE : "홈") };
  document.title = now === "home" ? "AB WORKSPACE" : `${(AREAS[now] ?? HUBS[now])?.name ?? (now === "ledger" ? "업무 대장" : now === "mine" ? MINE : "날짜별 개인 업무자료")} · AB WORKSPACE`;
}

addEventListener("hashchange", () => {
  draw();
  const { view, day } = place(location.hash);
  if (view === "calendar" && day) { // stay at the calendar and go to the chosen day
    $("day").focus({ preventScroll: true });
    return $("day").scrollIntoView({ block: "nearest" });
  }
  scrollTo(0, 0);
  $("view").focus({ preventScroll: true });
});
addEventListener("beforeinstallprompt", event => { event.preventDefault(); offer = event; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").addEventListener("click", () => { offer?.prompt(); offer = null; $("install").hidden = true; });
draw();
