import example, { incoming, schedule } from "./demo.js";
import journal from "./journal.js";
import { AREAS, HUBS, add, days, empty, open, place, take, when } from "./model.js";
import { badge, el, soft } from "./ui.js";
import { links } from "./links.js";
import { planner } from "./planner.js";
import { judge, replay } from "./schedule.js";
import collected from "./recorddemo.js";
import { planSync } from "./recordplan.js";
import { replayDays } from "./records.js";
import { recorder } from "./recordview.js";
import { boardApp, connect, handed, planApp, recordApp, requestApp, systems } from "./systems.js";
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
  manage: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
};
const unsaved = () => document.documentElement.setAttribute("data-unsaved", ""); // an example kept in memory only: update.js does not reload over it
let data = take(example, journal).data, sample = true, offer = null;
const chosen = { who: "", origin: "" };

function icon(name) {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" })) svg.setAttribute(key, value);
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

// The public trial's schedule: made-up, in memory, gone after a reload. The real one is prototypes/shared-schedule.
const plans = { ...replay(schedule), ops: [...schedule], me: { name: "팀원 A", role: "member" }, team: example.people.map(p => p.name),
  now: () => `${example.today} 09:00`,
  async save(op) {
    const record = { ...op, by: plans.me.name, via: "app", at: new Date().toISOString() }, found = judge(plans.events, record);
    if (!found.event) return { ok: false, ...found };
    plans.ops.push(record);
    unsaved();
    Object.assign(plans, replay(plans.ops));
    return { ok: true };
  } };

// Made-up personal records, in memory too. The real ones are in the owner's private sheet: prototypes/work-records.
const notes = { ...replayDays(collected), ops: [...collected], since: "2026-12-19", today: () => example.today,
  async save({ id, day, ...fix }) {
    const ops = [...notes.ops, { id, day, how: "fix", at: new Date().toISOString(), body: JSON.stringify({ synthetic: true, ...fix }) }], next = replayDays(ops), bad = next.odd.find(o => o.id === id);
    if (bad) return { ok: false, why: bad.why };
    Object.assign(notes, next, { ops });
    unsaved();
    follow();
    return { ok: true };
  } };
/** As in the private app: settled schedules of the records go to the shared schedule by themselves. */
function follow() {
  const { ops, marks } = planSync(notes.days, plans.ops, plans.me.name, new Date().toISOString());
  plans.ops.push(...ops);
  Object.assign(plans, replay(plans.ops));
  notes.marks = marks;
}
follow();
const outside = (href, text) => el("a", { class: "button", href, target: "_blank", rel: "noopener noreferrer" }, text);
function records({ day }) {
  follow(); // the calendar may have been changed meanwhile
  return [el("div", { class: "head" }, el("a", { class: "up", href: "#manage" }, "‹ 통합관리"), el("h2", { class: "title" }, "날짜별 개인 업무자료"),
      el("p", { class: "soft" }, "날짜마다 GPT가 모은 업무 대화, 업무 검색, 조치, 후속 일정. 실제 자료는 본인만 여는 비공개 앱에 있습니다."),
      recordApp("") ? null : el("a", { class: "button", href: "records/" }, "실제 자료 준비하기")),
    recorder({ store: notes, start: day, hint: "예시 자료입니다. 여기서 고친 것은 저장되지 않습니다.", moved: d => history.replaceState(null, "", `#records/${d}`),
      beside: d => (recordApp(d) ? outside(recordApp(d), "이 날의 실제 자료 열기") : null) })];
}

/**
 * One press opens the owner's Claude artifact itself, in this window, so that going back leads here (#377). How claude.ai lays out its page is up to claude.ai.
 * Where this device does not know it, #ledger shows Google's ledger, or takes an address once (#358, #360).
 */
function ledgerCard(h, said) {
  const board = boardApp();
  const card = el("a", { class: "item", href: board ?? "#ledger" }, icon("status"), el("span", { class: "words" }, el("strong", {}, h.name),
    soft(`부서별 업무 요청 대장${board ? "(Claude 아티팩트)" : ""}. 업무일지 등은 ‘업무현황’ 탭`)));
  card.addEventListener("click", event => {
    const now = boardApp(); // it may have been registered or taken away in another window since
    card.setAttribute("href", now ?? "#ledger");
    said.hidden = !now || navigator.onLine;
    if (said.hidden) return;
    event.preventDefault();
    said.textContent = "인터넷에 연결되어 있지 않아 업무 대장을 열지 못했습니다. 연결한 뒤 다시 눌러 주세요.";
  });
  return card;
}
/** Shown where the press leads to Google's ledger, because this device does not know the artifact. */
function artifactDoor() {
  const door = el("a", { class: "button artifact-door", href: "#connect", hidden: "" }, "Claude 아티팩트로 바로 열리게 연결하기");
  if (!boardApp()) requestApp().then(app => { door.hidden = !app; });
  return door;
}
function home() {
  const shown = open(data), all = days(shown.cases), real = planApp(), said = el("p", { class: "notice", role: "status", hidden: "" });
  const others = month => [...all].filter(([d]) => d.startsWith(month)).flatMap(([d, list]) => list.filter(e => e.plan && e.case.stage !== "done")
    .map(e => ({ day: d, id: e.case.id, title: e.plan.text === e.case.title ? e.case.title : `${e.case.title}: ${e.plan.text}`, href: `#work/cases/${e.case.id}` })));
  return [el("div", { class: "home" },
    el("div", { class: "head" }, el("p", { class: "eyebrow" }, "AI FACILITY CREW"), el("h2", { class: "title" }, "함께 만드는 더 나은 업무.")),
    el("div", { class: "cards" }, ...Object.entries(HUBS).map(([id, h]) =>
      id === "status" ? ledgerCard(h, said) : el("a", { class: "item", href: `#${id}` }, icon(id), el("span", { class: "words" }, el("strong", {}, h.name), soft(h.text))))),
    said, artifactDoor(),
    el("div", { class: "main-plan" }, planner({ store: plans, others, cases: shown.cases, hint: "예시 일정입니다. 여기서 등록한 것은 저장되지 않습니다.",
      under: d => (d > example.today ? null : el("a", { class: "more", href: `#records/${d}` }, "이 날의 개인 업무자료")) }),
      real ? el("a", { class: "button", href: real, target: "_blank", rel: "noopener noreferrer" }, "실제 공동 일정 열기") : el("a", { class: "button", href: "plan/" }, "실제 공동 일정 준비하기")),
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
  const all = open(data), shown = sample ? all : empty(all), { area: id, view } = where;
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

let given = null, before = { href: "#home", name: "홈" }; // where the ledger was opened from
function draw() {
  given = handed(location.hash);
  if (given !== null) history.replaceState(null, "", "#status"); // the addresses do not stay in the address bar
  const where = ["#ledger", "#connect"].includes(location.hash) ? { area: "ledger" } : place(location.hash), now = where.area; // not in model.js: the private apps carry a copy of it
  $("tabs").replaceChildren(...[["home", "홈"], ...Object.entries(HUBS).map(([id, h]) => [id, h.tab])]
    .map(([id, name]) => el("a", { href: `#${id}`, ...(id === now ? { "aria-current": "page" } : HUBS[id]?.under.includes(now) ? { "aria-current": "true" } : {}) }, name)));
  $("view").replaceChildren(...(now === "home" ? home() : now === "records" ? records(where) : now === "ledger" ? [connect(before, location.hash === "#connect")] : HUBS[now] ? hub(now) : area(where)));
  if (now !== "ledger") before = { href: location.hash || "#home", name: AREAS[now]?.name ?? HUBS[now]?.tab ?? (now === "records" ? "개인 업무자료" : "홈") };
  $("sample").hidden = !AREAS[now];
  $("sample").textContent = sample ? "예시 숨기기" : "예시 보기";
  $("receive").hidden = now !== "work" || !sample;
  document.title = now === "home" ? "AB WORKSPACE" : `${(AREAS[now] ?? HUBS[now])?.name ?? (now === "ledger" ? "업무 대장" : "날짜별 개인 업무자료")} · AB WORKSPACE`;
}

addEventListener("hashchange", () => {
  draw();
  $("said").hidden = true;
  const { view, day } = place(location.hash);
  if (view === "calendar" && day) { // stay at the calendar and go to the chosen day
    $("day").focus({ preventScroll: true });
    return $("day").scrollIntoView({ block: "nearest" });
  }
  scrollTo(0, 0);
  $("view").focus({ preventScroll: true });
});
$("sample").addEventListener("click", () => { sample = !sample; $("said").hidden = true; draw(); });
// Shows how a daily journal's records reach the cases. Kept in memory only: reloading the page starts over.
$("receive").addEventListener("click", () => {
  unsaved();
  const n = { created: 0, updated: 0, fixed: 0, duplicate: 0, ask: 0 };
  for (const record of incoming) {
    const done = add(data, record);
    data = done.data;
    n[done.result]++;
  }
  draw();
  $("said").textContent = `예시 기록 ${incoming.length}건: 새 안건 ${n.created}, 기존 안건에 추가 ${n.updated}, 고침 ${n.fixed}, 중복 제외 ${n.duplicate}, 확인이 필요해 넣지 않음 ${n.ask}`;
  $("said").hidden = false;
});
addEventListener("beforeinstallprompt", event => { event.preventDefault(); offer = event; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").addEventListener("click", () => { offer?.prompt(); offer = null; $("install").hidden = true; });
draw();
