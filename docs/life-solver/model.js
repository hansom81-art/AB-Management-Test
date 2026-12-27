// The rules of LIFE SOLVER. Pure functions: no screen, no storage, no network.
// Times are UTC, dates are the phone's own calendar days, and money carries its currency.
export const SCHEMA = 1;
export const CATEGORIES = { home: "집·수리", telecom: "통신", bill: "요금·계약", move: "이사", health: "건강", legal: "법률", finance: "재정", etc: "기타" };
export const PRIORITIES = { high: "급함", normal: "보통", low: "나중에" };
export const STATUSES = { waiting: "해결 대기", doing: "진행 중", done: "완료" };
export const REQUESTS = { waiting: "답을 기다리는 중", answered: "답을 반영함", failed: "답을 읽지 못함", cancelled: "취소함" };
const EXPERT = {
  health: "건강 정보입니다. 진단이 아니며 틀릴 수 있습니다. 결정 전에 의사나 약사에게 확인하세요. 응급이면 바로 119에 연락하세요.",
  legal: "법률 정보입니다. 상황에 따라 결론이 달라지고 틀릴 수 있습니다. 결정 전에 변호사나 공공 법률 상담에서 확인하세요.",
  finance: "재정 정보입니다. 금액과 조건이 틀릴 수 있습니다. 결정 전에 해당 기관이나 전문가에게 확인하세요.",
};
const WORDS = {
  health: /병원|통증|아프|아파|두통|발열|약을|복용|증상|진료|부상|다쳤|어지럽/,
  legal: /소송|고소|법률|내용증명|손해배상|위약금|임대차|보증금|계약 해지|분쟁/,
  finance: /대출|이자|투자|세금|연체|신용|보험금|환급/,
};
const LIMIT = 4000;

