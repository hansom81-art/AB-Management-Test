// The flow map in the middle of the first screen (#188): every open piece of work stands where its next step is.
// It uses the same cards and the same evidence as the lists and the Map. It judges nothing by itself.
import { ago, kindOf, KINDS } from "./model.js";
import { clock, el, heading, link, tile } from "./dom.js";
import { DEVICES } from "./guide-data.js";
import { place, track } from "./map.js";

const CHIPS = 3, ROWS = 8; // work numbers in one box, and lines in the panel, before "모두 보기"
const FIRST = ["bad", "ask", "wait", "go"]; // what is stuck comes before what is moving
export const STOPS = {
  user: { name: "사용자", role: "목표를 정하고 지시합니다. 결정과 승인이 필요한 업무만 여기에 섭니다.",
    way: () => "대화창에서 GPT에게 한 지시는 공개 기록이 없어 볼 수 없습니다(미확인)." },
  gpt: { name: "GPT", role: "판단하고 맡기며, 질문에 답하고 멈춘 업무를 이어 줍니다.",
    way: m => `Claude에게 보내는 지시: ${said(m.links.find(l => l.id === "order"))}` },
  claude: { name: "Claude", role: "이슈를 받아 조사, 개발, 시험을 합니다.",
    way: m => `Claude의 작업 기록: ${said(m.node.get("claude"))}` },
  gemini: { name: "Gemini", role: "Claude가 부를 때 공개 자료와 영상을 조사합니다.",
    way: m => `Claude를 거친 호출: ${said(m.node.get("gemini"))}. 업무를 직접 맡는 길은 아직 없습니다(계획).` },
  check: { name: "검증 · GPT 검수", role: "GitHub가 자동으로 시험하고, GPT가 결과를 지시와 대조합니다.",
    way: m => `자동 검증: ${said(m.links.find(l => l.id === "checks"))}. GPT의 검수는 정해진 기록이 없어 통과 여부를 알 수 없습니다(미확인).` },
  done: { name: "완료", role: "결과가 확인된 업무입니다.", way: () => null },
  unknown: { name: "위치 미확인", role: "최신 상태를 읽지 못해 지금 누구 차례인지 알 수 없습니다.", way: () => null },
};
const said = x => `${x.word}${x.at ? ` · 마지막 확인 ${clock(x.at)}` : ""}`;
const $ = id => document.getElementById(id);
const fact = (name, ...value) => el("div", {}, el("dt", {}, name), el("dd", {}, ...value));

export class HomeMap {
  /** `summary`: the same facts and buttons as on the card. `open`: shows the card of a piece of work. `flow`: its nine steps. `all`: a list below. */
  constructor({ saved, keep, open, flow, all, summary }) {
    Object.assign(this, { keep, open, flow, all, summary, chosen: STOPS[saved?.at] || saved?.task ? saved : null, cards: [], drawn: "" });
    $("legend").replaceChildren(...Object.entries(KINDS).map(([kind, name]) => el("li", { className: `k-${kind}` },
      el("span", { className: "dot-mark" }), name)));
    for (const at of Object.keys(STOPS)) $(`at-${at}`).addEventListener("click", () => this.pick({ at }));
  }

  /** The same press again closes the panel. */
  pick(what) {
    const same = JSON.stringify(what) === JSON.stringify(this.chosen);
    this.chosen = same ? null : what;
    this.keep(this.chosen);
    this.draw();
    if (this.chosen) {
      $("where-title").focus({ preventScroll: true });
      $("where").scrollIntoView({ block: "nearest" });
    }
  }

  close() {
    const { at, task } = this.chosen;
    this.pick(this.chosen);
    ($(`chip-${task}`) ?? $(`at-${at ?? this.at(task) ?? "user"}`)).focus();
  }

  at(number) { const c = this.cards.find(x => x.number === number); return c && place(c); }

  /** Old information is never painted as a state that holds now (#210). */
  kind(c) { return this.stale ? "wait" : kindOf(c.status); }
  label(c) { return `${this.stale ? "이전 정보 · " : ""}${c.status.label}`; }

  /** `model`: chart() of map.js. `stale`: the newest state could not be read. */
  update(model, cards, stale) {
    Object.assign(this, { model, cards, stale });
    this.draw();
  }

