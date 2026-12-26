// Decides what the Map and Flow screens may claim about each part, and where one piece of work stands.
// Pure functions: no DOM, no network. A state without evidence is never "ok".
import { evidenceLink, WEB } from "./model.js";

const DAY = 24 * 3600e3;
const FRESH = 3, KNOWN = 14; // days until live evidence, or a fact somebody wrote down, counts as old
export const STATES = { ok: "정상", building: "구축 중", bad: "장애", plan: "예정", optional: "선택 · 미사용", stale: "오래된 정보", unknown: "미확인" };

const RUNS = { ".github/workflows/agent-run-verify.yml": "verify", ".github/workflows/agent-run-watch.yml": "watch",
  ".github/workflows/gemini-check.yml": "gemini", "dynamic/pages/pages-build-deployment": "pages" };

/** The newest success and failure of each workflow. `old`: what was known, because the list is short. */
export function readRuns(list, old = {}) {
  const out = structuredClone(old);
  for (const run of list) {
    const kind = Object.hasOwn(RUNS, run?.path) ? RUNS[run.path] : null, at = Date.parse(run?.updated_at), url = evidenceLink(run?.html_url);
    const end = { success: "ok", failure: "bad", timed_out: "bad" }[run?.conclusion]; // skipped and cancelled prove nothing
    // Gemini is only called by a request. A run for a PR tests the code of the relay.
    if (!kind || !end || !url || Number.isNaN(at) || (kind === "gemini" && run.event !== "workflow_dispatch")) continue;
    out[kind] ??= {};
    if (!(out[kind][end]?.at >= at)) out[kind][end] = { at, url };
  }
  return out;
}

const newest = list => list.filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? null;

/**
 * For every kind of proof the newest sign that it worked (`ok`) and that it did not (`bad`).
 * Registering an issue or merging a PR is never one of them.
 */
export function proofs({ cards = [], records = [], runs = {}, readAt = null, trouble = null, screenAt = null }, now) {
  const card = new Map(cards.map(c => [c.number, c]));
  const sessions = records.filter(r => r.history && r.attempt), byGpt = r => card.get(r.issue)?.from === "GPT";
  const received = newest(sessions.filter(byGpt).map(r => ({ at: r.created, url: r.url, text: `#${r.issue}의 지시를 Claude 세션이 수신함` })));
  // Only a session that never came. What happens after it was received is not a problem of the delivery.
  const lost = newest(cards.filter(c => c.from === "GPT" && !c.attempts && !c.pull && c.status.tab === "trouble" && c.status.tone === "bad")
    .map(c => ({ at: c.requests.find(r => r.id === `#${c.number}`)?.at ?? c.changed, url: c.url, text: `#${c.number} ${c.status.label}`,
      fix: "자동 감시가 세션을 다시 시작합니다. 세 번 실패하면 GPT에게 넘깁니다.", next: c.next.text })));
  const replied = newest(records.filter(n => n.note && n.from === "GPT" && n.receipts.length)
    .map(n => ({ at: n.at, url: n.url, text: `GPT가 ${n.receipts[0].id} 질문을 읽고 답함` })));
  // A question that the work went on without is over. Only one that still holds something up is trouble.
  const silent = newest(cards.flatMap(c => c.requests.filter(r => r.to === "GPT" && r.state === "stalled")
    .map(r => ({ at: r.at, url: r.url, text: `${r.id} 질문의 답이 기한까지 오지 않음`,
      fix: "자동 감시가 이 업무를 정체로 표시했습니다.", next: "GPT가 이슈의 질문에 답하면 작업이 이어집니다." }))));
  const beat = newest(sessions.map(r => ({ at: r.beat, url: r.url, text: `#${r.issue} 세션의 작동 신호`, rec: r })));
  const held = beat && ["accepted", "running"].includes(beat.rec.state) && card.get(beat.rec.issue);
  const run = (kind, end, text, fix, next) => runs[kind]?.[end] && { ...runs[kind][end], text, fix, next };
  const watched = newest(records.filter(r => r.history && !r.attempt).map(r => ({ at: r.created, url: r.url, text: `#${r.issue}의 접수를 자동 감시가 기록함` })));
  const tested = newest(records.filter(r => r.verified && r.evidence && r.history?.length)
    .map(r => ({ at: r.history.at(-1).at, url: r.evidence, text: `#${r.issue}의 자동 검증이 끝남` })));
  const screen = screenAt && { at: screenAt, text: "이 앱이 배포된 최신 화면을 확인함" };
  return {
    // `trouble`: why GitHub cannot be read right now. A pause for the limit is no failure.
    read: { ok: readAt && { at: readAt, text: "공개 기록을 모두 읽음" },
      bad: trouble?.broken ? { at: Infinity, text: `${trouble.name}. ${trouble.why}`, fix: "앱이 자동으로 다시 조회합니다.",
        next: "연결되면 스스로 정상으로 바뀝니다." } : null },
    order: { ok: received, bad: lost }, answer: { ok: replied, bad: silent }, gpt: { ok: newest([received, replied]) },
    claude: { ok: beat, bad: held && held.status.tone === "bad" && held.status.tab === "trouble" ? { at: beat.at + 1, url: beat.url, text: held.status.label,
      fix: "자동 감시가 실패로 정리하고 GPT에게 넘깁니다.", next: held.next.text } : null },
    // A failed test is a result: the check itself did its work.
    checks: { ok: newest([tested, watched, run("verify", "ok", "자동 검증이 끝남"), run("verify", "bad", "자동 검증이 끝남 (시험 결과는 실패)"), run("watch", "ok", "자동 감시가 실행됨")]),
      bad: run("watch", "bad", "자동 감시 실행이 실패함", "정해진 시각에 다시 실행됩니다.", "계속 실패하면 AI가 실행 기록에서 원인을 찾습니다.") },
    deploy: { ok: newest([run("pages", "ok", "Pages 배포가 성공함"), screen]), bad: run("pages", "bad", "Pages 배포가 실패함", "이전 화면이 그대로 유지됩니다.", "AI가 배포 기록에서 원인을 고치면 다시 배포됩니다.") },
    screen: { ok: screen },
    gemini: { ok: run("gemini", "ok", "Gemini 요청이 성공함"), bad: run("gemini", "bad", "Gemini 요청이 실패함", "과부하이면 다른 모델로 한 번 더 시도하도록 되어 있습니다.", "다음 요청이 성공하면 정상으로 바뀝니다.") },
  };
}

