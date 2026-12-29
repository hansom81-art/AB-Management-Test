// Who asked whom, and what is proven about it. Pure functions over the records that model.js read.
// Registering an issue or running a session never proves that a request was received.
import { mask } from "./help.js";
import { LIMIT, REPO, WEB } from "./model.js";

const APPS = { "chatgpt-codex-connector": "GPT", claude: "Claude" };
const ORDER = /^\s*\[GPT\s*(?:→|->)\s*(Claude|Muse)\]\s*/; // Muse: docs/muse-mailbox.md
const LOOSE = /^\s*\[?GPT\s+(?:추가\s+)?지시/; // as ask.py reads it: #302 was lost without the agreed first line
const RECEIPT = /^[\s*#>]*(확인|답변|불가|종료)[\s*]*[:：][\s*]*((?:(?:[CQ]-\d+(?:-\d+)?|N-\d+-gpt-[0-9a-z]+(?:-\d+)?)[\s,*]*)+)/gm;
const REPLIED = { 확인: "received", 답변: "answered", 불가: "declined", 종료: "stopped" };
const ASKED = { open: "waiting", acked: "received", answered: "answered", declined: "declined",
  stopped: "stopped", expired: "stalled" };
export const LABEL = { waiting: "수신 대기", received: "수신 확인", running: "실행 중", paused: "멈춤",
  answered: "답변 완료", declined: "답변 불가", stopped: "종료됨", skipped: "답변 없이 진행",
  stalled: "정체", unknown: "수신 미확인", moved: "후속 이슈로 이어짐" };
const SETTLED = ["answered", "declined", "stopped", "skipped", "moved"];

/** A comment that GPT or Claude wrote as itself, or null. Only its first line is kept. */
export function readNote(raw) {
  const from = APPS[raw?.performed_via_github_app?.slug], body = raw?.body || "", at = Date.parse(raw?.created_at);
  if (!from || raw.user?.login !== REPO.split("/")[0] || body.includes("<!-- ") || Number.isNaN(at)) return null;
  const issue = Number(/\/issues\/(\d+)$/.exec(raw.issue_url || "")?.[1]);
  const receipts = [...body.matchAll(RECEIPT)].flatMap(([, word, ids]) =>
    ids.match(/N-\d+-gpt-[0-9a-z]+(?:-\d+)?|[CQ]-\d+(?:-\d+)?/g).map(id => ({ id, state: REPLIED[word] })));
  return { id: raw.id, issue, note: true, from, at, receipts, order: from === "GPT" && (ORDER.exec(body)?.[1] ?? (LOOSE.test(body) ? "Claude" : null)), // the AI it is for
    text: mask(body.replace(ORDER, "").split("\n")[0].replace(/^(?:#+\s|>)\s*/, "")).slice(0, 160),
    url: `${WEB}/issues/${issue}#issuecomment-${Number(raw.id)}` };
}

function mainState({ status, rec, warnings }) {
  if (status.tab === "done") return "answered";
  if (!rec) return status.tab === "active" ? "waiting" : status.tab === "past" ? "stopped" : "unknown";
  if (rec.state === "succeeded") return "answered";
  if (status.tab === "past") return "stopped";
  if (status.tone === "bad" && !["blocked", "failed"].includes(rec.state)) return "stalled";
  if (rec.state === "queued") return "waiting";
  if (rec.state === "running" && !warnings.length) return "running";
  return ["accepted", "running"].includes(rec.state) ? "received" : "paused";
}

/** Every request of one issue: the issue itself, later orders from GPT, and questions to GPT. */
export function requestsOf(facts) {
  const { issue, rec, all, moved, questions, notes, status, hidden, now } = facts, main = `#${issue.number}`;
  const proof = id => notes.filter(n => n.from === "Claude").flatMap(n => n.receipts)
    .filter(r => r.id === id).at(-1)?.state;
  // The watcher delivers an order that came after the work was finished, so it is still on its way.
  const late = n => rec?.state === "succeeded" && n.at > (rec.history.at(-1)?.at ?? rec.beat);
  // Muse cannot write here yet, so nothing on GitHub can prove that it received an order.
  const orderState = n => n.order === "Muse" ? "unknown" : proof(n.id_) ?? (moved.has(n.id_) ? "moved" : all.some(r => r.attempt && r.created > n.at)
    || ["done", "past"].includes(status.tab) && !late(n) ? "unknown" : now - n.at > LIMIT.resume ? "stalled" : "waiting");
  const askState = q => q.state === "expired" && (q.taken && q.taken !== "새 세션 대기"
    || all.some(r => r.attempt && r.created > q.due)) ? "skipped"
    : q.state === "expired" || (["open", "acked"].includes(q.state) && now > q.due)
      ? rec?.state === "succeeded" ? "skipped" : "stalled" : ASKED[q.state];
  return [
    { id: main, parent: issue.parent ? `#${issue.parent}` : null, to: "Claude", at: issue.created,
      from: issue.from === "직접 등록" ? "사용자" : issue.from, state: mainState(facts),
      text: hidden ? null : mask(issue.title), url: `${WEB}/issues/${issue.number}` },
    ...notes.filter(n => n.order).map(n => ({ ...n, id_: `${n.order === "Muse" ? "M" : "C"}-${n.id}` })).map(n => ({ id: n.id_, parent: main,
      from: "GPT", to: n.order, at: n.at, state: orderState(n), text: hidden ? null : n.text, url: n.url })),
    ...questions.map(q => ({ id: q.name || "Q-?", parent: main, from: q.watch ? "자동 감시" : "Claude", to: "GPT",
      at: q.created, state: askState(q), text: hidden ? null : mask(q.question), url: q.url })),
  ].map(r => ({ ...r, label: LABEL[r.state] })).sort((a, b) => a.at - b.at);
}

/** One short line per direction. Requests in the same direction keep their separate states. */
export function flowOf(requests) {
  const open = requests.filter(r => !SETTLED.includes(r.state)), out = new Map();
  for (const r of open.length ? open : requests.slice(-1)) {
    const key = `${r.from} ${r.to}`, f = out.get(key) ?? { from: r.from, to: r.to, counts: new Map(), bad: false };
    f.counts.set(r.label, (f.counts.get(r.label) || 0) + 1);
    f.bad ||= r.state === "stalled";
    out.set(key, f);
  }
  return [...out.values()].map(({ from, to, bad, counts }) => ({ from, to, bad,
    text: [...counts].map(([label, n]) => n > 1 ? `${label} ${n}건` : label).join(" · ") }));
}

/** Requests, replies and session records in the order they really happened. */
export function timelineOf({ all, notes, hidden }, requests) {
  const out = requests.map(r => ({ at: r.at, from: r.from, to: r.to, id: r.id, parent: r.parent,
    kind: "요청", text: r.text, url: r.url }));
  for (const n of notes.filter(n => !n.order)) {
    const to = n.from === "GPT" ? "Claude" : "GPT", ids = n.receipts.map(r => r.id).join(", ");
    out.push({ at: n.at, from: n.from, to, id: ids || `C-${n.id}`, parent: null, url: n.url,
      kind: n.receipts.length ? LABEL[n.receipts[0].state] : "댓글", text: hidden ? null : n.text });
  }
  for (const r of all.filter(r => r.attempt)) {
    const last = r.history.at(-1), add = (at, kind, url) => out.push({ at, from: "Claude", to: "GPT",
      id: `#${r.issue}`, parent: null, kind, text: null, url });
    add(r.created, `${r.attempt}번째 세션이 수신`, r.url);
    if (["succeeded", "failed", "blocked"].includes(r.state)) {
      add(last?.at ?? r.beat, { succeeded: "완료 보고", failed: "실패 보고", blocked: "멈춤 보고" }[r.state], r.evidence ?? r.url);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** When work stopped, and when a session took it over again. */
export const stopsOf = all => all.filter(r => ["blocked", "failed"].includes(r.state)).map(r => {
  const at = r.history.at(-1)?.at ?? r.beat;
  return { at, until: all.find(n => n.attempt && n.id > r.id)?.created ?? null };
});

/** What each AI is doing as far as the records prove it. */
export function rolesOf({ issue, rec, all, notes, status, warnings, next, hidden }, requests, step) {
  const tries = all.filter(r => r.attempt), why = r => hidden ? "표시하지 않음" : mask(r.reason) || "사유 기록 없음";
  const failed = tries.filter(r => ["blocked", "failed"].includes(r.state));
  const mine = ai => notes.filter(n => n.from === ai).map(n => ({ at: n.at, url: n.url }));
  const newest = list => list.sort((a, b) => b.at - a.at)[0] ?? null;
  const asked = requests.filter(r => r.to === "GPT"), open = asked.filter(r => !SETTLED.includes(r.state)).at(-1);
  const working = ["accepted", "running"].includes(rec?.state) && status.tone !== "bad";
  const turn = ai => next.who === ai ? next.text : null;
  const ended = rec?.attempt && ["blocked", "failed"].includes(rec.state) && !["done", "past"].includes(status.tab);
  return [
    { ai: "GPT", last: newest([...mine("GPT"), ...(issue.from === "GPT" ? [{ at: issue.created, url: requests[0].url }] : [])]),
      now: !open ? "기록된 작업 없음 (댓글로 남긴 일만 알 수 있음)" : open.state === "received" ? `${open.id} 조사 중 (확인 댓글 기준)`
        : `${open.id} 질문을 받았지만 확인 기록 없음`,
      trouble: open?.state === "stalled" ? `${open.id} 기한 안에 답변 없음` : null,
      tries: asked.length ? `질문 ${asked.length}건 중 답변 ${asked.filter(r => r.state === "answered").length}건` : null, next: turn("GPT") },
    { ai: "Claude", last: newest([...mine("Claude"), ...(rec?.attempt && step ? [{ at: step.at, url: rec.url }] : [])]),
      now: !working ? `작업 중 아님 · ${tries.length ? `마지막 기록: ${step?.text ?? "없음"}` : "세션 기록 없음"}`
        : warnings.length ? "지금 하는 일이 확인되지 않음 (새 단계 기록 없음)" : step?.text ?? "단계 기록 없음",
      trouble: ended ? why(rec) : status.tone === "bad" && rec ? status.label : null,
      tries: tries.length ? `${tries.length}회${failed.length ? ` · ${failed.map(why).join(" / ")}` : ""}` : null, next: turn("Claude") },
  ];
}
