# Graphify 설치 및 사용

- 공식 저장소: https://github.com/Graphify-Labs/graphify
- 공식 문서: https://docs.graphify.com
- PyPI 패키지명은 `graphifyy`(y 두 개), 실행 명령은 `graphify`
- 고정 버전: 0.9.133 (Python 3.11.5~3.14, uv 필요)

## 설치

```bash
./scripts/install-graphify.sh
```

스킬 파일은 `.claude/skills/graphify/`에 이미 포함되어 있어 CLI만 설치하면 됩니다.

다른 조건으로 이미 설치된 Graphify가 있으면 고정 버전과 고정 시점의 의존성으로 다시 설치합니다.

### 클라우드 새 세션 자동 적용

`.claude/settings.json`의 SessionStart 훅이 세션 시작·재개 때 `.claude/hooks/session-start.sh`를
실행해 고정 버전 CLI를 설치합니다. 로컬 PC에서는(`CLAUDE_CODE_REMOTE`가 `true`가 아니면) 아무것도 하지 않습니다.

- **결과 표시:** 매번 `Graphify 준비 완료` 또는 `Graphify 준비 실패: 이유`를 사용자와 Claude에게 알립니다.
- **실패해도 계속:** 접속 실패나 시간 초과(90초)여도 세션은 정상 시작됩니다. 상세 오류는 `claude --debug` 로그에 남습니다.
- **환경 변수:** `GRAPHIFY_BACKEND=none`을 설정하고, uv 실행 폴더가 PATH에 없을 때만 맨 뒤에 추가합니다.
- 이 파일들이 있는 브랜치에서 시작한 세션에만 적용됩니다.
- 여러 저장소를 함께 연 세션과 프로젝트의 클라우드 스레드에서는 저장소 훅이 실행되지 않습니다
  ([공식 문서](https://code.claude.com/docs/en/cloud-environments)). 이때는 `/graphify`가 시작할 때 설치합니다.
- 첫 설치에는 PyPI 접속이 필요합니다. 설치 후 재실행에는 필요하지 않습니다.

## 안전 규칙

스킬 맨 위의 "Repository rules"에 적용되어 있습니다. 스킬 규칙은 Claude에게 주는 지시이며 기술적 차단은 아닙니다.

- 사용자가 요청할 때만 그래프를 만듭니다. 작은 작업에는 일반 검색을 씁니다.
- 합성 코드 또는 사용자가 지정한 비민감 경로만 분석합니다. 병원·개인 자료는 분석하지 않습니다.
- 외부 LLM, 저장소 복제, URL 수집, 외부 DB 전송, Graphify Cloud는 쓰지 않습니다.
- `GRAPHIFY_BACKEND=none` 없이 `graphify cluster-only`를 실행하면 API 키가 없어도 `claude` CLI를 호출해
  이름을 짓고 사용량을 씁니다. 터미널에서 직접 실행할 때도 이 값을 설정하세요.
- 문서·이미지까지 분석하면 Claude 하위 에이전트가 파일을 읽으므로 사용량이 늘어납니다.

## Graphify 계정은 필요 없음

이 저장소는 로컬에서 실행되는 오픈소스 CLI와 스킬만 사용합니다. 설치·코드 분석·`/graphify` 실행에
Graphify 가입이나 GitHub 앱 설치가 필요하지 않습니다.

`app.graphify.com`은 같은 회사의 별도 호스팅 서비스(Graphify Cloud)입니다. CLI 출력이 가입 링크를
안내할 수 있지만 홍보 안내이므로 무시해도 됩니다. CLI의 분석 후 안내는 `GRAPHIFY_NO_CTA=1`로 끌 수 있습니다.
저장소를 연결하면 코드가 외부 서버에서 처리되므로, 여러 저장소 통합 검색이나 자동 PR 리뷰가 필요할 때만 별도로 검토합니다.

## 사용

```bash
export GRAPHIFY_BACKEND=none
graphify extract . --code-only   # 코드만 로컬 분석 (API 키 불필요)
graphify update .                # 갱신 및 보고서·HTML 생성
graphify query "질문"
```

Claude Code에서는 `/graphify .`로 실행합니다. README 같은 문서의 의미 분석은
`/graphify` 스킬에서 현재 세션의 모델이 수행하며, CLI 단독 실행에는 API 키가 필요합니다.
생성물 `graphify-out/`은 커밋하지 않습니다.

## 스킬 갱신

스킬은 원본 0.9.133을 수정한 사본입니다. 그대로 덮어쓰면 버전 고정과 안전 규칙이 사라집니다.

1. `scripts/install-graphify.sh`의 `VERSION`과 `EXCLUDE_NEWER`를 바꿉니다.
2. 임시 폴더에서 `graphify install --project`로 새 원본을 만들고, 이 저장소의 수정 사항을 옮깁니다.
   이 명령은 `CLAUDE.md`와 도구 호출 훅도 만들므로 저장소에서 직접 실행하지 않습니다.
3. `GRAPHIFY_E2E=1 python3 -m unittest discover -s tests -p test_graphify.py`로 확인합니다.

## 되돌리기

이 기능을 추가한 병합 커밋을 `git revert -m 1`로 되돌리는 PR을 만듭니다. 자동 설치만 끄려면 `.claude/settings.json`의
`SessionStart` 항목을 삭제합니다. 이미 설치된 CLI는 `uv tool uninstall graphifyy`로 제거합니다.
