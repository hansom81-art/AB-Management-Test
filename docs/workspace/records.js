// Personal work records by day (#281). One list of rows that is only added to: a row is one collection of one day, or one correction.
// Pure functions: no DOM, no storage, no network. This app, the private web app and its server (prototypes/work-records) run this same file.
// The rules are in docs/work-records.md. Apps Script refuses newer words: tests/apps_script_syntax.cjs
import { realDay, seoul, squeeze } from "./schedule.js";

export const REC_TYPES = { talk: "업무 대화", search: "업무 검색", action: "조치", memo: "기억할 것", todo: "요청·할 일", next: "일정" };
export const REC_STATES = { doing: ["진행 중", "go"], done: ["완료", "ok"], plan: ["예정", ""], info: ["참고", ""], off: ["취소", ""] };
export const REC_SURE = { yes: ["확인", "ok"], no: ["미확인", "ask"] };
export const REC_HOWS = { manual: "날짜 입력", daily: "매일 예약", chat: "채팅에서 저장", call: "통화 요약", fix: "정정" };
/** What a day may be called: the word, its colour and its mark. "miss" is a day that nobody collected. */
export const REC_RESULTS = { ok: ["검색 범위 수집", "ok", "done"], part: ["일부만 수집", "ask", "doing"], none: ["업무 없음", "", "plan"],
  fail: ["수집 실패", "bad", "found"], miss: ["수집 안 됨", "ask", "found"] };
export const REC_SCOPES = { chats: "대화 검색", web: "업무 검색 기록", files: "첨부·사진", voice: "음성", full: "대화 원문 대조", calls: "업무 통화" };
export const REC_REACH = { ok: "확인함", part: "일부만", no: "확인 못 함", none: "해당 없음" };
export const REC_COLUMNS = { id: "기록 ID", day: "날짜", how: "실행", at: "기록 시각", body: "자료" };
export const REC_FIELDS = { title: "제목", topic: "주제", text: "내용", state: "상태", sure: "확인 여부", from: "출처", ref: "원본 ID", due: "예정일" };
/** Only for a schedule. `was`: the day it was on before, when it was moved. */
export const REC_PLAN = { time: "시작 시각", end: "끝나는 시각", place: "장소", who: "담당", was: "원래 날짜" };
const REC_ALL = { ...REC_FIELDS, ...REC_PLAN };
export const fieldsOf = type => (type === "next" ? REC_ALL : REC_FIELDS);
const REC_LIMITS = { title: 100, topic: 40, text: 1000, from: 200, ref: 64, place: 100, who: 40 }, REC_CELL = 45000, REC_MOST = 80;
const recHas = (table, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(table, k);
const recKey = (type, title) => `${type}|${squeeze(title)}`;

// The same patterns as prototypes/work-intake/intake.py; tests/test_work_records.py compares them.
export const REC_SECRETS = {
  "주민등록번호": /(?<!\d)\d{6}\s*-\s*[1-8]\d{6}(?!\d)/,
  "전화번호": /(?<!\d)01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)|\+82[-.\s]?\d|(?<!\d)0\d{1,2}[-.\s)]+\d{3,4}[-.\s]\d{4}(?!\d)/,
  "카드번호": /(?<!\d)(?:\d{4}[- ]){3}\d{4}(?!\d)/,
  "이메일": /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+\.[\p{L}\p{N}_]+/u,
  "비밀값": /(비밀번호|패스워드|password|api[ _-]?key|token|토큰)\s*[:=은는]|(?<![\w가-힣])(sk|ghp|gho|xox[bp])[-_]\w{8,}/i,
  "환자 정보": /환자|진단명|병록|차트\s*번호|등록번호/,
};
export const secretsIn = text => Object.keys(REC_SECRETS).filter(name => REC_SECRETS[name].test(text));

