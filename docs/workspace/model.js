// Pure functions: no DOM, no storage, no network.
export const AREAS = {
  work: { name: "업무 현황", text: "진행 중 업무와 조치 내역", none: "등록된 업무가 없습니다." },
  projects: { name: "프로젝트", text: "프로그램 개발 및 개선 과정", none: "등록된 프로젝트가 없습니다." },
  lab: { name: "AI Lab", text: "AI 활용 사례와 연구", none: "공유가 승인된 사례가 없습니다." },
  library: { name: "자료실", text: "매뉴얼 및 업무 지식", none: "등록된 자료가 없습니다." },
};
/** State: the word people read, and the colour class that repeats it. */
export const STATES = { doing: ["진행 중", "go"], review: ["확인 필요", "ask"], plan: ["예정", ""], done: ["완료", "ok"] };
const ORDER = Object.keys(STATES);

/**
 * What the screens may show. Keeps a mistake from being displayed, but it is not access control:
 * whoever can download a file can read all of it. A server has to leave out what a person may not see.
 */
export function open(data) {
  if (data?.schema !== 1 || data.synthetic !== true) throw new Error("이 공개 시험판은 지어낸 예시만 열 수 있습니다");
  const names = new Map(data.people.map(p => [p.id, p.name]));
  const name = id => names.get(id) ?? "알 수 없음";
  const out = {};
  for (const area of Object.keys(AREAS)) {
    out[area] = (data[area] ?? [])
      .filter(r => r.share === "team" && (area !== "lab" || (r.approved?.by && r.approved.at)))
      .map(r => ({ ...r, owner: name(r.owner), approved: r.approved && { ...r.approved, by: name(r.approved.by) },
        actions: (r.actions ?? []).map(a => ({ ...a, by: name(a.by) })).sort((a, b) => b.at.localeCompare(a.at)) }))
      .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  }
  return out;
}

export const empty = () => Object.fromEntries(Object.keys(AREAS).map(area => [area, []]));

/** "#lab" → "lab". Anything unknown is the home screen. */
export const place = hash => (Object.hasOwn(AREAS, hash.slice(1)) ? hash.slice(1) : "home");

/** Two sources of records as one. Each must say on its own that it is made up. */
export function join(a, b) {
  const [one, two] = [open(a), open(b)];
  return Object.fromEntries(Object.keys(AREAS).map(area => [area,
    [...one[area], ...two[area]].sort((x, y) => ORDER.indexOf(x.state) - ORDER.indexOf(y.state))]));
}

/** What is still to come, from every area. Without a settled day it comes last and says so. */
export const upcoming = shown => Object.values(shown).flat().filter(r => r.due && r.state !== "done")
  .sort((a, b) => (a.due.date ?? "9").localeCompare(b.due.date ?? "9"));

/** "2026-03-10" and "14:00" → words. A date alone has no time zone to shift. */
export const dayText = (date, time) => (date ? new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "UTC" })
  .format(new Date(`${date}T00:00:00Z`)) + (time ? ` ${time}` : "") : "날짜 미확정");

export const when = at => at.length === 10 ? dayText(at) : new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(new Date(at));
