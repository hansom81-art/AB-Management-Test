// The month, the chosen day and the form of the shared schedule. `store` decides where the records are:
// made-up ones in memory in this public app, the private sheet in the web app (prototypes/shared-schedule).
import { date, shift, weeks, when } from "./model.js";
import { PLAN_ACTS, PLAN_COLUMNS, PLAN_KINDS, PLAN_STATES, PLAN_VIAS, alive, allDay, mayChange, nowPassed, planDays, soon } from "./schedule.js";
import { badge, el, soft } from "./ui.js";

const dot = m => el("span", { class: `mark ${m}`, "aria-hidden": "true" });
const span = e => {
  const [a, b] = [e.start, e.end], days = [a.slice(0, 10), b.slice(0, 10)];
  if (allDay(e)) return a === b ? `${date(a)} 종일` : `${date(a)} ~ ${date(b)} 종일`;
  return days[0] === days[1] ? `${date(days[0])} ${a.slice(11)}~${b.slice(11)}` : `${date(days[0])} ${a.slice(11)} ~ ${date(days[1])} ${b.slice(11)}`;
};
const shown = (field, value) => (!value ? "없음" : field === "kind" ? PLAN_KINDS[value] : field === "state" ? PLAN_STATES[value][0] : value);
const key = () => crypto.randomUUID();
const field = (name, node) => el("label", {}, name, node);
const options = (list, value) => { const box = el("select", {}, list.map(([v, t]) => el("option", { value: v }, t))); box.value = value; return box; };
const press = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };

/**
 * store: { me, team, events, odd, now(), save(op) → { ok, why, code } }. save() is ok only after the record was read back.
 * Where the server decides by account (staff/), the store also has can(e), people [{ id, name }] and tie(e), a part for administrators.
 * under(day): something to put below the list of the chosen day.
 * others(month): dated plans of the cases, so that they are shown but not written twice: [{ day, title, href, id }].
 */
