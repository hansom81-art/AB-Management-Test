// The work area: calendar, cases and requests are three readings of the same cases.
import { KINDS, MARKS, ORIGINS, SOURCES, STAGES, clock, count, date, day, days, pick, shift, upcoming, weeks, when } from "./model.js";
import { requestApp } from "./systems.js";
import { badge, el, soft } from "./ui.js";

const STEPS = [["found"], ["checked"], ["acted"], ["doing", "hold"], ["verify"], ["done"]];
const mark = m => el("span", { class: `mark ${m}`, "aria-hidden": "true" });
const words = counts => Object.entries(counts).map(([m, n]) => `${MARKS[m]} ${n}`).join(", ");
const url = c => `#work/cases/${c.id}`;
const late = (plan, today) => plan.date && plan.date < today;
const planned = (plan, today) => (!plan.date ? "날짜 미정" : late(plan, today) ? `${date(plan.date)} · 날짜가 지남, 확인 필요` : [date(plan.date), plan.time].filter(Boolean).join(" "));
const checks = c => (c.check.length ? el("span", { class: "badge ask" }, `확인할 것: ${c.check.join(", ")}`) : null);

function views(now) {
  return el("nav", { class: "views", "aria-label": "업무 보기" }, [["calendar", "#work", "달력"], ["cases", "#work/cases", "안건"], ["requests", "#work/requests", "협조 요청"]]
    .map(([id, href, name]) => el("a", { href, ...(id === now ? { "aria-current": "page" } : {}) }, name)));
}
function choices(shown, chosen, change) {
  const select = (key, name, options) => {
    const box = el("select", { "data-key": key }, options.map(([value, text]) => el("option", { value }, text)));
    box.value = chosen[key];
    box.addEventListener("change", () => change(key, box.value));
    return el("label", {}, name, box);
  };
  return el("div", { class: "choices" },
    select("who", "사람", [["", "팀 전체"], ...shown.people.map(p => [p.id, p.name])]),
    select("origin", "구분", [["", "모든 업무"], ...Object.entries(ORIGINS)]));
}

const evidence = a => a.evidence.map(e => el("p", { class: "soft" }, `${SOURCES[e.kind] ?? "자료"} 요약: ${e.text}`));

function entry({ case: c, action, plan }, today) {
  return el("li", {}, el("a", { class: "row", href: url(c) },
    el("span", { class: "words" },
      badge(plan ? [late(plan, today) ? "지난 예정" : "예정", late(plan, today) ? "ask" : ""] : STAGES[action.stage] ?? ["기록", ""]),
      el("strong", {}, c.title), el("span", {}, plan ? plan.text : action.text),
      action ? evidence(action) : null,
      soft(plan ? `담당 ${c.owner}` : `${action.by} · ${clock(action.at)}`))));
}

export function calendar(shown, where, chosen, change) {
  const { today } = shown, selected = where.day ?? (where.month ? null : today), month = where.month ?? selected.slice(0, 7);
  const cases = pick(shown.cases, chosen), all = days(cases, chosen.who), [y, m] = month.split("-");
  const inMonth = [...all].filter(([d]) => d.startsWith(month)).flatMap(([, list]) => list);
  const undated = cases.filter(c => (!chosen.who || c.ownerId === chosen.who) && c.plans.some(p => !p.date)).length;
  const cell = d => {
    if (!d) return el("td");
    const counts = count(all.get(d) ?? []), said = words(counts);
    return el("td", {}, el("a", { href: `#work/${d}`, "aria-label": `${date(d)}${d === today ? ", 오늘" : ""}, ${said || "기록 없음"}`,
      class: [d === today ? "today" : "", d === selected ? "selected" : ""].join(" ").trim(), ...(d === selected ? { "aria-current": "date" } : {}) },
      el("span", { class: "number" }, String(Number(d.slice(8)))), el("span", { class: "marks" }, Object.keys(counts).map(mark))));
  };
  const list = selected ? all.get(selected) ?? [] : [];
  return [views("calendar"), choices(shown, chosen, change),
    el("div", { class: "split" },
      el("section", { class: "panel month", "aria-label": "월간 달력" },
        el("div", { class: "bar" },
          el("a", { class: "button", href: `#work/${shift(month, -1)}`, "aria-label": "이전 달" }, "‹"),
          el("h3", { id: "month" }, `${y}년 ${Number(m)}월`),
          el("a", { class: "button", href: `#work/${shift(month, 1)}`, "aria-label": "다음 달" }, "›"),
          el("a", { class: "button", href: `#work/${today}` }, "오늘")),
        el("table", { "aria-labelledby": "month" },
          el("thead", {}, el("tr", {}, [..."일월화수목금토"].map(w => el("th", { scope: "col" }, w)))),
          el("tbody", {}, weeks(month).map(w => el("tr", {}, w.map(cell))))),
        el("p", { class: "legend" }, Object.entries(MARKS).map(([id, name]) => el("span", {}, mark(id), name))),
        el("p", { class: "soft" }, `이 달의 안건: ${words(count(inMonth)) || "없음"}`),
        undated ? el("a", { class: "more", href: "#work/cases" }, `날짜 미정 예정 ${undated}건은 안건에서 보기`) : null),
      el("section", { class: "day", "aria-labelledby": "day" },
        el("h3", { id: "day", tabindex: "-1" }, selected ? `${date(selected)}${selected === today ? " · 오늘" : ""}` : "날짜를 고르세요"),
        list.length ? el("ul", { class: "list" }, list.map(e => entry(e, today)))
          : el("p", { class: "panel soft" }, selected ? "이 날의 기록과 예정이 없습니다." : "날짜를 누르면 그날의 기록과 예정이 나옵니다.")))];
}

