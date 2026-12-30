// Turns public issues, PRs and agent-run:v1 comments into what the screen shows.
// Pure functions: no DOM, no network. State names follow scripts/agent-run/agent_run.py.
import { flowOf, readNote, requestsOf, rolesOf, stopsOf, timelineOf } from "./flow.js";
import { hiddenGuide, mergeGuide, readGuide } from "./guide-data.js";
import { mask, requestOf } from "./help.js";

export const REPO = "hansom81-art/AB-Management-Test";
export const WEB = `https://github.com/${REPO}`;
const OWNER = REPO.split("/")[0];
const BOT = "github-actions[bot]";
const MARK = "<!-- agent-run:v1 ";
const ASK = "<!-- gpt-ask:v1 "; // written by scripts/agent-run/ask.py
const VERDICT = "<!-- work-verdict:v1 "; // written by scripts/agent-run/work.py
const REVIEW = "<!-- work-review:v1 "; // written by scripts/agent-run/work.py: is it really the user's turn?
const ENDED = { verified: "검증 완료", hold: "검증 완료 · 도입 보류" };
const STATES = ["queued", "accepted", "running", "blocked", "succeeded", "failed"];
const ACTIVE = ["accepted", "running"];
const ASKED = ["open", "acked", "answered", "declined", "stopped", "expired"];
const NEEDS = ["로그인", "권한", "비용", "결정"];
const MIN = 60e3;
export const LIMIT = {
  start: 3 * MIN, resume: 45 * MIN, beat: 10 * MIN, dead: 60 * MIN, total: 180 * MIN, quiet: 15 * MIN,
};

const KOREAN = {
  queued: "접수됨 (세션 대기)", accepted: "Claude 세션이 수신함", running: "실행 시작",
  blocked: "답변이나 조치를 기다리며 멈춤", succeeded: "완료로 기록됨", failed: "실패로 기록됨",
};
const APPS = { "chatgpt-codex-connector": "GPT", claude: "Claude" };

const text = (value, max = 300) => typeof value === "string" ? value.slice(0, max) : null;
const count = value => Number.isInteger(value) && value > 0 ? value : null;
const time = value => {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : at;
};

/** Everything here comes from comments, so only known addresses become links. */
export function evidenceLink(value) {
  try {
    const url = new URL(value);
    const path = url.pathname.toLowerCase();
    return url.origin === "https://github.com" && !url.username
      && path.startsWith(`/${REPO.toLowerCase()}/`) ? url.href : null;
  } catch { return null; }
}
/** Where the user can act at once. The same places as PLACES in agent_run.py. */
export const placeLink = value => /^https:\/\/(github\.com\/hansom81-art\/AB-Management-Test\/|hansom81-art\.github\.io\/AB-Management-Test\/|(claude\.ai|chatgpt\.com|script\.google\.com|drive\.google\.com|aistudio\.google\.com)\/)\S*$/
  .test(value || "") ? value : null;
export const sessionLink = id =>
  /^session_[A-Za-z0-9]{8,64}$/.test(id || "") ? `https://claude.ai/code/${id}` : null;

/** Written by GPT in the issue as "대화: <address>". Other addresses, shared copies included, are refused. */
export const talkLink = value =>
  /^https:\/\/chatgpt\.com\/(?:g\/[\w-]+\/)?c\/[0-9a-f-]{36}$/.test(value || "") ? value : null;

/** null: nothing to show. {broken: true}: a trusted record that cannot be read. */
export function readComment(raw) {
  if (![OWNER, BOT].includes(raw?.user?.login)) return null;
  const body = raw.body || "", from = body.indexOf(MARK);
  if (from < 0) return body.includes(REVIEW) ? readReview(raw, body) : body.includes(VERDICT) ? readVerdict(raw, body) : readQuestion(raw, body);
  const issue = Number(/\/issues\/(\d+)$/.exec(raw.issue_url || "")?.[1]);
  const broken = { id: raw.id, issue, broken: true };
  const end = body.indexOf(" -->", from);
  if (end < 0) return broken;
  let rec;
  try { rec = JSON.parse(body.slice(from + MARK.length, end)); } catch { return broken; }
  if (!STATES.includes(rec?.state) || !Array.isArray(rec.history)
      || !time(rec.created_at) || !time(rec.heartbeat_at)) return broken;
  return {
    id: raw.id, issue, url: `${WEB}/issues/${issue}#issuecomment-${Number(raw.id)}`,
    state: rec.state, created: time(rec.created_at), beat: time(rec.heartbeat_at),
    resumed: time(rec.resumed_at), attempt: count(rec.attempt), retry: rec.retry === true,
    needs: NEEDS.includes(rec.needs) ? rec.needs : null, action: text(rec.action), waits: text(rec.waits, 30),
    purpose: text(rec.purpose), place: placeLink(rec.link), guide: readGuide(rec.guide, rec.action),
    runId: text(rec.run_id, 100), reason: text(rec.reason, 500), pr: count(rec.pr),
    left: (Array.isArray(rec.criteria) ? rec.criteria : []).filter(c => c?.result === "left").map(c => text(c.next) || "남은 기준 확인"),
    verified: rec.evidence_kind === "GitHub Actions", evidence: evidenceLink(rec.evidence_url),
    history: rec.history.filter(h => time(h?.at) && typeof h.event === "string")
      .map(h => ({ at: time(h.at), event: text(h.event) })),
  };
}