export const id = () => crypto.randomUUID();
// Letters only: mask() would take some digits for a phone number, and the answer could not find its request.
const code = () => `LS-${[...crypto.getRandomValues(new Uint8Array(12))].map(b => "BCDFGHJKMNPQRSTV"[b & 15]).join("")}`;
const words = (value, most = LIMIT) => typeof value === "string" ? value.trim().slice(0, most) : "";
const list = (value, most = 20) => (Array.isArray(value) ? value : []).slice(0, most);
const lines = value => list(value).map(v => words(v, 500)).filter(Boolean);
export const isDate = value => /^\d{4}-\d\d-\d\d$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;
export const today = (now = new Date()) =>
  [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("-");
export const blank = () => ({ schema: SCHEMA, problems: [], draft: null, backedUp: null });

/** Data read from storage or a backup. Anything of another version is refused, never guessed. */
export function open(data) {
  if (data?.schema !== SCHEMA || !Array.isArray(data.problems)) throw new Error("이 앱이 읽을 수 없는 자료 형식입니다");
  return data;
}

function note(problem, at, what) {
  problem.history.push({ at, what });
  problem.updated = at;
}

/** What the form or an AI's intake gave. The words as spoken stay only with consent. */
export function create(input, at = new Date().toISOString()) {
  const title = words(input.title, 120);
  if (!title) throw new Error("제목을 적으세요");
  const original = words(input.original);
  const problem = {
    id: id(), title, details: words(input.details), original: input.keepOriginal === true && original ? original : null,
    category: Object.hasOwn(CATEGORIES, input.category) ? input.category : "etc",
    priority: Object.hasOwn(PRIORITIES, input.priority) ? input.priority : "normal",
    occurred: isDate(input.occurred) ? input.occurred : null, due: isDate(input.due) ? input.due : null, owner: words(input.owner, 60),
    status: "waiting", next: "", photos: [], research: [], checklist: [], requests: [], turns: [], completions: [], recurrences: [],
    history: [], created: at, updated: at,
  };
  note(problem, at, "등록");
  return problem;
}

const FIELDS = { title: "제목", details: "상황", category: "분류", priority: "우선순위", occurred: "발생일", due: "기한", owner: "담당", next: "다음 행동" };
const shown = (key, value) => (key === "category" ? CATEGORIES[value] : key === "priority" ? PRIORITIES[value] : value) || "없음";

/** Changes what the user edited and writes down the earlier value. */
export function edit(problem, changes, at = new Date().toISOString()) {
  const clean = create({ ...problem, ...changes }, at);
  clean.next = words(changes.next ?? problem.next, 1000);
  const changed = Object.keys(FIELDS).filter(key => clean[key] !== problem[key]);
  for (const key of changed) {
    note(problem, at, `${FIELDS[key]} 변경: ${shown(key, problem[key])} → ${shown(key, clean[key])}`);
    problem[key] = clean[key];
  }
  return changed.length;
}

export function setStatus(problem, status, at = new Date().toISOString()) {
  if (!["waiting", "doing"].includes(status)) throw new Error("완료는 결과와 함께 기록하세요");
  if (problem.status === "done") throw new Error("완료된 문제는 다시 열기로 여세요");
  if (problem.status === status) return;
  note(problem, at, `상태 변경: ${STATUSES[problem.status]} → ${STATUSES[status]}`);
  problem.status = status;
}
export function complete(problem, evidence, at = new Date().toISOString()) {
  const text = words(evidence);
  if (!text) throw new Error("어떻게 해결됐는지 확인한 내용을 적으세요");
  problem.completions.push({ at, evidence: text });
  problem.status = "done";
  note(problem, at, "완료");
}
/** `again`: the same trouble came back. Otherwise it was closed too early. */
export function reopen(problem, again, at = new Date().toISOString()) {
  if (problem.status !== "done") throw new Error("완료된 문제만 다시 열 수 있습니다");
  if (again) problem.recurrences.push({ at });
  problem.status = "doing";
  note(problem, at, again ? `재발로 다시 엶 (${problem.recurrences.length}번째 재발)` : "다시 엶");
}
export function addCheck(problem, text, at = new Date().toISOString()) {
  const value = words(text, 500);
  if (!value || problem.checklist.some(c => c.text === value)) return false;
  problem.checklist.push({ id: id(), text: value, done: false });
  note(problem, at, `할 일 추가: ${value}`);
  return true;
}
export function check(problem, itemId, done, at = new Date().toISOString()) {
  const item = problem.checklist.find(c => c.id === itemId);
  item.done = done;
  note(problem, at, `${done ? "할 일 마침" : "할 일 되돌림"}: ${item.text}`);
}

/** The warning that must stay on the screen, or null. An AI can add it but never remove it. */
export function caution(problem) {
  const text = `${problem.title} ${problem.details}`;
  const kinds = Object.keys(EXPERT).filter(k => problem.category === k || WORDS[k].test(text));
  if (kinds.length) return kinds.map(k => EXPERT[k]).join(" ");
  return problem.research.some(r => r.expert) ? "AI가 전문가 확인이 필요하다고 답했습니다. 틀릴 수 있으니 결정 전에 전문가에게 확인하세요." : null;
}

// Finding

const flat = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokens = text => [...new Set(flat(text).split(" ").filter(w => w.length > 1))];
/** Korean endings vary, so words agree when one begins with the other. */
const agree = (a, b) => a.startsWith(b) || b.startsWith(a);

/** Problems that may be the same one. Only a hint: the user decides. */
export function similar(problems, title) {
  const mine = tokens(title);
  return problems.map(problem => {
    const other = tokens(problem.title);
    const least = Math.min(mine.length, other.length);
    return { problem, score: least ? mine.filter(a => other.some(b => agree(a, b))).length / least : 0 };
  }).filter(x => x.score >= .5).sort((a, b) => b.score - a.score || b.problem.updated.localeCompare(a.problem.updated))
    .slice(0, 3).map(x => x.problem);
}

const RANK = { high: 0, normal: 1, low: 2 };
export function find(problems, { text = "", status = "", category = "", priority = "" } = {}) {
  const asked = flat(text).split(" ").filter(Boolean);
  return problems.filter(p => (!status || (status === "open" ? p.status !== "done" : p.status === status))
      && (!category || p.category === category) && (!priority || p.priority === priority))
    .filter(p => {
      const all = flat([p.title, p.details, p.original ?? "", p.next, p.owner, ...p.checklist.map(c => c.text), ...p.turns.map(t => t.text),
        ...p.completions.map(c => c.evidence), ...p.research.flatMap(r => [r.summary, ...r.options.map(o => o.name)])].join(" "));
      return asked.every(w => all.includes(w));
    })
    .sort((a, b) => status === "done" ? b.updated.localeCompare(a.updated)
      : RANK[a.priority] - RANK[b.priority] || (a.due ?? "9").localeCompare(b.due ?? "9") || b.updated.localeCompare(a.updated));
}
export const counts = problems => Object.fromEntries(Object.keys(STATUSES).map(s => [s, problems.filter(p => p.status === s).length]));

const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
export function due(problem, on = today()) {
  if (!problem.due || problem.status === "done") return null;
  const left = days(on, problem.due);
  if (left < 0) return { left, text: `기한 ${-left}일 지남`, colour: "bad" };
  return { left, text: left ? `기한 ${left}일 남음` : "오늘이 기한", colour: left <= 2 ? "ask" : "" };
}
export const reminders = (problems, on = today()) => problems.map(problem => ({ problem, due: due(problem, on) }))
  .filter(x => x.due && x.due.left <= 2).sort((a, b) => a.due.left - b.due.left);

// To an AI and back. The user carries the text, so nothing leaves the phone unless the user sends it.

/** Hides what looks like a secret or a personal number. It cannot recognise names, addresses or medical text. */
export const mask = text => text
  .replace(/((?:비밀번호|암호|토큰|password|token|api[ _-]?key)\s*[:=]\s*)\S+/gi, "$1[가림]")
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[가림]")
  .replace(/(?<!\d)(?:\d{6}[- ]?[1-8]\d{6}|0\d{1,2}[- )]?\d{3,4}[- ]?\d{4}|\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4})(?!\d)/g, "[가림]");