/** "2026-12-21", "12/21", "12월 21일", "1221", "어제", "오늘" → a day that is not in the future, or null. Without a year it is the latest one that has come. */
export function dayFrom(text, today) {
  const said = String(text).trim(), back = { "오늘": 0, "어제": 1, "그제": 2, "그저께": 2 };
  if (recHas(back, said)) return new Date(Date.parse(`${today}T00:00:00Z`) - back[said] * 864e5).toISOString().slice(0, 10);
  const full = /^(20\d\d)\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[일.]?$/.exec(said), short = /^(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[일.]?$/.exec(said) || /^(\d\d)(\d\d)$/.exec(said);
  const make = (y, m, d) => { const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return realDay(day) && day <= today ? day : null; };
  if (full) return make(full[1], full[2], full[3]);
  if (!short) return null;
  const year = Number(today.slice(0, 4));
  for (let y = year; y > year - 9; y--) { const day = make(y, short[1], short[2]); if (day) return day; } // 9: the last 29 February
  return null;
}

/** One item as it is kept: { item, notes }, or { why } without quoting what it says. */
function readItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { why: "항목 형식이 아님" };
  if (Object.keys(raw).some(k => k !== "type" && !recHas(fieldsOf(raw.type), k))) return { why: "정해지지 않은 칸이 있음" };
  if (!recHas(REC_TYPES, raw.type)) return { why: "업무 자료의 종류가 아님" };
  const item = { type: raw.type }, notes = [];
  for (const k of Object.keys(REC_ALL)) {
    if (raw[k] != null && typeof raw[k] !== "string") return { why: `${REC_ALL[k]} 형식` };
    item[k] = (raw[k] || "").trim();
    if (REC_LIMITS[k] && item[k].length > REC_LIMITS[k]) return { why: `${REC_ALL[k]}이(가) ${REC_LIMITS[k]}자를 넘음` };
  }
  const found = secretsIn(Object.values(item).join("\n"));
  if (found.length) return { why: `민감정보 의심: ${found.join(", ")}` };
  if (!squeeze(item.title)) return { why: "제목이 없음" };
  if (!recHas(REC_STATES, item.state)) return { why: "상태를 알 수 없음" };
  if (!recHas(REC_SURE, item.sure)) return { why: "확인 여부가 없음" };
  if (item.sure === "yes" && !item.from) { item.sure = "no"; notes.push("출처가 없어 미확인으로 둠"); }
  if (item.due && !realDay(item.due)) { item.due = ""; notes.push("예정일을 알 수 없음"); }
  for (const k of ["time", "end"]) if (item[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(item[k])) { item[k] = ""; notes.push(`${REC_ALL[k]}을 알 수 없음`); }
  if (item.was && !realDay(item.was)) { item.was = ""; notes.push("원래 날짜를 알 수 없음"); }
  if (item.type === "next" && !item.due && !notes.length) notes.push("날짜 미정");
  item.topic = item.topic || "기타";
  return { item, notes };
}
const note = (item, text) => { if (item.notes.indexOf(text) < 0) item.notes.push(text); };
const differs = (a, b) => Object.keys(REC_ALL).filter(k => (k === "title" ? squeeze(a[k]) !== squeeze(b[k]) : a[k] !== b[k]));

/** A later collection of the same day. It adds and advances, but never silently replaces what a person corrected or what was confirmed. */
function mergeItem(day, read, op, run) {
  const { item, notes } = read, key = recKey(item.type, item.title);
  // A title that a person corrected is also known by its new name.
  const now = day.items.get(key) || [...day.items.values()].find(x => recKey(x.type, x.title) === key);
  if (!now) {
    for (const x of day.items.values()) {
      const [a, b] = [squeeze(x.title), squeeze(item.title)];
      if (!x.dropped && x.type === item.type && Math.min(a.length, b.length) > 3 && (a.includes(b) || b.includes(a))) notes.push(`‘${x.title}’과 같은 일일 수 있음`);
    }
    day.items.set(key, { ...item, key, day: day.day, notes, fixed: [], dropped: false, history: [{ at: op.at, how: op.how, changes: [] }] });
    run.added++;
    return;
  }
  if (now.dropped) { run.same++; return; } // taken out by a person: stays out
  let fields = differs(now, item);
  const keep = (list, why) => { if (list.length) note(now, `${why}: ${list.map(k => REC_ALL[k]).join(", ")}`); fields = fields.filter(k => list.indexOf(k) < 0); };
  keep(fields.filter(k => now.fixed.indexOf(k) >= 0), "다시 수집한 내용이 정정한 내용과 다름");
  if (now.sure === "yes" && item.sure === "no") keep(fields, "확인한 내용과 다른 미확인 내용이 있음");
  if (now.state === "done" && now.sure === "yes" && fields.indexOf("state") >= 0) keep(["state"], "완료라고 한 뒤 다른 상태로 수집됨");
  keep(fields.filter(k => now[k] && !item[k]), "다시 수집할 때 빠진 칸이 있음"); // nothing is emptied by a search that found less
  if (!fields.length) { run.same++; return; }
  now.history.push({ at: op.at, how: op.how, changes: fields.map(k => [k, now[k], item[k]]) });
  for (const k of fields) now[k] = item[k];
  if (now.due) now.notes = now.notes.filter(n => n !== "날짜 미정" && n !== "예정일을 알 수 없음");
  if (now.sure === "yes") now.notes = now.notes.filter(n => n !== "출처가 없어 미확인으로 둠" && n !== "날짜 대화방에서 나온 것인지 확인하지 못함");
  run.changed++;
}

/** What a person changed. `item` names it by its key, or by its type and title as GPT sees them. */
function fixItem(days, op, body) {
  const day = days.get(op.day), want = body.item || {}, set = body.set || {};
  const key = want.key || recKey(want.type, want.title || "");
  const now = day && (day.items.get(key) || [...day.items.values()].find(x => recKey(x.type, x.title) === key));
  if (!now || now.dropped) return "고칠 항목을 찾지 못함";
  const step = { at: op.at, how: "fix", changes: [] };
  if (body.drop === true) { now.dropped = true; now.history.push({ ...step, drop: true }); return ""; }
  const fields = Object.keys(set);
  if (!fields.length || fields.some(k => !recHas(fieldsOf(now.type), k))) return "고칠 칸이 올바르지 않음";
  const next = { type: now.type };
  for (const k of Object.keys(fieldsOf(now.type))) next[k] = recHas(set, k) ? set[k] : now[k];
  if (next.due && !realDay(next.due)) return "예정일이 올바르지 않음";
  const read = readItem(next);
  if (read.why) return read.why;
  if (next.sure === "yes" && read.item.sure === "no") return "출처가 있어야 확인으로 바꿀 수 있음";
  const changed = differs(now, read.item);
  if (set.title && set.title.trim() !== now.title && changed.indexOf("title") < 0) changed.push("title");
  if (!changed.length) return "바뀐 내용이 없음";
  if (changed.indexOf("title") >= 0 && [...day.items.values()].some(x => x !== now && !x.dropped && recKey(x.type, x.title) === recKey(now.type, read.item.title))) return "같은 제목이 이미 있음";
  now.history.push({ ...step, changes: changed.map(k => [k, now[k], read.item[k]]) });
  for (const k of changed) { now[k] = read.item[k]; if (now.fixed.indexOf(k) < 0) now.fixed.push(k); }
  now.notes = read.notes; // a person has looked at it
  return "";
}

/** The result a collection may claim. A claim is only ever lowered. */
function resultOf(claimed, scope, taken, held, unfinished, call) {
  if (claimed === "fail" && !taken) return "fail";
  const reached = call ? scope.calls === "ok" : scope.chats === "ok" && ["web", "files", "voice"].every(k => scope[k] === "ok" || scope[k] === "none");
  if (claimed === "fail" || claimed === "part" || !reached || held || unfinished) return "part";
  return taken ? "ok" : claimed === "none" ? "none" : "part"; // "all collected" with nothing in it is not believed
}
/**
 * Is it the one chat whose title is only this day ("12/21")? GPT's search mixes chats (#281), so without every proof nothing from it is called confirmed.
 * room: { title, ref: the chat's own id, began: the day of its first message, count: chats with exactly this title, only: nothing from another chat }.
 */
function roomTrouble(room, op, known) {
  // Saved inside the chat itself: nothing else was searched. GPT does not know that chat's id or title there (#302).
  if (op.how === "chat" && !(room && room.title)) return { doubts: [] };
  const r = room && typeof room === "object" ? room : {}, m = /^(\d{1,2})\/(\d{1,2})$/.exec(typeof r.title === "string" ? r.title.trim() : "");
  if (!m || `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` !== op.day.slice(5)) return { refuse: "대화방 제목이 그 날짜가 아님" };
  if (op.how === "chat") return { doubts: [] };
  if (r.count === 0) return { missing: "그 날짜 제목의 대화방을 찾지 못함" };
  if (realDay(r.began || "") && Math.abs(Date.parse(r.began) - Date.parse(op.day)) > 864e5) return { refuse: "대화방이 시작된 날이 그 날짜와 다름(다른 해일 수 있음)" };
  const out = [];
  if (r.count !== 1) out.push(r.count > 1 ? `제목이 같은 대화방이 ${r.count}개` : "제목이 같은 대화방의 수를 확인하지 못함");
  if (r.only !== true) out.push("다른 대화방의 내용이 섞였을 수 있음");
  if (!/^[\w-]{6,64}$/.test(r.ref || "")) out.push("대화방 ID를 확인하지 못함"); else if (known && known !== r.ref) out.push("이전에 수집한 대화방과 ID가 다름");
  if (!realDay(r.began || "")) out.push("대화방의 연도를 확인하지 못함");
  return { doubts: out };
}
function dayResult(now, run, before) {
  if (!now || now === "fail") return run;
  if (run === "fail" || now === "ok") return now; // what was collected is still there; the failed try is in the list of runs
  if (run === "none") return before ? now : run;
  return now === "none" && run === "part" && !before ? now : run;
}

function collect(days, op, body, odd) {
  const refuse = why => { odd.push({ id: op.id, day: op.day, why }); };
  const extra = Object.keys(body).filter(k => ["synthetic", "result", "summary", "scope", "excluded", "items", "room"].indexOf(k) < 0);
  if (extra.length) return refuse("정해지지 않은 칸이 있음");
  if (!recHas(REC_RESULTS, body.result) || body.result === "miss") return refuse("수집 결과가 없음");
  if (!Array.isArray(body.items) || body.items.length > REC_MOST) return refuse(`항목이 목록이 아니거나 ${REC_MOST}개를 넘음`);
  const call = op.how === "call", known = days.get(op.day), room = call || body.result === "fail" ? { doubts: [] } : roomTrouble(body.room, op, known && known.room);
  if (room.refuse) return refuse(room.refuse);
  const given = body.scope && typeof body.scope === "object" ? body.scope : {}, scope = {};
  for (const k of Object.keys(REC_SCOPES)) scope[k] = recHas(REC_REACH, given[k]) ? given[k] : "no"; // not said is not reached
  const excluded = {};
  for (const k of ["personal", "sensitive", "unsure"]) excluded[k] = body.excluded && Number.isInteger(body.excluded[k]) && body.excluded[k] >= 0 ? body.excluded[k] : null;
  const run = { id: op.id, at: op.at, how: op.how, claimed: body.result, scope, excluded, doubts: room.missing ? [room.missing] : room.doubts, added: 0, changed: 0, same: 0, held: [] };
  const read = room.missing ? [] : body.items.map(readItem), good = read.filter(r => r.item);
  if (run.doubts.length) for (const r of good) if (r.item.sure === "yes") { r.item.sure = "no"; r.notes.push("날짜 대화방에서 나온 것인지 확인하지 못함"); }
  run.held = read.map((r, i) => (r.why ? { n: i + 1, why: r.why } : null)).filter(Boolean);
  let summary = typeof body.summary === "string" ? body.summary.trim().slice(0, 1000) : "";
  const found = secretsIn(summary);
  if (found.length) { run.held.push({ n: 0, why: `요약에 민감정보 의심: ${found.join(", ")}` }); summary = ""; }
  run.unfinished = seoul(Date.parse(op.at)).slice(0, 10) === op.day;
  run.result = room.missing ? "fail" : resultOf(body.result, scope, good.length, run.held.length || run.doubts.length, run.unfinished, call);
  const day = days.get(op.day) || { day: op.day, result: null, calls: null, room: "", summary: "", told: [], items: new Map(), runs: [] };
  const before = [...day.items.values()].filter(x => !x.dropped).length;
  for (const r of good) mergeItem(day, r, op, run);
  // What the calls of the day came to. A day may have several rows of calls, and each has its own words.
  if (call && summary && run.result !== "fail" && !day.told.some(t => squeeze(t.text) === squeeze(summary))) day.told.push({ at: op.at, text: summary });
  if (call) { day.calls = dayResult(day.calls, run.result, before + good.length); day.runs.push(run); days.set(op.day, day); return; } // calls say nothing about how far the chat was read
  if (op.how !== "chat" && !run.doubts.length && body.result !== "fail") day.room = body.room.ref;
  if (summary && run.result !== "fail" && !(day.result === "ok" && run.result === "part")) day.summary = summary;
  day.result = dayResult(day.result, run.result, before + good.length);
  day.runs.push(run);
  days.set(op.day, day);
}

/**
 * All rows in order → the days now, and the rows that a person has to look at. The same row twice counts once.
 * real: whether records that are not made up may be shown. Without the owner's own approval they are refused.
 */
export function replayDays(ops, real = false) {
  const days = new Map(), seen = new Set(), odd = [];
  for (const op of ops) {
    if (op.id && seen.has(op.id)) continue;
    const refuse = why => { odd.push({ id: op.id, day: op.day, why }); };
    if (!/^[\w-]{6,64}$/.test(op.id || "")) { refuse("기록 ID가 올바르지 않음"); continue; }
    seen.add(op.id);
    let body = null;
    try { body = JSON.parse(op.body); } catch (error) { body = null; }
    if (!realDay(op.day || "")) refuse("날짜가 올바르지 않음");
    else if (!recHas(REC_HOWS, op.how)) refuse("실행 종류를 알 수 없음");
    else if (Number.isNaN(Date.parse(op.at))) refuse("기록 시각이 올바르지 않음");
    else if (op.day > seoul(Date.parse(op.at)).slice(0, 10)) refuse("아직 오지 않은 날짜");
    else if (String(op.body).length > REC_CELL) refuse("자료가 너무 큼");
    else if (!body || typeof body !== "object" || Array.isArray(body)) refuse("자료 칸을 읽을 수 없음");
    else if (body.synthetic === true && real) continue; // the trial's made-up records leave the screen once real ones are allowed
    else if (body.synthetic !== true && !real) refuse("실제 자료는 승인 설정 전에 받지 않음");
    else if (op.how === "fix") { const why = fixItem(days, op, body); if (why) refuse(why); }
    else collect(days, op, body, odd);
  }
  return { days, odd };
}

/** A row of the trial. Rows that cannot be read are counted by replayDays, not here. */
export const madeUp = op => { try { return JSON.parse(op.body).synthetic === true; } catch (error) { return false; } };
const recWord = (table, word) => Object.keys(table).find(k => k === word || table[k] === word) || word;
export const recRow = op => Object.keys(REC_COLUMNS).map(k => String(k === "how" && recHas(REC_HOWS, op.how) ? REC_HOWS[op.how] : op[k] == null ? "" : op[k]));
/** Rows of the sheet, first row = names. A missing column is an error, not a guess. */
export function recOps(rows) {
  const names = (rows[0] || []).map(squeeze), at = {};
  for (const k of Object.keys(REC_COLUMNS)) {
    at[k] = names.indexOf(squeeze(REC_COLUMNS[k]));
    if (at[k] < 0) throw new Error(`‘${REC_COLUMNS[k]}’ 열이 없습니다`);
  }
  return rows.slice(1).filter(r => r.some(c => String(c).trim())).map(r => {
    const op = {};
    for (const k of Object.keys(REC_COLUMNS)) op[k] = String(r[at[k]] == null ? "" : r[at[k]]).trim();
    op.how = recWord(REC_HOWS, op.how);
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(op.at)) { const t = Date.parse(`${op.at.replace(" ", "T")}:00+09:00`); op.at = Number.isNaN(t) ? op.at : new Date(t).toISOString(); } // GPT writes Korean time
    return op;
  });
}

