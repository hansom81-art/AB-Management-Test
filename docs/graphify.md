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
클라우드 세션은 컨테이너가 매번 새로 만들어질 수 있으므로 새 세션마다 위 명령이 필요합니다.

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
`.claude/settings.json`(도구 호출 훅)도 만듭니다. CLI가 없는 세션에서 훅 오류가 날 수 있어
이 저장소에는 `.claude/skills/graphify/`만 포함했습니다.
