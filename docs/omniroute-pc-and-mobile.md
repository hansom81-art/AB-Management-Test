# OmniRoute 후속 검증: PC 적용과 모바일 대안

이슈 #11 · 확인일 2026-12-25 · 대상 `omniroute@3.8.56`, Claude Code 2.1.358 · 앞선 결과: [omniroute-compatibility.md](omniroute-compatibility.md) (PR #9)

## 결론

1. **모바일 앱과 클라우드 Routines에는 OmniRoute를 적용하지 않는다.** 공식 문서가 클라우드 세션을 게이트웨이 구성에서 제외한다.
2. **Windows PC의 Claude Code CLI에는 연결할 수 있다.** 다만 Anthropic이 지원하는 것은 게이트웨이 연결 방식과 Claude 모델까지다. OmniRoute 제품 자체와 비-Claude 모델 연결은 지원하지 않는다.
3. **지금은 PC에도 도입하지 않는 편을 권한다.** Claude 모델만 쓴다면 구독 한도 대신 토큰당 요금을 추가로 내게 되어, 1인 사용에서는 얻는 것이 적다.
4. **현재의 GPT → GitHub → Claude 구조를 유지하고, Routine의 모델과 노력 수준을 낮추는 것을 추천한다.**

> 사용자가 할 일은 하나다. [claude.ai/code/routines](https://claude.ai/code/routines)에서 이 Routine을 편집해 모델을 **Sonnet**으로 바꾼다.

## 1. 지원 범위

| 사용 환경 | 게이트웨이 연결 | 공식 근거(원문 인용) |
| --- | --- | --- |
| Windows PC, Claude Code CLI | **가능** | "Any gateway that exposes a supported API format works." ([게이트웨이](https://code.claude.com/docs/en/llm-gateway)). PowerShell 설정법도 제공된다 ([연결](https://code.claude.com/docs/en/llm-gateway-connect#set-as-shell-environment-variables)) |
| 클라우드 세션 | **제외** | "Cloud sessions and Claude Tag aren't part of a gateway deployment." ([연결](https://code.claude.com/docs/en/llm-gateway-connect#cloud-sessions-claude-tag-and-remote-control)) |
| 클라우드 Routines(현재 이름은 scheduled tasks) | **제외** | "Scheduled tasks run autonomously as full Claude Code cloud sessions." ([Routines](https://code.claude.com/docs/en/routines)) 따라서 위 제외가 그대로 적용된다 |
| 모바일 앱에서 클라우드 세션 | **제외** | "Cloud sessions and Remote Control require a claude.ai account, so they aren't reachable with an Anthropic Console API key" ([모바일](https://code.claude.com/docs/en/mobile)) |
| 모바일 앱에서 PC 조작(Remote Control) | **함께 쓸 수 없음** | "Remote Control is also disabled while `ANTHROPIC_BASE_URL` points at a non-Anthropic host" ([연결](https://code.claude.com/docs/en/llm-gateway-connect#cloud-sessions-claude-tag-and-remote-control)) |

PC에서도 다음 한계가 있다.

- "Anthropic doesn't endorse, maintain, or audit third-party gateway products, and doesn't support routing Claude Code to non-Claude models through any gateway." ([게이트웨이](https://code.claude.com/docs/en/llm-gateway))
- 구독 로그인을 OmniRoute에 등록하지 않는다. "developers may not collect, store, or intermediate Claude.ai credentials or session tokens" ([법률](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))

## 2. PC 최소 설계 (선택 사항, Windows에서는 미검증)

필요할 때만 쓰는 시험용 설계다. 전역 설치를 하지 않고 폴더 하나에만 설치하며, 기존 Claude 설정 파일을 바꾸지 않는다.

준비물: [Claude Code](https://code.claude.com/docs/en/setup)(Windows 10 1809 이상), Node.js `>=22.22.2 <23` 또는 `>=24 <27`, 여유 공간 약 3GB.

### 설치와 실행 (PowerShell 창 1)

```powershell
$T = "$env:LOCALAPPDATA\omniroute-trial"
npm.cmd install -g --prefix "$T" --ignore-scripts --include=optional omniroute@3.8.56

$env:DATA_DIR = "$T\data"
$env:OMNIROUTE_SERVER_HOST = "127.0.0.1"
$env:REQUIRE_API_KEY = "true"
& "$T\omniroute.cmd" serve --no-open
```

- 설치 옵션은 OmniRoute [공식 README](https://github.com/cheaper-inference/OmniRoute/blob/v3.8.56/README.md)의 Windows 설치 방법을 따랐다.
- `127.0.0.1`과 `REQUIRE_API_KEY`는 반드시 함께 설정한다. 기본값은 모든 네트워크에 열려 있고 키도 요구하지 않는다.
- 이 창을 닫으면 서버가 꺼진다. 자동 시작은 등록하지 않는다.

### 공급자 인증

1. 브라우저에서 <http://127.0.0.1:20128>을 열고 관리자 비밀번호를 만든다.
2. 공급자 **Anthropic(API key)** 에 [Claude Console](https://platform.claude.com)에서 발급한 API 키를 등록한다. `claude`(OAuth)와 `claude-web`(쿠키) 공급자는 쓰지 않는다.
3. OmniRoute용 API 키를 하나 만든다. Claude Code에는 이 키만 넘긴다.

### Claude Code 연결 (PowerShell 창 2)

```powershell
$T = "$env:LOCALAPPDATA\omniroute-trial"
$env:DATA_DIR = "$T\data"
$env:OMNIROUTE_API_KEY = Read-Host "OmniRoute API 키"
& "$T\omniroute.cmd" run claude --api-key-env OMNIROUTE_API_KEY --model anthropic/claude-sonnet-5-6 --dry-run
```

출력된 주소가 `127.0.0.1:20128` 또는 `localhost:20128`인지 확인하고, `--dry-run`을 빼면 실제로 실행된다. **이때부터 요금이 발생한다.** 연결 정보는 이 실행에만 적용되므로 평소의 `claude` 명령은 그대로 구독을 쓴다.

### 비용 조건

- OmniRoute는 무료지만 연결한 API 키에는 토큰당 요금이 붙는다. "That traffic is billed per token to whoever owns the credential the gateway forwards", 그리고 "the subscription's usage limits don't apply" ([문서](https://code.claude.com/docs/en/llm-gateway#subscriptions-and-gateways)). 즉 구독료와 별도로 낸다.
- 100만 토큰당 API 요금(입력 / 출력): Opus 5.6 $4 / $20, Sonnet 5.6 $2 / $10, Haiku 5.5 $0.10 / $0.50(프롬프트 10만 토큰 이하) ([요금표](https://platform.claude.com/docs/en/about-claude/pricing))
- 키를 쓰기 전에 Console에서 [지출 한도](https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit)를 먼저 정한다.

### 복구

창 1에서 `Ctrl+C`로 서버를 끈 뒤 두 창을 닫고, 새 창에서 폴더를 지운다. 등록한 공급자 키와 기록도 함께 지워진다.

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\omniroute-trial"
```

- Console에서 발급한 API 키는 따로 폐기한다.
- 업데이트 확인용 작은 파일이 사용자 폴더의 `.config\configstore`에 남을 수 있다. 동작에는 영향이 없다.
- 대시보드의 **CLI Code → Apply**는 `~/.claude/settings.json`을 직접 바꾸므로 쓰지 않는다. 이미 눌렀다면 폴더를 지우기 전에 `DATA_DIR`을 위와 같이 설정하고 `& "$T\omniroute.cmd" config disconnect claude`로 되돌린다 ([제거 안내](https://github.com/cheaper-inference/OmniRoute/blob/v3.8.56/docs/guides/UNINSTALL.md)).

## 3. 현재 구조의 효율화 대안

모두 공식 지원 기능이며 우회가 없다. Routine 실행은 대화형 사용과 같은 구독 한도를 쓴다 ([사용량](https://code.claude.com/docs/en/routines#usage-and-limits)).

| 대안 | 효과 | 제약과 비용 | 판단 |
| --- | --- | --- | --- |
| **A. Routine의 모델과 노력 수준 변경** | 공식 문서는 가볍고 범위가 분명한 작업에 Opus보다 저렴한 Sonnet을 권한다 ([비용](https://code.claude.com/docs/en/costs#choose-the-right-model)). API 요금 기준으로 절반이다 | 어려운 작업은 품질이 떨어질 수 있다. 추가 비용 없음 | **추천** |
| **B. 이슈를 작고 구체적으로 작성** | 모호한 지시는 넓은 탐색을 일으킨다 ([비용](https://code.claude.com/docs/en/costs#write-specific-prompts)). 이슈 하나가 실행 한 번이므로 관련 지시는 한 이슈로 묶는다 | GPT 지시문만 바꾸면 된다 | **추천** |
| **C. 안 쓰는 커넥터 제거** | 새 Routine에는 연결된 커넥터가 모두 포함된다 ([Routines](https://code.claude.com/docs/en/routines#connectors)). 빼면 접근 범위가 줄어든다 | 사용량 절감 폭은 확인하지 않았다 | 추천 |
| D. 난이도별 Routine 2개 | 기본은 Sonnet, 어려운 이슈만 라벨로 Opus 실행 | 문서상 필터는 PR용만 있어, 이슈 작성자와 라벨은 프롬프트에서 걸러야 한다. 걸러진 실행도 사용량을 쓴다 | A로 부족할 때 |
| E. 서브에이전트를 Haiku로 고정 | 보조 작업 비용 감소 ([설정](https://code.claude.com/docs/en/sub-agents#run-every-subagent-on-one-model)) | 서브에이전트를 쓰는 작업에만 효과가 있다 | 보류 |
| F. GitHub Actions | `--model`, `--max-turns`로 실행마다 상한 지정 ([문서](https://code.claude.com/docs/en/github-actions#manage-costs)) | 저장소에 인증 비밀값이 필요하고 Actions 사용 시간도 소모한다 | 보류 |
| G. Remote Control 또는 데스크톱 예약 작업 | PC의 파일과 도구 사용 | PC가 켜져 있어야 하고 같은 구독 한도를 쓴다 | 용도가 다름 |

추가 요금을 막으려면 [사용량 설정](https://claude.ai/settings/usage)에서 usage credits를 꺼 둔다. 꺼져 있으면 한도 도달 후의 실행은 초기화될 때까지 거부된다.

현재 Routine에 설정된 모델, 노력 수준, usage credits 상태는 이 작업에서 확인하거나 바꾸지 않았다.

## 4. 검증한 범위

실제 모델 호출, 계정 인증, 결제 없이 외부 네트워크가 차단된 Linux x64(Node 22.24.0) 임시 환경에서 확인했다.

```bash
bash scripts/omniroute/e2e-mock.sh
```

| 항목 | 상태 |
| --- | --- |
| `claude` CLI → OmniRoute → 가짜 Anthropic 서버: 응답, 스트리밍, 도구 호출 왕복 | **통과** |
| 잘못된 키 거부, 게이트웨이 키가 공급자에게 전달되지 않음 | **통과** |
| 실행과 종료 후 기존 Claude 설정 파일이 그대로임 | **통과** |
| 위 PowerShell 명령 | **부분 확인**: Linux용 PowerShell 7.5.5에서 대체 실행 파일로 문법과 흐름만 확인 |
| Windows에서 설치, 실행, 복구 | **미검증** |
| 관리자 화면에서 키 등록, 실제 Anthropic API 연결, 요금 집계 | **미검증** |
| 실제 모델의 응답 품질, 프롬프트 캐시, 장애 전환 | **미검증** |
| 모델 변경에 따른 실제 구독 사용량 감소 폭 | **미검증** |

가짜 서버는 정해진 응답만 돌려주므로, 위의 통과는 연결 경로가 동작한다는 뜻이지 실제 모델과 연동된다는 뜻이 아니다.
