// Draws the two entries at the end of the first screen, Flow and Map (#153 to #155), and the panel behind them.
import { clock, el, heading, link, svg } from "./dom.js";
import { MAP } from "./map-data.js";
import { ROUTE, STATES, track } from "./map.js";

const VIEWS = ["board", "flow", "list"]; // "flow" is its own entry; the other two show the same map
const TABS = [["board", "지도"], ["list", "목록"]];
const HIGH = 60, WIDE = 78; // of a node, in the units of the map
const TEXT = 14, READ = 11; // the smallest text of the map in style.css, and the pixels it needs on the screen
const MOST = 3, DRAG = 6; // largest zoom; pixels until a touch counts as moving the map
const STEP = { ok: ["ok", "확인됨"], now: ["building", "지금 단계"], bad: ["bad", "멈춤"], todo: ["plan", "아직"],
  skip: ["plan", "해당 없음"], unknown: ["unknown", "확인 안 됨"] };
const LEGEND = ["ok", "building", "bad", "plan", "optional", "unknown"];
const PATHS = ["claude", "gemini", "codex", "muse"];

const $ = id => document.getElementById(id);
const fact = (name, ...value) => el("div", {}, el("dt", {}, name), el("dd", {}, ...value));
const sample = state => svg("svg", { class: "sample", viewBox: "0 0 40 10", "aria-hidden": "true" },
  svg("line", { x1: 2, y1: 5, x2: 38, y2: 5, class: `wire s-${state}` }));
const time = at => el("time", { dateTime: new Date(at).toISOString() }, clock(at));
const middle = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];

