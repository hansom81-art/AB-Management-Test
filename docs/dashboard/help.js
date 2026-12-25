// The request a user can paste into GPT or Claude, and where the two buttons lead.
// Pure functions. Everything here is built from the public card, never from tokens or cookies.
import { REPO } from "./model.js";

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
