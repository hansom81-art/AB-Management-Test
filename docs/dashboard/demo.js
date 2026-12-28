// Synthetic data for `?demo=1` and the tests. No real work appears here.
import { REPO } from "./model.js";

const OWNER = { login: REPO.split("/")[0] };
const API = `https://api.github.com/repos/${REPO}`;
const PASS = "합성 단위 테스트: 종료 코드 0, 4초, 1회차";
/** For the synthetic request: a laptop, with one command. */
export const GUIDE = {
  device: "laptop", device_why: "합성 스위치는 노트북의 명령 창에서만 켤 수 있습니다.",
  prepare: ["합성 노트북", "claude.ai 로그인"],
  steps: [
    { do: "설정 화면 열기", where: "아래 주소를 노트북의 브라우저에서 엽니다.", link: "https://claude.ai/code/routines" },
    { do: "명령 붙여 넣기", where: "검은 명령 창을 한 번 누르고 Ctrl+V를 누른 뒤 Enter를 누릅니다.", copy: [{ name: "합성 명령", text: "echo \"합성 스위치\" && echo 켜짐" }] },
  ],
  result: "합성 스위치\n켜짐", good: "마지막 줄에 ‘켜짐’이 나오면 정상입니다.",
  trouble: [{ see: "아무것도 나오지 않음", fix: "Enter를 한 번 더 누릅니다." }],
  done: "‘켜짐’을 본 뒤 아래 버튼을 누릅니다.", checked: "합성 자료",
};
const FAIL = "합성 단위 테스트: 종료 코드 1, 4초, 1회차";