/** The point on the edge of node `a` towards `b`, so that a line shows its pattern only where it can be seen. */
function edge(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, w = (a.w || WIDE) / 2, h = HIGH / 2;
  const t = Math.min(dx ? w / Math.abs(dx) : Infinity, dy ? h / Math.abs(dy) : Infinity);
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export class MapView {
  constructor({ saved, keep, opened }) {
    Object.assign(this, { keep, opened, view: VIEWS.includes(saved?.view) ? saved.view : "board", again: Boolean(saved),
      task: saved?.task ?? null, path: Boolean(saved?.path), chosen: null, drawn: "", k: 1, x: 0, y: 0, moved: false, whole: false });
    this.box = $("map");
    $("open-map").addEventListener("click", () => this.show("board"));
    $("open-flow").addEventListener("click", () => this.show("flow"));
    $("map-close").addEventListener("click", () => this.box.close());
    this.box.addEventListener("close", () => { this.keep(null); this.pick(null); });
    this.box.addEventListener("cancel", event => { // Escape or "back" first closes the panel, then the map
      if (this.chosen && event.cancelable) { event.preventDefault(); this.back(); }
    });
    $("map-views").append(...TABS.map(([name, label]) => {
      const button = el("button", { type: "button", id: `map-view-${name}` }, label);
      button.addEventListener("click", () => this.turn(name));
      return button;
    }));
    $("map-legend").append(...LEGEND.map(s => el("li", {}, sample(s), s === "unknown" ? "미확인·오래됨" : STATES[s])));
    this.select = el("select", { id: "map-task" });
    this.select.addEventListener("change", () => { this.task = this.select.value; this.save(); this.draw(); });
    this.steps = el("div", { id: "map-steps" });
    $("map-flow").append(el("label", { htmlFor: "map-task" }, "업무 고르기"), this.select, this.steps);
    this.stage = svg("g");
    this.canvas = svg("svg", { role: "group", "aria-label": "협업망과 미래 계획 지도. 같은 내용을 목록에서도 볼 수 있습니다." }, this.stage);
    $("map-canvas").append(this.canvas);
    this.gestures();
    new ResizeObserver(() => { if (this.moved) this.place(); else this.fit(); }).observe($("map-canvas"));
  }

  get open() { return this.box.open; }
  save() { this.keep({ view: this.view, task: this.task, path: this.path }); }

  /** The map that was open before the app replaced itself with a new version. */
  restore() { if (this.again) this.box.showModal(); }

  show(view, task = this.task) {
    Object.assign(this, { view, task, path: false });
    this.box.showModal();
    this.moved = this.whole = false;
    this.save();
    this.draw();
    this.opened();
  }

  turn(view) {
    this.view = view;
    this.pick(null);
    this.save();
    this.draw();
  }

  /** `model`: chart() of map.js. `note`: how old it is. */
  update(model, cards, note) {
    Object.assign(this, { model, cards });
    if ($("map-note").textContent !== note) $("map-note").textContent = note;
    this.preview();
    if (this.open) this.draw();
  }

  /** A small picture and one line for each entry on the first screen. */
  preview() {
    const { nodes, counts, trouble, node, links } = this.model, moving = this.moving(), way = moving && track(moving, Date.now());
    const line = [["bad", trouble.length], ...["ok", "building"].map(s => [s, counts[s]]), ["unknown", (counts.unknown || 0) + (counts.stale || 0)]]
      .filter(([, n]) => n).map(([s, n]) => `${STATES[s]} ${n}`).join(" · ");
    // Not being able to read is not the same as having nothing to do.
    const now = !this.model.read ? "아직 확인하지 못함" : (this.model.stale ? "이전 정보 · " : "") + (way ? `#${moving.number} ${way.steps.find(s => s.id === way.current)?.name ?? moving.status.label}` : "진행 중인 업무 없음");
    const look = JSON.stringify([line, now, nodes.map(n => n.state), way?.steps.map(s => s.state)]);
    if (this.looked === look) return;
    this.looked = look;
    $("map-line").textContent = line;
    $("flow-line").textContent = now;
    $("map-mini").replaceChildren(svg("svg", { viewBox: `0 0 ${MAP.width} 360`, "aria-hidden": "true" }, // the network of today
      ...links.filter(l => !l.future).map(l => this.wire(l, node)),
      ...nodes.filter(n => n.y < 360).map(n => svg("rect", { x: n.x - (n.w || WIDE) / 2 + 8, y: n.y - 20, width: (n.w || WIDE) - 16, height: 40, rx: 14, class: `dot s-${n.state}` }))));
    $("flow-mini").replaceChildren(svg("svg", { viewBox: "0 0 420 360", "aria-hidden": "true" }, // nine steps in three rows, read like text
      ...ROUTE.map((r, i) => svg("line", { x1: 70 + i % 3 * 140, y1: 60 + Math.floor(i / 3) * 120, x2: i % 3 < 2 ? 210 + i % 3 * 140 : 350, y2: 60 + Math.floor(i / 3) * 120, class: "wire s-plan" })),
      ...ROUTE.map((r, i) => svg("circle", { cx: 70 + i % 3 * 140, cy: 60 + Math.floor(i / 3) * 120, r: 26, class: `dot s-${way ? STEP[way.steps[i].state][0] : "plan"}` }))));
  }

  /** What is being worked on now, as the start of Flow. */
  moving() { return this.cards.find(c => ["active", "verify"].includes(c.status.tab)) ?? null; }

  wire(l, node, extra = "") {
    const a = node.get(l.from), b = node.get(l.to), p = edge(a, b), q = edge(b, a);
    return svg("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: `wire s-${l.state}${extra}` });
  }

  /** Draws again only when something changed, so that the focus and a running touch are not lost. */
  draw() {
    if (!this.model) return;
    const { nodes, links } = this.model;
    const work = this.view === "list" ? null : this.current();
    const now = JSON.stringify([this.view, this.chosen, this.path, this.task, nodes, links, work && track(work, Date.now()),
      this.view === "flow" ? this.cards.map(c => [c.number, c.title]) : 0]);
    if (now === this.drawn) return;
    this.drawn = now;
    const focused = document.activeElement?.id;
    for (const name of VIEWS) $(`map-${name}`).hidden = name !== this.view;
    for (const [name] of TABS) $(`map-view-${name}`).setAttribute("aria-pressed", String(name === this.view));
    $("map-views").hidden = this.view === "flow";
    $("map-title").textContent = this.view === "flow" ? "Flow" : "Map";
    if (this.view === "board") this.board(); else if (this.view === "flow") this.flow(); else this.list();
    this.detail();
    if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
  }

  board() {
    const { nodes, links, node } = this.model;
    const work = this.path && this.current(), way = work ? track(work, Date.now()) : null, on = new Map();
    for (const s of way?.steps ?? []) if (["ok", "now", "bad"].includes(s.state)) for (const id of s.on) on.set(id, [...(on.get(id) || []), s]);
    this.stage.replaceChildren(
      ...MAP.zones.map(z => svg("g", { class: "zone" }, svg("rect", { x: z.x, y: z.y, width: z.w, height: z.h, rx: 16 }),
        svg("text", { x: z.label[0], y: z.label[1] }, z.name))),
      ...links.map(l => this.wire(l, node, on.has(l.id) ? " way" : "")),
      ...links.map(l => this.sign(l, node, on.get(l.id), way?.current)),
      ...nodes.map(n => this.node(n)));
    $("map-path")?.remove();
    if (way) {
      const off = el("button", { type: "button", id: "map-path-off" }, "경로 지우기");
      off.addEventListener("click", () => { this.path = false; this.save(); this.draw(); });
      $("map-board").prepend(el("div", { id: "map-path" }, el("p", {}, el("b", {}, `#${work.number}`), ` ${way.summary}. 숫자는 Flow의 단계입니다.`), off));
    }
    if (this.moved) this.place(); else this.fit();
  }

  /** On the line: the steps of the chosen work, or a sign that does not depend on colour. */
  sign(l, node, steps, current) {
    const [x, y] = middle(edge(node.get(l.from), node.get(l.to)), edge(node.get(l.to), node.get(l.from)));
    const words = steps ? steps.map(s => s.number).join("·") : { bad: "×", stale: "?", unknown: "?" }[l.state];
    if (!words) return null;
    const state = steps ? steps.some(s => s.id === current) ? STEP[steps.find(s => s.id === current).state][0] : "ok" : l.state;
    const w = Math.max(18, 8 + words.length * 7);
    return svg("g", { class: `sign s-${state}${steps ? " way" : ""}` }, svg("rect", { x: x - w / 2, y: y - 9, width: w, height: 18, rx: 9 }),
      svg("text", { x, y: y + 4.5 }, words));
  }

  node(n) {
    const w = n.w || WIDE, big = n.id === "nexus", g = svg("g", { id: `node-${n.id}`, role: "button", tabindex: 0,
      class: `node s-${n.state}${big ? " main" : ""}`, "aria-label": `${n.name}, ${n.word === STATES[n.state] ? n.word : `${STATES[n.state]}, ${n.word}`}`,
      "aria-pressed": String(this.chosen === n.id) },
    svg("rect", { x: n.x - w / 2, y: n.y - HIGH / 2, width: w, height: HIGH, rx: 14 }),
    svg("text", { x: n.x, y: n.y - 3, class: "name" }, n.name), svg("text", { x: n.x, y: n.y + 16, class: "word" }, n.word));
    g.addEventListener("click", () => { if (!this.dragged) this.pick(n.id); });
    g.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.pick(n.id);
    });
    g.addEventListener("focus", () => { if (g.matches(":focus-visible")) this.reveal(n); });
    return g;
  }

  /** Opens the panel of one node on the same screen, or closes it. */
  pick(id) {
    if (this.chosen === id) return;
    this.chosen = id;
    this.draw();
    if (!id) return;
    if (this.view === "board") this.reveal(this.model.node.get(id));
    $("map-detail-title").focus({ preventScroll: true });
    $("map-detail").scrollTop = 0;
  }

  back() {
    const from = this.chosen;
    this.pick(null);
    $(this.view === "list" ? `item-${from}` : `node-${from}`)?.focus({ preventScroll: true });
  }

  detail() {
    const box = $("map-detail"), n = this.chosen && this.model.node.get(this.chosen);
    box.hidden = !n;
    if (!n) return;
    const { node, links } = this.model, go = id => {
      const button = el("button", { type: "button", id: `to-${id}` }, node.get(id).name);
      button.addEventListener("click", () => this.pick(id));
      return button;
    };
    const close = el("button", { type: "button", id: "map-detail-close" }, "닫기");
    close.addEventListener("click", () => this.back());
    const mine = links.filter(l => !l.future && (l.from === n.id || l.to === n.id)), later = this.model.nodes.filter(x => x.needs?.includes(n.id));
    const old = ["stale", "unknown", "bad"].includes(n.state);
    box.replaceChildren(...[
      el("div", { className: "top" }, el("h3", { id: "map-detail-title", tabIndex: -1 }, n.name), close),
      el("p", { className: `state s-${n.state}` }, sample(n.state), el("strong", {}, n.word === STATES[n.state] ? n.word : `${STATES[n.state]} · ${n.word}`)),
      el("p", {}, n.role),
      n.note ? el("p", { className: "small" }, n.note) : null,
      el("dl", {},
        n.cause ? fact("장애 원인", n.cause) : null,
        n.cause ? fact("해결 진행", n.fix || "기록 없음") : null,
        n.next || n.gate ? fact("다음 조치", n.next || n.gate) : null,
        n.state === "plan" ? null : fact(old ? "마지막 확인" : "확인 시각", n.at ? time(n.at) : "확인된 적 없음"),
        n.text ? fact("근거", n.url ? link(n.url, n.text) : n.text) : null,
        n.needs?.length ? fact("먼저 필요", ...n.needs.map(go)) : null,
        later.length ? fact("다음 단계", ...later.map(x => go(x.id))) : null,
        n.related.length ? fact("관련 업무", ...n.related.map(r => link(r.url, `#${r.number} ${r.label}`))) : null,
        fact("출처", link(n.source, "저장소의 기록 보기"))),
      mine.length ? el("h4", {}, "연결") : null,
      mine.length ? el("ul", {}, ...mine.map(l => el("li", { className: `s-${l.state}` }, sample(l.state),
        el("span", {}, `${node.get(l.from).name} → ${node.get(l.to).name} ${l.name}: `, el("strong", {}, l.word)),
        el("p", { className: "small" }, l.cause ? `${l.cause}. ${l.fix ?? ""} ${l.next ?? ""}` : `${l.how}.${l.text && !l.like ? ` ${l.text}` : ""}`,
          l.at && !l.like ? el("span", {}, " ", time(l.at)) : null, l.url && !l.like ? el("span", {}, " ", link(l.url, "근거")) : null)))) : null,
    ].filter(Boolean));
  }

  list() {
    const part = (name, all) => el("section", {}, el("h3", {}, name), el("ul", {}, ...all.map(n => {
      const button = el("button", { type: "button", id: `item-${n.id}`, className: `s-${n.state}` }, sample(n.state), el("span", {}, n.name),
        el("strong", {}, n.word === STATES[n.state] ? n.word : `${STATES[n.state]} · ${n.word}`));
      button.addEventListener("click", () => this.pick(n.id));
      return el("li", {}, button);
    })));
    const apart = ["logos", "ab", "store"], { nodes, trouble } = this.model, bad = trouble.filter(t => t.from);
    $("map-list").replaceChildren(...[
      bad.length ? el("section", {}, el("h3", {}, "막힌 연결"), el("ul", {}, ...bad.map(l => el("li", { className: "blocked s-bad" },
        sample("bad"), el("span", {}, `${l.name}: `, el("strong", {}, l.cause)))))) : null,
      part("현재 협업망", nodes.filter(n => !n.needs && !apart.includes(n.id))),
      part("미래 로드맵", nodes.filter(n => n.needs && !apart.includes(n.id))),
      part("분리 영역 · 개인과 업무 자료는 연결하지 않음", nodes.filter(n => apart.includes(n.id))),
    ].filter(Boolean));
  }

  /** The work whose way is shown. Without a choice: what is moving now, else the plain route. */
  current() {
    if (this.task === "none") return null;
    return this.cards.find(c => String(c.number) === String(this.task))
      ?? this.moving();
  }

  flow() {
    const c = this.current(), way = c && track(c, Date.now());
    const open = this.cards.filter(x => !["done", "past"].includes(x.status.tab)), rest = this.cards.filter(x => ["done", "past"].includes(x.status.tab)).slice(0, 15);
    if (c && !open.includes(c) && !rest.includes(c)) rest.push(c);
    const option = x => el("option", { value: String(x.number) }, `#${x.number} ${heading(x)}`.slice(0, 60));
    const group = (label, all) => all.length ? el("optgroup", { label }, ...all.map(option)) : null;
    const names = JSON.stringify([open, rest].map(l => l.map(x => [x.number, x.title])));
    if (this.names !== names) { // an open list of the phone would close
      this.names = names;
      this.select.replaceChildren(...[el("option", { value: "none" }, "기본 흐름 (개념)"), group("끝나지 않은 업무", open), group("최근에 끝난 업무", rest)].filter(Boolean));
    }
    this.select.value = c ? String(c.number) : "none";
    const steps = way?.steps ?? ROUTE.map((r, i) => ({ ...r, number: i + 1 }));
    const show = el("button", { type: "button", id: "map-show-path" }, "지도에 경로 표시");
    show.addEventListener("click", () => { Object.assign(this, { path: true, moved: false }); this.turn("board"); });
    this.steps.replaceChildren(...[
      el("p", { className: "sum" }, way ? el("strong", {}, way.current ? `지금: ${way.summary}` : way.summary)
        : "지시가 보통 거치는 순서입니다. 실제로 확인된 상태가 아니며, 업무를 고르면 그 업무의 기록이 나옵니다."),
      el("ol", { className: "route" }, ...steps.map(s => {
        const [state, word] = STEP[s.state] ?? ["none", ""];
        return el("li", { className: `s-${state}${way?.current === s.id ? " here" : ""}`, ...(way?.current === s.id ? { "aria-current": "step" } : {}) },
          el("span", { className: "number", "aria-hidden": "true" }, String(s.number)),
          el("div", {}, el("h3", {}, `${s.name} `, el("small", {}, s.who)),
            word ? el("p", {}, el("strong", {}, word), ` · ${s.text}`, s.at ? " · " : "", s.at ? time(s.at) : null, s.url ? " " : "", s.url ? link(s.url, "근거") : null) : null,
            el("p", { className: "small" }, `방법: ${s.how}`),
            s.branch ? el("p", { className: "small branch" }, s.branch) : null));
      })),
      way?.side.length ? el("section", {}, el("h3", {}, "질문과 분기"), el("ul", {}, ...way.side.map(e => el("li", { className: e.open ? "warn" : "" },
        e.text, e.at ? " · " : "", e.at ? time(e.at) : null, e.url ? " " : "", e.url ? link(e.url, "근거") : null)))) : null,
      way ? show : null,
      el("section", {}, el("h3", {}, "AI마다 실제로 맡길 수 있는가"), el("ul", {}, ...PATHS.map(id => this.model.node.get(id)).map(n =>
        el("li", { className: `s-${n.state}` }, sample(n.state), el("span", {}, `${n.name}: `, el("strong", {}, n.word === STATES[n.state] ? n.word : `${STATES[n.state]} · ${n.word}`)))))),
    ].filter(Boolean));
  }

  size() { const b = $("map-canvas").getBoundingClientRect(); return [b.width, b.height]; }
  least() { const [w, h] = this.size(); return Math.max(.1, Math.min((w - 12) / MAP.width, (h - 12) / MAP.height)); }

  /** The start: the whole width in readable text. On a low screen the future then continues below, unless `whole` was asked for. */
  fit() {
    const [w, h] = this.size();
    if (!w || !h) return;
    this.k = this.whole ? this.least() : Math.max(this.least(), Math.min((w - 12) / MAP.width, READ / TEXT));
    this.x = (w - MAP.width * this.k) / 2;
    this.y = Math.max(6, (h - MAP.height * this.k) / 2);
    this.moved = false;
    this.place();
  }

  /** Keeps the map on the screen, however far it was pushed. */
  place() {
    const [w, h] = this.size(), least = this.least();
    if (!w || !h) return;
    this.k = Math.min(Math.max(this.k, least), MOST);
    const keep = (at, room, long) => Math.min(Math.max(at, room * .5 - long), room * .5);
    this.x = keep(this.x, w, MAP.width * this.k);
    this.y = keep(this.y, h, MAP.height * this.k);
    this.stage.setAttribute("transform", `translate(${this.x.toFixed(1)} ${this.y.toFixed(1)}) scale(${this.k.toFixed(3)})`);
    $("map-out").disabled = this.k <= least * 1.01;
    $("map-in").disabled = this.k >= MOST;
  }

  /** Zooms around one point of the screen, which stays where it is. */
  zoom(by, px, py) {
    const [w, h] = this.size(), k = Math.min(Math.max(this.k * by, this.least()), MOST);
    px ??= w / 2; py ??= h / 2;
    this.x = px - (px - this.x) * k / this.k;
    this.y = py - (py - this.y) * k / this.k;
    this.k = k;
    this.moved = true;
    this.place();
  }

  /** Moves the map only if the node is outside or under the panel. */
  reveal(n) {
    const [w, h] = this.size(), panel = $("map-detail"), over = !panel.hidden && getComputedStyle(panel).position === "absolute";
    const free = over ? h - Math.max(0, $("map-canvas").getBoundingClientRect().bottom - panel.getBoundingClientRect().top) : h;
    const half = HIGH / 2 * this.k + 8, wide = (n.w || WIDE) / 2 * this.k + 4, x = this.x + n.x * this.k, y = this.y + n.y * this.k;
    const dx = x < wide ? wide - x : x > w - wide ? w - wide - x : 0, dy = y > free - half ? free - half - y : y < half ? half - y : 0;
    if (!dx && !dy) return;
    this.x += dx; this.y += dy;
    this.moved = true;
    this.place();
  }

  gestures() {
    const board = this.canvas, down = new Map();
    let start = null;
    const at = event => { const b = board.getBoundingClientRect(); return { x: event.clientX - b.x, y: event.clientY - b.y }; };
    board.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse" && event.button) return;
      if (!down.size) this.dragged = false;
      down.set(event.pointerId, at(event));
      start = at(event);
    });
    board.addEventListener("pointermove", event => {
      const old = down.get(event.pointerId);
      if (!old) return;
      const now = at(event);
      if (!this.dragged && down.size === 1 && Math.hypot(now.x - start.x, now.y - start.y) < DRAG) return;
      if (!this.dragged) for (const id of down.keys()) board.setPointerCapture(id);
      this.dragged = true;
      const other = [...down].find(([id]) => id !== event.pointerId)?.[1];
      down.set(event.pointerId, now);
      if (other) {
        const before = Math.hypot(old.x - other.x, old.y - other.y), after = Math.hypot(now.x - other.x, now.y - other.y);
        this.x += (now.x - old.x) / 2; this.y += (now.y - old.y) / 2;
        if (before > 1) this.zoom(after / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
      } else { this.x += now.x - old.x; this.y += now.y - old.y; this.moved = true; this.place(); }
    });
    for (const name of ["pointerup", "pointercancel"]) board.addEventListener(name, event => down.delete(event.pointerId));
    board.addEventListener("wheel", event => {
      event.preventDefault();
      const p = at(event);
      this.zoom(Math.exp(-event.deltaY * (event.deltaMode ? .05 : .002)), p.x, p.y);
    }, { passive: false });
    board.addEventListener("keydown", event => {
      const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
      if (move) { this.x += move[0]; this.y += move[1]; this.moved = true; this.place(); }
      else if (event.key === "+" || event.key === "=") this.zoom(1.3);
      else if (event.key === "-") this.zoom(1 / 1.3);
      else return;
      event.preventDefault();
    });
    $("map-in").addEventListener("click", () => this.zoom(1.4));
    $("map-out").addEventListener("click", () => this.zoom(1 / 1.4));
    $("map-fit").addEventListener("click", () => { this.whole = true; this.fit(); });
  }
}
