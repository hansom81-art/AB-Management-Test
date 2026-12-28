// The shared schedule: one list of records that is only added to. Pure functions: no DOM, no storage, no network.
// This app, the private web app and its server (prototypes/shared-schedule) run this same file. The rules are in docs/shared-schedule.md.
export const PLAN_KINDS = { work: "업무", leave: "연차", event: "행사", meeting: "미팅", check: "점검", other: "기타" };
/** The word people read, its badge colour and its mark. A date that has passed never makes a schedule done. */
export const PLAN_STATES = { plan: ["예정", "", "plan"], doing: ["진행 중", "go", "doing"], done: ["완료", "ok", "done"], off: ["취소", "", "off"] };
export const PLAN_ACTS = { add: "등록", edit: "수정", drop: "삭제" };
export const PLAN_VIAS = { app: "앱", text: "GPT 글", voice: "GPT 음성", days: "업무자료" };
/** The sheet's columns, in order. A row is one record. The first seven say who did what, the rest say what the schedule is after it. */
export const PLAN_COLUMNS = { id: "기록 ID", event: "일정 ID", act: "동작", at: "기록 시각", by: "등록자", via: "경로", base: "기준 판",
  title: "제목", kind: "분류", start: "시작", end: "종료", who: "담당", place: "장소", text: "내용", state: "상태", link: "연결 안건" };
export const PLAN_FIELDS = Object.keys(PLAN_COLUMNS).slice(7);
const PLAN_LIMITS = { title: 100, who: 40, place: 100, text: 1000, link: 60 };
const owns = (table, k) => Object.prototype.hasOwnProperty.call(table, k); // Apps Script refuses newer words: tests/apps_script_syntax.cjs
const KEY = /^[\w-]{6,64}$/;

export const realDay = d => /^20\d\d-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
/** "2026-12-29" is a whole day, "2026-12-29 14:00" is a time in Korea. Anything else is null. */
function moment(text) {
  const [, d, t] = /^(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::00)?)?$/.exec(text) ?? [];
  return d && realDay(d) ? (t ? `${d} ${t}` : d) : null;
}
/** Korea is always UTC+9. */
export const seoul = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
export const allDay = e => e.start.length === 10;
export const squeeze = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
const wordTo = (table, word) => Object.keys(table).find(k => k === word || [table[k]].flat()[0] === word);

/** The fields as they are kept, or the reason why they cannot be. */
export function tidy(input) {
  const out = {};
  for (const f of PLAN_FIELDS) out[f] = String(input[f] ?? "").trim();
  for (const [f, max] of Object.entries(PLAN_LIMITS)) if (out[f].length > max) return { why: `${PLAN_COLUMNS[f]}이(가) ${max}자를 넘습니다`, field: f };
  if (!squeeze(out.title)) return { why: "제목이 없습니다", field: "title" };
  out.kind = wordTo(PLAN_KINDS, out.kind || "work");
  if (!out.kind) return { why: "분류를 알 수 없습니다", field: "kind" };
  out.state = wordTo(PLAN_STATES, out.state || "plan");
  if (!out.state) return { why: "상태를 알 수 없습니다", field: "state" };
  out.start = moment(out.start);
  if (!out.start) return { why: "시작 날짜나 시각이 올바르지 않습니다", field: "start" };
  out.end = out.end ? moment(out.end) : allDay(out) ? out.start : null;
  if (!out.end || out.end.length !== out.start.length) return { why: "종료 날짜나 시각이 올바르지 않습니다", field: "end" };
  if (out.end < out.start || (!allDay(out) && out.end === out.start)) return { why: "종료가 시작보다 빠르거나 같습니다", field: "end" };
  return { fields: out };
}
// Kept with each schedule, so that years of records are compared quickly.
const sameKey = e => [squeeze(e.title), e.start, e.end, squeeze(e.who)].join("|");
function twinOf(events, e) {
  for (const x of events.values()) if (x.same === e.same && x.id !== e.id && !x.dropped && x.state !== "off") return x;
  return null;
}