const kinds = Object.keys(REC_TYPES);
export const itemsOf = day => (day ? [...day.items.values()].filter(x => !x.dropped).sort((a, b) => kinds.indexOf(a.type) - kinds.indexOf(b.type)) : []);
/** "Done" that nobody confirmed is not shown as done. */
export const wordOf = item => (item.state === "done" && item.sure === "no" ? ["완료 여부 미확인", "ask"] : REC_STATES[item.state]);
export const topicsOf = days => [...new Set([...days.values()].flatMap(itemsOf).map(x => x.topic))].sort((a, b) => a.localeCompare(b, "ko"));
/**
 * One matter that was told on several days (#373): item → the item that now stands for it. Only what is surely the same is joined: the same kind,
 * title and topic, and no other date said. Anything else stays apart, because a task shown twice is better than a task that is gone.
 */
export function laterOf(days) {
  const later = new Map(), open = new Map();
  for (const day of [...days.values()].sort((a, b) => a.day.localeCompare(b.day))) for (const x of itemsOf(day)) {
    if ((x.type !== "todo" && x.type !== "next") || x.state === "info") continue;
    const name = JSON.stringify([x.type, squeeze(x.title), squeeze(x.topic)]), all = open.get(name) || [], loose = all.filter(p => !p.due || !x.due);
    const from = all.find(p => p.due === x.due) || (x.was && all.find(p => p.due === x.was)) || (loose.length === 1 ? loose[0] : null);
    if (from && x.sure === "no" && from.sure === "yes") continue; // a guess does not stand for what was confirmed: both are shown
    // Told again without its date while it is still to do: the one with the date stays.
    if (from && from.due && !x.due && x.state !== "done" && x.state !== "off" && from.state !== "done" && from.state !== "off") { later.set(x, from); continue; }
    if (from) { later.set(from, x); all.splice(all.indexOf(from), 1); }
    all.push(x); if (all.length > 50) all.shift(); // years of one title: the oldest simply stays shown
    open.set(name, all);
  }
  return later;
}
/** Days that are over but were not read to their end, or failed: something said later that day may be missing. */
export const looseDays = (days, today) => [...days.values()].filter(d => d.day < today && (d.result === "part" || d.result === "fail")).map(d => d.day).sort();
/** Still to do. The one rule for it, in the view by day and in the view by subject. */
const isLeft = (x, later) => !later.has(x) && (x.type === "todo" || x.type === "next") && (x.state !== "done" || x.sure === "no") && x.state !== "off" && x.state !== "info";
/** Every word has to be in the item. Newest day first. */
export function searchDays(days, { words = "", topic = "", type = "", state = "", sure = "", left = "" }) {
  const all = words.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean), later = left ? laterOf(days) : new Map();
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).flatMap(itemsOf).filter(x => (!topic || x.topic === topic) && (!type || x.type === type)
    && (!state || x.state === state) && (!sure || x.sure === sure)
    && (!left || isLeft(x, later)) && all.every(w => `${x.title}\n${x.topic}\n${x.text}\n${x.from}`.normalize("NFKC").toLowerCase().includes(w)));
}
/** Days from `since` to yesterday that nobody collected. This is how a schedule that stopped is noticed. */
export function missedDays(days, since, today) {
  const out = [];
  if (!realDay(since || "")) return out;
  for (let t = Date.parse(`${since}T00:00:00Z`), end = Date.parse(`${today}T00:00:00Z`); t < end; t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (!(days.get(d) || {}).result) out.push(d);
  }
  return out;
}

