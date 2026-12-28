// The request for GPT or Claude, how the two buttons deliver it, and the text that can still be copied.
// Pure functions. Everything here is built from the public card, never from tokens or cookies.
import { REPO, WEB } from "./model.js";

const HOME = { gpt: "https://chatgpt.com/", claude: "https://claude.ai/code" };

/** Hides what looks like a secret or a personal number. It cannot recognise names or medical text. */
export function mask(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim()
    .replace(/((?:비밀번호|암호|토큰|password|token|api[ _-]?key)\s*[:=]\s*)\S+/gi, "$1[가림]")
    .replace(/\b(?=[\w-]*\d)[\w-]{32,}/g, "[가림]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[가림]")
    .replace(/(?<!\d)(?:\d{6}[- ]?[1-8]\d{6}|01\d[- ]?\d{3,4}[- ]?\d{4})(?!\d)/g, "[가림]");
}

/** A recorded conversation first. Otherwise the service's own front page, and `known` says so. */
export function entries(card) {
  return [
    { ai: "GPT", url: card.talk || HOME.gpt, known: Boolean(card.talk) },
    { ai: "Claude", url: card.session || HOME.claude, known: Boolean(card.session) },
  ];
}

const seenAt = readAt => new Date(readAt + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const requestLines = card => card.requests.length > 1 ? ["오간 요청:",
  ...card.requests.slice(-8).map(r => `- ${r.id} (${r.from} → ${r.to}): ${r.label}`)] : [];

/** For work that needs nothing from the user: asks what is really going on, or continues from the result. */
function inquiry(card, readAt) {
  return [
    `[NEXUS 업무 문의] #${card.number} (${card.work})`,
    `저장소: ${REPO}`,
    `이슈: ${card.url}`,
    card.pull ? `PR: ${card.pull.url}` : null,
    `상태: ${card.status.label} (${seenAt(readAt)} 한국 시각에 조회한 기록)`,
    `협업: ${card.flow.map(f => `${f.from} → ${f.to} ${f.text}`).join(" / ")}`,
    ...card.roles.map(r => `${r.ai}: ${r.now}${r.trouble ? ` / 장애: ${r.trouble}` : ""}`),
    `다음 담당: ${card.next.who || "없음"}`,
    ...requestLines(card),
    "",
    "부탁할 일:",
    "1. 위 내용은 지난 기록입니다. 이슈의 최신 실행 기록, 댓글, PR을 먼저 다시 조회하세요.",
    "2. 지금 상태, 근거, 남은 일, 다음 담당을 짧고 쉬운 말로 알려 주세요. 확인하지 못한 것은 미확인이라고 적으세요.",
    "3. 멈췄거나 수신이 확인되지 않은 요청이 있으면 원인을 찾아 해결하세요. 다른 세션이 하고 있는 일은 다시 하지 마세요.",
    "4. 비밀번호, 토큰, 개인정보, 병원 자료는 묻거나 이슈에 적지 마세요.",
    "",
    "추가로 묻고 싶은 것: ",
  ].filter(line => line !== null).join("\n");
}

/** `marked`: the user pressed "조치했다고 표시". That is a claim to check, not a result. */
export function message(card, readAt, marked = false) {
  if (!card.ask) return inquiry(card, readAt);
  const a = card.ask, seen = seenAt(readAt);
  const question = card.question?.name ?? null;
  return [
    `[NEXUS 조치 요청] #${card.number} (${card.work})`,
    `저장소: ${REPO}`,
    `이슈: ${card.url}`,
    a.link !== card.url ? `확인할 곳: ${a.link}` : null,
    a.pull ? `PR 제목: ${a.pull}` : null,
    `질문 ID: ${question || "없음"}`,
    `이 조치를 요청한 AI: ${a.who || "확인 안 됨"}`,
    `상태: ${card.status.label} (${seen} 한국 시각에 조회한 기록)`,
    `원인: ${a.cause || "미확인 (기록 없음)"}`,
    `필요한 조치: ${a.action || "사용자만 할 수 있는 조치는 기록되지 않음"}`,
    `필요한 인증·권한: ${a.kind || "기록 없음"}`,
    ...requestLines(card),
    marked ? "사용자 표시: 조치했다고 표시함 (아직 검증되지 않음)" : null,
    "",
    "부탁할 일:",
    "1. 위 내용은 지난 기록입니다. 이슈의 최신 실행 기록, 댓글, PR을 먼저 다시 조회하세요. 이미 해결됐으면 근거를 알려 주고 끝내세요.",
    a.action ? "2. 아직 필요하면 제가 할 일을 한 단계씩 쉬운 말로 안내하세요. AI가 직접 할 수 있는 일은 저에게 맡기지 마세요."
        + (a.pull ? " 사용자 승인이 필요 없는 일반 변경이면 저에게 묻지 말고 docs/auto-merge.md대로 처리하세요. PR이 충돌하거나 검사에 실패했으면 AI가 먼저 고치고, 무엇이 달라지는지 설명한 뒤 제 결정을 받으세요. 이 글은 병합 승인이 아닙니다." : "")
      : "2. 원인을 조사하고 이전과 다른 방법으로 해결하세요. 저만 할 수 있는 일이 확인될 때만 한 가지를 요청하세요.",
    "3. 제가 했다고 말해도 실제 상태를 확인하기 전에는 해결로 처리하지 마세요.",
    `4. 확인한 뒤 남은 작업이 있고 다른 세션이 하고 있지 않으면 재개하세요. GPT는 ${question && a.waiting
      ? `이슈 #${card.number}에 첫 줄이 "답변: ${question}"인 댓글을 남기고`
      : `본문 첫 줄이 "후속: #${card.number}"인 새 이슈를 등록하고`}, Claude는 이 대화에서 남은 부분을 이어서 하세요. 재개된 증거(실행 기록)까지 확인해 알려 주세요.`,
    "5. 비밀번호, 토큰, 개인정보, 병원 자료는 묻거나 이슈에 적지 마세요.",
  ].filter(line => line !== null).join("\n");
}

const AI = { gpt: "GPT", claude: "Claude" };
/** N-<issue>-<ai>-<state>[-<try>]. The same state gives the same ID, so work.py sees a second press as a duplicate. */
export function requestOf(value) {
  const found = /^N-(\d+)-(gpt|claude)-[0-9a-z]+(?:-\d+)?$/.exec(value || "");
  return found && { id: found[0], issue: +found[1], ai: AI[found[2]] };
}

/** Short, stable and not secret: it only tells one state of a card from the next. */
function stamp(words) {
  let h = 0x811c9dc5;
  for (const c of words) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(36).padStart(7, "0");
}

function order(card, id, marked) {
  const a = card.ask, line = (name, value) => value ? `${name}: ${value}` : null;
  return [
    `대상: ${card.url}`, line("PR", card.pull?.url), `상태: ${card.status.label}`,
    line("원인", a?.cause || mask(card.reason)), line("기록된 조치", a?.action), line("권한 유형", a?.kind), line("조치 목적", a?.purpose),
    line("질문 ID", card.question?.name), marked ? "사용자 표시: 조치했다고 표시함 (아직 검증되지 않음)" : null,
    "",
    "할 일",
    "1. 최신 이슈, 실행 기록, PR 재조회. 이미 해결된 건이면 근거를 남기고 종료. 다른 세션이 실행 중이면 중복 실행 금지.",
    "2. 기존 승인과 권한, 다른 방법을 먼저 확인. AI가 할 수 있으면 직접 끝까지 처리. 같은 요청의 반복이면 근본 원인 수정과 회귀 검증.",
    "3. 본인 인증, 사용자만 가능한 설정, 비용, 승인 필요 PR일 때만 사용자에게 한 가지 행동을 요청. 필요한 기기와 단계별 안내(docs/action-guide.md) 필수. 확인하지 못했으면 요청하지 말고 AI가 보완.",
    `4. 완료 조건: 실제 결과의 확인 근거. #${card.number}의 상태에 결과 반영.`,
    "5. 이 요청은 비용, 새 권한, 병합의 승인이 아님. 병합은 docs/auto-merge.md 기준. 비밀값과 개인·병원 자료 기재 금지.",
    `요청 ID: ${id}`,
  ].filter(l => l !== null).join("\n");
}

