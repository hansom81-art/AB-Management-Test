// From the personal work records (#281) to the shared schedule (#274): which schedules are settled, and what has to be written for them.
// Pure functions. Only title, day, time, place and who go to the shared schedule: never the text or the source of a personal record.
import { itemsOf } from "./records.js";
import { judge, replay, seoul, squeeze, tidy, PLAN_FIELDS } from "./schedule.js";

const recMark = text => { // FNV-1a twice: a short name that is the same every time
  let a = 0x811c9dc5, b = 0x1000193;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b ^ text.charCodeAt(i), 2654435761); }
  return ((a >>> 0).toString(36) + (b >>> 0).toString(36)).slice(0, 14);
};
const planId = x => `rec-${x.day.replace(/-/g, "")}-${recMark(x.key)}`;
export const markKey = x => `${x.day}|${x.key}`;

/** What the schedule should say. An end that nobody said is not made up: then it is a whole day, with the start in words. */
function planOf(x, first) {
  const timed = x.time && x.end && x.end > x.time, text = ["개인 업무자료에서 자동 등록"];
  if (x.time && !timed) text.push(`시작 ${x.time}, 끝나는 시각 미확인`);
  return tidy({ title: x.title, kind: "work", start: timed ? `${x.due} ${x.time}` : x.due, end: timed ? `${x.due} ${x.end}` : x.due, who: x.who, place: x.place, text: text.join(". "),
    state: x.state === "done" ? "done" : x.state === "doing" ? "doing" : x.state === "off" ? "off" : "plan", link: `자료 ${first}` }).fields;
}
/** Day by day → the settled schedules, and for every other one why a person has to look. One schedule told on many days stays one. */
export function plansFrom(days) {
  const plans = [], doubts = new Map(), gone = [];
  for (const day of [...days.values()].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const x of day.items.values()) if (x.type === "next" && x.dropped) gone.push(planId(x));
    for (const x of itemsOf(day).filter(i => i.type === "next")) {
      const no = why => doubts.set(markKey(x), why), same = plans.filter(p => p.name === squeeze(x.title)), live = same.filter(p => p.item.state !== "off");
      const go = p => { p.item = { ...x, due: x.due || p.item.due, time: x.time || (x.due && x.due !== p.item.due ? "" : p.item.time), end: x.end || (x.due && x.due !== p.item.due ? "" : p.item.end), place: x.place || p.item.place, who: x.who || p.item.who }; p.from.push(markKey(x)); p.dues.push(x.due); };
      if (x.sure !== "yes") { no("미확인이라 달력에 넣지 않음"); continue; }
      if (x.state === "info") { no("참고로만 말해 달력에 넣지 않음"); continue; }
      const at = same.filter(p => p.item.due === x.due).pop(), from = x.was && live.find(p => p.item.due === x.was);
      if (x.state === "off") { const one = at || from || (!x.due && live.length === 1 && live[0]); if (one) go(one); else no("취소할 일정을 찾지 못함"); continue; }
      if (!x.due) { no("날짜 미정이라 달력에 넣지 않음"); continue; }
      if (at) { go(at); continue; }
      if (from) { go(from); continue; }
      const open = live.filter(p => p.item.due >= x.day && p.item.state !== "done"); // one that is over is another occasion
      if (open.length) { no(`${open[0].item.due}의 같은 일정을 옮긴 것인지 다른 일정인지 확인 필요`); continue; }
      plans.push({ id: planId(x), name: squeeze(x.title), item: x, from: [markKey(x)], dues: [x.due] });
    }
  }
  return { plans, doubts, gone: gone.filter(id => !plans.some(p => p.id === id)) };
}

/**
 * What to write so that the shared schedule follows the records, and what to say beside each record.
 * ops: every record of the shared schedule. me: this person's name there. Running it again after writing gives nothing to write.
 */