const ANSWER = `{"life_solver":1,"kind":"answer","request":"요청 번호 그대로","source":"답한 AI의 이름","summary":"조사 결과 요약",
"evidence":[{"title":"출처 제목","url":"https://직접 확인한 주소"}],
"options":[{"name":"방법","cost":{"min":0,"max":0,"currency":"KRW"},"time":"걸리는 시간","pros":["장점"],"cons":["단점"]}],
"recommended":"추천하는 방법의 name","next":"지금 할 행동 한 가지","scripts":[{"kind":"sms 또는 call","to":"누구에게","text":"그대로 쓸 말"}],
"checklist":["할 일"],"questions":["나에게 물을 것"],"uncertain":["확인하지 못한 것"],"expert":false}`;
const RULES = `- 답은 아래 형식의 JSON 코드 블록 하나로만 주세요. 모르는 비용은 "cost":null로 적으세요.
- 출처는 실제로 열어 확인한 주소만 적으세요. 없으면 빈 목록으로 두고 uncertain에 적으세요.
- 건강, 법률, 재정에 관한 내용이면 "expert":true로 적고 확실하지 않은 점을 밝히세요.
- 연락, 예약, 결제, 신청은 하지 마세요. 결정은 제가 합니다.`;

/** A problem to register by voice: the user talks to an AI app and brings back this block. */
export const INTAKE = `생활 문제를 말로 설명할 테니 듣고 정리해 주세요. 부족하면 한 번에 하나씩 물어보세요.
제가 "정리해"라고 하면 아래 형식의 JSON 코드 블록 하나로만 답하세요. 이름, 전화번호, 주소, 계좌번호는 빼세요.
{"life_solver":1,"kind":"new","title":"짧은 제목","details":"상황 정리","original":"제가 말한 그대로",
"category":"${Object.keys(CATEGORIES).join("|")} 중 하나","priority":"${Object.keys(PRIORITIES).join("|")} 중 하나","occurred":"YYYY-MM-DD 또는 null","due":"YYYY-MM-DD 또는 null"}`;