export function planner({ store, others = () => [], cases = [], hint = "", under = () => null }) {
  const box = el("section", { "aria-label": "공동 일정" }), page = el("div", { class: "planner" }), dialog = el("dialog", { "aria-labelledby": "plan-title" });
  box.append(page, dialog); // apart, because moving an open dialog would close it
  const today = () => store.now().slice(0, 10);
  let chosen = today(), month = chosen.slice(0, 7), agenda = false, note = "";

  const word = e => (nowPassed(e, store.now()) ? ["지난 예정, 확인 필요", "ask", "plan"] : PLAN_STATES[e.state]);
  function chip(e) {
    const [text, , mark] = PLAN_STATES[e.state];
    return el("span", { class: `chip ${mark}` }, dot(mark), el("span", {}, `${text} ${allDay(e) ? "" : `${e.start.slice(11)} `}${e.title}`));
  }
  function line(e) {
    const b = press("", () => look(e.id), { class: "row plan-row", "data-event": e.id });
    b.append(el("span", { class: "words" }, badge(word(e)), el("strong", {}, e.title), soft([span(e), PLAN_KINDS[e.kind], e.who && `담당 ${e.who}`, e.place].filter(Boolean).join(" · "))));
    return el("li", {}, b);
  }
  const caseLine = o => el("li", {}, el("a", { class: "row", href: o.href }, el("span", { class: "words" }, badge(["안건 예정", ""]), el("strong", {}, o.title), soft("안건의 후속 일정. 안건에서 고칩니다."))));
  // A case's plan that has its own schedule on that day is shown once.
  const plansOf = (m, all) => others(m).filter(o => !(all.get(o.day) ?? []).some(e => e.link === o.id));

  function draw(focus) {
    const now = today(), list = alive(store.events), all = planDays(list, month), rest = plansOf(month, all), [y, m] = month.split("-");
    const move = to => () => { month = to; chosen = now.startsWith(to) ? now : `${to}-01`; draw("month"); };
    const cell = d => {
      if (!d) return el("td");
      const mine = all.get(d) ?? [], theirs = rest.filter(o => o.day === d), items = [...mine.map(chip), ...theirs.map(o => el("span", { class: "chip plan" }, dot("plan"), el("span", {}, `안건 ${o.title}`)))];
      const said = [...mine.map(e => `${PLAN_STATES[e.state][0]} ${e.title}`), ...theirs.map(o => `안건 예정 ${o.title}`)].join(", ");
      const b = press("", () => { chosen = d; draw("day"); }, { "data-day": d, "aria-label": `${date(d)}${d === now ? ", 오늘" : ""}, ${said || "일정 없음"}`, "aria-pressed": String(d === chosen),
        class: ["cell", d === now ? "today" : "", d === chosen ? "selected" : ""].join(" ").trim() });
      b.append(el("span", { class: "number" }, String(Number(d.slice(8)))), el("span", { class: items.length < 3 ? "chips roomy" : "chips" }, items.slice(0, items.length > 3 ? 2 : 3)),
        ...(items.length ? [el("span", { class: "few" }, `${items.length}건`)] : []), ...(items.length > 3 ? [el("span", { class: "rest" }, `외 ${items.length - 2}건`)] : []));
      return el("td", {}, b);
    };
    const inside = [...new Set([...all.values()].flat())], next = soon(list, store.now());
    const dayList = (d, id) => [...(all.get(d) ?? []).map(line), ...rest.filter(o => o.day === d).map(caseLine)];
    const month_ = el("section", { class: "panel month", "aria-label": "월간 달력" },
      el("div", { class: "bar" }, press("‹", move(shift(month, -1)), { "aria-label": "이전 달" }), el("h3", { id: "month", tabindex: "-1" }, `${y}년 ${Number(m)}월`),
        press("›", move(shift(month, 1)), { "aria-label": "다음 달" }), press("오늘", () => { chosen = now; month = now.slice(0, 7); draw("day"); }),
        press(agenda ? "달력으로" : "목록으로", () => { agenda = !agenda; draw("agenda"); }, { id: "agenda" }), !store.save ? null : press("일정 등록", () => edit(), { class: "main", id: "new" })),
      agenda ? el("div", { class: "agenda" }, [...new Set([...all.keys(), ...rest.map(o => o.day)])].sort().flatMap(d => [el("h4", {}, `${date(d)}${d === now ? " · 오늘" : ""}`), el("ul", { class: "list" }, dayList(d))]),
        inside.length + rest.length ? null : el("p", { class: "soft" }, "이 달의 일정이 없습니다."))
        : el("table", { "aria-labelledby": "month" }, el("thead", {}, el("tr", {}, [..."일월화수목금토"].map(w => el("th", { scope: "col" }, w)))),
          el("tbody", {}, weeks(month).map(w => el("tr", {}, w.map(cell))))),
      el("p", { class: "legend" }, Object.values(PLAN_STATES).map(([name, , mark]) => el("span", {}, dot(mark), name))),
      hint ? soft(hint) : null);
    const entries = dayList(chosen);
    page.replaceChildren(month_,
      el("p", { class: "soft", id: "plan-said", role: "status" }, note),
      el("div", { class: "beside" },
        el("section", { class: "day", "aria-labelledby": "day" }, el("h3", { id: "day", tabindex: "-1" }, `${date(chosen)}${chosen === now ? " · 오늘" : ""}`),
          entries.length ? el("ul", { class: "list" }, entries) : el("p", { class: "panel soft" }, "이 날의 일정이 없습니다."), under(chosen)),
        el("section", { class: "day soon", "aria-label": "임박 일정" }, el("h3", {}, "임박 일정"),
          next.length ? el("ul", { class: "list" }, next.map(line)) : el("p", { class: "panel soft" }, "다가오는 일정이 없습니다."))),
      ...trouble());
    if (focus) box.querySelector(`#${focus}`)?.focus({ preventScroll: focus !== "day" });
  }
  /** Records that were not applied, and deleted schedules. Neither disappears silently. */
  function trouble() {
    const gone = [...store.events.values()].filter(e => e.dropped), out = [];
    if (store.odd.length) out.push(el("details", { class: "odd" }, el("summary", {}, el("strong", {}, `반영하지 않은 기록 ${store.odd.length}건 (확인 필요)`)),
      el("ul", { class: "steps body" }, store.odd.map(o => el("li", {}, el("p", {}, [o.title || "제목 없음", o.start].filter(Boolean).join(" · ")), soft([o.why, o.by].filter(Boolean).join(" · ")))))));
    if (gone.length) out.push(el("details", {}, el("summary", {}, el("strong", {}, `삭제한 일정 ${gone.length}건`)),
      el("ul", { class: "steps body" }, gone.map(e => el("li", {}, el("p", {}, `${e.title} · ${span(e)}`), soft(`${e.history.at(-1).by} · ${when(e.history.at(-1).at)} 삭제`))))));
    return out;
  }
  const show = (...inside) => { dialog.replaceChildren(...inside.flat().filter(Boolean)); if (!dialog.open) dialog.showModal(); };
  const close = () => { dialog.close(); };

  function look(id, message = "") {
    const e = store.events.get(id);
    if (!e || e.dropped) return close();
    const can = store.can ? store.can(e) : mayChange(e, store.me), said = el("p", { class: "soft", role: "status" }, message), linked = cases.find(c => c.id === e.link);
    const facts = [["시간", `${span(e)} (한국 시각)`], ["분류", PLAN_KINDS[e.kind]], ["담당", e.who || "없음"], ["장소", e.place], ["등록", `${e.by} · ${when(e.made)} · ${PLAN_VIAS[e.via]}`],
      ["완료 시각", e.doneAt && when(e.doneAt)], ["연결 안건", linked ? linked.title : e.link], ["일정 ID", e.id]];
    const to = async (state, button) => {
      button.disabled = true; said.textContent = "저장하는 중입니다.";
      const done = await send({ event: e.id, act: "edit", base: e.rev, ...e, state });
      if (done.ok) look(id, "저장했습니다."); else if (done.code === "late") look(id, done.why); else { button.disabled = false; said.textContent = done.why; }
    };
    const change = (name, state) => press(name, event => to(state, event.currentTarget));
    let sure = false;
    const drop = press("삭제", async event => {
      const b = event.currentTarget;
      if (!sure) { sure = true; b.textContent = "정말 삭제"; said.textContent = "한 번 더 누르면 삭제합니다. 이력은 남습니다."; return; }
      b.disabled = true;
      const done = await send({ event: e.id, act: "drop", base: e.rev });
      if (done.ok) { note = `삭제했습니다: ${e.title}`; close(); draw("day"); } else { b.disabled = false; said.textContent = done.why; }
    }, { class: "danger" });
    show(el("div", {}, badge(word(e))), el("h3", { id: "plan-title" }, e.title), e.text ? el("p", { class: "plan-text" }, e.text) : null,
      el("dl", { class: "facts" }, facts.filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
      can ? el("div", { class: "bar" }, e.state === "plan" ? change("진행 중으로", "doing") : null, e.state !== "done" && e.state !== "off" ? change("완료로", "done") : change("다시 예정으로", "plan"),
        press("고치기", () => edit(e)), drop) : el("p", { class: "soft" }, "등록한 사람, 담당자, 관리자만 고칠 수 있습니다."),
      said, store.tie?.(e, why => look(id, why)),
      el("details", { class: "history" }, el("summary", {}, `변경 이력 ${e.history.length}건`), el("ol", { class: "steps body" }, [...e.history].reverse().map(h => el("li", {},
        el("p", {}, `${PLAN_ACTS[h.act]} · ${h.by} · ${PLAN_VIAS[h.via]}`), soft(when(h.at)), h.changes.map(([f, a, b]) => el("p", { class: "soft" }, `${PLAN_COLUMNS[f]}: ${shown(f, a)} → ${shown(f, b)}`)))))),
      press("닫기", close));
  }

  // One record at a time gets one id. Sending it again after a lost answer cannot make a second record.
  let last = null;
  async function send(op) {
    const text = JSON.stringify(op);
    if (last?.text !== text) last = { text, id: key() };
    let done;
    try { done = await store.save({ ...op, id: last.id }); } catch { done = { ok: false, why: "저장되었는지 확인하지 못했습니다. 입력은 그대로 있습니다. 다시 눌러도 두 번 등록되지 않습니다." }; }
    if (done.ok) last = null;
    draw(); // what the store knows now, also when somebody else was first. The dialog is apart and stays
    return done;
  }

  function edit(e = null) {
    const event = e?.id ?? key(), whole = e ? allDay(e) : true, set = (type, value, more = {}) => { const i = el("input", { type, ...more }); i.value = value; return i; };
    const names = [...new Set([...store.team, e?.who].filter(Boolean))];
    const f = {
      title: set("text", e?.title ?? "", { maxlength: "100", required: "", autocomplete: "off" }), kind: options(Object.entries(PLAN_KINDS), e?.kind ?? "work"),
      whole: set("checkbox", ""), day1: set("date", (e?.start ?? chosen).slice(0, 10), { required: "" }), time1: set("time", e && !whole ? e.start.slice(11) : "09:00"),
      day2: set("date", (e?.end ?? chosen).slice(0, 10), { required: "" }), time2: set("time", e && !whole ? e.end.slice(11) : "10:00"),
      who: options([["", "없음"], ...names.map(n => [n, n])], e ? e.who : store.me.name), state: options(Object.entries(PLAN_STATES).map(([k, [t]]) => [k, t]), e?.state ?? "plan"),
      place: set("text", e?.place ?? "", { maxlength: "100", autocomplete: "off" }), text: el("textarea", { rows: "3", maxlength: "1000" }),
      link: options([["", "없음"], ...cases.map(c => [c.id, c.title]), ...(e?.link && !cases.some(c => c.id === e.link) ? [[e.link, e.link]] : [])], e?.link ?? ""),
    };
    f.text.value = e?.text ?? "";
    f.whole.checked = whole;
    const times = () => { for (const t of [f.time1, f.time2]) t.hidden = f.whole.checked; };
    f.whole.addEventListener("change", times);
    f.day1.addEventListener("change", () => { if (f.day2.value < f.day1.value) f.day2.value = f.day1.value; });
    times();
    const said = el("p", { class: "wrong", role: "alert" }), go = el("button", { type: "submit", class: "main" }, "저장");
    const where = { title: f.title, start: f.day1, end: f.day2, kind: f.kind, state: f.state, who: f.who };
    const form = el("form", { class: "plan-form", novalidate: "" }, el("h3", { id: "plan-title" }, e ? "일정 고치기" : "일정 등록"), hint ? el("p", { class: "soft" }, hint) : null,
      field("제목", f.title), el("div", { class: "pair" }, field("분류", f.kind), field("상태", f.state)), el("label", { class: "check" }, f.whole, "종일"),
      el("div", { class: "pair" }, el("fieldset", {}, el("legend", {}, "시작"), f.day1, f.time1), el("fieldset", {}, el("legend", {}, "종료"), f.day2, f.time2)),
      field("담당", f.who), field("장소", f.place), field("내용", f.text), cases.length ? field("연결 안건", f.link) : null, said, el("div", { class: "bar" }, go, press("취소", () => (e ? look(e.id) : close()))));
    for (const [name, node] of [["시작 날짜", f.day1], ["시작 시각", f.time1], ["종료 날짜", f.day2], ["종료 시각", f.time2]]) node.setAttribute("aria-label", name);
    form.addEventListener("submit", async ev => {
      ev.preventDefault();
      if (go.disabled) return;
      go.disabled = true; go.textContent = "저장하는 중"; said.textContent = "";
      const time = (d, t) => (f.whole.checked ? d.value : `${d.value} ${t.value}`);
      const op = { event, act: e ? "edit" : "add", base: e?.rev ?? "", title: f.title.value.trim(), kind: f.kind.value, start: time(f.day1, f.time1), end: time(f.day2, f.time2), who: f.who.value,
        place: f.place.value.trim(), text: f.text.value.trim(), state: f.state.value, link: f.link.value };
      const person = op.who && op.who !== e?.who && store.people?.find(p => p.name === op.who);
      if (person) op.whoId = person.id; // the account, not only its name
      const done = await send(op);
      go.disabled = false; go.textContent = "저장";
      if (done.ok) {
        chosen = op.start.slice(0, 10); month = chosen.slice(0, 7);
        note = `저장했습니다: ${op.title}`; close(); draw("day");
        return;
      }
      said.textContent = done.why;
      (where[done.field] ?? go).focus();
    });
    show(form);
    f.title.focus();
  }
  draw();
  /** Called when the store has news. An open form is never thrown away. */
  return Object.assign(box, { refresh: (text = note) => { note = text; const at = document.activeElement?.dataset?.day; draw(); if (at && !dialog.open) box.querySelector(`[data-day="${at}"]`)?.focus({ preventScroll: true }); } });
}
