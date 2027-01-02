// The month, one day, the search and the corrections of the personal work records (#281). `store` decides where the records are:
// made-up ones in memory in this public app, the owner's private sheet in the web app (prototypes/work-records).
import { date, shift, weeks, when } from "./model.js";
import { REC_HOWS, REC_REACH, REC_RESULTS, REC_SCOPES, REC_STATES, REC_SURE, REC_TYPES, dayFrom, fieldsOf, fromCall, itemsOf, laterOf, looseDays, mattersOf, missedDays, namesFile, searchDays, sourcesOf, topicsOf, wordOf } from "./records.js";
import { topicBoard } from "./topicview.js";
import { markKey } from "./recordplan.js";
import { squeeze } from "./schedule.js";
import { badge, el, soft } from "./ui.js";

const press = (text, does, more = {}) => { const b = el("button", { type: "button", ...more }, text); b.addEventListener("click", does); return b; };
const select = (pairs, value, more = {}) => { const box = el("select", more, pairs.map(([v, t]) => el("option", { value: v }, t))); box.value = value; return box; };
const named = table => Object.entries(table).map(([k, v]) => [k, [v].flat()[0]]);
const say = (field, value) => (!value ? "없음" : field === "state" ? REC_STATES[value][0] : field === "sure" ? REC_SURE[value][0] : field === "due" || field === "was" ? date(value) : value);
const HOW_OK = { ok: "검색할 수 있는 범위를 끝까지 확인했습니다. 전체 대화의 원문을 대조한 것은 아닙니다.", part: "빠진 내용이 있을 수 있습니다. 아래의 확인 범위를 보세요.",
  none: "검색할 수 있는 범위를 끝까지 확인했고 업무 자료가 없었습니다.", fail: "수집에 실패했습니다. 업무가 없었다는 뜻이 아닙니다.", miss: "이 날은 수집한 기록이 없습니다. 업무가 없었다는 뜻이 아닙니다." };

const FIELD = fieldsOf("next"), TOLD = { "등록": "ok", "취소": "", "확인 필요": "ask" };

/** marks: what the shared schedule says about each schedule here (recordplan.js). start: a day, or "todo".
 * store: { days, odd, since, marks, today(), save(fix) → { ok, why } }. moved(day): the person chose another day. beside(day): something to put under the day. */
