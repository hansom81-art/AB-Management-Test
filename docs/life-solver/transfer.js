// Brings records in from another copy of this app, or from 해결노트, without losing or doubling any.
// Pure except for the digest: no screen, no storage, no network. Nothing is changed until apply().
import { CATEGORIES, PRIORITIES, STATUSES, REQUESTS, open, isDate } from "./model.js";

export const NOTE = "solve-note-export";
const text = v => typeof v === "string";
const maybe = test => v => v === null || test(v);
const all = test => v => Array.isArray(v) && v.every(test);
const time = v => text(v) && !Number.isNaN(Date.parse(v));
const one = choices => v => text(v) && Object.hasOwn(choices, v);
const web = v => { try { return ["https:", "http:"].includes(new URL(v).protocol); } catch { return false; } };
const flag = v => typeof v === "boolean";
const shape = parts => v => v !== null && typeof v === "object" && !Array.isArray(v) && Object.entries(parts).every(([key, test]) => test(v[key]));
const name = v => text(v) && /^[\w-]{1,100}$/.test(v); // goes into an address and a storage key

const money = shape({ min: v => Number.isFinite(v) && v >= 0, max: v => Number.isFinite(v) && v >= 0, currency: v => /^[A-Z]{3}$/.test(v) });
const problem = shape({
  id: name, title: v => text(v) && v.trim() !== "", details: text, original: maybe(text), category: one(CATEGORIES), priority: one(PRIORITIES), status: one(STATUSES),
  occurred: maybe(isDate), due: maybe(isDate), owner: text, next: text, created: time, updated: time,
  photos: all(shape({ id: name, at: time, kind: text })), checklist: all(shape({ id: name, text, done: flag })),
  requests: all(shape({ id: text, at: time, question: text, text, state: one(REQUESTS), reason: maybe(text) })),
  turns: all(shape({ id: name, at: time, who: v => v === "me" || v === "ai", source: maybe(text), text })),
  completions: all(shape({ at: time, evidence: text })), recurrences: all(shape({ at: time })), history: all(shape({ at: time, what: text })),
  research: all(shape({ id: name, at: time, source: text, summary: text, next: text, expert: flag, recommended: maybe(text),
    options: all(shape({ name: text, cost: maybe(money), time: text, pros: all(text), cons: all(text) })), evidence: all(shape({ title: text, url: web, checked: maybe(time) })),
    scripts: all(shape({ kind: text, to: text, text })), questions: all(text), uncertain: all(text) })),
});

// 해결노트

const GROUP = { "집": "home", "건강": "health", "돈·요금": "bill", "이사": "move", "통신·기기": "telecom" };
const at = ms => new Date(Number.isFinite(ms) ? ms : 0).toISOString();
const s = v => text(v) ? v : "";
const strings = v => (Array.isArray(v) ? v : []).filter(text);

/** One record of 해결노트. What has no place here is still kept, word for word, in `imported.record`. */
function fromNote(record) {
  if (!name(record?.id) || !text(record.title) || !text(record.raw)) throw new Error("해결노트 기록의 형식이 맞지 않습니다");
  const id = `note-${record.id}`, log = Array.isArray(record.log) ? record.log : [], plan = record.plan ?? null;
  const created = at(record.createdAt), updated = at(record.updatedAt ?? record.createdAt), steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const options = (Array.isArray(plan?.options) ? plan.options : []).map(o => ({ name: s(o?.name), cost: null, costText: s(o?.cost), time: s(o?.time),
    pros: o?.pros ? [s(o.pros)] : [], cons: o?.cons ? [s(o.cons)] : [], pick: o?.pick === true }));
  const times = log.filter(l => l?.kind === "event" && /^또 생김/.test(s(l.text))).map(l => ({ at: at(l.at) }));
  return {
    id, title: record.title.trim() || "제목 없음", details: "", original: record.raw, category: GROUP[record.category] ?? "etc",
    priority: { 1: "low", 3: "high" }[record.urgency] ?? "normal", occurred: null, due: isDate(record.due) ? record.due : null, owner: "",
    status: record.status === "done" ? "done" : record.status === "wait" || steps.some(x => x?.done) ? "doing" : "waiting",
    next: s(steps.find(x => !x?.done)?.t), photos: [],
    research: plan && (s(plan.answer) || options.length) ? [{ id: `${id}-plan`, at: updated, request: null, source: "해결노트의 Claude", summary: [s(plan.answer), s(plan.why)].filter(Boolean).join("\n"),
      options: options.map(({ pick, ...o }) => o), evidence: [], recommended: options.find(o => o.pick)?.name ?? null, next: "", expert: false,
      scripts: [["sms", plan.sms], ["call", plan.call]].filter(x => s(x[1])).map(([kind, words]) => ({ kind, to: "", text: words })), questions: strings(plan.ask), uncertain: [] }] : [],
    checklist: steps.map((x, i) => ({ id: `${id}-step-${i}`, text: s(x?.t), done: x?.done === true })), requests: [],
    turns: log.map((l, i) => ({ l, i })).filter(({ l }) => l?.kind !== "event").map(({ l, i }) => ({ id: `${id}-log-${i}`, at: at(l?.at), who: l?.kind === "user" ? "me" : "ai",
      source: l?.kind === "user" ? null : "해결노트의 Claude", text: [s(l?.text), ...(Array.isArray(l?.sources) ? l.sources : []).map(x => s(x?.url))].filter(Boolean).join("\n") })),
    completions: record.status === "done" || s(record.resolution) ? [{ at: at(record.doneAt ?? record.updatedAt), evidence: s(record.resolution) || "해결 방법을 적지 않음" }] : [],
    recurrences: times.length ? times : Array.from({ length: Number.isInteger(record.recurs) ? Math.min(Math.max(record.recurs, 0), 100) : 0 }, () => ({ at: updated })),
    history: [{ at: created, what: "해결노트에서 등록" }, ...log.filter(l => l?.kind === "event").map(l => ({ at: at(l.at), what: s(l.text) })),
      ...(record.status === "wait" ? [{ at: updated, what: "해결노트에서 상대의 답을 기다리는 중" }] : [])],
    created, updated, imported: { from: NOTE, record },
  };
}