/** A second look at a recorded user action (#199). It says who has to act, not that the work is finished. */
function readReview(raw, body) {
  const issue = Number(/\/issues\/(\d+)$/.exec(raw.issue_url || "")?.[1]);
  const from = body.indexOf(REVIEW), broken = { id: raw.id, issue, broken: true };
  let v;
  try { v = JSON.parse(body.slice(from + REVIEW.length, body.indexOf(" -->", from))); } catch { return broken; }
  const at = time(raw.updated_at) ?? time(raw.created_at);
  if (raw.user.login !== OWNER || typeof v?.user !== "boolean" || !at || !text(v.why)) return broken;
  return { id: raw.id, issue, review: true, user: v.user, at, why: text(v.why, 500), action: text(v.action), purpose: text(v.purpose),
    place: placeLink(v.link), guide: readGuide(v.guide, v.action) };
}

/** The record with the newest review of its request to the user. */
function reviewed(rec, reviews) {
  const last = reviews?.findLast(r => r.at >= rec?.created);
  if (!last || rec.state !== "blocked" || !rec.needs) return rec;
  return last.user ? { ...rec, reason: last.why, action: last.action, purpose: last.purpose, place: last.place, guide: last.guide,
    asked: last.action === rec.action ? null : last.action }
    : { ...rec, needs: null, action: null, reason: last.why, spared: true, unasked: rec.action };
}

/** How the work ended, for issues whose run record cannot say it: held back, or finished without a record. */
function readVerdict(raw, body) {
  const issue = Number(/\/issues\/(\d+)$/.exec(raw.issue_url || "")?.[1]);
  const from = body.indexOf(VERDICT), broken = { id: raw.id, issue, broken: true };
  let v;
  try { v = JSON.parse(body.slice(from + VERDICT.length, body.indexOf(" -->", from))); } catch { return broken; }
  const at = time(raw.updated_at) ?? time(raw.created_at);
  if (raw.user.login !== OWNER || !Object.hasOwn(ENDED, v?.outcome) || !at) return broken;
  return { id: raw.id, issue, verdict: ENDED[v.outcome], at, evidence: evidenceLink(v.evidence) };
}

/** A question from Claude (or the watcher) to GPT. */
function readQuestion(raw, body) {
  const from = body.indexOf(ASK), end = body.indexOf(" -->", from);
  if (from < 0) return readNote(raw);
  const issue = Number(/\/issues\/(\d+)$/.exec(raw.issue_url || "")?.[1]);
  const broken = { id: raw.id, issue, broken: true };
  let q;
  try { q = JSON.parse(body.slice(from + ASK.length, end)); } catch { return broken; }
  if (!ASKED.includes(q?.state) || !time(q.created_at) || !time(q.due_at)) return broken;
  return {
    id: raw.id, issue, question: text(q.question) || "", name: text(q.id, 30), state: q.state,
    created: time(q.created_at), due: time(q.due_at), answered: time(q.answered_at),
    watch: q.by === "watch", fallback: text(q.fallback), taken: text(q.taken, 100), answer: evidenceLink(q.answer_url),
    url: `${WEB}/issues/${issue}#issuecomment-${Number(raw.id)}`,
  };
}