export function recorder({ store, start = "", moved = () => {}, beside = () => null, hint = "" }) {
  const box = el("section", { class: "records", "aria-label": "개인 업무자료" }), page = el("div", { class: "planner" }), dialog = el("dialog", { "aria-labelledby": "fix-title" });
  box.append(page, dialog); // apart, because moving an open dialog would close it
  const today = () => store.today(), dayWord = d => (d.slice(0, 4) === today().slice(0, 4) ? "" : `${Number(d.slice(0, 4))}년 `) + date(d);
  const latest = [...store.days.keys()].sort().pop();
  let chosen = (start === "todo" ? null : dayFrom(start, today())) ?? latest ?? today(), month = chosen.slice(0, 7), note = "";
  const find = { words: "", topic: "", type: "", state: "", sure: "", left: start === "todo" ? "yes" : "" };
  const open = new Set(); // items that stay open when the page is drawn again

  let mode = "day"; // or "topic": the same records by subject (#397)
  const sift = { topic: "", state: "" };
  function go(d, focus = "day") { mode = "day"; chosen = d; month = d.slice(0, 7); note = ""; moved(d); draw(focus); }
  const word = d => { const r = store.days.get(d)?.result ?? (missed.has(d) ? "miss" : null); return r && REC_RESULTS[r]; };
  let missed = new Set(), later = new Map(), named_ = new Map(), matters = [], matterOf = new Map(), readOf = null, listed = false;

  function item(x, dated) {
    const id = `${x.day}|${x.key}`, notes = x.notes.length ? el("p", { class: "notice" }, `확인 필요: ${x.notes.join(" · ")}`) : null;
    const plan = store.marks?.[markKey(x)], kin = x.ref ? itemsOf(store.days.get(x.day)).filter(y => y !== x && y.ref === x.ref).map(y => y.title).join(", ") : "";
    const facts = [["공동 달력", plan && plan[1]], ["시간", x.time && `${x.time}${x.end ? `~${x.end}` : " (끝나는 시각 미확인)"}`], ["장소", x.place], ["담당", x.who], ["원래 날짜", x.was && date(x.was)], ["같은 안건", later.has(x) && `${date(later.get(x).day)}의 기록으로 이어짐 (${wordOf(later.get(x))[0]})`], ["같은 제목의 기록", (named_.get(squeeze(x.title)) ?? []).filter(y => y !== x && y.day !== x.day && later.get(x) !== y).map(y => `${date(y.day)} ${REC_TYPES[y.type]} · ${y.topic}`).slice(0, 5).join(", ")], ["같은 원본", kin], ["출처", `${sourcesOf(x).join(" / ") || "없음"}${namesFile(x) ? " (이름만 있습니다. 원본은 여기서 열 수 없습니다)" : ""}`], ["예정일", x.due ? date(x.due) : x.type === "next" ? "날짜 미정" : ""]];
    const more = el("details", open.has(id) ? { open: "" } : {}, el("summary", {}, el("span", { class: "words" }, el("span", {}, badge(wordOf(x)), " ", badge(REC_SURE[x.sure]), ...(plan ? [" ", badge([`달력 ${plan[0]}`, TOLD[plan[0]]])] : [])), el("strong", {}, x.title),
      soft([dated && dayWord(x.day), REC_TYPES[x.type], fromCall(x) && "통화", x.topic, x.due && `예정 ${date(x.due)}`, x.notes.length && "확인 필요"].filter(Boolean).join(" · ")))),
      el("div", { class: "body" }, x.text ? el("p", { class: "plan-text" }, x.text) : null, notes,
        el("dl", { class: "facts" }, facts.filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
        el("div", { class: "bar" }, press("고치기", () => edit(x)), matterOf.get(x)?.items.length > 1 ? press(`이 안건의 이력 ${matterOf.get(x).items.length}건`, () => showMatter(matterOf.get(x))) : null, dated ? press("이 날 보기", () => { reset(); go(x.day); }) : null),
        el("details", { class: "history" }, el("summary", {}, `수집·정정 이력 ${x.history.length}건`), el("ol", { class: "steps body" }, [...x.history].reverse().map(h => el("li", {},
          el("p", {}, `${REC_HOWS[h.how]}${h.drop ? " · 삭제" : h.changes.length ? "" : " · 처음 기록"}`), soft(when(h.at)), h.changes.map(([f, a, b]) => el("p", { class: "soft" }, `${FIELD[f]}: ${say(f, a)} → ${say(f, b)}`))))))));
    more.addEventListener("toggle", () => (more.open ? open.add(id) : open.delete(id)));
    return el("li", {}, more);
  }

  function showMatter(m) {
    reset(); Object.assign(sift, { topic: m.id.split("|")[0], state: "" }); open.add(`matter|${m.id}`); mode = "topic"; note = ""; draw();
    const at = [...box.querySelectorAll("[data-matter]")].find(n => n.dataset.matter === m.id);
    (at?.querySelector("summary") ?? box.querySelector("#subjects"))?.focus();
  }
  /** The days of the month that have something to read, in words. The same days as in the calendar. */
  function dayList() {
    const some = [...store.days.values()].filter(d => d.day.startsWith(month)).sort((a, b) => b.day.localeCompare(a.day));
    const list = el("details", { class: "history", id: "days", ...(listed ? { open: "" } : {}) }, el("summary", {}, `날짜 목록 ${some.length}일`), el("ul", { class: "links body" }, some.length ? some.map(d => {
      const n = itemsOf(d).length, b = press("", () => go(d.day), { class: "day-row" });
      b.append(el("strong", {}, date(d.day)), soft([d.result ? REC_RESULTS[d.result][0] : "채팅 수집 안 됨", `자료 ${n}건`, d.calls && "통화 있음"].filter(Boolean).join(" · ")), ...(d.summary ? [el("span", { class: "gist" }, d.summary)] : []));
      return el("li", {}, b);
    }) : el("li", {}, soft("이 달에는 기록이 없습니다."))));
    list.addEventListener("toggle", () => { listed = list.open; });
    return list;
  }

  function calendar() {
    const now = today(), [y, m] = month.split("-");
    const cell = d => {
      if (!d) return el("td");
      const r = word(d), n = itemsOf(store.days.get(d)).length, future = d > now;
      const b = press("", () => go(d), { "data-day": d, "aria-pressed": String(d === chosen), "aria-label": `${date(d)}${d === now ? ", 오늘" : ""}, ${r ? r[0] : "기록 없음"}${n ? `, 자료 ${n}건` : ""}`,
        class: ["cell", d === now ? "today" : "", d === chosen ? "selected" : ""].join(" ").trim(), ...(future ? { disabled: "" } : {}) });
      b.append(el("span", { class: "number" }, String(Number(d.slice(8)))), ...(r ? [el("span", { class: "chips" }, el("span", { class: "chip" }, el("span", { class: `mark ${r[2]}`, "aria-hidden": "true" }), el("span", {}, r[0])))] : []),
        ...(n ? [el("span", { class: "count" }, `${n}건`)] : []));
      return el("td", {}, b);
    };
    const move = by => () => { month = shift(month, by); draw("month"); };
    return el("section", { class: "panel month", "aria-label": "자료 달력" },
      el("div", { class: "bar" }, press("‹", move(-1), { "aria-label": "이전 달" }), el("h3", { id: "month", tabindex: "-1" }, `${y}년 ${Number(m)}월`), press("›", move(1), { "aria-label": "다음 달" }), press("어제", () => go(dayFrom("어제", now)))),
      el("table", { "aria-labelledby": "month" }, el("thead", {}, el("tr", {}, [..."일월화수목금토"].map(w => el("th", { scope: "col" }, w)))), el("tbody", {}, weeks(month).map(w => el("tr", {}, w.map(cell))))),
      el("p", { class: "legend" }, [["done", "검색 범위 수집"], ["doing", "일부만 수집"], ["plan", "업무 없음"], ["found", "실패 또는 수집 안 됨"]].map(([mark, text]) => el("span", {}, el("span", { class: `mark ${mark}`, "aria-hidden": "true" }), text))));
  }

  function dayPart() {
    const day = store.days.get(chosen), list = itemsOf(day), chats = day?.runs.filter(r => r.how !== "call") ?? [], last = chats.at(-1), good = chats.filter(r => r.result !== "fail").at(-1), result = day?.result ?? "miss";
    const count = n => (n == null ? "세지 않음" : `${n}건`);
    // A day may stand on an earlier, complete collection: then that one says how far it reached.
    const basis = chats.filter(r => r.result === result).at(-1) ?? good ?? last, calls = day?.runs.filter(r => r.how === "call").at(-1);
    const marks = list.map(x => store.marks?.[markKey(x)]?.[0]), many = [["저장", list.length], ["달력 등록", marks.filter(m => m === "등록").length], ["남은 할 일", list.filter(x => x.type === "todo" && !later.has(x) && x.state !== "done" && x.state !== "off" && x.state !== "info").length],
      ["확인 필요", list.filter((x, i) => x.sure === "no" || x.notes.length || marks[i] === "확인 필요").length]];
    const states = ["진행 중", "예정", "완료", "완료 여부 미확인", "취소"].map(w => [w, list.filter(x => wordOf(x)[0] === w).length]).filter(([, n]) => n), files = list.filter(namesFile);
    return el("section", { class: "day", "aria-labelledby": "day" }, el("h3", { id: "day", tabindex: "-1" }, `${dayWord(chosen)}${chosen === today() ? " · 오늘" : ""}`),
      el("div", { class: "panel" }, badge(REC_RESULTS[result]), list.length ? el("p", { class: "tally" }, many.map(([k, n]) => `${k} ${n}건`).join(" · ")) : null, states.length ? el("p", { class: "soft" }, states.map(([k, n]) => `${k} ${n}`).join(" · ")) : null, day?.summary ? el("p", { class: "plan-text" }, day.summary) : null, soft(HOW_OK[result]),
        basis?.unfinished && result === "part" ? soft("그날이 끝나기 전에 수집했습니다. 다음 날 다시 수집해야 합니다.") : null,
        last?.result === "fail" && result !== "fail" ? el("p", { class: "notice" }, "마지막 수집은 실패했습니다. 아래는 그 전에 수집한 내용입니다.") : null,
        basis?.doubts.length ? el("p", { class: "notice" }, `대화방 확인 필요: ${basis.doubts.join(" · ")}`) : null,
        el("p", { class: "soft" }, day?.calls ? `업무 통화: ${REC_RESULTS[day.calls][0]}. 판별 보류 ${count(calls.excluded.unsure)}, 뺀 개인 통화 ${count(calls.excluded.personal)}` : "업무 통화: 연결된 기록 없음"),
        day?.told.length ? el("div", { class: "told" }, el("h4", {}, "통화 요약"), day.told.map(t => el("p", { class: "plan-text" }, t.text))) : null,
        files.length ? el("p", { class: "soft" }, `사진·첨부가 적힌 자료 ${files.length}건: ${files.slice(0, 5).map(x => x.title).join(", ")}. 이름만 있고 원본은 여기서 열 수 없습니다.`) : null,
        basis ? el("dl", { class: "facts" }, Object.entries(REC_SCOPES).filter(([k]) => k !== "calls").map(([k, name]) => el("div", {}, el("dt", {}, name), el("dd", {}, REC_REACH[basis.scope[k]]))),
          el("div", {}, el("dt", {}, "넣지 않은 것"), el("dd", {}, `개인 대화 ${count(basis.excluded.personal)}, 민감정보 ${count(basis.excluded.sensitive)}`))) : null,
        ...[basis, calls].filter(r => r?.held.length).map(r => el("p", { class: "notice" }, `받지 않은 항목 ${r.held.length}건: ${[...new Set(r.held.map(h => h.why))].join(" · ")}`)),
        el("div", { class: "bar" }, press("이 날짜 수집 요청 복사", async () => {
          try { await navigator.clipboard.writeText(`${Number(chosen.slice(5, 7))}/${Number(chosen.slice(8))} (${chosen}) 업무자료를 모아 줘. ‘AB 개인 업무자료 (비공개)’ 시트의 GPT 안내 탭대로 해 줘.`); note = "복사했습니다. GPT의 업무자료 채팅에 붙여 넣으세요."; } catch { note = `복사하지 못했습니다. GPT의 업무자료 채팅에 ‘${chosen}’이라고 적으세요.`; }
          box.querySelector("#rec-said").textContent = note;
        })), beside(chosen)),
      list.length ? Object.entries(REC_TYPES).map(([type, name]) => { const some = list.filter(x => x.type === type); return some.length ? [el("h4", {}, `${name} ${some.length}건`), el("ul", { class: "list" }, some.map(x => item(x)))] : []; }).flat() : null,
      day ? el("details", {}, el("summary", {}, `수집 실행 ${day.runs.length}회`), el("ol", { class: "steps body" }, [...day.runs].reverse().map(r => el("li", {}, el("p", {}, `${REC_HOWS[r.how]} · ${REC_RESULTS[r.result][0]}`),
        soft(`${when(r.at)} · 새로 ${r.added}, 바뀜 ${r.changed}, 같음 ${r.same}, 받지 않음 ${r.held.length}`))))) : null);
  }

  const searching = () => Object.values(find).some(Boolean);
  function results() {
    const list = searchDays(store.days, find);
    return el("section", { class: "day", "aria-labelledby": "found" }, el("h3", { id: "found", tabindex: "-1" }, `${find.left ? "남은 할 일과 일정" : "찾은 자료"} ${list.length}건`),
      list.length ? el("ul", { class: "list" }, list.slice(0, 100).map(x => item(x, true))) : el("p", { class: "panel soft" }, "맞는 자료가 없습니다. 수집하지 않은 날의 자료는 찾을 수 없습니다."),
      list.length > 100 ? el("p", { class: "soft" }, "앞의 100건만 보입니다. 낱말을 더 넣어 주세요.") : null);
  }

  const body = el("div", { class: "planner" });
  const words = el("input", { type: "search", autocomplete: "off", placeholder: "제목, 내용, 주제, 출처" }), jump = el("input", { type: "text", autocomplete: "off", placeholder: "12/21, 12월 21일, 어제" });
  const wrong = el("p", { class: "wrong", role: "alert" });
  words.addEventListener("input", () => { find.words = words.value; draw(); });
  const turn = (to, text) => press(text, () => { const kept = words.value; reset(); words.value = find.words = kept; mode = to; note = ""; draw(); }, { "data-view": to });
  const views = el("div", { class: "turns", role: "group", "aria-label": "보기" }, turn("day", "날짜별"), turn("topic", "내용별"));
  const jumpForm = el("form", { class: "field", novalidate: "" }, el("label", {}, "날짜로 가기", jump), el("button", { type: "submit" }, "보기"), wrong);
  jumpForm.addEventListener("submit", ev => {
    ev.preventDefault();
    const d = dayFrom(jump.value, today());
    wrong.textContent = d ? "" : "오늘까지의 날짜를 12/21처럼 적어 주세요.";
    if (!d) return jump.focus();
    reset(); go(d);
  });
  const chooser = el("div", { class: "pair" });
  const reset = () => { words.value = ""; for (const k of Object.keys(find)) find[k] = ""; };
  const byDay = [jumpForm, el("details", { class: "history" }, el("summary", {}, "주제·종류·상태로 좁히기"), el("div", { class: "body" }, chooser)), press("남은 할 일과 일정", () => { reset(); find.left = "yes"; draw("found"); })];
  page.append(views, el("div", { class: "panel" }, byDay[0], el("label", {}, "모든 날짜에서 찾기", words), ...byDay.slice(1)),
    el("p", { class: "soft", id: "rec-said", role: "status", tabindex: "-1" }), body);

  function draw(focus) {
    missed = new Set(missedDays(store.days, store.since, today()));
    if (readOf !== store.days) { // once for each reading, not for each key that is pressed
      readOf = store.days; later = laterOf(readOf); named_ = new Map();
      for (const x of [...readOf.values()].flatMap(itemsOf)) if (x.type === "todo" || x.type === "next") { const k = squeeze(x.title); named_.set(k, [...(named_.get(k) ?? []), x]); }
      matters = mattersOf(readOf); matterOf = new Map(matters.flatMap(m => m.items.map(x => [x, m])));
    }
    for (const b of views.children) b.setAttribute("aria-pressed", String(b.dataset.view === mode));
    for (const part of byDay) part.hidden = mode === "topic";
    const board = () => topicBoard({ days: store.days, matters, open, dayWord, draw, pick: Object.assign(sift, { words: find.words }), showDay: x => { open.add(`${x.day}|${x.key}`); reset(); go(x.day); } });
    const pick = (k, name, all) => { const s = select([["", "전체"], ...all], find[k], { "data-find": k }); s.addEventListener("change", () => { find[k] = s.value; draw(); box.querySelector(`[data-find=${k}]`).focus(); }); return el("label", {}, name, s); };
    chooser.replaceChildren(pick("topic", "주제", topicsOf(store.days).map(t => [t, t])), pick("type", "종류", named(REC_TYPES)), pick("state", "상태", named(REC_STATES)), pick("sure", "확인 여부", named(REC_SURE)));
    const gaps = [...missed].reverse(), loose = looseDays(store.days, today()).reverse(), days = list => el("div", { class: "bar" }, list.slice(0, 5).map(d => press(date(d), () => { reset(); go(d); })));
    body.replaceChildren(...[gaps.length ? el("div", { class: "notice" }, el("p", {}, `수집하지 않은 날 ${gaps.length}일. 매일 예약이 멈췄거나 저장하지 못했을 수 있습니다.`), days(gaps)) : null,
      loose.length ? el("details", { class: "history", id: "loose" }, el("summary", {}, `끝까지 확인하지 못한 날 ${loose.length}일`), el("div", { class: "body" }, soft("하루가 끝나기 전에 저장했거나, 일부만 읽었거나, 수집에 실패한 날입니다. 빠진 말이 있을 수 있습니다. 그날의 업무 채팅을 열고 “업무 저장”이라고 말하면 나머지가 더해집니다."), days(loose))) : null,
      mode === "topic" ? board() : searching() ? results() : null, mode === "topic" ? null : searching() ? press("달력으로 돌아가기", () => { reset(); draw("month"); }) : el("div", { class: "split" }, el("div", { class: "side" }, calendar(), dayList()), dayPart()),
      store.odd.length ? el("details", { class: "odd" }, el("summary", {}, el("strong", {}, `반영하지 않은 기록 ${store.odd.length}건 (확인 필요)`)), el("ul", { class: "steps body" }, store.odd.map(o => el("li", {}, el("p", {}, o.day || "날짜 없음"), soft(o.why))))) : null,
      hint ? el("p", { class: "soft" }, hint) : null].filter(Boolean));
    box.querySelector("#rec-said").textContent = note;
    if (focus) box.querySelector(`#${focus}`)?.focus({ preventScroll: focus !== "day" });
  }

  // One correction gets one id. Sending it again after a lost answer cannot apply it twice.
  let last = null;
  async function send(fix) {
    const text = JSON.stringify(fix);
    if (last?.text !== text) last = { text, id: crypto.randomUUID() };
    let done;
    try { done = await store.save({ ...fix, id: last.id }); } catch { done = { ok: false, why: "저장되었는지 확인하지 못했습니다. 입력은 그대로 있습니다. 다시 눌러도 두 번 저장되지 않습니다." }; }
    if (done.ok) last = null;
    draw();
    return done;
  }
  function edit(x) {
    const set = (type, value) => { const i = el("input", { type }); i.value = value; return i; };
    const text = (k, max) => { const i = el("input", { type: "text", maxlength: String(max), autocomplete: "off" }); i.value = x[k]; return i; };
    const plan = x.type !== "next" ? {} : { time: set("time", x.time), end: set("time", x.end), place: text("place", 100), who: text("who", 40), was: set("date", x.was) };
    const f = { title: text("title", 100), topic: text("topic", 40), text: el("textarea", { rows: "4", maxlength: "1000" }), state: select(named(REC_STATES), x.state), sure: select(named(REC_SURE), x.sure), from: text("from", 200), due: set("date", x.due), ...plan };
    f.text.value = x.text;
    const said = el("p", { class: "wrong", role: "alert" }), go_ = el("button", { type: "submit", class: "main" }, "저장");
    const finish = async (fix, button, words_) => {
      button.disabled = true; said.textContent = "";
      const done = await send({ day: x.day, item: { key: x.key }, ...fix });
      button.disabled = false;
      if (!done.ok) { said.textContent = done.why; return; }
      note = words_; dialog.close(); draw("rec-said");
    };
    let sure = false;
    const drop = press("삭제", ev => {
      if (!sure) { sure = true; drop.textContent = "정말 삭제"; said.textContent = "한 번 더 누르면 목록에서 뺍니다. 다시 수집해도 나오지 않습니다."; return; }
      finish({ drop: true }, ev.currentTarget, `삭제했습니다: ${x.title}`);
    }, { class: "danger" });
    const form = el("form", { class: "plan-form", novalidate: "" }, el("h3", { id: "fix-title" }, "자료 고치기"), hint ? el("p", { class: "soft" }, hint) : null, Object.entries(f).map(([k, node]) => el("label", {}, FIELD[k], node)), said,
      el("div", { class: "bar" }, go_, press("취소", () => dialog.close()), drop));
    form.addEventListener("submit", ev => {
      ev.preventDefault();
      if (go_.disabled) return;
      const changed = Object.fromEntries(Object.entries(f).map(([k, n]) => [k, n.value.trim()]).filter(([k, v]) => v !== x[k]));
      finish({ set: changed }, go_, `고쳤습니다: ${f.title.value.trim()}`);
    });
    dialog.replaceChildren(form);
    dialog.showModal();
    f.title.focus();
  }
  draw();
  /** Called when the store has news. An open form and the words being typed are apart, so neither is lost. */
  return Object.assign(box, { refresh: () => { const at = document.activeElement?.dataset?.day; note = "새 내용을 받았습니다."; draw(); if (at && !dialog.open) box.querySelector(`[data-day="${at}"]`)?.focus({ preventScroll: true }); } });
}
