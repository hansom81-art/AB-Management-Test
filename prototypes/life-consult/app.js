import * as m from "../../docs/life-solver/model.js";
import { badge, button, download, el, field, soft } from "../../docs/life-solver/ui.js";
import * as c from "./consult.js";

const $ = id => document.getElementById(id);
let problems = [], skip = 0, busy = false, answer = null, source = "";

// The AI: inside claude.ai the page's own `sample` ability, which uses the viewer's Claude allowance and asks for permission first.
// A test may put a made-up one in `window.madeUp`. It is always shown as made up, here and in every record it leaves.
const sample = await window.claude?.use?.("sample")?.catch(() => null);
if (window.madeUp) { answer = window.madeUp; source = "모의 응답"; }
else if (sample) { answer = async text => (await sample(text, { cache: false })).text; source = "Claude"; }
$("engine").textContent = !answer ? "이 화면에서는 AI가 바로 답할 수 없습니다. claude.ai 안에서 열어야 하며, 지금은 LIFE SOLVER의 '보낼 글 만들기'를 쓰세요."
  : source === "Claude" ? "Claude가 바로 답합니다. 누를 때마다 내 Claude 사용량을 쓰고, 적은 글이 Claude로 갑니다." : "모의 응답입니다. 실제 AI의 답이 아닙니다.";
$("talk").querySelector("button").disabled = !answer;

let hide;
function say(text) {
  $("said").textContent = text;
  $("said").hidden = false;
  clearTimeout(hide);
  hide = setTimeout(() => { $("said").hidden = true; }, 8000);
}
/** One question at a time. What was typed stays until its answer is in. */
async function work(press, act) {
  if (busy) return;
  const name = press.textContent;
  busy = press.disabled = true;
  press.textContent = "답을 기다리는 중…";
  try { await act(); draw(); } catch (error) { say(c.why(error)); }
  busy = press.disabled = false;
  press.textContent = name;
}
$("talk").addEventListener("submit", event => {
  event.preventDefault();
  const box = event.target.elements.said, text = box.value;
  work(event.target.querySelector("button"), async () => {
    const made = c.sort(await answer(c.prompt(text)), source);
    problems = [...problems, ...made];
    if (box.value === text) box.value = "";
    say(made.length > 1 ? `문제 ${made.length}개로 나눴습니다.` : "정리했습니다.");
  });
});
$("save").addEventListener("click", () => download(new Blob([JSON.stringify({ ...m.blank(), problems }, null, 1)], { type: "application/json" }), `life-consult-${m.today()}.json`));

function card(p) {
  const r = p.research.at(-1), warn = m.caution(p);
  const ask = el("form", { submit: event => {
    event.preventDefault();
    const question = event.target.elements.question.value;
    work(event.target.querySelector("button"), async () => {
      const next = await c.further(p, question, answer, source);
      problems = problems.map(x => x.id === p.id ? next : x);
    });
  } }, field("더 물어보기", el("textarea", { name: "question", rows: 2, maxlength: 2000, required: true })), el("button", {}, "물어보기"));
  return el("article", { class: "panel", "data-problem": p.id }, el("h3", {}, p.title), el("p", {}, badge(m.CATEGORIES[p.category]), " ", badge(r.source, r.source === "모의 응답" ? "bad" : "go"), p.due ? [" ", badge(m.due(p).text, m.due(p).colour)] : null),
    warn ? el("p", { class: "notice" }, warn) : null, el("p", {}, r.summary),
    r.options.map(o => el("div", { class: "option" }, el("h4", {}, o.name, o.name === r.recommended ? [" ", badge("추천", "go")] : null),
      el("dl", {}, [["비용", o.cost ? m.money(o.cost) : "미확인"], ["시간", o.time || "미확인"], ["장점", o.pros.join(" / ") || "없음"], ["단점", o.cons.join(" / ") || "없음"]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])))),
    r.evidence.length ? null : badge("출처 없음. 사실로 보지 말고 확인하세요", "ask"),
    r.uncertain.length ? el("div", {}, el("h4", {}, "확인하지 못한 것"), el("ul", {}, r.uncertain.map(t => el("li", {}, t)))) : null, ask);
}
function draw() {
  const one = c.now(problems, skip);
  $("now").hidden = !one;
  if (one) $("now").replaceChildren(el("h2", {}, "지금은 이것 하나만"), el("p", { id: "one" }, one.text), soft(one.problem.title), el("div", { class: "row" },
    button("했어요", () => {
      const at = new Date().toISOString();
      if (one.item) m.check(one.problem, one.item.id, true, at);
      else { if (one.problem.status === "waiting") m.setStatus(one.problem, "doing", at); m.addCheck(one.problem, one.text, at); m.check(one.problem, one.problem.checklist.find(x => x.text === one.text).id, true, at); m.edit(one.problem, { next: "" }, at); }
      draw();
    }, "main"), one.more ? button("다른 것", () => { skip += 1; draw(); }) : null));
  $("list").replaceChildren(...problems.map(card));
  $("out").hidden = !problems.length;
}
