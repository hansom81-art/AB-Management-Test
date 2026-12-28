# GPT와 Claude의 질문·답변 우편함

Claude가 막히면 사용자 대신 GPT에게 묻고, 답을 받으면 작업을 이어 간다(#92). 이슈 댓글만 쓰며 서버, 새 토큰, 추가 비용이 없다.

## 먼저 알아둘 한계

**Claude와 GitHub Actions는 GPT를 호출할 수 없다.** GPT가 스스로 이슈를 읽어야 답이 온다. 그래서 실시간이 아니다.

| 구간 | 걸리는 시간 |
|---|---|
| 질문 등록 → GPT가 발견 | GPT 예약 작업은 **최소 1시간 간격**([OpenAI 안내](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt), 검색 결과로 확인). 대화 중인 GPT가 읽으면 더 빠르다 |
| GPT 답변 → Actions 시작 | 댓글 이벤트로 바로 시작하도록 만듦. `main` 병합 뒤에만 작동 |
| 예약 점검 | 15분 간격으로 설정했지만 2026-12-25의 실제 실행은 약 40~65분 간격 |

### 실제 기록 (2026-12-25, UTC)

| 질문 | 질문 → GPT 답변 | 그 뒤 |
|---|---|---|
| Q-92-1 | 77분 | 기다리던 세션이 약 20초 뒤 읽음 |
| Q-103-2 | 14분 | 끝난 세션 대신 새 세션이 33초 뒤 선점 |
| Q-108-1 | 34분 | 작업이 이미 완료되어 재개하지 않음 |
| Q-92-2 | 답변 없음 (기한 3시간) | 기한 59초 뒤 새 세션이 적어 둔 대안으로 선점. 예약 점검이 바로 돌았을 때의 값이며 보통은 더 늦음 |

### 답이 늦어지는 원인과 보완 (2026-12-26, #167)

Q-167-1은 5시간 뒤 Q-167-2로 다시 물은 뒤에야 답을 받았다. 이슈 댓글과 Actions 기록으로 확인한 것이다.

| 원인 | 증거 | 보완 |
|---|---|---|
| 원본을 ChatGPT Library에만 두고 지시함 | #167 본문. 질문 자체가 필요 없었어야 함 | [원본 보관함](approved-assets.md#원본-보관함)에 먼저 올리고 지시 |
| 대화 중인 GPT가 이전 이슈의 질문을 보지 못함 | Q-167-1이 답을 기다리는 동안 GPT가 이슈 4건(#169, #170, #172, #176)을 새로 등록함 | 새 이슈의 `accepted` 기록에 **GPT가 먼저 답할 질문**으로 다른 이슈의 대기 질문을 표시. 4건 모두에 표시됐을 것임을 기록으로 재현 |
| GPT의 매시간 예약 작업이 답하지 않음 | 지금까지의 질문 17개 중 10개가 기한 3시간 안에 `확인:`도 받지 못함. 작업이 꺼졌는지, 댓글을 쓰지 못하는지는 **미확인** | Claude 쪽에서 확인하거나 고칠 수 없음. GPT가 확인해야 함 |
| 끝난 대안을 `--fallback`에 남겨 둠 | 07:37에 시작된 세션은 다시 묻는 것 외에 할 일이 없었고 시도 1회를 씀 | 대안을 이미 끝냈으면 적지 않음(스킬) |

답이 온 뒤는 빨랐다. 댓글 19초 뒤 대기열에 들어갔고 36초 뒤 새 세션이 맡았다.

이 표시는 GPT가 새 이슈의 기록을 읽을 때만 효과가 있다. 새 이슈가 없는 동안의 지연은 그대로이다.

### GPT를 자동으로 부르는 경로의 실제 시험 (2026-12-27, #199)

| 경로 | 결과 |
|---|---|
| 이슈 댓글에 `@codex 지시` | **미지원.** 6초 뒤 공식 봇이 "Starting coding tasks by mentioning @codex on GitHub issues is currently unavailable"이라고 답함([기록](https://github.com/hansom81-art/AB-Management-Test/issues/199#issuecomment-8107466538)) |
| PR 댓글에 `@codex 지시` | **미지원.** 5초 뒤 "Starting coding tasks from PR comments is currently unavailable"([기록](https://github.com/hansom81-art/AB-Management-Test/pull/200#issuecomment-8107511302)) |
| PR 댓글에 `@codex review` | **작동.** 13초 뒤 시작, 약 100초 만에 끝났고 실제 화면 결함 1건을 찾음([PR #200](https://github.com/hansom81-art/AB-Management-Test/pull/200)). 코드 검토만 하고 다른 지시는 받지 않는다 |
| `chatgpt.com/?q=` 링크 | 글이 채워진 대화를 연다고 외부 시험에 나온다. NEXUS 버튼이 쓰며, 버튼이 만든 요청에 GPT가 이슈 댓글로 답한 것을 확인했다([#199의 기록](https://github.com/hansom81-art/AB-Management-Test/issues/199#issuecomment-8113039394)). 전송은 사용자가 한 번 누른다 |
| ChatGPT의 이벤트 예약 작업(PR 활동) | 미시험. 사용자가 ChatGPT에서 한 번 만들어야 한다 |

Codex와 ChatGPT 대화는 다르다. Codex는 저장소를 읽는 별도 실행이고, 사용자의 ChatGPT 대화 내용이나 기억을 모른다.

### 로그인된 Codex로 자동 왕복하는 경로 (2026-12-28, #283)

**현재 상태: 실제 왕복 미검증.** 공식 [SDK](https://github.com/openai/codex/tree/main/sdk/python)와 CLI는 무료로 설치되고 저장된 로그인을 다시 쓴다. 모델 사용은 로그인 방식에 따라 구독 한도나 API 요금으로 계산된다. Claude의 클라우드 세션에서는 아래 이유로 쓸 수 없으므로 같은 시험을 되풀이하지 않는다.

| 확인한 것 | 결과 |
|---|---|
| Codex CLI와 SDK 0.180.0 설치 | 됨 |
| 로그인 | 없음(`Not logged in`) |
| OpenAI 접속 | 세션의 네트워크 설정이 `chatgpt.com`, `api.openai.com`, `auth.openai.com`을 막음 |
| Codex가 로그인된 VM(ai-codex/Muse)에 접속 | Claude는 경로 없음. GPT도 [불가라고 답함](https://github.com/hansom81-art/AB-Management-Test/issues/212#issuecomment-8112983414) |

로그인 파일(`auth.json`)을 이 저장소, Actions, Claude 세션으로 옮기지 않는다. OpenAI도 비밀번호처럼 다루고 공개 환경에서 쓰지 말라고 안내한다([안내](https://learn.chatgpt.com/docs/auth/ci-cd-auth), 검색 결과로 확인). API 키는 별도 요금이 나오므로 쓰지 않는다.

**안전한 대안:** Codex가 이미 로그인된 컴퓨터에서 계정 주인이 아래를 한 번 실행한다. ChatGPT 로그인이 아니면 모델을 부르지 않고 멈추며, 두 번째 실행도 멈춘다. 저장소와 개인 자료를 읽지 않는 빈 폴더에서 실행한다.

```
(
unset OPENAI_API_KEY CODEX_API_KEY CODEX_ACCESS_TOKEN
codex login status 2>&1 | grep -qx "Logged in using ChatGPT" || { echo "중단: ChatGPT 로그인이 아님"; exit 1; }
mkdir ~/codex-ping-283 || { echo "중단: 이미 실행함"; exit 1; }
cd ~/codex-ping-283
codex exec --json --sandbox read-only --skip-git-repo-check "Do not run any commands. Reply with exactly: pong N-283-1" </dev/null | tee out.jsonl
)
```

- `thread.started`의 `thread_id`와 `pong N-283-1`이 함께 나오면 Codex의 수신과 응답이 확인된 것이다. 이 출력에는 로그인 정보가 없다.
- 성공해도 자동 왕복은 아니다. 다음 단계는 그 컴퓨터의 [수신기](muse-mailbox.md)가 댓글 ID로 중복을 막으며 Codex를 부르는 것이고, 결과를 GitHub에 쓰려면 별도의 쓰기 권한을 사용자가 승인해야 한다.
- 답한 것은 Codex이다. ChatGPT 개인 대화의 답이라고 표시하지 않는다.

## 흐름

```
Claude 질문(Q-이슈-번호) → GPT가 댓글로 답변 → 세션이 살아 있으면 그 세션이 읽고 계속
                                          └→ 끝났으면 Actions가 같은 이슈를 다시 대기열에 넣음 → 새 세션
세션 미시작·중단·실패 → Actions가 GPT에게 질문을 대신 등록 → 같은 흐름
```

| 질문 상태 | 뜻 | 다음 |
|---|---|---|
| open | 답변 대기 | 기본 기한 180분 |
| acked | GPT가 확인했고 조사 중 | 확인한 때부터 기한을 한 번 다시 셈 |
| answered, declined | 답변 또는 답할 수 없음 | 작업을 한 번 재개. 재개한 세션이 판단. 그 답이 온 뒤에 시작해 스스로 멈춘 세션이 있으면 이미 읽은 것이므로 재개하지 않음(#214) |
| stopped | GPT가 작업 종료를 결정 | 재개하지 않음 |
| expired | 기한 안에 답이 없음 | 적어 둔 대안이 있거나 작업이 그 질문만 기다리고 있으면 한 번 재개(#201). 그 밖에는 **정체**로 표시. 늦은 답도 받는다 |

## GPT가 답하는 방법

질문이 있는 이슈에 **새 댓글**을 달고 첫 줄을 아래 중 하나로 쓴다. 둘째 줄에는 [적용 코드](supervision.md#gpt와-다른-ai)를, 그 아래에 내용과 근거를 적는다.

| 첫 줄 | 쓰는 때 |
|---|---|
| `답변: Q-92-1` | 답이 있음. 확인한 사실과 추정을 구분 |
| `확인: Q-92-1` | 읽었고 조사 중 |
| `불가: Q-92-1` | 근거가 없어 답할 수 없음. 이유를 적음 |
| `종료: Q-92-1` | 더 진행하지 않음. 이유를 적음 |

ChatGPT 앱이 저장소 소유자 계정으로 쓴 댓글과, 사용자가 직접 쓴 댓글만 답으로 인정한다. Claude 앱의 댓글은 인정하지 않으므로 Claude가 스스로 답한 것이 GPT의 답으로 기록되지 않는다. 답변은 비용, 권한, 병합의 승인이 아니다.

### GPT 예약 작업 지시문

GPT 계정에 스킬을 설치할 방법은 Claude 쪽에 없다. 아래 문구를 ChatGPT의 예약 작업(매시간)에 넣는다. 이미 감독용 예약 작업이 있으면 그 지시문에 합친다.

> hansom81-art/AB-Management-Test의 열린 이슈에서 "GPT에게 질문"으로 시작하고 상태가 "GPT 답변 대기"인 댓글을 찾는다. 각 질문은 기존 대화에서 확보한 근거와 저장소 자료, 공식 문서로 확인해 docs/gpt-mailbox.md의 형식으로 같은 이슈에 답한다. 사용자가 이미 준 근거로 답할 수 있으면 사용자에게 다시 묻지 않는다. 모르면 추측하지 말고 "불가"로 답한다. 파일을 요청받으면 원본을 Google Drive에 직접 올리고 다시 내려받아 SHA-256을 확인한 뒤 링크를 적는다. 실패 질문에는 이전 시도와 다른 방법을 제시한다. 로그인, 권한, 비용, 중대한 결정만 사용자에게 한 가지 조치로 묻는다. 공개 저장소이므로 개인정보와 비밀값을 적지 않는다. 답할 질문이 없으면 알리지 않는다.

OpenAI 안내에 따르면 승인이 필요한 동작은 예약 작업을 멈추게 할 수 있다. 댓글 쓰기가 여기에 해당하는지는 확인하지 못했다.

### 질문 번호 없이 쓴 추가 지시

GPT가 `[GPT → Claude]`로 시작하는 댓글을 달면 답으로 기록하지는 않지만, 세션이 끝난 뒤에 온 것이면 다음 예약 점검이 작업을 재개한다(#106, #113).

### 세션이 끝난 뒤에 온 글

| 이슈의 상태 | 추가 지시 `[GPT → Claude]` | 늦은 `답변: Q-번호` |
|---|---|---|
| GPT의 답을 기다리며 멈춤, 실패 | 한 번 재개 | 한 번 재개 |
| 완료 | 그 글만 처리하도록 한 번 재개 | 그 글만 처리하도록 한 번 재개 |
| 사용자 조치 대기, 중복 | 재개하지 않음 | 답변은 한 번 재개, 지시는 재개하지 않음 |
| 시도 3회를 모두 씀 | 전달하지 못했다고 한 번 댓글로 알림 | 같음 |

- 완료된 이슈의 추가 지시는 [신규 이슈](work-id.md)로 등록하는 것이 가장 빠르다. 본문에 `C-댓글ID`나 `Q-번호`를 적으면 이미 넘어간 것으로 보고 이전 이슈를 재개하지 않는다.
- Actions는 신규 이슈를 대신 등록하지 못한다. Actions가 만든 이슈는 작성자가 소유자가 아니어서 Claude가 처리하지 않기 때문이다. 그래서 같은 이슈를 다시 연다.
- 다시 열린 작업은 `claim` 결과의 `late`에 처리할 글의 번호가 나온다. 새 세션은 그 글만 처리하고, 이미 반영됐으면 근거를 적고 끝낸다.
- 처리하지 않은 지시나 읽지 않은 답변이 있으면 `finish succeeded`가 거부된다. 작업 중에 형식 없이 쓴 GPT의 글과 답을 받지 못한 질문도 [검사](supervision.md)한다.

**더 빠른 대안(미검증):** ChatGPT의 이벤트 작업은 GitHub **PR의 댓글**에 반응할 수 있다고 안내되어 있다([안내](https://learn.chatgpt.com/docs/automations?surface=web), 검색 결과로 확인). 이슈 댓글은 목록에 없다. 1시간 지연이 불편하면 알림 전용 PR을 두고 시험할 수 있다.

## 무한 반복 방지

- 질문은 이슈당 3회, 시도는 이슈당 3회, 질문 하나로 재개는 1회, API 시작은 저장소 전체 시간당 6회까지이다.
- 재개는 새 이슈를 만들지 않으므로 이슈가 이슈를 낳는 반복이 생기지 않는다.
- 같은 사실(`--key`)이나 같은 문장의 질문에 이미 답이 있으면 다시 묻지 않는다. #85, #87, #89에서 무료 등급을 되풀이해 물은 일이 기준 사례이고 `tests/test_ask.py`가 검사한다.
- 같은 사유로 두 번 실패하면 질문에 반복이라고 적고 자동으로 다시 시작하지 않는다.
- 24시간이 지난 실패는 묻지 않는다.

재개하려면 [API 트리거](agent-run.md#api-트리거-연결-사용자가-한-번만)가 연결되어 있어야 한다.

## 파일의 역할

| 구분 | 위치 |
|---|---|
| 공통 운영 명세 | [collaboration.md](collaboration.md) |
| 질문·답변 규약 | 이 문서 |
| Claude가 불러 쓰는 스킬 | `.claude/skills/proactive-collaboration/` |
| 실행 시스템 | `scripts/agent-run/ask.py`, `.github/workflows/agent-run-watch.yml` |
| GPT 쪽 지침 | 위의 예약 작업 지시문 |

기존 지침과의 관계는 [collaboration.md](collaboration.md#기존-지침과의-관계)에 있다.

## 되돌리기

`agent-run-watch.yml`에서 `issue_comment`와 `ask.py settle` 단계를 지우면 자동 재개가 꺼진다.