const address = path => path && (path.startsWith("https://") ? path : `${WEB}/${path}`);

function judge(item, facts, proof, now) {
  const cards = (item.issues || []).map(n => facts.cards.find(c => c.number === n)).filter(Boolean);
  const seen = item.seen && { ...item.seen, at: Date.parse(item.seen.at), url: address(item.seen.url) };
  const as = (state, e, extra = {}) => ({ state, word: STATES[state], at: e?.at ?? null, text: e?.text ?? null, url: e?.url ?? null, ...extra });
  const old = e => e ? as("stale", e) : as("unknown", null);
  const late = (e, days) => now - e.at > (item.days ?? days) * DAY;
  if (item.proof) {
    const own = proof[item.proof], ok = newest([own.ok, seen]), bad = own.bad;
    if (bad?.at === Infinity) return as("bad", { ...ok, text: ok?.text }, { cause: bad.text, fix: bad.fix, next: bad.next });
    if (facts.stale || !facts.readAt) return old(ok);
    if (bad && !(ok?.at >= bad.at)) {
      return late(bad, FRESH) ? old(bad) : as("bad", bad, { cause: bad.text, fix: bad.fix ?? null, next: bad.next ?? null, lastOk: ok?.at ?? null });
    }
    return !ok || late(ok, FRESH) ? old(ok) : as("ok", ok);
  }
  const plan = () => as("plan", null, { word: item.word || STATES.plan });
  const fixed = ["plan", "optional"].includes(item.state) || item.word === "측정 안 함"; // no reading can change these
  if (facts.stale || !facts.readAt) return item.state === "plan" ? plan() : fixed ? as(item.state, seen, { word: item.word }) : old(seen);
  const work = cards.find(c => ["active", "verify"].includes(c.status.tab)), stuck = cards.find(c => c.status.tab === "trouble" && c.status.tone === "bad");
  if (work) return as("building", { at: work.changed, url: work.url, text: `#${work.number} ${work.status.label}` });
  if (item.state === "plan") return plan();
  if (item.state === "building" && stuck) {
    return as("bad", { at: stuck.changed, url: stuck.url, text: `#${stuck.number} ${stuck.status.label}` },
      { word: "작업 멈춤", cause: `#${stuck.number} ${stuck.status.label}`, fix: stuck.lastStep?.text ?? null, next: stuck.next.text });
  }
  if (item.state === "building" && (!seen || late(seen, KNOWN))) return old(seen);
  return as(item.state, seen, { word: item.word || STATES[item.state] });
}

/**
 * Every node and link with its state. `facts`: { cards, records, runs, readAt, stale, trouble, screenAt }.
 * `stale`: the newest state could not be read, so nothing is claimed to work now.
 */