/** The text to send. Photos, the words as spoken and the person in charge are never put in it. */
export function ask(problem, question, at = new Date().toISOString()) {
  if (problem.status === "done") throw new Error("완료된 문제입니다. 먼저 다시 여세요");
  const asked = words(question, 2000), last = problem.research.at(-1);
  const request = { id: code(), at, question: asked, state: "waiting", reason: null };
  const text = mask([
    `[LIFE SOLVER 요청 ${request.id}]`,
    "생활 문제를 조사하고 해결 방법을 비교해 주세요.",
    "", `문제: ${problem.title}`, `분류: ${CATEGORIES[problem.category]} / 우선순위: ${PRIORITIES[problem.priority]}`,
    problem.occurred && `발생일: ${problem.occurred}`, problem.due && `기한: ${problem.due}`,
    problem.details && `상황: ${problem.details}`,
    problem.recurrences.length > 0 && `재발: ${problem.recurrences.length}번. 이전 해결: ${problem.completions.at(-1)?.evidence ?? "기록 없음"}`,
    last && `이전 조사: ${last.summary}`, last?.options.length > 0 && `이전에 나온 방법: ${last.options.map(o => o.name).join(", ")}`,
    problem.checklist.length > 0 && `할 일: ${problem.checklist.map(c => `${c.done ? "[마침]" : "[남음]"} ${c.text}`).join(" / ")}`,
    problem.turns.length > 0 && `지난 대화:\n${problem.turns.slice(-6).map(t => `- ${t.who === "me" ? "나" : t.source}: ${t.text.slice(0, 500)}`).join("\n")}`,
    asked && `\n이번 질문: ${asked}`,
    "", "답하는 규칙:", RULES, `- request에는 ${request.id}를 그대로 적으세요.`, "", ANSWER,
  ].filter(line => typeof line === "string").join("\n"));
  problem.requests.push({ ...request, text });
  if (asked) problem.turns.push({ id: id(), at, who: "me", source: null, text: asked });
  note(problem, at, `AI에게 물을 글을 만듦 (${request.id})`);
  return problem.requests.at(-1);
}

/** What to send when the answer could not be read. */
export const again = request => `[LIFE SOLVER 요청 ${request.id}]
방금 답을 앱이 읽지 못했습니다. 이유: ${request.reason}
같은 내용을 아래 형식의 JSON 코드 블록 하나로 다시 주세요. request에는 ${request.id}를 그대로 적으세요.

${ANSWER}`;

/** Finds the block in what was pasted. AI apps add words around it, and phones may curl the quotes. */
export function parse(pasted) {
  const text = String(pasted ?? "").trim();
  if (!text) throw new Error("붙여 넣은 글이 없습니다");
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  if (from < 0) throw new Error("답에 JSON 형식이 없습니다");
  if (to < from) throw new Error("답이 중간에 끊겼습니다");
  const block = text.slice(from, to + 1);
  let value;
  for (const attempt of [block, block.replace(/[“”]/g, '"')]) {
    try { value = JSON.parse(attempt); break; } catch { /* the next form */ }
  }
  if (!value) throw new Error("JSON 형식이 깨졌거나 답이 중간에 끊겼습니다");
  if (value.life_solver !== 1) throw new Error("LIFE SOLVER 형식의 답이 아닙니다");
  if (value.kind !== "new" && value.kind !== "answer") throw new Error("답의 종류(kind)를 알 수 없습니다");
  return value;
}

export function intake(value) {
  if (value.kind !== "new") throw new Error("새 문제가 아니라 질문의 답입니다. 그 문제의 화면에서 붙여 넣으세요");
  const { title, details, original, category, priority, occurred, due: until } = create(
    { ...value, title: words(value.title) || "제목 없음", keepOriginal: true });
  return { title, details, original: original ?? "", category, priority, occurred: occurred ?? "", due: until ?? "" };
}

