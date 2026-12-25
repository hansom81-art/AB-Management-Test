# Superpowers 저장소 사본

계정 플러그인이 전달되지 않는 세션에서도 Superpowers의 작업 방법을 쓰기 위한 사본이다. 파일은 `.claude/skills/superpowers/`, 적용 규칙은 `.claude/rules/superpowers.md`에 있다.

- 원본: https://github.com/obra/superpowers (MIT, `LICENSE` 포함)
- 고정 버전: 7.1.0, 커밋 `522986dabe61efd8bee711a6ffe30df679cf6195`
- `skills/`는 원본과 바이트 단위로 같다. `SKILL.md`만 이 저장소에서 작성했다.

## 다른 방법을 쓰지 않은 이유

2026-12-25, `issues.opened`로 시작된 세션(#52)과 공식 문서로 확인했다.

| 방법 | 결과 |
|---|---|
| 계정 플러그인 | 이 경로의 세션에서 호출하면 계속 `Unknown skill`. 원인은 알 수 없고 저장소에서 고칠 수 없다 |
| `settings.json`에 플러그인 선언 | 클라우드 세션은 저장소가 선언한 마켓플레이스를 추가하지 않는다([문서](https://code.claude.com/docs/en/plugins/loading)) |
| `.claude/skills/`에 플러그인으로 배치 | 실제로 시험했다. `workspace was not trusted`로 건너뛴다. 신뢰 설정을 스크립트로 바꾸는 것은 안전장치 우회이므로 하지 않는다 |
| 시작 훅으로 설치 | 플러그인을 불러온 뒤에 실행되고, 모든 세션에서 외부 코드를 내려받게 된다 |
| 환경의 설정 스크립트에서 `claude plugin install` | 문서에 있는 방법이지만 사용자가 환경 설정을 바꿔야 한다. 시험하지 않았다 |
| **일반 스킬로 배치** | **채택.** 신뢰 확인이 필요 없고, 같은 세션에서 호출이 성공했다 |

## 계정 플러그인과의 중복

- 플러그인 스킬은 `superpowers:이름`, 사본은 `superpowers` 하나로 이름이 다르다.
- 규칙과 `SKILL.md`가 플러그인이 있으면 사본을 쓰지 않게 한다. Claude에게 주는 지시이며 기술적 차단은 아니다.
- 사본에는 플러그인 설정과 훅이 없어 계정 플러그인을 대체하지 않는다.
- 플러그인과 달리 `using-superpowers` 전문을 시작 문맥에 넣지 않는다. 대신 짧은 규칙이 스킬 호출을 안내한다.

## 코드 검토

포함한 실행 파일은 계획 실행 보조 스크립트, `find-polluter.sh`, `render-graphs.js`이다. 네트워크를 쓰는 코드는 없고, `git`, `npm test`, `dot`을 로컬에서 실행한다. 작업 파일은 저장소의 `.superpowers/`에 만들며 스스로 git에서 제외한다.

| 제외한 것 | 이유 |
|---|---|
| `diagnosing-superpowers` | 세션 기록을 읽어 외부 저장소에 올릴 이슈를 준비한다 |
| `brainstorming`의 화면 서버 | 로컬 웹 서버를 열고 외부 이미지를 불러올 수 있다 |
| 훅, 다른 도구용 설정 | 필요하지 않다 |

## 갱신

새 버전의 코드를 검토한 뒤 원본을 받아 같은 항목을 제외하고 복사한다. 그다음 아래 값을 `tests/test_superpowers_skill.py`의 `PINNED`에 넣는다.

```
cd .claude/skills/superpowers
find LICENSE skills -type f | LC_ALL=C sort | xargs sha256sum | sha256sum
```

## 되돌리기

`.claude/skills/superpowers/`, `.claude/rules/superpowers.md`, `tests/test_superpowers_skill.py`를 삭제한다. 계정 플러그인은 영향을 받지 않는다.

## 새 세션 확인

2026-12-25, #98. GitHub 이벤트(`issues.opened`)로 시작된 세션 1개에서 계정 플러그인은 목록에 없었고, 세션이 규칙에 따라 저장소의 `superpowers` 스킬을 호출해 내용이 로드됐다. 1회 관찰이다.

## 미검증

- 계정 플러그인이 있는 세션에서 플러그인만 쓰는지