/**
 * One delivery per AI. Neither service lets a page send in the user's name without a token, and a token must not be in a
 * browser. So the button opens the official form with everything filled in, and the user's own login sends it.
 * Claude: a new issue, which starts a session. GPT: a ChatGPT conversation, which reports back on the issue.
 * `settled`: an AI already looked again and only the user can go on. Asking again gives the same answer in a new session
 * (#212 → #223 → #230, and #214 → #227 → #239 after GPT's answers had restarted #214 itself), so the button waits until
 * the user says it is done.
 */
export function deliveries(card, marked = false) {
  const state = stamp(card.state);
  const mine = card.status.tab === "decide" && Boolean(card.ask?.kind) && !marked, again = card.rechecked || Boolean(requestOf(card.request));
  const title = mask(card.title.replace(/^(?:\[[^\]]*\]\s*)+/, "").replace(/(?:\s*— 조치 요청)+$/, "")).slice(0, 80);
  return Object.entries(AI).map(([key, ai]) => {
    const base = `N-${card.number}-${key}-${state}`, sent = card.sent.filter(s => s.ai === ai);
    const tries = sent.filter(s => (s.id === base || s.id.startsWith(`${base}-`)) && s.failed).length;
    const id = tries ? `${base}-${tries + 1}` : base, live = sent.find(s => !s.failed && !s.over) ?? sent.find(s => s.id === id && !s.failed) ?? null;
    const url = ai === "Claude"
      ? `${WEB}/issues/new?${new URLSearchParams({ title: `[NEXUS → Claude] ${title} — 조치 요청`,
        body: `후속: #${card.number}\n요청: ${id}\n구분: 시험\n\n${order(card, id, marked)}` })}`
      : `${HOME.gpt}?${new URLSearchParams({ q: `GitHub 저장소 ${REPO}의 조치 요청. 연결된 GitHub 앱으로 처리.\n`
        + `먼저 이슈 #${card.number}에 첫 줄이 "확인: ${id}"인 댓글 등록. 끝나면 첫 줄이 "답변: ${id}"인 댓글로 결과와 근거 등록. 할 수 없으면 "불가: ${id}"와 이유 등록. 댓글을 쓸 수 없으면 그 사실을 이 대화에 표시.\n`
        + `Claude의 실행이 필요하면 본문 첫 줄이 "후속: #${card.number}"인 새 이슈 등록.\n\n${order(card, id, marked)}` })}`;
    return { ai, id, url, live, settled: mine && !live && (again || sent.at(-1)?.label === "답변 불가") };
  });
}
