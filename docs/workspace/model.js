// Pure functions: no DOM, no storage, no network. The shape is described in docs/workspace.md.
export const AREAS = {
  work: { name: "업무 현황", text: "진행 중 업무와 조치 내역", none: "등록된 업무가 없습니다." },
  projects: { name: "프로젝트", text: "프로그램 개발 및 개선 과정", none: "등록된 프로젝트가 없습니다." },
  lab: { name: "AI Lab", text: "AI 활용 사례와 연구", none: "공유가 승인된 사례가 없습니다." },
  library: { name: "자료실", text: "매뉴얼 및 업무 지식", none: "등록된 자료가 없습니다." },
};
/** The two menus of the home screen (#274) and what is under each. `alert/` is a page of its own. */
export const HUBS = {
  status: { name: "경영지원 업무현황", tab: "업무현황", text: "업무 대장, 업무일지, 협조 요청, 프로젝트", under: ["work", "projects"], list: [
    ["#work", "업무일지", "날짜별 업무 기록과 달력"], ["#work/requests", "협조 요청", "다른 부서의 요청과 연결된 안건"],
    ["#work/cases", "안건", "발생부터 완료까지 이어 보기"], ["#records/todo", "업무 채팅의 할 일", "날짜별 자료에서 아직 끝나지 않은 할 일과 일정"], ["#projects", "프로젝트", "프로그램 개발 및 개선 과정"], ["alert/", "업무 요청 알림", "새 요청을 휴대폰으로 받기"]] },
  manage: { name: "경영지원 통합관리", tab: "통합관리", text: "개인 업무자료, 내선번호대장, 관리 앱, AI Lab, 자료실", under: ["records", "lab", "library"], list: [
    ["#records", "날짜별 개인 업무자료", "날짜마다 모은 업무 대화, 검색, 조치, 후속 일정"],
    ["#lab", "AI Lab", "AI 활용 사례와 연구"], ["#library", "자료실", "매뉴얼 및 업무 지식"]] },
};
/** Stage of a case: the word people read, the colour class that repeats it, and its mark on the calendar. */
export const STAGES = {
  found: ["발생", "ask", "found"], checked: ["진단", "go", "doing"], acted: ["조치", "go", "doing"],
  doing: ["진행 중", "go", "doing"], hold: ["보류", "", "doing"], verify: ["검증", "go", "doing"],
  done: ["완료", "ok", "done"], plan: ["예정", "", "plan"],
};
export const MARKS = { found: "발생", doing: "진행", done: "완료", plan: "예정" };
export const KINDS = { repair: "고장·수리", purchase: "구매", dev: "개발", general: "일반" };
export const ORIGINS = { own: "자체 업무", request: "협조 요청" };
export const SOURCES = { photo: "사진", voice: "음성", text: "글" };

// Formatters are slow to make, so each is made once.
const CLOCK = new Intl.DateTimeFormat("ko-KR", { timeStyle: "short", timeZone: "Asia/Seoul" });
const DATE = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" });
const timed = at => at.length > 10;
/** The day in Korea (always UTC+9). A record that only knows its day ("2026-12-21") is kept as that day. */
export const day = at => (timed(at) ? new Date(Date.parse(at) + 9 * 3600e3).toISOString().slice(0, 10) : at);
export const clock = at => (timed(at) ? CLOCK.format(new Date(at)) : "시각 미확인");
export const date = d => DATE.format(new Date(`${d}T00:00:00Z`));
export const when = at => `${date(day(at))} ${clock(at)}`;
// Day first, then the time. A record without a time comes first on its day.
const byTime = (a, b) => day(a.at).localeCompare(day(b.at)) || (timed(a.at) ? Date.parse(a.at) : 0) - (timed(b.at) ? Date.parse(b.at) : 0);