export function item(c, today, href = url(c)) {
  const [next] = c.plans;
  return el("li", {}, el("a", { class: "row", href }, el("span", { class: "words" }, badge(STAGES[c.stage]), el("strong", {}, c.title),
    soft([KINDS[c.kind], ORIGINS[c.origin], `담당 ${c.owner}`].filter(Boolean).join(" · ")),
    next ? el("span", { class: late(next, today) ? "badge ask" : "soft" }, `다음: ${next.text} (${planned(next, today)})`) : null, checks(c))));
}

export function cases(shown, chosen, change) {
  const list = pick(shown.cases, chosen), own = list.filter(c => c.origin === "own").length;
  const plans = upcoming(list);
  return [views("cases"), choices(shown, chosen, change),
    plans.length ? el("details", { class: "plans" }, el("summary", {}, el("strong", {}, `후속 일정 ${plans.length}건`)),
      el("ul", { class: "steps body" }, plans.map(({ case: c, plan }) => el("li", {}, el("p", {}, plan.text === c.title ? c.title : `${c.title}: ${plan.text}`),
        el("span", { class: late(plan, shown.today) ? "badge ask" : "soft" }, planned(plan, shown.today)))))) : null,
    el("p", { class: "soft", id: "total" }, `안건 ${list.length}건 (${ORIGINS.own} ${own} · ${ORIGINS.request} ${list.length - own}) · 완료 ${list.filter(c => c.stage === "done").length}`),
    list.length ? el("ul", { class: "list" }, list.map(c => item(c, shown.today))) : el("p", { class: "panel soft" }, "해당하는 안건이 없습니다.")].filter(Boolean);
}

export function requests(shown) {
  const linked = shown.requests.reduce((n, r) => n + r.cases.length, 0);
  // Without a known address it leads to where one is registered, not to the installation (#271).
  const real = el("a", { class: "button", href: "#systems" }, "실제 업무 요청 열기");
  requestApp().then(app => { if (app) for (const [k, v] of Object.entries({ href: app, target: "_blank", rel: "noopener noreferrer" })) real.setAttribute(k, v); });
  // The ledger is only read, so it may be shown inside. The request screen changes things and Google keeps it out of other pages (#362).
  return [views("requests"), el("a", { class: "button", href: "#ledger" }, "업무 대장에서 요청 보기"), real,
    el("p", { class: "notice" }, "아래 목록은 요청과 안건을 잇는 시험용 예시이며 요청서와 연결되어 있지 않습니다. 실제 요청은 위의 두 버튼으로 열고, 본인의 Google 로그인 뒤에만 보입니다. 현황과 상세는 업무 대장에서 봅니다. 읽음과 처리 완료를 표시하는 ‘실제 업무 요청’은 보호를 위해 Google의 화면으로만 열리며, 위에 Google 안내문이 나옵니다. 이 기기에 주소가 없으면 한 번 등록합니다."),
    el("a", { class: "button", href: "alert/" }, "알림 켜기·처음 설치"),
    el("p", { class: "soft", id: "total" }, `요청 ${shown.requests.length}건 · 연결된 안건 ${linked}건`),
    shown.requests.length ? el("ul", { class: "list" }, shown.requests.map(r => el("li", { class: "panel" },
      el("div", { class: "words" }, badge(r.state), el("strong", {}, r.title), soft(`${r.from} · ${date(day(r.at))} 접수 · 받은 사람 ${r.by}`)),
      el("p", {}, r.summary),
      r.cases.length ? [el("p", { class: "soft" }, `안건 ${r.cases.length}건 중 ${r.done}건 완료`),
        el("ul", { class: "links" }, r.cases.map(c => el("li", {}, el("a", { href: url(c) }, el("span", {}, c.title), badge(STAGES[c.stage])))))]
        : el("p", { class: "soft" }, "아직 연결된 안건이 없습니다.")))) : el("p", { class: "panel soft" }, "등록된 협조 요청이 없습니다.")];
}