/** What one more record does to the schedules: { event } or { why, code }. Nothing is changed here. */
export function judge(events, op) {
  const no = (code, why, more = {}) => ({ code, why, ...more });
  if (!KEY.test(op.id ?? "") || !KEY.test(op.event ?? "")) return no("bad", "기록 ID나 일정 ID가 올바르지 않습니다");
  if (!owns(PLAN_ACTS, op.act)) return no("bad", "동작을 알 수 없습니다");
  if (!owns(PLAN_VIAS, op.via)) return no("bad", "경로를 알 수 없습니다");
  if (!op.by) return no("bad", "등록자가 없습니다");
  if (Number.isNaN(Date.parse(op.at))) return no("bad", "기록 시각이 올바르지 않습니다");
  const now = events.get(op.event);
  if (op.act === "add" && now) return no("known", "앞의 요청이 이미 저장되어 있습니다. 달력에서 그 일정을 확인하고 고쳐 주세요", { of: now.id });
  if (op.act !== "add") {
    if (!now || now.dropped) return no("gone", "일정이 없거나 이미 삭제되었습니다");
    if (Number(op.base) !== now.rev) return no("late", "다른 사람이 먼저 고쳤습니다. 최신 내용을 확인하고 다시 고쳐 주세요", { of: now.id });
  }
  const step = { at: op.at, by: op.by, via: op.via, act: op.act };
  if (op.act === "drop") return { event: { ...now, rev: now.rev + 1, dropped: true, history: [...now.history, { ...step, changes: [] }] } };
  const { fields, why, field } = tidy(op);
  if (why) return no("bad", why, { field });
  const next = { ...now, ...fields, id: op.event, same: sameKey(fields) };
  const twin = next.state === "off" ? null : twinOf(events, next);
  if (twin) return no("twin", "제목, 시간, 담당이 같은 일정이 이미 있습니다", { of: twin.id });
  const changes = now ? PLAN_FIELDS.filter(f => now[f] !== next[f]).map(f => [f, now[f], next[f]]) : [];
  if (now && !changes.length) return no("same", "바뀐 내용이 없습니다");
  return { event: { ...next, rev: now ? now.rev + 1 : 1, by: now ? now.by : op.by, made: now ? now.made : op.at, via: now ? now.via : op.via,
    doneAt: next.state !== "done" ? null : now && now.state === "done" ? now.doneAt : op.at, history: [...(now ? now.history : []), { ...step, changes }] } };
}
/** All records in order → the schedules now, and the records a person has to look at. The same record sent twice counts once. */
export function replay(ops) {
  const events = new Map(), seen = new Set(), odd = [];
  for (const op of ops) {
    if (op.id && seen.has(op.id)) continue;
    seen.add(op.id);
    const { event, code, why, of } = judge(events, op);
    if (event) events.set(event.id, event);
    else odd.push({ id: op.id, title: op.title || (events.get(op.event) || {}).title || "", start: op.start ?? "", by: op.by ?? "", code, why, of });
  }
  return { events, odd };
}

export const rowOf = op => Object.keys(PLAN_COLUMNS).map(k => {
  const table = { act: PLAN_ACTS, via: PLAN_VIAS, kind: PLAN_KINDS, state: PLAN_STATES }[k], value = op[k] ?? "";
  return String(table && owns(table, value) ? [table[value]].flat()[0] : value);
});
/** Rows of the sheet, first row = names. Columns are found by name. An unnamed or missing column is an error, not a guess. */
export function opsOf(rows) {
  const names = (rows[0] ?? []).map(squeeze), at = {};
  for (const [k, name] of Object.entries(PLAN_COLUMNS)) {
    at[k] = names.indexOf(squeeze(name));
    if (at[k] < 0) throw new Error(`‘${name}’ 열이 없습니다`);
  }
  return rows.slice(1).filter(r => r.some(c => String(c).trim())).map(r => {
    const op = Object.fromEntries(Object.keys(PLAN_COLUMNS).map(k => [k, String(r[at[k]] ?? "").trim()]));
    op.act = wordTo(PLAN_ACTS, op.act) ?? op.act;
    op.via = wordTo(PLAN_VIAS, op.via) ?? op.via;
    const korean = moment(op.at); // GPT writes the time in Korea
    if (korean) op.at = new Date(`${korean.length === 10 ? `${korean} 00:00` : korean}`.replace(" ", "T") + ":00+09:00").toISOString();
    return op;
  });
}

/** Who may change or delete: the one who registered it, the one in charge, and an administrator. Everyone on the team may add. */
export const mayChange = (e, me) => Boolean(me) && (me.role === "admin" || e.by === me.name || e.who === me.name);
export const nowPassed = (e, now) => (e.state === "plan" || e.state === "doing") && (allDay(e) ? e.end < now.slice(0, 10) : e.end < now);
const order = (a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title);
export const alive = events => [...events.values()].filter(e => !e.dropped).sort(order);
/** Day → the schedules of that day, inside one month. A schedule over several days is on each of them. */
export function planDays(list, month) {
  const out = new Map();
  for (const e of list) {
    const last = e.end.slice(0, 10) < `${month}-31` ? e.end.slice(0, 10) : `${month}-31`;
    let d = e.start.slice(0, 10) > `${month}-01` ? e.start.slice(0, 10) : `${month}-01`;
    // Ending at midnight does not take up the next day.
    const until = !allDay(e) && e.end.endsWith("00:00") && last === e.end.slice(0, 10) ? seoul(Date.parse(`${last}T00:00:00+09:00`) - 60e3).slice(0, 10) : last;
    for (; d <= until && realDay(d); d = new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) {
      if (!out.has(d)) out.set(d, []);
      out.get(d).push(e);
    }
  }
  return out;
}
/** What is under way or still to come, soonest first. */
export const soon = (list, now, n = 5) => list.filter(e => (e.state === "plan" || e.state === "doing") && !nowPassed(e, now)).slice(0, n);
