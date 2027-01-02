// The same personal work records by subject instead of by day (#397). recordview.js draws it and owns the search and the corrections.
import { date } from "./model.js";
import { MATTER_STATES, REC_SURE, REC_TYPES, alike, fromCall, matterIs, namesFile, searchMatters, sourcesOf, wordOf } from "./records.js";
import { badge, el, soft } from "./ui.js";

const MOST_MATTERS = 100, MOST_TOLD = 60;
/** pick: { words, topic, state }, changed here. open: ids that stay open. dayWord(day), showDay(item), draw(focus): from the recorder. */
export function topicBoard({ days, matters, pick, open, dayWord, showDay, draw }) {
  const button = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };
  const topicOf = m => m.id.split("|")[0], found = searchMatters(days, matters, pick.words);
  const inTopic = found.filter(m => !pick.topic || topicOf(m) === pick.topic), inState = found.filter(m => matterIs(m, pick.state)), list = inTopic.filter(m => matterIs(m, pick.state));
  const names = new Map(matters.map(m => [topicOf(m), m.topic]));
  /** Only what the records really have is offered. What is chosen stays, also when nothing of it is left. */
  const choices = (kind, label, pairs) => el("div", { class: "picks", role: "group", "aria-label": label }, pairs.filter(([v, , n]) => !v || n || v === pick[kind]).map(([v, name, n]) =>
    button(`${name} ${n}`, () => { pick[kind] = v; draw(`pick-${kind}`); }, { "aria-pressed": String(v === pick[kind]), ...(v === pick[kind] ? { id: `pick-${kind}` } : {}) })));
  const topics = [...names].sort((a, b) => (a[1] === "기타") - (b[1] === "기타") || a[1].localeCompare(b[1], "ko"));

  const told = x => el("li", {}, el("p", {}, el("strong", {}, dayWord(x.day)), " ", badge(wordOf(x)), " ", badge(REC_SURE[x.sure])),
    soft([REC_TYPES[x.type], fromCall(x) && "통화", x.due && `예정 ${date(x.due)}${x.time ? ` ${x.time}` : ""}`, x.place, x.who && `담당 ${x.who}`].filter(Boolean).join(" · ")),
    x.text ? el("p", { class: "plan-text" }, x.text) : null, x.notes.length ? el("p", { class: "notice" }, `확인 필요: ${x.notes.join(" · ")}`) : null,
    el("p", { class: "soft" }, `출처: ${sourcesOf(x).join(" / ") || "없음"}${namesFile(x) ? " (이름만 있습니다. 원본은 여기서 열 수 없습니다)" : ""}`), button("이 날 보기", () => showDay(x)));
  function inside(m) {
    const near = alike(matters, m), most = m.items.slice(-MOST_TOLD);
    return [el("h5", {}, "다음 할 일"), m.left.length ? el("ul", { class: "steps" }, m.left.map(x => el("li", {}, el("p", {}, `${REC_TYPES[x.type]} · ${x.due ? date(x.due) + (x.time ? ` ${x.time}` : "") : "날짜 미정"}`), soft(`${dayWord(x.day)} 기록 · ${wordOf(x)[0]}`)))) : soft("기록된 것이 없습니다."),
      near.length ? el("p", { class: "notice" }, `같은 일일 수 있는 안건: ${near.slice(0, 5).map(o => `${o.title} (${o.topic})`).join(", ")}. 확실하지 않아 합치지 않았습니다.`) : null,
      el("h5", {}, `날짜순 이력 ${m.items.length}건`), most.length < m.items.length ? soft(`최근 ${MOST_TOLD}건만 보입니다.`) : null, el("ol", { class: "steps" }, most.map(told))].filter(Boolean);
  }
  function row(m) {
    const id = `matter|${m.id}`, first = m.items[0].day, end = m.items[m.items.length - 1].day, body = el("div", { class: "body" }), next = m.left[m.left.length - 1];
    const ask = m.items.some(x => x.sure === "no" || x.notes.length);
    const box = el("details", { "data-matter": m.id, ...(open.has(id) ? { open: "" } : {}) }, el("summary", {}, el("span", { class: "words" }, el("span", {}, badge(wordOf(m.now)), ...(ask ? [" ", badge(["확인 필요", "ask"])] : [])), el("strong", {}, m.title),
      soft([first === end ? dayWord(end) : `${dayWord(first)} ~ ${dayWord(end)}`, `기록 ${m.items.length}건`, next && `다음: ${REC_TYPES[next.type]}${next.due ? ` ${date(next.due)}` : ""}`].filter(Boolean).join(" · ")))), body);
    if (box.open) body.append(...inside(m));
    box.addEventListener("toggle", () => { if (box.open) open.add(id); else open.delete(id); if (box.open && !body.firstChild) body.append(...inside(m)); });
    return el("li", {}, box);
  }
  const shown = list.slice(0, MOST_MATTERS), groups = topics.map(([key, name]) => [key, name, shown.filter(m => topicOf(m) === key)]).filter(g => g[2].length);
  if (!matters.length) return el("section", { class: "panel empty" }, el("h3", { id: "subjects", tabindex: "-1" }, "아직 모인 기록이 없습니다"), soft("GPT가 업무 기록이나 통화 요약을 저장하면 주제가 저절로 나옵니다."));
  return el("div", { class: "split by-topic" },
    el("section", { class: "panel", "aria-label": "주제와 상태 고르기" }, el("h4", {}, "주제"), choices("topic", "주제", [["", "전체", inState.length], ...topics.map(([k, name]) => [k, name, inState.filter(m => topicOf(m) === k).length])]),
      el("h4", {}, "상태"), choices("state", "상태", [["", "전체", inTopic.length], ...Object.entries(MATTER_STATES).map(([k, name]) => [k, name, inTopic.filter(m => matterIs(m, k)).length])])),
    el("section", { class: "day", "aria-labelledby": "subjects" }, el("h3", { id: "subjects", tabindex: "-1" }, `안건 ${list.length}건`),
      ...(list.length ? groups.flatMap(([, name, some]) => [el("h4", {}, name), el("ul", { class: "list" }, some.map(row))]) : [el("p", { class: "panel soft" }, "맞는 안건이 없습니다. 수집하지 않은 날의 내용은 찾을 수 없습니다.")]),
      list.length > MOST_MATTERS ? soft(`최근 ${MOST_MATTERS}건만 보입니다. 주제나 낱말로 좁혀 주세요.`) : null));
}