function steps(c) {
  return el("ol", { class: "stages", "aria-label": "진행 단계" }, STEPS.map(ids => {
    const now = ids.includes(c.stage), past = ids.some(id => c.reached.has(id));
    const id = now ? c.stage : ids.find(s => c.reached.has(s)) ?? ids[0];
    return el("li", { class: now ? "now" : past ? "past" : "", ...(now ? { "aria-current": "step" } : {}) },
      STAGES[id][0], el("span", { class: "soft" }, now ? "지금" : past ? "기록 있음" : "기록 없음"));
  }));
}

export function detail(shown, id, back) {
  const c = shown.cases.find(x => x.id === id), { today } = shown;
  const up = el("a", { class: "button", href: back.href }, `‹ ${back.name}`);
  if (!c) return [up, el("div", { class: "head" }, el("h2", { class: "title" }, "안건을 찾을 수 없습니다"))];
  const request = shown.requests.find(r => r.id === c.request);
  const facts = [["담당", c.owner], ["처음 적은 사람", c.actions[0]?.by ?? "확인되지 않음"], ["분류", KINDS[c.kind]], ["구분", ORIGINS[c.origin]],
    ["요청", request && `${request.title} (${request.from})`], ["장소", c.place], ["참여", c.people.map(([name, n]) => `${name} 기록 ${n}건`).join(", ")], ["안건 ID", c.id]];
  return [up,
    el("div", { class: "head" }, el("div", {}, badge(STAGES[c.stage])), el("h2", { class: "title" }, c.title), checks(c)),
    steps(c),
    c.plans.length ? el("section", { class: "panel" }, el("h3", {}, "다음 조치"),
      el("ul", { class: "steps" }, c.plans.map(p => el("li", {}, el("p", {}, p.text), el("span", { class: late(p, today) ? "badge ask" : "soft" }, planned(p, today)))))) : null,
    c.advice?.length ? el("section", { class: "panel" }, el("h3", {}, "추천"), el("p", { class: "soft" }, "아직 하지 않은 제안입니다."),
      el("ul", { class: "steps" }, c.advice.map(a => el("li", {}, el("p", {}, a.text), soft(`${a.by} · ${when(a.at)}`))))) : null,
    el("section", { class: "panel" }, el("h3", {}, "기록"),
      el("ol", { class: "steps" }, [...c.actions].reverse().map(a => el("li", {}, el("div", {}, badge(STAGES[a.stage] ?? ["기록", ""])), el("p", {}, a.text), evidence(a),
        a.owner ? el("p", { class: "soft" }, `담당 변경: ${a.owner}`) : null,
        soft(`${a.by} · ${when(a.at)}`),
        a.from ? el("p", { class: "soft" }, `출처: 업무일지 ${a.from.map(date).join(", ")}`) : null,
        a.approved ? el("p", { class: "soft" }, `공유 승인: ${a.approved.by} · ${when(a.approved.at)}`) : null,
        (a.history ?? []).map(h => el("p", { class: "soft" }, `고침: ${h.by} · ${when(h.at)}${h.text === a.text ? "" : ` · 이전 내용: ${h.text}`}`)))))),
    c.vendors?.length ? el("section", { class: "panel" }, el("h3", {}, "업체 후보"),
      el("ul", { class: "steps" }, c.vendors.map(v => el("li", {}, el("p", {}, v.name), el("p", {}, v.phone),
        v.source && v.checked ? soft(`출처: ${v.source} · ${date(v.checked)} 확인`) : el("span", { class: "badge ask" }, "출처나 확인 날짜가 없어 확인 필요"))))) : null,
    el("section", { class: "panel" }, el("h3", {}, "안건 정보"),
      el("dl", { class: "facts" }, facts.filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))))].filter(Boolean);
}