export function chart(map, facts, now) {
  const proof = proofs(facts, now);
  const nodes = map.nodes.map(n => ({ ...n, source: address(n.source), ...judge(n, facts, proof, now),
    related: (n.issues || []).map(i => facts.cards.find(c => c.number === i)).filter(Boolean)
      .map(c => ({ number: c.number, url: c.url, label: c.status.label })) }));
  const node = new Map(nodes.map(n => [n.id, n]));
  const pick = ({ state, word, at, text, url, cause, fix, next }) => ({ state, word, at, text, url, cause, fix, next });
  const links = map.links.map(l => ({ ...l, ...(l.like ? pick(node.get(l.like)) : judge(l, facts, proof, now)) }));
  for (const n of nodes) {
    for (const id of n.apart ? [] : n.needs || []) links.push({ id: `${id}-${n.id}`, from: id, to: n.id, name: "먼저 필요", future: true, ...pick(n) });
  }
  const counts = {};
  for (const n of nodes) counts[n.state] = (counts[n.state] || 0) + 1;
  return { nodes, links, counts, node, read: Boolean(facts.readAt), stale: Boolean(facts.stale), trouble: [...nodes, ...links.filter(l => !l.like && !l.future)].filter(x => x.state === "bad") };
}

/** The usual way of an order. `on`: the links of the map that it takes. */
export const ROUTE = [
  { id: "ask", who: "사용자 → GPT", name: "지시", how: "대화창의 음성이나 글", on: ["command-in"] },
  { id: "decide", who: "GPT", name: "판단", how: "조사한 뒤 직접 처리할지 맡길지 정함", on: [],
    branch: "직접 처리하면 3~8단계를 건너뛰고 바로 보고합니다. 이 화면에는 기록이 남지 않습니다." },
  { id: "send", who: "GPT → GitHub", name: "전달", how: "새 이슈 등록. 댓글만으로는 새 세션이 시작되지 않음", on: ["answer"] },
  { id: "receive", who: "GitHub → Claude", name: "수신 확인", how: "이슈 등록이 세션을 시작하고, 세션이 이슈에 수신을 기록", on: ["order"],
    branch: "3분 안에 수신 기록이 없으면 자동 감시가 다시 시작합니다." },
  { id: "run", who: "Claude", name: "실행", how: "작동 신호와 단계를 이슈에 기록", on: ["record"],
    branch: "모르는 사실은 GPT에게 질문하고, 로그인·권한·비용·결정만 사용자에게 요청합니다." },
  { id: "result", who: "Claude → GitHub", name: "결과 전달", how: "PR이나 결과 댓글", on: ["record"] },
  { id: "verify", who: "GitHub Actions", name: "자동 검증", how: "PR의 최신 코드를 시험", on: ["checks"],
    branch: "실패하면 원인을 조사해 5단계부터 다시 합니다." },
  { id: "review", who: "GPT", name: "독립 검수", how: "결과를 지시의 완료 기준과 대조", on: ["answer"],
    branch: "부족하면 개선 지시를 새 이슈로 등록해 3단계부터 다시 합니다." },
  { id: "report", who: "NEXUS · GPT → 사용자", name: "반영과 보고", how: "병합된 결과를 NEXUS에 표시하고 GPT가 알림", on: ["read"] },
];

