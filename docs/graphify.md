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

### 클라우드 새 세션 자동 적용

`.claude/settings.json`의 SessionStart 훅이 세션 시작·재개 때 `.claude/hooks/session-start.sh`를
실행해 고정 버전 CLI를 설치합니다. 로컬 PC에서는(`CLAUDE_CODE_REMOTE`가 `true`가 아니면) 아무것도 하지 않습니다.

- 이 파일들이 있는 브랜치에서 시작한 세션에만 적용됩니다.
- 여러 저장소를 함께 연 세션과 프로젝트의 클라우드 스레드에서는 저장소 훅이 실행되지 않습니다
  ([공식 문서](https://code.claude.com/docs/en/cloud-environments)). 이때는 위 설치 명령을 직접 실행합니다.
- PyPI 접속이 필요합니다.
- `/graphify` 스킬은 `uv tool run --from graphifyy`를 버전 지정 없이 호출할 수 있어,
  새 버전이 나오면 고정 버전과 다른 버전을 쓸 수 있습니다.

## Graphify 계정은 필요 없음

이 저장소는 로컬에서 실행되는 오픈소스 CLI와 스킬만 사용합니다. 설치·코드 분석·`/graphify` 실행에
Graphify 가입이나 GitHub 앱 설치가 필요하지 않습니다.

`app.graphify.com`은 같은 회사의 별도 호스팅 서비스(Graphify Cloud)입니다. CLI 출력이나 스킬이 가입 링크를
안내할 수 있지만 홍보 안내이므로 무시해도 됩니다. CLI의 분석 후 안내는 `GRAPHIFY_NO_CTA=1`로 끌 수 있습니다.
저장소를 연결하면 코드가 외부 서버에서 처리되므로, 여러 저장소 통합 검색이나 자동 PR 리뷰가 필요할 때만 별도로 검토합니다.

## 사용

```bash
graphify extract . --code-only   # 코드만 로컬 분석 (API 키 불필요)
graphify update .                # 갱신 및 보고서·HTML 생성
graphify query "질문"
```

Claude Code에서는 `/graphify .`로 실행합니다. README 같은 문서의 의미 분석은
`/graphify` 스킬에서 현재 세션의 모델이 수행하며, CLI 단독 실행에는 API 키가 필요합니다.
생성물 `graphify-out/`은 커밋하지 않습니다.

## 스킬 갱신

`scripts/install-graphify.sh`의 `VERSION`과 `EXCLUDE_NEWER`를 바꿔 설치한 뒤
`graphify install --project`를 실행합니다. 이 명령은 `CLAUDE.md`, `.claude/CLAUDE.md`,
`.claude/settings.json`의 도구 호출 훅도 추가합니다. CLI가 없는 세션에서 훅 오류가 날 수 있어
이 저장소에는 `.claude/skills/graphify/`만 반영하고, `settings.json`에는 SessionStart 훅만 둡니다.