/** One case as the screens show it. Everything here follows from the records, so no two views can disagree. */
function read(c, name, all = false) {
  // A record belongs to its case's audience unless it says otherwise, so a private note on a shared case stays out.
  const seen = c.actions.filter(a => all || (a.share ?? "team") === "team");
  const kept = seen.filter(a => !a.fixes).map(a => ({ ...a }));
  for (const fix of seen.filter(a => a.fixes).sort(byTime)) {
    const target = kept.find(a => a.id === fix.fixes);
    if (!target) continue;
    (target.history ??= []).push({ at: fix.at, by: name(fix.by), text: target.text });
    Object.assign(target, fix.set ?? { dropped: true }, { id: target.id });
  }
  const actions = kept.filter(a => !a.dropped).sort(byTime);
  const closed = new Set(actions.map(a => a.closes));
  let owner = c.owner, stage = "plan";
  for (const a of actions) { owner = a.owner ?? owner; stage = a.stage ?? stage; }
  const people = new Map();
  for (const a of actions) people.set(name(a.by), (people.get(name(a.by)) ?? 0) + 1);
  return { ...c, stage, owner: name(owner), ownerId: owner, people: [...people],
    reached: new Set(actions.map(a => a.stage)),
    updated: actions.at(-1)?.at ?? null, check: [...new Set(actions.flatMap(a => a.check ?? []))],
    actions: actions.map(a => ({ ...a, by: name(a.by), byId: a.by, owner: a.owner && name(a.owner),
      approved: a.approved && { ...a.approved, by: name(a.approved.by) },
      evidence: (a.evidence ?? []).filter(e => e.share === "team") })),
    plans: actions.filter(a => a.next && !closed.has(a.id)).map(a => ({ ...a.next, from: a.id }))
      .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999")) };
}

/**
 * What the screens may show. Keeps a mistake from being displayed, but it is not access control:
 * whoever can download a file can read all of it. A server has to leave out what a person may not see.
 */
export function open(data) {
  if (data?.schema !== 2 || data.synthetic !== true) throw new Error("이 공개 시험판은 지어낸 예시만 열 수 있습니다");
  const names = new Map(data.people.map(p => [p.id, p.name]));
  const name = id => names.get(id) ?? "확인되지 않음";
  const team = list => (list ?? []).filter(r => r.share === "team");
  const requests = team(data.requests);
  const cases = team(data.cases).map(c => read(c, name))
    .sort((a, b) => (a.stage === "done") - (b.stage === "done") || (b.updated ?? "").localeCompare(a.updated ?? ""));
  return {
    today: data.today ?? day(new Date().toISOString()), people: data.people, cases,
    requests: requests.map(r => {
      const linked = cases.filter(c => c.request === r.id), done = linked.filter(c => c.stage === "done").length;
      return { ...r, by: name(r.by), cases: linked, done,
        state: !linked.length ? ["접수", "ask"] : done === linked.length ? ["완료", "ok"] : ["진행 중", "go"] };
    }).sort((a, b) => byTime(b, a)),
    lab: team(data.lab).filter(r => r.approved?.by && r.approved.at)
      .map(r => ({ ...r, owner: name(r.owner), approved: { ...r.approved, by: name(r.approved.by) } })),
    library: team(data.library).map(r => ({ ...r, owner: name(r.owner) })),
  };
}
export const empty = shown => ({ ...shown, cases: [], requests: [], lab: [], library: [] });

/** The same choice for the calendar and the case list. */
export const pick = (cases, { who = "", origin = "" } = {}) => cases.filter(c => (!origin || c.origin === origin)
  && (!who || c.ownerId === who || c.actions.some(a => a.byId === who)));

/** What is still to come. Without a settled day it comes last. */
export const upcoming = cases => cases.flatMap(c => c.plans.map(plan => ({ case: c, plan })))
  .sort((a, b) => (a.plan.date ?? "9999").localeCompare(b.plan.date ?? "9999"));

/** Day → what happened and what is due. A plan belongs to the person in charge of the case. */
export function days(cases, who = "") {
  const out = new Map();
  const put = (d, entry) => {
    if (!out.has(d)) out.set(d, []);
    out.get(d).push(entry);
  };
  for (const c of cases) {
    for (const a of c.actions) if (!who || a.byId === who) put(day(a.at), { case: c, action: a, mark: STAGES[a.stage]?.[2] ?? "doing" });
    for (const p of c.plans) if (p.date && (!who || c.ownerId === who)) put(p.date, { case: c, plan: p, mark: "plan" });
  }
  for (const list of out.values()) list.sort((a, b) => Boolean(a.plan) - Boolean(b.plan) || (a.action && b.action ? byTime(a.action, b.action) : 0));
  return out;
}
/** Cases per mark: two records of one case on the same day are still one case. */
export const count = entries => Object.fromEntries(Object.keys(MARKS)
  .map(m => [m, new Set(entries.filter(e => e.mark === m).map(e => e.case.id)).size]).filter(([, n]) => n));

const pad = n => String(n).padStart(2, "0");
/** Weeks of "2026-12", Sunday first. Days of other months are null. */
export function weeks(month) {
  const [y, m] = month.split("-").map(Number);
  const cells = [...Array(new Date(Date.UTC(y, m - 1, 1)).getUTCDay()).fill(null),
    ...Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
export const shift = (month, by) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

/** "#work/2026-12-21", "#work/cases/w1", "#lab" → where to go. Anything unknown is the home screen. */
export function place(hash) {
  const [area, view = "", id = ""] = hash.slice(1).split("/");
  if (area === "systems") return { area: "status" }; // the address before #274
  if (Object.hasOwn(HUBS, area) || area === "ledger") return { area };
  if (area === "records") return { area, day: /^(?:20\d\d-\d\d-\d\d|todo)$/.test(view) ? view : "" };
  if (!Object.hasOwn(AREAS, area)) return { area: "home" };
  if (area === "projects" && view) return { area, view: "case", id: view };
  if (area !== "work") return { area };
  if (view === "cases") return id ? { area, view: "case", id } : { area, view };
  if (view === "requests") return { area, view };
  const [, month, d] = /^(20\d\d-(?:0[1-9]|1[0-2]))(?:-(\d\d))?$/.exec(view) ?? [];
  if (month && !d) return { area, view: "calendar", month, day: null };
  return { area, view: "calendar", month: month ?? null, day: month && weeks(month).flat().includes(view) ? view : null };
}

const plain = text => (text ?? "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");

/**
 * Puts one incoming record into the case it belongs to and returns { data, result, ... } without changing `data`.
 * "duplicate": already here. "ask": a person has to decide, nothing was changed.
 */
export function add(data, record) {
  const { op = "new", case: known, title, kind = "general", place: where, origin = "own", request, share, target, set, ...action } = record;
  const answer = (result, more = {}) => ({ data, result, ...more });
  const all = data.cases.flatMap(c => c.actions.map(a => [c, a]));
  if (!action.id || !action.at) return answer("ask", { why: "기록 ID나 날짜가 없습니다" });
  if (all.some(([, a]) => a.id === action.id)) return answer("duplicate");
  const put = (c, entry, result) => ({ result, case: c.id,
    data: { ...data, cases: data.cases.map(x => (x === c ? { ...c, actions: [...c.actions, entry] } : x)) } });

  if (op !== "new") {
    const found = all.find(([, a]) => a.id === target && !a.fixes);
    if (!found) return answer("ask", { why: "고칠 기록을 찾지 못했습니다" });
    if (op !== "drop" && found[0].share === "team" && share !== "team") return answer("ask", { why: "고친 내용을 팀에 공유해도 되는지 확인이 필요합니다" });
    return put(found[0], { id: action.id, at: action.at, by: action.by, fixes: target, set: op === "drop" ? null : { ...set } }, "fixed");
  }
  const stage = c => read(c, String, true).stage;
  let home = data.cases.find(c => c.id === known);
  if (known && !home) return answer("ask", { why: "안건을 찾지 못했습니다" });
  if (!home) {
    const same = data.cases.filter(c => plain(c.title) === plain(title));
    const near = same.length ? same : data.cases.filter(c => where && plain(c.place) === plain(where) && c.kind === kind && stage(c) !== "done");
    if (same.length === 1 && stage(same[0]) !== "done") [home] = same;
    else if (near.length) return answer("ask", { why: "비슷한 안건이 있습니다", near: near.map(c => c.id) });
  }
  if (home) {
    if (home.actions.some(a => a.by === action.by && day(a.at) === day(action.at) && plain(a.text) === plain(action.text))) return answer("duplicate", { case: home.id });
    return put(home, { ...action, share: share ?? "private" }, "updated"); // shown to the team only if the record says so
  }
  if (!plain(title)) return answer("ask", { why: "제목이 없습니다" });
  if ((origin === "request") !== Boolean(request) || (request && !data.requests.some(r => r.id === request))) return answer("ask", { why: "협조 요청을 찾지 못했습니다" });
  const made = { id: `c-${action.id}`, title, kind, place: where ?? null, origin, request: request ?? null, owner: action.owner ?? null, share: share ?? "private", actions: [action] };
  return { result: "created", case: made.id, data: { ...data, cases: [...data.cases, made] } };
}

/**
 * Puts the result of the work journal (docs/work-journal.md, its own `schema: 1`) into the cases, through add().
 * The journal is rebuilt from all its files every time, so this starts from the same `data` every time too.
 */
export function take(data, journal) {
  if (journal?.schema !== 1 || journal.synthetic !== true) throw new Error("이 공개 시험판은 지어낸 예시만 열 수 있습니다");
  const people = [...data.people], ids = new Map();
  for (const p of journal.people) {
    if (/미상$/.test(p.name)) continue; // nobody was named, so nobody is shown
    const known = people.find(x => x.name === p.name);
    if (!known) people.push({ ...p, id: `journal-${p.id}` });
    ids.set(p.id, known?.id ?? `journal-${p.id}`);
  }
  const who = id => ids.get(id) ?? null, results = [];
  let all = { ...data, people };
  for (const area of ["work", "projects"]) for (const r of journal[area]) {
    const last = { check: r.check, ...(r.state === "done" ? { stage: "done" } : r.state === "review" ? {} : { stage: r.state }),
      ...(r.due && r.state !== "done" ? { next: { ...r.due, text: r.title } } : {}) };
    const notes = r.actions.length ? r.actions.map((a, i) => ({ ...a, ...(i ? {} : { evidence: [{ kind: "text", share: r.share, text: r.summary }] }) }))
      : [{ at: r.from.at(-1), by: null, text: r.summary, stage: "plan" }];
    notes.forEach((a, i) => {
      const done = add(all, { title: r.title, kind: area === "projects" ? "dev" : "general", share: r.share, ...a, by: who(a.by), id: `${r.id}-${i + 1}`,
        from: r.from, approved: r.approved && { ...r.approved, by: who(r.approved.by) },
        ...(i ? {} : { owner: who(r.owner) ?? undefined }), ...(i === notes.length - 1 ? last : {}) });
      all = done.data;
      results.push(done.result);
    });
  }
  return { data: all, results };
}