/** Where one piece of work stands on that route. Each step says what is proven, not what is likely. */
export function track(c, now) {
  const main = c.requests.find(r => r.id === `#${c.number}`), stage = name => c.stages.find(s => s.name === name).state === "done";
  const direct = c.from !== "GPT", first = c.timeline.find(e => e.from === "Claude" && e.id === `#${c.number}` && /수신$/.test(e.kind));
  const ended = ["done", "past"].includes(c.status.tab), last = c.steps.at(-1), bad = c.status.tone === "bad";
  const out = {}, set = (id, state, text, at = null, url = null) => { out[id] = { state, text, at, url }; };
  if (direct) {
    const by = c.from === "Claude" ? "Claude가 이어서 할 일로 등록함" : "GitHub에 직접 등록함. 누가 적었는지는 알 수 없음";
    set("ask", "skip", by); set("decide", "skip", "GPT를 거친 기록 없음");
  } else {
    set("ask", "unknown", "대화창의 기록은 볼 수 없음"); set("decide", "ok", "맡기기로 하고 이슈를 등록함", main.at, main.url);
  }
  set("send", "ok", `#${c.number} 등록됨`, main.at, main.url);
  const lost = !first && !ended && bad && !c.pull;
  if (first) set("receive", "ok", `${c.attempts > 1 ? `세션이 ${c.attempts}번 수신함. 처음` : "Claude 세션이 수신함"}`, first.at, first.url);
  else if (ended || c.pull) set("receive", "unknown", "수신 기록이 없음");
  else set("receive", lost ? "bad" : "now", lost ? c.status.label : "세션이 시작되기를 기다림", main.at, main.url);
  const asked = c.status.tab === "decide", sent = stage("결과 제출"), checked = stage("검증"), ran = stage("실행");
  const talk = c.requests.filter(r => r.to === "GPT"), waiting = talk.filter(r => !["answered", "declined", "stopped", "skipped"].includes(r.state));
  const step = last && { text: last.text, at: last.at };
  if (sent || ended) set("run", ran || first ? "ok" : "unknown", ran || first ? "실행 기록 있음" : "실행 기록이 없음", first && !ran ? first.at : null, c.record);
  else if (!first) set("run", "todo", "아직 시작하지 않음");
  else set("run", bad ? "bad" : c.warnings.length ? "unknown" : "now", c.warnings.length && !bad ? `새 단계 기록이 없음. 마지막 기록: ${step?.text ?? "없음"}` : bad || c.status.tone !== "go" ? `${c.status.label} · 마지막 기록: ${step?.text ?? "없음"}` : step?.text ?? "실행 중", step?.at ?? c.beat, c.record);
  if (sent) set("result", "ok", c.pull ? `PR #${c.pull.number} 제출` : "결과 댓글 제출", null, c.pull?.url ?? c.evidence?.url);
  else set("result", ended ? "unknown" : "todo", ended ? "결과 기록이 없음" : "아직 결과 없음");
  const stuck = sent && !ended && bad;
  if (checked) set("verify", "ok", "agent-run verify 성공", null, c.evidence?.url);
  else if (!c.pull && sent) set("verify", "skip", "바꾼 파일이 없어 자동 시험 없음");
  else set("verify", stuck ? "bad" : sent && !ended && !asked ? "now" : ended || (sent && asked) ? "unknown" : "todo",
    stuck ? c.status.label : ended || (sent && asked) ? "검증 성공 기록이 없음" : sent ? "검증 기록을 기다림" : "아직 할 차례가 아님", null, stuck ? c.pull?.url : null);
  // There is no agreed form for a review (docs/nexus.md), so a later comment is only a hint.
  const end = c.timeline.filter(e => e.from === "Claude" && e.kind === "완료 보고").at(-1)?.at;
  const note = end && c.timeline.find(e => e.from === "GPT" && e.at > end);
  if (note) set("review", "unknown", "완료 뒤 GPT의 댓글이 있음. 검수 통과인지는 내용을 확인해야 함", note.at, note.url);
  else set("review", end || ended ? "unknown" : "todo", end || ended ? "검수했다는 기록이 없음" : "아직 할 차례가 아님");
  if (c.status.tab === "done") set("report", "ok", `NEXUS에 "${c.status.label}"로 표시됨. 사용자에게 알렸는지는 기록 없음`, c.changed, c.url);
  else if (c.status.tab === "past") set("report", "skip", c.status.label, c.changed, c.url);
  else if (asked && sent) set("report", "now", c.status.label, null, c.pull?.url ?? c.url);
  else set("report", "todo", "아직 끝나지 않음");
  const steps = ROUTE.map((r, i) => ({ ...r, number: i + 1, ...out[r.id] }));
  const at = steps.find(s => s.state === "bad") ?? steps.findLast(s => s.state === "now")
    ?? (ended ? null : steps.find(s => s.id === "run" && s.state === "unknown"));
  return { steps, current: at?.id ?? null, summary: at ? `${at.number}단계 ${at.name} · ${c.status.label}` : c.status.label,
    side: [
      ...talk.map(r => ({ text: `${r.id} ${r.from} → GPT 질문 · ${r.label}`, at: r.at, url: r.url, open: waiting.includes(r) })),
      ...c.requests.filter(r => r.id.startsWith("C-")).map(r => ({ text: `${r.id} GPT → Claude 추가 지시 · ${r.label}`, at: r.at, url: r.url, open: r.state === "stalled" })),
      ...(c.ask?.kind ? [{ text: `사용자 조치 필요 · ${c.ask.action}`, at: c.ask.at, url: c.ask.link, open: true }] : []),
      ...c.stops.map(s => ({ text: s.until ? "멈춘 뒤 새 세션이 이어받음" : "멈춤", at: s.at, url: null, open: false })),
      ...(c.child ? [{ text: `후속 #${c.child.number}로 이어짐`, at: null, url: c.child.url, open: false }] : []),
    ] };
}

/** Whose turn it is, as a stop of the map on the first screen. null: not on the way any more. "unknown": nobody can tell. */
export function place(c) {
  const { tab } = c.status, { who } = c.next;
  if (tab === "past") return null;
  if (tab === "done") return "done";
  if (tab === "decide" || who === "사용자") return "user";
  if (who === "GPT") return "gpt";
  if (tab === "verify") return "check";
  return tab === "trouble" && !who ? "unknown" : "claude";
}
