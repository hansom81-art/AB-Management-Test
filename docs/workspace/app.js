import data from "./demo.js";
import journal from "./journal.js";
import { AREAS, STATES, dayText, empty, join, place, upcoming, when } from "./model.js";

const $ = id => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
// One set of thin line icons, drawn for this app on a 24px grid.
const ICONS = {
  work: "M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6v4H9zM8.5 14l2.5 2.5 4.5-5",
  projects: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  lab: "M9.5 3h5M10.5 3v6.5L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L13.5 9.5V3M7.8 15h8.4",
  library: "M12 6.5C10 5 7 4.5 3.5 4.5v13.5c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2V4.5C17 4.5 14 5 12 6.5zM12 6.5V20",
};
let shown = join(data, journal), sample = true, offer = null;

/** Text always goes in as text, never as HTML. */
function el(tag, attributes = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...inside.filter(x => x != null));
  return node;
}
function icon(name) {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" })) svg.setAttribute(key, value);
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
const soft = text => el("span", { class: "soft" }, text);

const home = () => [
  el("div", { class: "head" }, el("p", { class: "eyebrow" }, "MANAGEMENT SUPPORT"), el("h2", { class: "title" }, "함께 만드는 더 나은 업무.")),
  el("div", { class: "cards" }, ...Object.entries(AREAS).map(([id, a]) =>
    el("a", { class: "item", href: `#${id}` }, icon(id), el("span", { class: "words" }, el("strong", {}, a.name), soft(a.text))))),
];

function record(r) {
  const [word, colour] = STATES[r.state] ?? [r.kind ?? "공유 승인됨", ""];
  return el("li", {}, el("details", {},
    el("summary", {}, el("span", { class: "words" }, el("span", { class: `badge ${colour}` }, word), el("strong", {}, r.title), soft(`담당 ${r.owner}`))),
    el("div", { class: "body" }, el("p", {}, r.summary),
      r.approved ? el("p", { class: "soft" }, `공유 승인: ${r.approved.by} · ${when(r.approved.at)}`) : null,
      r.updated ? el("p", { class: "soft" }, `고친 시각: ${when(r.updated)}`) : null,
      r.due ? el("p", { class: "soft" }, `예정: ${dayText(r.due.date, r.due.time)}`) : null,
      r.check?.length ? el("p", { class: "soft" }, `확인할 것: ${r.check.join(", ")}`) : null,
      r.from ? el("p", { class: "soft" }, `출처: 업무일지 ${r.from.map(d => dayText(d)).join(", ")}`) : null,
      r.state ? el("h3", {}, "조치 내역") : null,
      r.state && !r.actions.length ? el("p", { class: "soft" }, "아직 조치가 없습니다.") : null,
      r.actions.length ? el("ol", { class: "steps" }, ...r.actions.map(a => el("li", {}, el("p", {}, a.text), soft(`${a.by} · ${when(a.at)}`)))) : null)));
}

const plans = list => el("section", { class: "panel plans", "aria-labelledby": "plans" }, el("h3", { id: "plans" }, "후속 일정"),
  el("ul", {}, ...list.map(r => el("li", {}, el("strong", {}, r.title),
    soft([dayText(r.due.date, r.due.time), r.check?.length ? "확인 필요" : null].filter(Boolean).join(" · "))))));

const area = id => [
  el("div", { class: "head" }, el("h2", { class: "title" }, AREAS[id].name), el("p", { class: "soft" }, AREAS[id].text)),
  id === "work" && upcoming(shown).length ? plans(upcoming(shown)) : "",
  shown[id].length ? el("ul", { class: "list" }, ...shown[id].map(record)) : el("div", { class: "panel empty" }, icon(id), el("p", {}, AREAS[id].none)),
];

function draw() {
  const now = place(location.hash);
  $("tabs").replaceChildren(...[["home", "홈"], ...Object.entries(AREAS).map(([id, a]) => [id, a.name])]
    .map(([id, name]) => el("a", { href: `#${id}`, ...(id === now ? { "aria-current": "page" } : {}) }, name)));
  $("view").replaceChildren(...(now === "home" ? home() : area(now)));
  $("sample").hidden = now === "home";
  $("sample").textContent = sample ? "예시 숨기기" : "예시 보기";
  document.title = now === "home" ? "AB WORKSPACE" : `${AREAS[now].name} · AB WORKSPACE`;
}

addEventListener("hashchange", () => { draw(); scrollTo(0, 0); $("view").focus({ preventScroll: true }); });
$("sample").addEventListener("click", () => { sample = !sample; shown = sample ? join(data, journal) : empty(); draw(); });
addEventListener("beforeinstallprompt", event => { event.preventDefault(); offer = event; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").addEventListener("click", () => { offer?.prompt(); offer = null; $("install").hidden = true; });
draw();
navigator.serviceWorker?.register("sw.js").catch(() => {}); // without it the app still works online