  draw() {
    if (!this.model) return;
    const { model, cards, stale, chosen } = this, now = Date.now(), at = Object.fromEntries(Object.keys(STOPS).map(k => [k, []]));
    for (const c of cards) at[place(c)]?.push(c);
    for (const k of Object.keys(at)) if (k !== "done") at[k].sort((a, b) => FIRST.indexOf(a.status.tone) - FIRST.indexOf(b.status.tone));
    const task = chosen?.task && cards.find(c => c.number === chosen.task), here = task ? place(task) : chosen?.at;
    const [order, checks] = ["order", "checks"].map(id => model.links.find(l => l.id === id).state);
    const panel = !model.read ? [] : task ? this.task(task, now) : chosen?.at ? this.stop(chosen.at, at[chosen.at]) : [];
    // Redrawing the same thing would drop the focus and a running touch.
    const look = JSON.stringify([model.read, stale, order, checks, chosen, here, cards.map(c => [c.number, place(c), c.status.tone, c.status.label])])
      + panel.map(p => p.textContent).join("");
    if (look === this.drawn) return;
    this.drawn = look;
    const focused = document.activeElement?.id;
    $("overview-note").textContent = !model.read ? "업무의 위치를 아직 확인하지 못했습니다."
      : `${stale ? "이전 정보입니다. " : ""}번호는 업무이고 지금 차례인 곳에 있습니다. 누르면 이유와 다음 행동이 나옵니다.`;
    // Only the way to Claude and from there to the checks can be proven. The other lines never change (style.css).
    const line = state => ["ok", "bad"].includes(state) ? state : "unknown";
    Object.assign($("overview-way").dataset, { in: line(order), out: line(checks) });
    for (const [k, list] of Object.entries(at)) {
      const button = $(`at-${k}`), count = model.read ? `${list.length}건` : "미확인";
      button.setAttribute("aria-label", `${STOPS[k].name}, 업무 ${count}`);
      button.setAttribute("aria-expanded", String(chosen?.at === k));
      button.closest("li")?.classList.toggle("here", here === k);
      if (k === "done") $("done-count").textContent = count;
      else if (k === "unknown") { button.hidden = !list.length; button.textContent = `위치 미확인 ${count}`; }
      else $(`chips-${k}`).replaceChildren(...list.slice(0, CHIPS).map(c => this.chip(c)), ...(list.length > CHIPS ? [this.rest(k, list.length - CHIPS)] : []));
    }
    $("where").hidden = !panel.length;
    $("where").replaceChildren(...panel);
    if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
  }

  chip(c) {
    const button = el("button", { type: "button", id: `chip-${c.number}`, className: `chip k-${this.kind(c)}`,
      "aria-label": `#${c.number} ${heading(c)}, ${KINDS[this.kind(c)]}, ${this.label(c)}`, "aria-expanded": String(this.chosen?.task === c.number) }, tile(this.kind(c)), `#${c.number}`);
    button.addEventListener("click", () => this.pick({ task: c.number }));
    return button;
  }

  rest(at, more) {
    const button = el("button", { type: "button", id: `rest-${at}`, className: "chip", "aria-label": `${STOPS[at].name}, ${more}건 더 보기` }, `+${more}`);
    button.addEventListener("click", () => this.pick({ at }));
    return button;
  }

  top(name) {
    const close = el("button", { type: "button", id: "where-close" }, "닫기");
    close.addEventListener("click", () => this.close());
    return el("div", { className: "top" }, el("h3", { id: "where-title", tabIndex: -1 }, name), close);
  }

  /** One step of the way: what it is for, what is proven about it, and the work that is there. */
  stop(at, list) {
    const { name, role, way } = STOPS[at], proven = way(this.model), all = el("button", { type: "button", id: "where-all" }, "완료 목록 보기");
    all.addEventListener("click", () => this.all("done"));
    const rows = list.slice(0, at === "done" ? ROWS : Infinity).map(c => {
      const button = el("button", { type: "button", id: `row-${c.number}` }, el("span", {}, heading(c)),
        el("span", { className: `small k-${this.kind(c)}` }, `#${c.number} · `, el("strong", { className: "badge" }, this.label(c)),
          c.ask?.guide ? ` · ${DEVICES[c.ask.guide.device].icon} ${DEVICES[c.ask.guide.device].label}` : null));
      button.addEventListener("click", () => this.pick({ task: c.number }));
      return el("li", {}, button);
    });
    return [this.top(name), el("p", {}, role), proven && el("p", { className: "small" }, proven),
      rows.length ? el("ul", {}, ...rows) : el("p", { className: "small" }, "지금 여기에 있는 업무가 없습니다."),
      at === "done" && list.length > ROWS ? all : null].filter(Boolean);
  }

  task(c, now) {
    const at = place(c), way = track(c, now);
    const card = el("button", { type: "button", id: "where-card" }, "업무 카드 열기");
    card.addEventListener("click", () => this.open(c.number));
    const steps = el("button", { type: "button", id: "where-flow" }, "전체 단계 보기");
    steps.addEventListener("click", () => this.flow(c.number));
    const more = el("details", { className: "fold", open: this.more === c.number }, el("summary", { id: "where-more" }, "상세 기록"),
      el("dl", {}, way.current && at !== "unknown" ? fact("현재 단계", way.summary.split(" · ")[0]) : null,
        c.lastStep ? fact("마지막 기록", `${c.lastStep.text} · ${ago(c.lastStep.at, now)}`) : null),
      el("p", { className: "actions" }, card, steps));
    more.firstChild.addEventListener("click", () => { this.more = more.open ? null : c.number; });
    return [this.top(heading(c)),
      el("p", { className: `k-${this.kind(c)}` }, el("strong", { className: "badge" }, this.label(c)), " · ", link(c.url, `이슈 #${c.number}`)),
      ...this.summary(c, now), more];
  }
}