export function demo(now) {
  const iso = min => new Date(now - min * 60e3).toISOString().replace(/\.\d+Z/, "Z");
  const issues = [], comments = [], pulls = [];
  const issue = (number, title, min, body = "", extra = {}) => issues.push({
    number, title: `[합성] ${title}`, body, state: "open", user: OWNER, created_at: iso(min),
    performed_via_github_app: { slug: "chatgpt-codex-connector" }, ...extra });
  const pull = (number, title, min, state, merged) => {
    issue(number, title, min, "", { state, updated_at: iso(1), pull_request: { merged_at: merged ? iso(1) : null } });
    pulls.push({ number, state, updated_at: iso(1), merged_at: merged ? iso(1) : null, mergeable: true,
      mergeable_state: "clean" });
  };
  const post = (number, body, user = OWNER, min = 0, app = null) => comments.push({
    id: 9000 + comments.length, issue_url: `${API}/issues/${number}`, user, body, created_at: iso(min),
    updated_at: iso(0), performed_via_github_app: app && { slug: app } });
  const record = (number, state, steps, beat, extra = {}) => {
    const history = steps.map(([min, event]) => ({ at: iso(min), event }));
    const data = { task_id: `AB-${number}`, issue: number, state, created_at: history[0].at,
      heartbeat_at: iso(beat), history, ...(state === "queued" ? {} : { attempt: 1,
        run_id: `session_demo${String(number).padStart(8, "0")}` }), ...extra };
    post(number, `표\n<!-- agent-run:v1 ${JSON.stringify(data).replaceAll(">", "\\u003e")} -->`,
      state === "queued" ? { login: "github-actions[bot]" } : OWNER);
  };
  const run = `https://github.com/${REPO}/actions/runs/1`;
  const actions = { evidence_kind: "GitHub Actions", evidence_url: run };

  issue(901, "방금 등록되어 세션을 기다림", 1);
  record(901, "queued", [[1, "queued"]], 1);
  issue(904, "정상 실행 중", 12, "후속: #903\n요청: 화면-점검\n구분: 시험");
  record(904, "queued", [[12, "queued"]], 12);
  record(904, "running", [[11, "accepted"], [8, "running"], [7, FAIL], [3, PASS]], 1);
  issue(903, "막혔지만 후속 이슈가 이어받음", 40);
  record(903, "blocked", [[39, "accepted"], [35, "blocked"]], 35, { reason: "합성 사유" });
  issue(905, "작동 신호만 있고 새 단계가 없음", 50);
  record(905, "accepted", [[49, "accepted"]], 1);
  issue(906, "작동 신호가 끊김", 100);
  record(906, "running", [[99, "accepted"], [98, "running"]], 95);
  issue(907, "사용자 승인이 필요함", 60);
  record(907, "blocked", [[59, "accepted"], [50, "blocked"]], 50,
    { reason: "설정 변경에 사용자 승인이 필요함",
      needs: "권한", action: "저장소 설정에서 합성 스위치를 켜세요.",
      purpose: "합성 기능 자동 실행", link: "https://claude.ai/code/routines", guide: GUIDE });
  issue(908, "검증을 통과하고 병합을 기다림", 70);
  pull(909, "승인 필요: 합성 PR (#908)", 60, "open", false);
  record(908, "succeeded", [[69, "accepted"], [65, "running"], [64, PASS], [55, "succeeded"]], 55,
    { pr: 909, ...actions });
  issue(910, "승인 대기로 끝났지만 이미 병합됨", 200);
  pull(911, "합성 PR (#910)", 190, "closed", true);
  record(910, "blocked", [[199, "accepted"], [180, "blocked"]], 180,
    { pr: 911, reason: "병합 승인 대기" });
  issue(912, "완료되고 병합됨", 300);
  pull(913, "합성 PR (#912)", 290, "closed", true);
  record(912, "succeeded", [[299, "accepted"], [295, "running"], [294, PASS], [280, "succeeded"]],
    280, { pr: 913, ...actions });
  issue(914, "조사만 하고 결과 댓글로 끝남", 310);
  record(914, "succeeded", [[309, "accepted"], [305, "succeeded"]], 305, {
    evidence_kind: "결과 댓글 (자동 테스트 없음)",
    evidence_url: `https://github.com/${REPO}/issues/914#issuecomment-1` });
  issue(915, "같은 지시가 두 번 등록됨", 320);
  record(915, "failed", [[319, "accepted"], [318, "failed"]], 318, { reason: "중복: #914" });
  issue(916, "한 번 실패한 뒤 다시 시도해 실패함", 330);
  record(916, "failed", [[329, "accepted"], [320, "failed"]], 320, { reason: "합성 오류 1" });
  record(916, "failed", [[315, "accepted"], [312, FAIL], [311, "failed"]], 311,
    { attempt: 2, reason: "합성 오류 2" });
  issue(917, "<img src=x onerror=alert(1)> 태그가 글자로만 보임", 340);
  record(917, "blocked", [[339, "accepted"], [338, "<script>alert(1)</script>"], [337, "blocked"]],
    337, { reason: "<b>굵게</b>", run_id: "javascript:alert(1)", evidence_url: "javascript:alert(1)" });
  issue(918, "표시하면 안 되는 제목", 350, "구분: 병원");
  record(918, "blocked", [[349, "accepted"], [348, "비공개 단계"], [347, "blocked"]], 347,
    { reason: "비공개 사유" });
  // Questions to GPT. #919 repeats the case of #87: a fact, so not a job for the user.
  const ask = (number, state, asked, due, extra = {}) => post(number, `표\n<!-- gpt-ask:v1 ${
    JSON.stringify({ id: `Q-${number}-1`, issue: number, state, question: "합성 키가 무료 등급입니까?",
      created_at: iso(asked), due_at: iso(due), ...extra })} -->`);
  const stop = (number, title) => {
    issue(number, title, 90);
    record(number, "blocked", [[89, "accepted"], [80, "blocked"]], 80, { waits: `Q-${number}-1`,
      reason: "무료 등급 확인 필요" });
  };
  stop(919, "무료 등급인지 GPT에게 물음");
  ask(919, "open", 81, -60);
  stop(920, "GPT가 답해 새 세션을 기다림");
  ask(920, "answered", 81, -60, { answered_at: iso(2), taken: "새 세션 대기" });
  stop(921, "GPT가 기한 안에 답하지 않음");
  ask(921, "expired", 81, 5);
  // Requests in both directions at the same time, each with its own state.
  issue(923, "지시와 질문이 동시에 오가는 작업", 30);
  record(923, "running", [[29, "accepted"], [28, "running"], [6, PASS]], 1);
  const order = (min, words) => {
    post(923, `[GPT → Claude] ${words}`, OWNER, min, "chatgpt-codex-connector");
    return comments.at(-1).id;
  };
  const first = order(20, "합성 화면의 글자 크기를 확인해 주세요.");
  post(923, `확인: C-${first}\n합성 확인`, OWNER, 18, "claude");
  ask(923, "acked", 15, -165, { question: "합성 색상은 둘 중 무엇입니까?" });
  post(923, "확인: Q-923-1", OWNER, 9, "chatgpt-codex-connector");
  order(2, "합성 버튼의 위치도 확인해 주세요.");
  issue(924, "PR을 제출하고 검증하는 중", 25);
  pull(925, "합성 PR (#924)", 5, "open", false);
  record(924, "running", [[24, "accepted"], [20, "running"], [6, PASS]], 1);
  // Ignored: another account's forgery. Counted: a trusted but unreadable record.
  post(907, `<!-- agent-run:v1 ${JSON.stringify({ state: "succeeded", attempt: 9, history: [],
    created_at: iso(1), heartbeat_at: iso(1) })} -->`, { login: "someone-else" });
  post(914, "<!-- agent-run:v1 {잘린 기록 -->");
  const done = (path, event, conclusion, min) => ({ path, event, conclusion, updated_at: iso(min), html_url: run });
  const runs = [done(".github/workflows/agent-run-verify.yml", "pull_request", "success", 6),
    done("dynamic/pages/pages-build-deployment", "dynamic", "success", 30),
    done(".github/workflows/gemini-check.yml", "workflow_dispatch", "failure", 20)];
  return { issues, comments, pulls, runs };
}