/** The data in a file without a passphrase: an open export of this app or of 해결노트. Refuses all of it when any part is wrong. */
export function read(value) {
  let doc = value;
  if (value?.format === NOTE) {
    if (value.version !== 1 || !Array.isArray(value.issues)) throw new Error("이 앱이 읽을 수 없는 해결노트 형식입니다");
    doc = { schema: 1, problems: value.issues.map(fromNote), draft: null, backedUp: null };
  }
  open(doc);
  const wrong = doc.problems.findIndex(p => !problem(p));
  if (wrong >= 0) throw new Error(`${wrong + 1}번째 기록이 손상되었습니다. 아무것도 가져오지 않았습니다`);
  if (new Set(doc.problems.map(p => p.id)).size !== doc.problems.length) throw new Error("같은 번호의 기록이 두 개 있습니다. 아무것도 가져오지 않았습니다");
  return doc;
}

// Comparing

const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
const flat = v => JSON.stringify(sorted(v));
const digest = async v => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(flat(v))))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);

/** Whether `newer` went on from `older`, so that nothing written in `older` is missing or was decided differently. */
function wentOn(older, newer) {
  const begins = key => older[key].length <= newer[key].length && older[key].every((x, i) => flat(x) === flat(newer[key][i]));
  // Every other change is written in the history. Only a checked source and the state of a request are not.
  const rest = ({ requests, research, updated, ...p }) => flat(p);
  if (older.history.length === newer.history.length && (rest(older) !== rest(newer) || older.research.length !== newer.research.length)) return false;
  return older.history.length <= newer.history.length && ["history", "completions", "recurrences", "turns"].every(begins)
    && older.requests.every(r => newer.requests.some(x => x.id === r.id && (x.state === r.state || r.state === "waiting" || r.state === "failed")))
    && older.research.every(r => newer.research.some(x => x.id === r.id && r.evidence.every((e, i) => !e.checked || e.checked === x.evidence[i]?.checked)));
}

/** What would happen to each incoming problem: new, update, same, older or copy (both sides changed, so both are kept). */
export async function compare(mine, incoming) {
  const have = new Map(mine.problems.map(p => [p.id, p])), plan = [];
  for (const p of incoming.problems) {
    const old = have.get(p.id);
    if (!old) { plan.push({ kind: "new", problem: p, photos: p.photos.map(x => [x.id, x.id]) }); continue; }
    const before = flat(old);
    if (before === flat(p)) plan.push({ kind: "same", problem: p, photos: [] });
    // Changed only here since it came from 해결노트: the same record again brings nothing new.
    else if (p.imported && flat(old.imported ?? null) === flat(p.imported)) plan.push({ kind: "same", problem: p, photos: [] });
    else if (wentOn(p, old)) plan.push({ kind: "older", problem: p, photos: [] });
    else if (wentOn(old, p)) plan.push({ kind: "update", problem: p, before, photos: p.photos.map(x => [x.id, x.id]), gone: old.photos.map(x => x.id).filter(x => !p.photos.some(y => y.id === x)) });
    else {
      const mark = await digest(p), id = `copy-${mark}`; // the same file again gives the same number
      if (have.has(id)) { plan.push({ kind: "same", problem: p, photos: [] }); continue; }
      const names = p.photos.map(x => [x.id, `${x.id.slice(0, 60)}-${mark}`]);
      plan.push({ kind: "copy", photos: names, problem: { ...p, id, title: `[사본] ${p.title}`, photos: p.photos.map((x, i) => ({ ...x, id: names[i][1] })) } });
    }
  }
  return plan;
}
export const KINDS = { new: "새로 넣음", update: "이어진 내용으로 갱신", copy: "양쪽이 달라 사본으로 함께 보관", same: "이미 있어 넣지 않음", older: "이 기기의 내용이 더 새로워 넣지 않음" };
export const count = plan => Object.fromEntries(Object.keys(KINDS).map(k => [k, plan.filter(x => x.kind === k).length]));

/** Puts the plan into `data`, or throws when this side changed after the comparison. */
export function apply(data, plan) {
  for (const { kind, problem: p, before } of plan) {
    const i = data.problems.findIndex(x => x.id === p.id);
    if (kind === "update") {
      if (i < 0 || flat(data.problems[i]) !== before) throw new Error("확인한 뒤에 기록이 바뀌었습니다. 다시 확인하세요");
      data.problems[i] = p;
    } else if (kind === "new" || kind === "copy") {
      if (i >= 0) throw new Error("확인한 뒤에 기록이 바뀌었습니다. 다시 확인하세요");
      data.problems.push(p);
    }
  }
}
