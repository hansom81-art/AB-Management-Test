# 업무 관제판

Claude 작업의 상태를 한 화면에서 보는 읽기 전용 웹 페이지이다. 파일은 `docs/dashboard/`에 있다(#53, #55, #56).

**현재 배포되지 않았다.** GitHub Pages를 켜야 주소가 생기며, 이는 사용자 승인이 필요하다.

## 구조

브라우저가 공개 GitHub REST API를 직접 읽는다. 서버, 토큰, 외부 서비스, 추가 비용이 없다.

| 파일 | 역할 |
|---|---|
| `model.js` | 이슈, PR, `agent-run:v1` 댓글을 화면 상태로 바꾼다 |
| `feed.js` | API 조회, 조회 간격, 오류 처리 |
| `app.js`, `style.css` | 화면 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 홈 화면 설치 |
| `demo.js` | 합성 데이터. 주소 끝에 `?demo=1`을 붙이면 표시와 함께 보인다 |

사실의 원본은 각 이슈의 실행 기록이다. 관제판은 아무것도 저장하거나 바꾸지 않는다.

## 화면 읽는 법

| 탭 | 들어가는 작업 |
|---|---|
| 진행 중 | 수신 대기, 수신함, 실행 중 |
| 확인 필요 | 승인·조치 필요, 병합 승인 필요, 실패, 세션 미시작, 중단 의심 |
| 완료 | 병합됨, 결과 댓글로 완료 |
| 전체 | 위 항목과 중복 지시, 후속 이슈로 이어진 작업, 기록 없는 이슈 |

- **기록된 단계 3/6:** 등록, 수신, 실행, 결과 제출, 검증, 병합 가운데 근거가 있는 단계의 수이다. 추정 진행률이 아니다.
- **검증**은 `agent-run verify` 성공이 기록된 경우에만 확인됨으로 표시한다.
- **작동 신호**(heartbeat)는 세션이 살아 있다는 뜻일 뿐이다. 새 단계 기록이 15분 동안 없으면 "지금 무엇을 하는지 알 수 없다"고 표시한다.
- 실행 기록이 `blocked`이어도 PR이 병합됐으면 완료 탭에 "PR 병합됨 (완료 기록은 없음)"으로 나온다.
- 막힌 작업을 후속 이슈의 세션이 이어받으면 `전체` 탭으로 옮긴다. 열린 PR이 있으면 계속 `확인 필요`에 둔다.

## 자동 갱신

- 화면이 보일 때만 60초 이상 간격으로 조회한다. 탭을 숨기면 멈춘다.
- 토큰 없는 조회는 **IP 주소당 시간당 60회**로 제한된다. 304 응답도 토큰이 없으면 횟수에 포함된다. 그래서 60초 간격을 계속 유지할 수 없고, 남은 횟수에 맞춰 간격을 자동으로 늘린다(보통 약 90초). 같은 와이파이의 다른 기기와 횟수를 나눠 쓴다.
- 한도에 걸리면 GitHub가 알려 준 시각까지 쉰다. 다른 오류는 1분부터 최대 30분까지 간격을 늘린다.
- 조회에 실패하면 이전 상태를 흐리게 두고 조회 시각과 이유를 표시한다.

## 안전

- 저장소 소유자와 GitHub Actions의 댓글만 읽는다. 링크는 이 저장소와 Claude 세션 주소만 만든다.
- 댓글 내용은 글자로만 넣고, 콘텐츠 보안 정책(CSP)으로 외부 스크립트를 막는다.
- 이슈 본문과 일반 댓글은 표시하지 않는다. `구분`이 `시험`이나 `개발`이 아니면 제목, 사유, 단계 내용을 숨긴다. **실수로 공개 저장소에 적힌 내용을 보호하지는 못한다.**
- 명령을 실행하는 버튼은 없다.
- 개인·병원 업무는 연결하지 않는다. 필요하면 비공개 저장소와 로그인이 있는 별도 구조로 설계한다.

## 켜는 방법 (사용자 승인 후 한 번)

1. 이 기능의 PR을 병합한다.
2. 저장소 [Settings → Pages](https://github.com/hansom81-art/AB-Management-Test/settings/pages)에서 **Deploy from a branch**, `main`, `/docs`를 고르고 저장한다.
3. 몇 분 뒤 `https://hansom81-art.github.io/AB-Management-Test/dashboard/`를 연다.

`docs/`의 다른 문서도 함께 웹에 게시된다. 이미 공개된 내용이다. 끄려면 같은 화면에서 Pages를 해제한다.

## 갤럭시 홈 화면에 추가

메뉴 이름은 브라우저 버전에 따라 다를 수 있다.

- **Chrome:** 화면 위 `홈 화면에 설치` 버튼, 또는 메뉴(⋮) → `홈 화면에 추가` → `설치`
- **삼성 인터넷:** 주소창의 설치 아이콘, 또는 메뉴(≡) → `현재 페이지 추가` → `홈 화면`

접은 화면(폭 344px)은 한 줄, 펼친 화면(690px)은 두 줄로 바뀌며 보던 탭과 펼친 항목을 유지한다. 인터넷이 없으면 앱은 열리지만 작업 상태 대신 연결 오류를 보여 준다. 서비스 워커는 화면 파일만 저장하고 작업 상태는 저장하지 않는다.

## 홈 화면 위젯

앱을 열지 않고 상태를 보는 Android 위젯은 이 방식으로 만들 수 없고 별도의 Android 앱이 필요하다. **지금은 만들지 않는 것을 권한다.** 앱 개발, 서명, 설치, 업데이트를 계속 관리해야 하고 배경 갱신에도 같은 조회 한도가 적용된다. 관제판을 써 본 뒤 알림이 더 필요하면, 위젯보다 GitHub 모바일 앱의 멘션 알림을 먼저 검토한다. (Android 구조에 대한 일반 지식에 따른 판단이며 시험하지 않았다)

## 운영 제안 (규칙에는 아직 넣지 않음)

- **Claude:** 의미 있는 단계가 끝날 때 기존 명령으로 기록하면 관제판에 바로 나온다. 코드를 바꿀 필요가 없다.
  `python3 scripts/agent-run/agent_run.py run --issue N --name "설계 완료" --retries 0 -- true`
- **GPT:** 새 지시를 등록한 뒤 이슈 번호, 관제판 주소, 확인한 첫 상태(`수신 대기` 또는 `수신함`)를 함께 알린다.

## 검증 범위

`tests/test_dashboard.py`가 판정, 조회 한도, 오류, 위조 기록, 설치 조건을 검사하며 `agent-run verify`에서 실행된다. 실제 휴대폰 설치와 토큰 없는 실사용 조회 한도는 배포 후에만 확인할 수 있다.

## 참고한 공식 문서

개발 환경에서 원문이 열리지 않아 검색 결과로 확인했다.

- [PWA 설치 조건 (MDN)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable), [삼성 인터넷 개발 안내](https://developer.samsung.com/browser/android/web-developer-guide.html): 삼성 문서는 서비스 워커도 조건으로 적고 있어 포함했다
- [GitHub API 한도](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), [조건부 요청](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)
- [GitHub Pages 게시 위치](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
