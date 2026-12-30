// The guide that every request to the user must carry (#301). Pure: the rules, and the guide for merging a PR.
// scripts/agent-run/guide.py refuses the same things when a record is written; tests/action_guides.json keeps both in step.
export const DEVICES = {
  laptop: { icon: "💻", label: "노트북에서만 가능" },
  phone: { icon: "📱", label: "휴대폰에서만 가능" },
  "phone-first": { icon: "📱", label: "휴대폰 가능 (노트북도 가능)" },
  any: { icon: "💻📱", label: "둘 다 가능" },
  both: { icon: "💻📱", label: "노트북과 휴대폰 모두 필요" },
};
const LINKS = /^https:\/\/(github\.com\/hansom81-art\/AB-Management-Test\/|hansom81-art\.github\.io\/AB-Management-Test\/|(claude\.ai|chatgpt\.com|script\.google\.com|drive\.google\.com|aistudio\.google\.com|ai\.meta\.com)\/)\S*$/;
const TEXTS = { device_why: 200, result: 1500, good: 300, done: 300, checked: 300 };
const ITEM = 300, COPY = 3000, TOTAL = 12000;
// Refuses text that looks like a secret. "[_]": the test that no token is in this app must not find the pattern itself.
const SECRET = /(?:비밀번호|암호|토큰|password|token|api[ _-]?key)\s*[:=]\s*[^\s<]|\b(?:gh[pousr]_|github[_]pat_|sk-|AIza|xox[bp]-)[\w-]{8,}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![0-9A-Za-z])(?:\d{6}[- ]?[1-8]\d{6}|01\d[- ]?\d{3,4}[- ]?\d{4})(?![0-9A-Za-z])/i;
const NEEDS_COPY = /명령(?! 창)|붙여/;

const text = (value, limit) => typeof value === "string" && value.trim() !== "" && [...value].length <= limit;
const list = (value, most, good) => Array.isArray(value) && value.length > 0 && value.length <= most && value.every(good);
const step = s => text(s?.do, ITEM) && text(s.where, ITEM)
  && (s.link === undefined || (typeof s.link === "string" && LINKS.test(s.link)))
  && (s.copy === undefined || (Array.isArray(s.copy) && s.copy.every(c => text(c?.name, 40) && text(c.text, COPY))))
  && (s.same === undefined || text(s.same, ITEM))
  && (!NEEDS_COPY.test(s.do) || Boolean(s.copy?.length || s.same));

/** The guide, or null when something the user needs is missing. Then it is not a request to the user yet. */
export function readGuide(raw, action = "") {
  const good = Object.hasOwn(DEVICES, raw?.device) && Object.entries(TEXTS).every(([name, limit]) => text(raw[name], limit))
    && list(raw.prepare, 8, p => text(p, ITEM)) && list(raw.steps, 15, step)
    && (!NEEDS_COPY.test(action || "") || raw.steps.some(s => s.copy?.length)) && raw.steps.some(s => s.copy?.length || s.link)
    && list(raw.trouble, 10, t => text(t?.see, ITEM) && text(t.fix, ITEM));
  if (!good) return null;
  const whole = JSON.stringify(raw);
  return whole.length <= TOTAL * 1.2 && !SECRET.test(whole) ? raw : null;
}

/** Merging is always the same few presses, so no record has to describe them. */
export const mergeGuide = (number, url) => ({
  device: "any", device_why: "GitHub의 PR 화면은 휴대폰과 노트북의 브라우저에서 모두 열립니다.",
  prepare: ["저장소 주인의 GitHub 로그인"],
  steps: [
    { do: "PR 화면 열기", where: "아래 주소를 누릅니다. GitHub 로그인이 풀려 있으면 먼저 로그인합니다.", link: url },
    { do: "무엇이 바뀌는지 읽기", where: "맨 위의 제목과 첫 번째 글(설명)입니다. 이해되지 않으면 병합하지 말고 GPT에게 물어보세요." },
    { do: "‘Merge pull request’ 누르기", where: "화면을 맨 아래로 내리면 있는 초록색 버튼입니다. 원하지 않으면 누르지 않고 GPT에게 이유를 말합니다." },
    { do: "‘Confirm merge’ 누르기", where: "같은 자리에 바뀌어 나오는 초록색 버튼입니다." },
  ],
  result: "Pull request successfully merged and closed", good: "초록 버튼이 사라지고 제목 아래에 보라색 ‘Merged’가 보이면 정상입니다.",
  trouble: [
    { see: "‘Merge pull request’ 버튼이 없음", fix: "저장소 주인 계정으로 로그인했는지 확인합니다. GitHub 앱이 열렸으면 주소를 복사해 브라우저에서 엽니다." },
    { see: "버튼이 회색이거나 ‘This branch has conflicts’가 나옴", fix: "누르지 마세요. AI가 먼저 고쳐야 합니다. GPT에게 그대로 알려 주세요." },
  ],
  done: `PR #${number}이 Merged로 바뀌면 NEXUS가 몇 분 안에 스스로 반영합니다. 따로 표시하지 않아도 됩니다.`,
  checked: "GitHub 웹 화면의 버튼 이름 기준. GitHub 앱의 화면은 확인하지 못했습니다.",
});

/** For work whose contents this public screen does not show: the device and the way to the issue only. */
export const hiddenGuide = (device, url) => ({
  device, device_why: "이슈의 안내에 적힌 기기입니다.", prepare: ["저장소 주인의 GitHub 로그인"],
  steps: [{ do: "이슈 열기", where: "이 화면에 내용을 표시하지 않는 업무입니다. 자세한 순서는 이슈의 실행 기록에 있습니다.", link: url }],
  result: "이슈의 실행 기록 표", good: "‘사용자 조치’ 줄이 보이면 맞게 연 것입니다.",
  trouble: [{ see: "이슈가 열리지 않음", fix: "GitHub에 로그인했는지 확인합니다." }],
  done: "이슈에 적힌 완료 기준을 확인한 뒤 NEXUS에서 표시합니다.", checked: "이슈의 기록 참고",
});

/** The whole guide as text, to take it to the device where it has to be done (#366). */
export const guideText = (guide, action, address) => [
  `[NEXUS 조치 안내] ${action}`, `기기: ${DEVICES[guide.device].label}`, `안내 화면: ${address}`,
  "", "준비물", ...guide.prepare.map(p => `- ${p}`),
  "", "순서", ...guide.steps.flatMap((s, i) => [`${i + 1}. ${s.do}: ${s.where}`, s.link ? `   ${s.link}` : null, ...(s.copy ?? []).flatMap(c => [`[${c.name}]`, c.text]), s.same ? `   ${s.same}` : null]),
  "", `정상: ${guide.good}`, ...guide.trouble.map(t => `문제: ${t.see} → ${t.fix}`), `다 했으면: ${guide.done}`,
].filter(l => l !== null).join("\n");
