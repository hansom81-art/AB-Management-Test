import example, { incoming, schedule } from "./demo.js";
import journal from "./journal.js";
import { AREAS, HUBS, add, days, empty, open, place, take, when } from "./model.js";
import { badge, el, soft } from "./ui.js";
import { judge, replay } from "./schedule.js";
import collected from "./recorddemo.js";
import { planSync } from "./recordplan.js";
import { replayDays } from "./records.js";
import { recorder } from "./recordview.js";
import { boardApp, connect, handed, planApp, recordApp, requestApp, systems } from "./systems.js";
const unsaved = () => document.documentElement.setAttribute("data-unsaved", ""); // an example kept in memory only: update.js does not reload over it
let data = take(example, journal).data, sample = true, offer = null;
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

export { plans, records };
export const snapshot = () => sample ? open(data) : empty(open(data));
export function bind(draw) {
  const $ = id => document.getElementById(id);
  const box = document.createElement("div");
  for (const id of ["sample", "receive", "said"]) box.append(el(id === "said" ? "p" : "button", { id, hidden: "" }, id));
  document.querySelector("footer").append(box);
  const refresh = () => {
    const now = place(location.hash).area;
  $("sample").hidden = !AREAS[now];
  $("sample").textContent = sample ? "예시 숨기기" : "예시 보기";
  $("receive").hidden = now !== "work" || !sample;

  };
  addEventListener("hashchange", refresh);
  refresh();
  const redraw = () => { draw(); refresh(); };
$("sample").addEventListener("click", () => { sample = !sample; $("said").hidden = true; redraw(); });
// Shows how a daily journal's records reach the cases. Kept in memory only: reloading the page starts over.
$("receive").addEventListener("click", () => {
  unsaved();
  const n = { created: 0, updated: 0, fixed: 0, duplicate: 0, ask: 0 };
  for (const record of incoming) {
    const done = add(data, record);
    data = done.data;
    n[done.result]++;
  }
  redraw();
  $("said").textContent = `예시 기록 ${incoming.length}건: 새 안건 ${n.created}, 기존 안건에 추가 ${n.updated}, 고침 ${n.fixed}, 중복 제외 ${n.duplicate}, 확인이 필요해 넣지 않음 ${n.ask}`;
  $("said").hidden = false;
});
}
