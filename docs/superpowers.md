# Superpowers 설치 및 작동 검증

이슈 #10 · 검증일 2026-12-25 · 대상 `superpowers@claude-plugins-official` 7.0.2 · Claude Code 2.1.358

## 환경별 상태

| 환경 | 상태 |
| --- | --- |
| 클라우드 컨테이너의 격리 설정에서 띄운 새 Claude Code 프로세스 | **설치 및 작동 확인** |
| 새 클라우드 세션 (웹, 모바일 앱, Routines) | **미설치, 미검증**. claude.ai 계정에서 사용자가 추가해야 한다 |
| 로컬 PC (Windows, macOS, Linux) | **미설치, 미검증**. 이 작업에서는 PC에 접근할 수 없다 |

계정이나 PC의 전역 설정은 바꾸지 않았다. 시험용 설치는 임시 폴더에만 했다.

## 설치 방법

### 클라우드와 모바일

1. <https://claude.ai/customize/plugins>에서 `superpowers`를 찾아 추가한다.
2. **새 세션**을 시작한다.

계정에 추가한 플러그인은 새 클라우드 세션에 내려받아진다([공식 문서](https://code.claude.com/docs/en/plugins/install)). PC에 설치한 플러그인은 클라우드로 넘어가지 않는다.
저장소의 `.claude/settings.json`에 마켓플레이스를 적어도 Anthropic 클라우드 세션은 추가하지 않으므로([공식 문서](https://code.claude.com/docs/en/cloud-environments#what-carries-over-from-your-setup)), 이 저장소에는 그런 설정을 넣지 않았다.

### 로컬 PC

```bash
claude plugin list    # superpowers가 이미 있으면 아래 설치는 생략
claude plugin marketplace add anthropics/claude-plugins-official
claude plugin install superpowers@claude-plugins-official
```

claude.ai 계정에 추가했다면 같은 계정으로 로그인한 PC의 터미널 세션에도 `superpowers@synced`로 동기화된다. 그 경우 PC에 따로 설치하지 않는다.

### 설치 확인

새 세션에서 `superpowers:using-superpowers 스킬을 불러오고 버전을 알려줘`라고 입력한다.

## 버전과 출처

- 원본 저장소의 최신 태그는 v7.1.0(2026-12-11)이다. Anthropic 공식 마켓플레이스는 v7.0.2의 커밋 `22f0b463e7a5e579904dd6211a520321035526f7`에 고정되어 있고, 설치본의 커밋도 이와 같다. 공식 마켓플레이스 쪽을 택했다.
- v7.1.0은 간단한 수정 절차를 줄이고, `main`에서 계획을 실행할 때 새 브랜치를 만들도록 바뀌었다. 마켓플레이스가 갱신되면 받을 수 있다.
- 공식 마켓플레이스는 자동 업데이트가 기본으로 켜져 있어 검토한 버전에서 바뀔 수 있다. `/plugin`의 **Marketplaces** 탭에서 끌 수 있다.

## 권한과 공급망 위험

| 항목 | 확인 내용 |
| --- | --- |
| 자동 실행 코드 | SessionStart 훅 1개. 플러그인 안의 스킬 파일을 읽어 세션에 넣기만 하고 네트워크를 쓰지 않는다 |
| MCP 서버, 에이전트, `bin/` | 없음 |
| 훅의 실행 권한 | Claude Code 훅은 샌드박스 밖에서 사용자 권한으로 실행된다. 업데이트로 내용이 바뀌면 그 코드도 같은 권한을 갖는다 |
| 외부 통신 | 선택 기능인 시각 도구를 열면 `primeradiant.com`에서 로고를 불러오며 Superpowers 버전이 전달된다. `SUPERPOWERS_DISABLE_TELEMETRY=1`로 끈다 |
| GitHub 전송 | `diagnosing-superpowers` 스킬에는 원본 저장소의 이슈를 검색하고, 사용자 승인 후 글을 올리는 절차가 있다. 민감한 작업에서는 쓰지 않는다 |
| 사용량 | 항상 약 850토큰에 더해, 세션 시작 때 안내문이 들어간다. 스킬을 부를 때마다 약 1천~7천 토큰이 추가된다(추정치) |

## 실제 호출 결과

합성 데이터로 만든 샘플 프로젝트에서 `CLAUDE.md`를 함께 두고 실행했다. 스킬은 이름을 지정하지 않았으며, 예외는 표에 적었다.

| 스킬 | 호출 | 시나리오 |
| --- | --- | --- |
| using-superpowers | 확인 | 훅이 모든 세션에 자동 주입. Skill 도구 호출은 명시적으로 요청해 확인 |
| systematic-debugging | 확인 | 버그 수정 |
| test-driven-development | 확인 | 버그 수정 |
| verification-before-completion | 확인 | 버그 수정 |
| brainstorming | 확인 | 기능 추가 |
| writing-plans | 확인 | 기능 추가 |
| subagent-driven-development | 확인 | 기능 추가. "서브에이전트 방식으로 실행"하라고 요청함 |

### 버그 수정: 실패 → 수정 → 성공

999원에 10% 할인을 적용하면 900원이어야 하는데 899원이 나오는 버그를 심었다.

```text
Skill superpowers:systematic-debugging      원인: 할인액이 아니라 최종 금액을 버림
Skill superpowers:test-driven-development
$ python3 -m unittest
FAIL: test_discount_amount_is_rounded_down
AssertionError: 899 != 900
Ran 2 tests    FAILED (failures=1)
(cart.py 수정)
Skill superpowers:verification-before-completion
$ python3 -m unittest -v
Ran 2 tests    OK
```

### 기능 추가: 쿠폰 모듈과 CLI

```text
Skill superpowers:brainstorming
Skill superpowers:writing-plans
Skill superpowers:subagent-driven-development
Agent Implement Task 1: 쿠폰 모듈      ModuleNotFoundError 실패 → 통과
Agent Review Task 1 (spec + quality)
Agent Implement Task 2: CLI와 README   cli.py 없음으로 실패 → 통과
Agent Review Task 2 (spec + quality)
Agent Final whole-branch review
Ran 7 tests    OK
```

- 사용자에게 질문하지 않고 설계부터 커밋까지 끝났다. 끝난 뒤 테스트와 CLI를 따로 다시 실행해 결과를 확인했다.
- Claude Code가 표시한 환산 비용은 이 세션이 약 1.32달러, 버그 수정이 0.26달러, 오타 수정이 0.10달러였다.

### 간단한 작업

README 오타 수정은 스킬 호출 없이 바로 끝났다. `CLAUDE.md`가 없을 때도 같았으므로(각 1회), 이 결과만으로 `CLAUDE.md`의 효과가 입증된 것은 아니다.

## 충돌 검사

| 대상 | 결과 |
| --- | --- |
| Graphify 0.9.133 (PR #7) | 충돌 없음. 두 SessionStart 훅이 모두 성공했고, 같은 세션에서 스킬 호출과 `graphify . --code-only`가 작동했다 |
| OmniRoute 3.8.56 (PR #9) | 기본 위치(`~/.claude`)에 설치하면 충돌 없음. 직접 연결과 `omniroute run claude` 모두에서 플러그인 로드, 훅 성공, 게이트웨이의 401 수신을 확인했다. 가짜 토큰을 썼으므로 실제 모델 응답은 **미검증** |
| 기존 플러그인 | 설치된 Superpowers 없음. 기본 제공 플러그인과 함께 로드됨 |
| 클라우드의 기존 Stop 훅 | 격리 설정에는 포함되지 않아 함께 실행하는 시험은 **미검증** |

OmniRoute의 `omniroute run claude`는 `CLAUDE_CONFIG_DIR`을 Claude에 넘기지 않는다. 설정 폴더를 따로 쓰면 그 안의 플러그인이 빠진다. 이때는 `--inherit-env`가 있지만 다른 환경 변수까지 모두 넘기며, 시험하지 않았다.

## 장애와 복구

| 증상 | 조치 |
| --- | --- |
| 스킬이 보이지 않음 | 새 세션을 시작한다. `claude plugin list`에서 `enabled`인지 확인한다 |
| `Plugin not found` | `claude plugin marketplace add anthropics/claude-plugins-official` 후 다시 설치한다 |
| 간단한 일에도 절차가 길어짐 | "스킬 없이 바로 처리해줘"라고 요청한다. 사용자 지시가 스킬보다 우선한다 |

PC에서 설치 전에 `~/.claude/settings.json`을 복사해 둔다. 되돌리는 방법:

```bash
claude plugin disable superpowers@claude-plugins-official      # 잠시 끄기
claude plugin uninstall superpowers@claude-plugins-official    # 제거
```

클라우드에서는 <https://claude.ai/customize/plugins>에서 끄거나 제거하고 새 세션을 시작한다.

격리 환경에서 설치, 재설치(중복 없음), 끄기, 제거를 확인했다. 제거 후 기존 설정값은 그대로였고, 내용이 빈 `enabledPlugins`와 `extraKnownMarketplaces` 항목만 남았다.