/** Same fields as read_issue() in scripts/agent-run/work.py. */
export function readIssue(raw) {
  const body = (raw.body || "").replaceAll("\r\n", "\n"), fields = {};
  const line = /^[ \t]*(업무|후속|별칭|요청|구분|등록|대화)[ \t]*[:：][ \t]*(.*?)[ \t]*$/gm;
  for (const [, key, value] of body.matchAll(line)) fields[key] ??= value;
  const parent = "후속" in fields ? /^#(\d+)/.exec(fields["후속"])
    : "업무" in fields ? /^W-(\d+)/i.exec(fields["업무"]) : /^\s*#(\d+)의 후속/.exec(body);
  return {
    number: raw.number, title: text(raw.title, 200) || "(제목 없음)", open: raw.state === "open", closed: text(raw.state_reason, 20),
    created: time(raw.created_at), parent: parent && +parent[1] < raw.number ? +parent[1] : null,
    // Before "후속:" existed, only the title named the earlier issue. Work IDs do not use this.
    after: Number(/^#(\d+) 후속/.exec(raw.title || "")?.[1]) || null,
    request: text(fields["요청"], 100), scope: fields["구분"] || "시험",
    refs: body.match(/\b(?:C-\d+|Q-\d+-\d+)\b/g) || [],
    talk: talkLink(fields["대화"]), from: APPS[raw.performed_via_github_app?.slug] || "직접 등록",
  };
}

/** The three facts of the detail screen, in the fewest words. What is not recorded is left out, never guessed (#199). */
export function brief(c) {
  if (c.ask && c.status.tab === "decide") {
    return [["멈춘 이유", c.ask.pull ? "본인 승인 대상 PR · 병합 대기" : c.ask.cause || "미확인"], ["내가 할 일", c.ask.action], ["조치 목적", c.ask.purpose || "미기록"]];
  }
  const idle = !c.next.text || /할 일은 없습니다\.$/.test(c.next.text) ? null : c.next.text;
  return [["멈춘 이유", c.status.tab === "trouble" ? c.ask?.cause || mask(c.reason) || "미확인" : null],
    ["현재 단계", c.status.tab === "trouble" ? null : c.lastStep?.text ?? null],
    ["다음 조치", !idle || c.status.tab !== "trouble" ? null : /아님/.test(c.status.label) ? "AI 결과 검증" : c.status.label === AUTO ? "AI 검증 및 병합" : c.status.label === UNGUIDED ? "AI가 조치 안내 보완" : "AI 원인 조사 및 재개"]].filter(([, value]) => value);
}

const stateOf = (raw, merged) => merged ? "merged" : raw.state === "open" ? "open" : "closed";
const readPull = raw => ({
  number: raw.number, title: raw.title || "", created: time(raw.created_at), updated: time(raw.updated_at),
  state: stateOf(raw, raw.pull_request.merged_at), hold: "unchecked",
});

const FAILED = ["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"];

/**
 * One PR as GitHub itself reports it. `hold`: why it is not yet the user's turn, or null.
 * `runs`: its check runs, needed because GitHub calls waiting and failed checks both "unstable".
 */
export function readCheck(raw, runs = null) {
  if (!Number.isInteger(raw?.number) || !["open", "closed"].includes(raw.state)) return null;
  const hold = raw.mergeable === false || raw.mergeable_state === "dirty" ? "conflict"
    : raw.draft ? "draft"
      : raw.mergeable !== true ? "unknown" // GitHub is still working it out, which is not a conflict
        : ["unstable", "blocked"].includes(raw.mergeable_state) ? checksOf(runs) ?? (raw.mergeable_state === "blocked" ? "rule" : "checks")
          : raw.mergeable_state === "behind" ? "behind" : null;
  return { number: raw.number, state: stateOf(raw, raw.merged_at), hold, updated: time(raw.updated_at) };
}

/** "checks" when one failed, "pending" when the rest are not finished, null when the runs explain nothing. */
function checksOf(runs) {
  if (!Array.isArray(runs)) return null;
  return runs.some(r => FAILED.includes(r?.conclusion)) ? "checks"
    : runs.some(r => r?.status !== "completed") ? "pending" : null;
}

/** The list and the direct answer can be from different moments: a merge is final, else the newer one counts. */
function settlePull(pull, check) {
  if (!check || pull.state === "merged") return pull;
  if (check.state !== "merged" && pull.updated > check.updated) return pull;
  return { ...pull, state: check.state, hold: check.hold };
}

function currentRecord(records) {
  const last = records.at(-1);
  // Actions may write "queued" just after a fast session already claimed the issue. A watcher that missed
  // the claim then ends that record as "failed", although the session went on (#127).
  if (["queued", "failed"].includes(last?.state) && !last.attempt && !last.retry) return records.findLast(r => r.attempt) || last;
  return last;
}

/** Where the newest question of this attempt stands, or null when it no longer matters. */
function mailOf(q, rec, now) {
  if (!q || !rec || q.created < rec.created) return null;
  const open = ["open", "acked"].includes(q.state);
  if (open && now <= q.due) return "waiting";
  if (q.state === "stopped" || (q.taken && q.taken !== "새 세션 대기")) return null;
  if ((open || q.state === "expired") && !q.fallback) return "silent";
  // The watcher restarts the work. If that does not happen, waiting must not look like progress.
  return now - (q.answered || q.due) > LIMIT.resume ? "stuck" : "resuming";
}

const quiet = (rec, now) => rec.history.length > 0 && now - rec.history.at(-1).at > LIMIT.quiet;

/** What a colour means, everywhere on the screen (#199). Red is only for what nobody but the user can do. */
export const KINDS = { done: "완료", run: "진행 중", act: "조치 필요", check: "점검 중", wait: "대기" };
export const kindOf = ({ tab, tone }) => tab === "decide" ? "act" : tab === "done" ? "done"
  : tab === "verify" || (tab === "trouble" && tone === "bad") ? "check" : tab === "active" && tone === "go" ? "run" : "wait";

const HOLD = { conflict: "PR 충돌 · AI 수정 필요", checks: "PR 검사 실패 · AI 수정 필요", draft: "PR 초안 · AI 작업 필요",
  behind: "PR이 main보다 뒤처짐 · AI 갱신 필요", rule: "PR이 보호 규칙에 막힘 · AI 확인 필요",
  pending: "PR 검사 대기 중", unknown: "PR 병합 가능 여부 미확인" };
/** These end by themselves, so they are read again soon and nobody is asked for anything. */
export const PASSING = ["pending", "unknown"];
/** Checks that are still running are verification, not trouble. */
const heldAs = (hold, label) => PASSING.includes(hold) ? { tab: "verify", tone: "wait", label } : { tab: "trouble", tone: "bad", label };

const OVERTIME = "정체 · 제한 시간 초과";
const AUTO = "PR 병합 대기 · AI 처리 대상";
/** A request without a device and exact steps is not the user's turn yet: an AI has to finish it first (#301). */
const UNGUIDED = "조치 안내 보완 필요 · AI 처리 대상";
/** Only a PR that says so, or a recorded need, waits for the user. Its title is set by docs/auto-merge.md. */
const forUser = (pull, rec) => /^(?:\[합성\] )?승인 필요/.test(pull.title) || Boolean(rec?.needs);

/** A merge ends the request to merge. It does not end another request or a question to GPT.
 * A request that turned out not to be the user's is still not a result: the work stays open (#342). */
const unfinished = (rec, mail) => {
  const asked = rec.spared ? rec.unasked : rec.needs && rec.action;
  return rec.state === "blocked" && Boolean(rec.waits ? mail : asked && !/병합|merge|PR/i.test(asked));
};

/** Which tab, and the words for it. `heir` is the later issue that took the work over, already judged. */
function judge(issue, rec, pull, heir, mail, now, verdict) {
  const as = (tab, tone, label) => ({ tab, tone, label });
  const merged = () => as("done", "ok", "PR 병합됨 (완료 기록은 없음)");
  const passed = () => heir.status.tab === "done" ? as("done", heir.status.tone, `후속 #${heir.number} · ${heir.status.label}`)
    : as("past", "off", `후속 #${heir.number}에서 계속`);
  // An open PR still needs its own decision (merge or close), unless the whole issue was closed too.
  if (verdict && (pull?.state !== "open" || !issue.open) && !ACTIVE.includes(rec?.state)) return as("done", "ok", verdict.verdict);
  // Only an open PR that GitHub would merge now is a decision. The rest is work for the AIs,
  // unless the work is already concluded: then nobody has to repair the PR, only close it.
  // The user approved ordinary merges in advance (docs/auto-merge.md), so an open PR alone is not their job (#199).
  if (pull?.state === "open" && !verdict && !heir && !forUser(pull, rec) && !ACTIVE.includes(rec?.state) && rec?.state !== "queued") {
    return HOLD[pull.hold] ? heldAs(pull.hold, HOLD[pull.hold]) : as("trouble", "bad", AUTO);
  }
  const held = pull?.state === "open" && HOLD[pull.hold] && !verdict
    ? heir ? passed() : heldAs(pull.hold, HOLD[pull.hold]) : null;
  if (!rec) {
    if (held) return held;
    if (pull?.state === "open") return as("decide", "ask", `내 조치 필요 · PR #${pull.number} 병합 결정 (실행 기록 없음)`);
    if (pull?.state === "merged") return merged();
    if (heir) return passed();
    if (!issue.open) return as("past", "off", { not_planned: "진행하지 않고 닫힘", duplicate: "중복으로 닫힘",
      completed: "완료로 닫힘 (실행 기록 없음)" }[issue.closed] ?? "실행 기록 없음");
    if (pull?.state === "closed") return as("trouble", "bad", "PR이 병합 없이 닫힘 · 결론 기록 없음");
    return now - issue.created < 30 * MIN
      ? as("active", "wait", "접수 기록 없음") : as("trouble", "bad", "실행 미확인 · 기록 없음");
  }
  if (rec.state === "queued") {
    if (!issue.open) return as("past", "off", "시작 전에 닫힘");
    return now - rec.created > LIMIT.start
      ? as("trouble", "bad", "미착수 · 세션이 시작되지 않음") : as("active", "wait", "수신 대기");
  }
  if (ACTIVE.includes(rec.state)) {
    if (!issue.open && now - rec.beat > LIMIT.dead) return as("past", "off", "작업 중 닫힘 · 완료 기록 없음");
    if (now - rec.beat > LIMIT.dead) return as("trouble", "bad", "실행 미확인 · 작동 신호 끊김");
    if (now - (rec.resumed || rec.created) > LIMIT.total) return as("trouble", "bad", OVERTIME);
    if (mail === "waiting") return as("trouble", "wait", "GPT 답변 대기");
    if (quiet(rec, now)) return as("active", "wait", "실행 미확인 · 작동 신호만 있음");
    if (pull?.state === "open") return as("verify", "go", "PR 제출 · 검증 중");
    return as("active", "go", rec.state === "running" ? "실행 중" : "수신함");
  }
  // A finished session is not finished work while it names criteria that are still open (#201).
  // A record that a phone kept from an earlier version has no `left`.
  const rest = rec.state === "succeeded" && rec.left?.length ? as("verify", "wait", `세션 완료 · 남은 기준 ${rec.left.length}개`) : null;
  // A record is never rewritten after a merge, so the PR decides from here on.
  if (rec.pr && rec.state !== "failed" && !(pull?.state === "merged" && unfinished(rec, mail))) {
    if (held) return held;
    if (!pull) return as("trouble", "wait", "PR 상태 확인 불가");
    if (pull.state === "open") return as("decide", "ask", `내 조치 필요 · PR #${pull.number} 병합 결정`);
    if (pull.state === "merged") return rest ?? (rec.state !== "succeeded" ? merged()
      : as("done", "ok", rec.verified ? "검증 완료 · 병합됨" : "완료 · 병합됨"));
    if (rec.state === "succeeded") return as("past", "off", "PR이 병합 없이 닫힘");
  }
  if (rest) return heir ? passed() : rest;
  if (rec.state === "succeeded") return as("done", "ok", "완료 · 결과 댓글");
  if (rec.state === "failed" && /^중복/.test(rec.reason || "")) return as("past", "off", "중복 지시");
  if (heir?.status.tab === "done") return passed();
  if (!issue.open) return as("past", "off", rec.state === "failed" ? "실패 후 닫힘" : "멈춘 뒤 닫힘");
  if (heir) return passed();
  if (rec.needs && rec.action) return rec.guide ? as("decide", "ask", `내 조치 필요 · ${rec.needs}`) : as("trouble", "bad", UNGUIDED);
  if (rec.spared) return as("trouble", "wait", "사용자 조치 아님 · 검증 대기");
  if (mail === "waiting") return as("trouble", "wait", "GPT 답변 대기");
  if (mail === "resuming") return as("trouble", "wait", "작업 재개 대기");
  if (mail === "silent") return as("trouble", "bad", "정체 · GPT 답변 없음");
  if (mail === "stuck") return as("trouble", "bad", "정체 · 작업이 재개되지 않음");
  return rec.state === "failed" ? as("trouble", "bad", "멈춤 · 실패")
    : as("trouble", "bad", "멈춤 · 이유 확인 필요");
}

const HAND_OVER = "GPT 대화창에서 아래 요청을 붙여넣으면 GPT가 이어서 처리합니다.";

/** What happens next, which link (`to`) helps and whose turn it is. Never sends the reader to a Claude session. */
function nextOf(status, rec, pull, child, mail, warned, evidence) {
  const as = (text, to, who = null) => ({ text, to, who });
  const running = ACTIVE.includes(rec?.state);
  if (["active", "verify", "trouble"].includes(status.tab) && status.tone !== "bad") {
    if (mail === "waiting") return as("GPT가 답하면 Claude가 이어서 작업합니다. 할 일은 없습니다.", "question", "GPT");
    if (mail === "resuming") return as("새 세션이 이어받기를 기다립니다. 할 일은 없습니다.", "question", "Claude");
  }
  if (status.tab === "active" || (status.tab === "verify" && running)) {
    if (!running) return as("세션이 시작되기를 기다립니다. 할 일은 없습니다.", "issue", "Claude");
    return warned ? as("신호가 끊기면 자동 감시가 GPT에게 넘깁니다. 할 일은 없습니다.", "issue", "Claude")
      : as("Claude가 작업 중입니다. 할 일은 없습니다.", "issue", "Claude");
  }
  if (status.tab === "decide") {
    return pull?.state === "open" ? as("PR을 검토하고 병합 여부를 정하세요.", "pull", "사용자")
      : as(rec.action, "issue", "사용자");
  }
  if (["trouble", "verify"].includes(status.tab)) {
    if (rec?.spared) return as("남은 확인은 AI가 합니다. 필수 조치는 없습니다.", "issue", "GPT");
    if (status.label === UNGUIDED) return as("AI가 기기와 단계별 안내를 확인해 채운 뒤에 요청합니다.", "issue", "Claude");
    if (status.label === AUTO) return as("이미 승인된 일반 병합입니다. AI가 검증하고 병합합니다.", "pull", "Claude");
    if (running || rec?.state === "queued") {
      return as("자동 감시가 실패로 정리하고 GPT에게 넘깁니다. 할 일은 없습니다.", "issue", "자동 감시");
    }
    if (pull?.state === "open" && HOLD[pull.hold]) {
      if (PASSING.includes(pull.hold)) return as(pull.hold === "pending" ? "GitHub 검사가 끝나면 자동으로 다시 확인합니다. 할 일은 없습니다."
        : "GitHub가 충돌 여부를 아직 계산 중입니다. 자동으로 다시 확인합니다. 할 일은 없습니다.", "pull");
      return as("AI가 PR을 먼저 고쳐야 합니다. 아직 병합을 정할 단계가 아닙니다.", "pull", "GPT");
    }
    if (status.tab === "verify" && rec?.left?.length) return as(`남은 일: ${rec.left[0]}`, evidence ? "evidence" : "issue");
    return rec?.pr && !pull && rec.state !== "failed" ? as("PR을 열어 상태를 확인하세요.", "pull", "사용자")
      : as(HAND_OVER, mail ? "question" : "issue", "GPT");
  }
  if (status.tab === "done") return status.label.startsWith("후속") ? as(`후속 #${child}의 결과를 확인하세요.`, "child")
    : as(null, evidence ? "evidence" : "pull");
  return child ? as(`후속 #${child}에서 이어집니다.`, "child") : as(null, "issue");
}

/**
 * What kind of help moves this work on (#366), so that nobody has to choose an AI. null: it moves by itself, or nothing is known.
 * Only the state decides. Words from issues and comments never do. Who does what: TASKS in help.js.
 */
function taskOf(status, rec, pull, mail) {
  if (status.tab === "decide") return "user";
  if (!["trouble", "verify"].includes(status.tab)) return null;
  if (status.label === UNGUIDED) return "guide";
  if (status.label === AUTO) return "merge";
  if (pull?.state === "open" && HOLD[pull.hold] && !ACTIVE.includes(rec?.state) && rec?.state !== "queued") return PASSING.includes(pull.hold) ? null : "repair";
  if (!rec) return pull ? "judge" : "rerun";
  if (rec.state === "queued") return "rerun";
  if (ACTIVE.includes(rec.state)) return status.tone !== "bad" ? null : status.label === OVERTIME ? "investigate" : "rerun";
  if (status.tab === "verify" || rec.spared || (rec.pr && !pull && rec.state !== "failed")) return "verify";
  return mail ? { silent: "answer", stuck: "rerun" }[mail] ?? null : "investigate";
}

/** What the card asks of the user, or null. Unknown facts stay null and are shown as unknown. */
function askOf(issue, status, rec, pull, next, asked, hidden, ended) {
  const decide = status.tab === "decide", merge = decide && pull?.state === "open";
  if (!decide && next.text !== HAND_OVER) return null;
  const last = rec?.history.at(-1);
  return {
    who: rec?.attempt ? "Claude" : null,
    cause: merge ? (ended ? `${ended}. PR을 병합할지 닫을지 결정 대기`
      : `병합 결정 대기. ${pull.hold ? "충돌 여부는 확인하지 못함" : "GitHub에서 충돌 없음을 확인함"}`)
      : hidden ? "이 화면에 표시하지 않는 구분의 업무" : mask(rec?.reason) || null,
    action: merge ? `PR #${pull.number} 병합 여부 결정` : !decide ? null
      : hidden ? "이슈에서 할 일 확인하기" : mask(rec.action),
    kind: merge ? "결정 (병합)" : decide ? rec.needs : null,
    pull: merge && !hidden ? mask(pull.title) : null,
    at: last?.at ?? pull?.created ?? issue.created,
    purpose: merge ? (hidden ? null : mask(pull.title.replace(/^(?:\[합성\] )?승인 필요:\s*/, "").replace(/\s*\(#\d+\)$/, "")) || null) : hidden ? null : mask(rec?.purpose) || null,
    place: merge ? `${WEB}/pull/${pull.number}` : decide ? rec.place : null,
    guide: merge ? mergeGuide(pull.number, `${WEB}/pull/${pull.number}`) : !decide ? null
      : hidden ? hiddenGuide(rec.guide.device, `${WEB}/issues/${issue.number}`) : rec.guide,
    link: merge ? `${WEB}/pull/${pull.number}` : rec?.url ?? `${WEB}/issues/${issue.number}`,
    waiting: ["open", "acked", "expired"].includes(asked?.state),
    // A new attempt, step, PR state or a review that asks for something else (#316) makes a new key, so an old "done" mark stops counting.
    key: [issue.number, rec?.id, rec?.history.length, pull?.number, ...(rec?.asked ? [rec.asked] : [])].join(":"),
    same: merge ? `pr:${pull.number}` : decide && !hidden ? `${rec.needs}:${rec.action}` : null,
    also: [],
  };
}

/** One action is asked once: the newest card keeps it and names the others. */
function mergeAsks(cards) {
  const first = new Map();
  for (const c of cards) {
    if (!c.ask?.same) continue;
    const kept = first.get(c.ask.same);
    if (!kept) { first.set(c.ask.same, c); continue; }
    kept.ask.also.push(c.number);
    Object.assign(c, { ask: null, task: null, status: { tab: "past", tone: "off", label: `같은 조치 · #${kept.number}에 표시` },
      next: { text: `#${kept.number} 카드의 조치를 하면 됩니다.`, to: "issue", who: "사용자" } });
  }
  return cards;
}

/** Six stages. "done" needs evidence; "none" means the work ended without recording it. */
function stagesOf(rec, pull, status) {
  const ended = ["succeeded", "failed"].includes(rec?.state) || ["done", "past"].includes(status.tab);
  const step = (name, done, skipped) =>
    ({ name, state: done ? "done" : skipped ? "none" : "todo" });
  const noPull = rec?.state === "succeeded" && !rec.pr;
  return [
    step("등록", true),
    step("수신", rec?.attempt, ended),
    step("실행", rec?.history.some(h => !STATES.includes(h.event) || h.event === "running"), ended),
    step("결과 제출", pull || rec?.pr || (noPull && rec.evidence), ended),
    step("검증", rec?.verified && rec.state === "succeeded", ended),
    step("병합", pull?.state === "merged", noPull || rec?.state === "failed" || (ended && pull?.state !== "open")),
  ];
}

function warningsOf(rec, status, now) {
  if (!["active", "verify"].includes(status.tab) || !ACTIVE.includes(rec?.state)) return [];
  const out = [];
  if (now - rec.beat > LIMIT.beat) out.push("작동 신호가 늦어지고 있습니다.");
  if (quiet(rec, now)) {
    out.push("새로 기록된 단계가 없습니다. 지금 무엇을 하는지 이 화면으로는 알 수 없습니다.");
  }
  return out;
}

/** How many stages have evidence. null when nobody can tell: no session, no signal, or no new step. */
function progressOf(rec, status, stages, warnings) {
  if (!["active", "verify"].includes(status.tab) || !rec?.attempt || warnings.length) return null;
  return { done: stages.filter(s => s.state === "done").length, of: stages.length };
}

/** A request that could not be checked is not repeated as if it were still true. */
function unverified(card) {
  if (card.status.tab !== "decide") return card;
  return { ...card, ask: null, task: null, status: { tab: "trouble", tone: "wait", label: "최신 상태 미확인" },
    next: { text: "연결되면 자동으로 다시 확인합니다. 그 전에는 할 일로 보지 않습니다.", to: card.next.to, who: null } };
}

/** The PRs that would be shown as the user's decision if nothing spoke against it. */
export const decisions = (issues, comments, now) => [...new Set(build(issues, comments, now).cards
  .filter(c => c.status.tab === "decide" && c.pull?.state === "open").map(c => c.pull.number))];

/** `checks`: direct answers about PRs, by number. `stale`: the newest state could not be read. */
export function build(rawIssues, comments, now, { checks = new Map(), stale = false } = {}) {
  comments = [...comments];
  const issues = new Map(), pulls = new Map(), records = new Map();
  for (const raw of rawIssues) {
    if (raw?.user?.login !== OWNER) continue;
    if (raw.pull_request) pulls.set(raw.number, settlePull(readPull(raw), checks.get(raw.number)));
    else issues.set(raw.number, readIssue(raw));
  }
  const questions = new Map(), notes = new Map(), verdicts = new Map(), reviews = new Map();
  const add = (map, item) => map.set(item.issue, [...(map.get(item.issue) || []), item]);
  for (const rec of [...comments].sort((a, b) => a.id - b.id)) {
    if (rec.broken) continue;
    add(rec.review ? reviews : rec.verdict ? verdicts : rec.note ? notes : rec.question !== undefined ? questions : records, rec);
  }
  const claimed = new Set([...records.values()].flat().map(r => r.pr).filter(Boolean));
  const root = number => {
    let at = number;
    while (issues.get(at)?.parent) at = issues.get(at).parent;
    return at;
  };
  const judged = new Map(); // follow-ups are newer, so they are judged before the issue they continue
  const cards = [...issues.values()].sort((a, b) => b.number - a.number).map(issue => {
    const all = records.get(issue.number) || [], rec = reviewed(currentRecord(all), reviews.get(issue.number));
    let pull = rec?.pr ? pulls.get(rec.pr) : [...pulls.values()].find(p => (!rec
      || (rec.attempt && p.created >= rec.created)) && new RegExp(`#${issue.number}(?!\\d)`).test(p.title));
    // The newest follow-up that was really worked on. One that was closed without a result took nothing over.
    const taker = [...judged.values()].filter(j => (j.issue.parent ?? j.issue.after) === issue.number
      && !(j.rec?.state === "failed" && requestOf(j.issue.request)) // a request from a button that failed took nothing over
      && (j.heir || j.status.tab === "done" || (j.issue.open && j.rec?.attempt))).sort((a, b) => b.issue.number - a.issue.number)[0];
    const heir = taker && (taker.heir ?? { number: taker.issue.number, status: taker.status }), child = heir?.number;
    // What a request ID is made of. Taken before the follow-ups change what the card shows: a request must not change its own ID (#228).
    const state = [issue.number, rec?.url ?? null, rec?.history.length ?? 0, pull?.number, pull?.state].join("|");
    const asked = questions.get(issue.number)?.at(-1), mail = mailOf(asked, rec, now);
    const verdict = verdicts.get(issue.number)?.findLast(v => !rec || v.at >= rec.created);
    let status = judge(issue, rec, pull, heir, mail, now, verdict);
    // Finished work must not hide another open PR that no run record mentions (#115).
    const left = !(verdict && !issue.open) && ["done", "past"].includes(status.tab) && pull?.state !== "open" && [...pulls.values()].find(p =>
      p.state === "open" && !claimed.has(p.number) && new RegExp(`#${issue.number}(?!\\d)`).test(p.title));
    if (left) {
      pull = left;
      // With its number: the title may name another PR that was merged long ago (#139).
      status = HOLD[left.hold] ? heldAs(left.hold, `남은 ${HOLD[left.hold].replace(/^PR/, `PR #${left.number}`)}`)
        : forUser(left) ? { tab: "decide", tone: "ask", label: `내 조치 필요 · 남은 PR #${left.number} 병합 결정` }
          : { tab: "trouble", tone: "bad", label: AUTO };
    }
    judged.set(issue.number, { issue, rec, status, heir: /^후속 #/.test(status.label) ? heir : null });
    const evidence = rec?.evidence ? { url: rec.evidence, tested: rec.verified }
      : verdict?.evidence ? { url: verdict.evidence, tested: false } : null;
    const hidden = !["시험", "개발"].includes(issue.scope);
    const last = rec?.history.at(-1), warnings = warningsOf(rec, status, now);
    const next = nextOf(status, hidden && rec?.action ? { ...rec, action: "이슈에서 할 일 확인하기" } : rec, pull, child, mail, warnings.length > 0, evidence);
    const lastStep = last ? { at: last.at, ...describe(last.event, hidden) } : null;
    const moved = new Set([...issues.values()].filter(i => i.parent === issue.number).flatMap(i => i.refs));
    const facts = { issue, rec, all, moved, status, warnings, next, hidden, now,
      questions: questions.get(issue.number) || [], notes: notes.get(issue.number) || [] };
    const requests = requestsOf(facts), stages = stagesOf(rec, pull, status);
    return {
      // Two runs of this issue ended at the same action of the user: it was looked at again without any button (#239).
      rechecked: Boolean(rec?.needs && rec.action) && all.filter(r => r.attempt && r.needs === rec.needs && r.action === rec.action).length > 1,
      state, requests, flow: flowOf(requests), timeline: timelineOf(facts, requests), stops: stopsOf(all),
      roles: rolesOf(facts, requests, lastStep),
      number: issue.number, url: `${WEB}/issues/${issue.number}`, work: `W-${root(issue.number)}`,
      parent: issue.parent, from: issue.from, status,
      title: hidden ? "(이 화면에 표시하지 않는 구분의 업무)" : issue.title,
      request: hidden ? null : issue.request, reason: hidden ? null : rec?.reason
        ?? (status.tab === "decide" && pull ? "이 PR을 main에 반영할지는 사용자가 정합니다." : null),
      session: sessionLink(rec?.runId), attempts: all.filter(r => r.attempt).length,
      record: rec?.url ?? null, beat: rec?.attempt ? rec.beat : null,
      lastStep,
      steps: (rec?.history || []).map(h => ({ at: h.at, ...describe(h.event, hidden) })),
      left: hidden ? null : rec?.left ?? null, task: taskOf(status, rec, pull, mail),
      stages, progress: progressOf(rec, status, stages, warnings), warnings,
      next, ask: askOf(issue, status, rec, pull, next, asked, hidden,
        verdict?.verdict ?? (heir?.status.tab === "done" ? `후속 #${child} · ${heir.status.label}` : null)), talk: hidden ? null : issue.talk,
      question: asked && !hidden ? { name: asked.name, text: asked.question, url: asked.url,
        answer: asked.answer } : null,
      child: child ? { number: child, url: `${WEB}/issues/${child}` } : null,
      pull: pull ? { number: pull.number, state: pull.state, url: `${WEB}/pull/${pull.number}` }
        : rec?.pr ? { number: rec.pr, state: "unknown", url: `${WEB}/pull/${rec.pr}` } : null,
      evidence,
      sent: sentOf(issue.number, issues, records, notes.get(issue.number) || [], now),
      changed: Math.max(issue.created, last?.at || 0, verdict?.at || 0),
    };
  });
  const sorted = mergeAsks(cards.sort((a, b) => b.changed - a.changed || b.number - a.number));
  return {
    cards: stale ? sorted.map(unverified) : sorted,
    broken: comments.filter(c => c.broken).length,
  };
}

/** What became of the requests that the two buttons sent (#199). Opening a page proves nothing; only these records do. */
function sentOf(number, issues, records, notes, now) {
  const out = [];
  for (const issue of issues.values()) {
    const sent = requestOf(issue.request);
    if (sent?.issue !== number) continue;
    const rec = currentRecord(records.get(issue.number) || []);
    if (rec?.state === "failed" && /^중복/.test(rec.reason || "")) continue; // the first one with this ID is the request
    const dead = ACTIVE.includes(rec?.state) && now - rec.beat > LIMIT.dead;
    const [kind, label] = !issue.open && !rec?.attempt ? ["wait", "시작 전에 닫힘"] : !rec ? ["wait", "등록됨 · 수신 전"]
      : dead ? ["check", "실행 신호 끊김"]
        : { queued: ["wait", "등록됨 · 수신 전"], accepted: ["run", "수신 확인"], running: ["run", "실행 중"], blocked: ["check", "답변 또는 조치 대기"],
          succeeded: ["done", "완료 · 결과 확인"], failed: ["check", "실패 · 재요청 가능"] }[rec.state];
    out.push({ ...sent, number: issue.number, url: rec?.evidence ?? `${WEB}/issues/${issue.number}`, kind, label,
      failed: label.startsWith("실패") || label.startsWith("시작 전") || dead, over: rec?.state === "succeeded", session: sessionLink(rec?.runId), beat: rec?.attempt ? rec.beat : null });
  }
  for (const note of notes.filter(n => n.from === "GPT")) {
    for (const r of note.receipts) {
      const sent = requestOf(r.id);
      if (sent?.issue !== number || sent.ai !== "GPT") continue;
      const old = out.find(o => o.id === sent.id), now_ = { ...sent, number, url: note.url, session: null, beat: note.at, failed: r.state === "declined",
        over: r.state !== "received", ...{ received: { kind: "run", label: "수신 확인" }, answered: { kind: "done", label: "답변 완료" },
          declined: { kind: "check", label: "답변 불가" }, stopped: { kind: "wait", label: "종료됨" } }[r.state] };
      if (old) Object.assign(old, now_); else out.push(now_);
    }
  }
  return out.sort((a, b) => a.number - b.number); // GitHub lists the newest first; an equal second press must not hide the first
}

function describe(event, hidden) {
  if (KOREAN[event]) return { text: KOREAN[event], failed: event === "failed" };
  // agent_run.py writes "이름: 종료 코드 0, 4초, 1회차".
  const code = /^(.*): 종료 코드 (\d+), /s.exec(event), failed = Boolean(code && code[2] !== "0");
  const words = code ? `${code[1]} · ${failed ? `실패 (종료 코드 ${code[2]})` : "성공"}` : event;
  return { text: hidden ? "단계 기록" : words, failed };
}

export function ago(at, now) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "방금 전";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