function link(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
const amount = n => Number.isFinite(n) && n >= 0;
function cost(value) {
  const min = value?.min, max = value?.max ?? min;
  return amount(min) && amount(max) && min <= max && /^[A-Z]{3}$/.test(value.currency) ? { min, max, currency: value.currency } : null;
}

/** Puts an answer into its problem. Throws, and changes nothing, unless it is a new answer to this problem. */
export function receive(problem, value, at = new Date().toISOString()) {
  if (value.kind !== "answer") throw new Error("질문의 답이 아니라 새 문제입니다. 새 문제 화면에서 붙여 넣으세요");
  const request = problem.requests.find(r => r.id === value.request);
  if (!request) throw new Error("이 문제에서 보낸 요청의 답이 아닙니다. 요청 번호가 없거나 다릅니다");
  if (request.state === "answered") throw new Error("이미 반영한 답입니다. 두 번 넣지 않았습니다");
  if (request.state === "cancelled") throw new Error("취소한 요청의 답입니다. 다시 물어보세요");
  if (problem.status === "done") throw new Error("완료된 문제입니다. 먼저 다시 여세요");
  const summary = words(value.summary), source = words(value.source, 40) || "이름을 밝히지 않은 AI";
  if (!summary) throw new Error("답에 조사 결과 요약(summary)이 없습니다");
  const options = list(value.options, 8).map(o => ({ name: words(o?.name, 200), cost: cost(o?.cost), time: words(o?.time, 200),
    pros: lines(o?.pros), cons: lines(o?.cons) })).filter(o => o.name);
  const research = {
    id: id(), at, request: request.id, source, summary, options,
    evidence: list(value.evidence).map(e => ({ title: words(e?.title, 200) || "제목 없는 출처", url: link(e?.url), checked: null })).filter(e => e.url),
    recommended: options.find(o => o.name === words(value.recommended, 200))?.name ?? null, next: words(value.next, 1000),
    scripts: list(value.scripts, 6).map(s => ({ kind: s?.kind === "call" ? "call" : "sms", to: words(s?.to, 100), text: words(s?.text, 2000) })).filter(s => s.text),
    questions: lines(value.questions), uncertain: lines(value.uncertain), expert: value.expert === true,
  };
  problem.research.push(research);
  problem.turns.push({ id: id(), at, who: "ai", source, text: summary });
  note(problem, at, `${source}의 답을 반영 (${request.id})`);
  if (research.next && research.next !== problem.next) {
    note(problem, at, `다음 행동 변경: ${problem.next || "없음"} → ${research.next}`);
    problem.next = research.next;
  }
  for (const text of lines(value.checklist)) addCheck(problem, text, at);
  Object.assign(request, { state: "answered", reason: null });
  return research;
}

/** Keeps an answer that has no usable form, so that it is not lost. It fills in nothing by itself. */
export function receivePlain(problem, request, pasted, at = new Date().toISOString()) {
  const text = words(pasted, 8000);
  if (!text) throw new Error("붙여 넣은 글이 없습니다");
  problem.turns.push({ id: id(), at, who: "ai", source: "AI (형식 없는 답)", text });
  Object.assign(request, { state: "answered", reason: null });
  note(problem, at, `형식 없는 답을 글로 저장 (${request.id})`);
}

export function money({ min, max, currency }, locale = "ko-KR") {
  const show = n => new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
  return max === 0 ? "무료" : min === max ? show(min) : `${show(min)} ~ ${show(max)}`;
}

/** A calendar file. The phone's calendar gives the alarm, because this app cannot when it is closed. */
export function calendar(problem, at = new Date()) {
  const safe = text => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
  const next = new Date(Date.parse(`${problem.due}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const fold = line => { // at most 75 bytes in a line, never inside a character
    let out = "", size = 0;
    for (const letter of line) {
      const bytes = new TextEncoder().encode(letter).length;
      if (size + bytes > 73) { out += "\r\n "; size = 1; }
      out += letter;
      size += bytes;
    }
    return out;
  };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LIFE SOLVER//KO", "BEGIN:VEVENT", `UID:${problem.id}@life-solver`,
    `DTSTAMP:${at.toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTSTART;VALUE=DATE:${problem.due.replaceAll("-", "")}`,
    `DTEND;VALUE=DATE:${next.replaceAll("-", "")}`, `SUMMARY:${safe(`기한: ${problem.title}`)}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${safe(problem.title)}`, "TRIGGER:PT9H", "END:VALARM", "END:VEVENT", "END:VCALENDAR"]
    .map(fold).join("\r\n") + "\r\n";
}