export function planSync(days, ops, me, at) {
  const { plans, doubts, gone } = plansFrom(days), events = replay(ops).events, write = [], marks = {};
  for (const [k, why] of doubts) marks[k] = ["확인 필요", why];
  const send = (p, now, fields) => {
    const op = { id: `${p.id}-${now ? now.rev + 1 : 1}`, event: p.id, act: now ? "edit" : "add", base: now ? now.rev : "", at, by: me, via: "days", ...fields }, done = judge(events, op);
    if (done.event) { events.set(p.id, done.event); write.push(op); }
    return done;
  };
  for (const p of plans) {
    const say = (word, why) => { p.from.forEach((k, i) => { marks[k] = [word, p.dues[i] && p.dues[i] !== p.item.due ? `${why}. 뒤에 ${p.item.due}로 바뀜` : why]; }); }, now = events.get(p.id), want = planOf(p.item, p.from[0].slice(0, 10)), off = want.state === "off";
    if (!now) {
      if (off) { say("취소", "달력에 넣기 전에 취소됨"); continue; }
      const done = send(p, null, want);
      if (done.event) say("등록", "공동 달력에 등록"); else if (done.code === "twin") say("등록", "공동 달력에 같은 일정이 이미 있음"); else say("확인 필요", done.why);
      continue;
    }
    if (now.dropped) { say("확인 필요", "공동 달력에서 사람이 삭제함. 다시 넣지 않음"); continue; }
    const mine = ops.filter(o => o.event === p.id && o.via === "days").pop(), wrote = mine && tidy(mine).fields, equal = (a, b) => a && b && PLAN_FIELDS.every(f => a[f] === b[f]);
    if (equal(now, want)) { say(off ? "취소" : "등록", off ? "공동 달력에서 취소로 바꿈" : "공동 달력에 있음"); continue; }
    if (now.history[now.history.length - 1].via !== "days") { // a person has the last word on the calendar
      say(equal(wrote, want) ? "등록" : "확인 필요", equal(wrote, want) ? "공동 달력에서 사람이 고침" : "공동 달력에서 사람이 고친 일정과 새 기록이 다름");
      continue;
    }
    const done = send(p, now, want);
    if (done.event) say(off ? "취소" : "등록", off ? "공동 달력에서 취소로 바꿈" : "공동 달력에 바뀐 내용을 반영"); else say("확인 필요", done.why);
  }
  for (const id of gone) { // its record was taken out by the person
    const now = events.get(id);
    if (now && !now.dropped && now.state !== "off" && now.history[now.history.length - 1].via === "days") send({ id }, now, { ...Object.fromEntries(PLAN_FIELDS.map(f => [f, now[f]])), state: "off" });
  }
  return { ops: write, marks };
}

/**
 * Who started a run of planSync on the server, and how it ended (#373). Times, counts and these words only: no title, day or address of a record.
 * A schedule that came over because somebody opened the page says nothing about the timer, so each has its own line.
 */
export const RUN_BY = { timer: "자동 (10분마다)", open: "앱 화면 확인", save: "앱에서 저장", hand: "편집기에서 직접 실행" };
export const RUN_ENDS = { sent: "등록함", same: "바뀐 것 없음", none: "등록할 일정 없음", off: "공동 일정 주소 없음", busy: "건너뜀: 다른 저장과 겹침",
  team: "실패: 팀원 탭에 본인 없음", unsure: "실패: 저장을 확인하지 못함", cut: "실패: 공동 일정 연결", read: "실패: 비공개 시트 읽기" };
export const runFailed = end => /^실패/.test(RUN_ENDS[end] || "실패");
/** What is kept of a run, with what the earlier ones of the same kind had reached. */
export function runKept(before, run, at) {
  const old = before || {}, good = !runFailed(run.end) && run.end !== "busy" && run.end !== "off";
  return { at, end: run.end, sent: run.sent || 0, same: run.same || 0, ask: run.ask || 0, skip: run.skip || 0, fails: runFailed(run.end) ? (old.fails || 0) + 1 : run.end === "busy" ? old.fails || 0 : 0,
    good: good ? at : old.good || "", wrote: run.sent ? at : old.wrote || "", count: run.sent || old.count || 0 };
}
/** The table of the private sheet, for a person or an AI that may read that sheet but not Google's list of executions. */
export function runTable(runs) {
  const time = at => (at ? seoul(Date.parse(at)) : "");
  return [["실행", "마지막 실행", "결과", "새로 등록·변경", "이미 반영", "확인 필요", "건너뛴 시험 기록", "연속 실패", "마지막 정상 실행", "마지막 등록", "그때 등록한 수"],
    ...Object.keys(RUN_BY).map(by => { const r = runs[by]; return [RUN_BY[by], ...(r ? [time(r.at), RUN_ENDS[r.end] || "실패", r.sent, r.same, r.ask, r.skip, r.fails, time(r.good), time(r.wrote), r.count] : ["기록 없음", "", "", "", "", "", "", "", "", ""])].map(String); })];
}
/** One line for the page: what the timer did. { text, bad } */
export function runLine(runs, now) {
  const r = (runs || {}).timer;
  if (!r) return { text: "자동 등록(10분마다): 실행 기록이 아직 없습니다. 이 화면을 열어서 등록된 일정은 자동 실행의 증거가 아닙니다.", bad: false };
  const late = now - Date.parse(r.at) > 30 * 60000, more = [r.sent && `${r.sent}건`, r.ask && `확인 필요 ${r.ask}건`, r.skip && `시험 기록 ${r.skip}건은 건너뜀`, r.fails > 1 && `${r.fails}번 연속`].filter(Boolean);
  return { text: `자동 등록(10분마다): ${seoul(Date.parse(r.at)).slice(5)} ${RUN_ENDS[r.end] || "실패"}${more.length ? ` (${more.join(", ")})` : ""}. ${r.wrote ? `자동으로 마지막에 등록한 때 ${seoul(Date.parse(r.wrote)).slice(5)}` : "자동으로 등록한 일정은 아직 없음"}.${late ? " 30분 넘게 실행되지 않았습니다." : ""}`, bad: late || runFailed(r.end) };
}
