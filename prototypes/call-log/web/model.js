// Reads the JSON that calls.py produces (call-view/1).
const seoul = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" });
const clean = text => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const HOUR = 3_600_000;
const STALE = 24 * HOUR;
/** Separates the parts of a contact choice; cannot be typed into a name. */
const SEP = "\u0000";

export const today = now => seoul.format(new Date(now));

export function read(data) {
  if (data?.schema !== "call-view/1") throw new Error("지원하지 않는 데이터 형식입니다.");
  if (data.synthetic !== true) throw new Error("이 시험판은 합성 데이터만 표시합니다.");
  const calls = data.calls.map(call => ({ ...call, day: call.at.slice(0, 10), time: call.at.slice(11, 16) }));
  const open = calls.flatMap(call => [
    ...call.followups.map(task => ({ ...task, type: "후속 조치", call })),
    ...call.requests.map(task => ({ ...task, type: task.by === "us" ? "우리가 요청" : "요청받음", call })),
  ]).filter(task => task.state === "open");
  return { ...data, calls, open };
}

/** Newest day first. The server already sorts calls newest first. */
export function byDay(calls) {
  const days = new Map();
  for (const c of calls) days.set(c.day, [...(days.get(c.day) || []), c]);
  return [...days].map(([day, list]) => ({ day, calls: list }));
}

/** Only a confirmed date can be missed; an expected one that has passed needs checking instead. */
export function dueNote(due, day) {
  if (!due?.date) return "";
  if (due.date < day) return due.status === "confirmed" ? "기한 지남" : "예상일 지남";
  return due.date === day ? "오늘" : "";
}

export function openGroups(open) {
  const byDate = (a, b) => (a.due?.date || "9999").localeCompare(b.due?.date || "9999");
  return [["확정 기한", t => t.due?.status === "confirmed"], ["미확정 기한", t => t.due?.status === "tentative"],
    ["기한 없음", t => !t.due]]
    .map(([name, test]) => ({ name, tasks: open.filter(test).sort(byDate) })).filter(g => g.tasks.length);
}

const names = list => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
export const companies = calls => names(calls.map(c => c.company));
/** The same contact name at two companies is two choices. */
export const contacts = calls => names(calls.map(c => c.contact && [c.contact, c.company || ""].join(SEP)))
  .map(value => ({ value, label: value.split(SEP).filter(Boolean).join(" · ") }));

export function search(calls, { words = "", company = "", contact = "" }) {
  const wanted = clean(words).split(" ").filter(Boolean);
  return calls.filter(c => {
    if (company && c.company !== company) return false;
    if (contact && [c.contact, c.company || ""].join(SEP) !== contact) return false;
    const text = clean([c.company, c.contact, c.summary, c.ref, ...c.decisions,
      ...[...c.requests, ...c.followups].flatMap(t => [t.text, t.owner, t.due?.said])].filter(Boolean).join("\n"));
    return wanted.every(w => text.includes(w));
  });
}

/** What the reader must know before trusting the list. */
export function warnings(data, now) {
  const age = now - Date.parse(data.data_at);
  return [
    !data.data_at ? "아직 받은 자료가 없습니다." : null,
    age > STALE ? `자료가 ${Math.floor(age / HOUR / 24)}일 넘게 갱신되지 않았습니다.` : null,
    age < -5 * 60_000 ? "자료의 시각이 현재보다 늦습니다. 갱신 시각을 믿을 수 없습니다." : null,
    data.failed_batches ? `읽지 못한 갱신 파일이 ${data.failed_batches}개 있습니다. 빠진 통화가 있을 수 있습니다.` : null,
  ].filter(Boolean);
}