export const fromCall = item => item.history.some(h => h.how === "call");
/** Every source an item was collected from, the latest first. One that a person corrected is not among them. */
export const sourcesOf = item => [...new Set([item.from, ...item.history.filter(h => h.how !== "fix").flatMap(h => h.changes.filter(c => c[0] === "from").map(c => c[1])).reverse()])].filter(Boolean);
/** The source names a photo or a file. Only its name is kept: the original is neither stored nor opened here. */
export const namesFile = item => sourcesOf(item).some(s => /사진|이미지|첨부|파일|스캔/.test(s));

/**
 * The same items by subject (#397): one matter is one title within one topic, told on any number of days. Nothing is stored for it and no item is copied.
 * Spaces, marks and capitals do not make another matter. Titles that are only alike are never joined: alike() names them.
 * → [{ id, key: [topic, title] as they are compared, topic, title, items (oldest first), now (the item that tells how it stands), state, left }], the latest told first.
 */
export function mattersOf(days) {
  const later = laterOf(days), all = new Map(), names = new Map(), last = list => list[list.length - 1];
  for (const day of [...days.values()].sort((a, b) => a.day.localeCompare(b.day))) for (const x of itemsOf(day)) {
    const topic = squeeze(x.topic), id = JSON.stringify([topic, squeeze(x.title)]); // not joined by a mark: "|" may be in a title
    names.set(topic, x.topic);
    if (all.has(id)) all.get(id).push(x); else all.set(id, [x]);
  }
  return [...all].map(([id, items]) => {
    const left = items.filter(x => isLeft(x, later)), told = items.filter(x => x.state !== "info");
    let now = last(told.filter(x => x.sure === "yes")) || last(told) || last(items); // a guess does not stand for what was confirmed
    if (left.length && (now.state === "done" || now.state === "off") && now.sure === "yes") now = last(left); // one part is over, another is not
    return { id, key: JSON.parse(id), topic: names.get(JSON.parse(id)[0]), title: last(items).title, items, now, state: now.state === "done" && now.sure === "no" ? "ask" : now.state, left };
  }).sort((a, b) => last(b.items).day.localeCompare(last(a.items).day) || a.title.localeCompare(b.title, "ko"));
}
export const MATTER_STATES = { left: "할 일 남음", doing: "진행 중", plan: "예정", ask: "완료 여부 미확인", done: "완료", info: "참고", off: "취소" };
export const matterIs = (m, state) => !state || (state === "left" ? m.left.length > 0 : m.state === state);
/** Words are looked for as in searchDays, so both views find the same items. A matter is found by any of its items. */
export function searchMatters(days, matters, words) {
  if (!words.trim()) return matters;
  const found = new Set(searchDays(days, { words }));
  return matters.filter(m => m.items.some(x => found.has(x)));
}
/** Other matters that may be the same one: a person decides. */
export function alike(matters, m) {
  const [topic, title] = m.key;
  return matters.filter(o => { const [t, n] = o.key; return o !== m && (n === title || (t === topic && Math.min(n.length, title.length) > 3 && (n.includes(title) || title.includes(n)))); });
}
