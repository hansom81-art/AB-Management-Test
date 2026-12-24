# GPT → Claude 자동 실행 추적

## 연결 방식

추가 비용이나 새 토큰 없이, 이미 작동 중인 Claude Routine의 GitHub 트리거를 사용한다.

```
GPT가 이슈 등록 → Routine이 새 Claude 세션 시작 → 세션이 claim 후 작업 → PR
              └→ GitHub Actions가 queued 기록, 15분마다 감시 (main 병합 후)
```

| 방법 | 판단 |
|---|---|
| Routine GitHub 트리거 | **채택.** 이슈 #14가 등록되자 `issues.opened` 이벤트로 새 세션이 시작됐다 |
| Routine API 트리거 | 보류. 응답으로 세션 URL을 받지만 새 토큰을 발급해야 한다 |
| `claude-code-action` | 보류. API 키 또는 OAuth 토큰을 저장소 Secret에 넣어야 한다 |

## 상태

이슈마다 작업 ID는 `AB-이슈번호`이다. 시도마다 댓글 한 개를 만들고, 표와 숨은 JSON을 계속 갱신한다.

| 상태 | 기록하는 쪽 | 조건 |
|---|---|---|
| queued | GitHub Actions | 소유자가 이슈를 등록함 |
| accepted | Claude | 세션이 작업을 선점함 |
| running | Claude | 명령을 실행함. 명령 실행 중 60초마다 heartbeat |
| blocked | Claude | 사용자 조작이 필요함 |
| succeeded | Claude | PR 최신 커밋의 Actions 실행이 성공해야만 기록됨 |
| failed | Claude 또는 Actions | 오류, 시간 초과, 세션 미시작 |

- **중복 방지:** 진행 중이거나 완료된 작업은 다시 선점할 수 없다. 동시에 선점하면 먼저 생성된 댓글이 이긴다.
- **재시도:** 명령은 기본 1회, 최대 2회 재시도한다. 작업은 최대 3회 시도한다.
- **시간 제한:** 명령 기본 10분, 미시작 15분, heartbeat 중단 60분, 시도 전체 3시간.
- **실패 알림:** Actions가 이슈에 소유자를 멘션한 댓글을 남긴다.

## 독립 확인 방법

댓글은 색인일 뿐 증거가 아니다. 다음을 확인한다.

1. PR의 **Checks → agent-run verify**: GitHub 서버가 테스트와 합성 작업을 다시 실행한 로그이다. 합성 작업의 정답은 `total: 54000`이다.
2. 그 실행의 커밋이 PR의 최신 커밋과 같은지 확인한다.
3. 커밋 메시지의 `Claude-Session` 주소로 세션 원본을 연다. 계정 소유자만 볼 수 있다.

## 한계

- 실패한 작업의 새 세션은 자동으로 시작되지 않는다. [Routines](https://claude.ai/code/routines)에서 실행 기록을 확인하고 이슈를 새로 등록한다. Routine에 `issues.reopened` 이벤트를 추가하면 이슈를 다시 여는 것만으로 재시작할 수 있을 것으로 보이지만 검증하지 않았다.
- `issues.opened`만 확인했다. 기존 이슈에 단 댓글로는 세션이 시작되지 않으므로 후속 지시는 새 이슈로 등록한다.
- GitHub 이벤트에는 시간당 한도가 있고 초과분은 버려진다. 감시 워크플로가 미시작으로 잡아낸다.
- GPT와 Claude가 같은 GitHub 계정으로 글을 쓰므로 댓글 작성자로는 둘을 구분할 수 없다.
- GitHub 예약 실행은 늦어질 수 있고, 공개 저장소에서는 60일간 활동이 없으면 꺼진다.

## 되돌리기

`.github/workflows/agent-run-*.yml`과 `.claude/rules/agent-run.md`를 삭제한다. Routine 설정은 바뀌지 않는다.

공식 문서: [Routines](https://code.claude.com/docs/en/routines), [GitHub Actions](https://code.claude.com/docs/en/github-actions)
