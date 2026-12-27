# LOGOS 모바일 화면 시험판

개인 기록 아카이브(LOGOS)를 휴대폰에서 읽는 화면과 홈 화면 설치를 합성 데이터로 시험한다(#59). 수집과 저장은 #58의 `prototypes/journal/`이 맡는다.

**배포하지 않았고 실제 기록을 연결하지 않았다.** 이 저장소는 공개 상태이므로 실제 기록을 넣지 않는다.

## 실행

```
python3 prototypes/archive-ui/serve.py
```

같은 PC의 브라우저에서 `http://localhost:8059/`를 연다. 서버는 이 PC에서만 접속되며 삭제한 내용은 다시 실행하면 돌아온다. **"시험용으로 열기"는 본인 확인이 아니다.** 실제 배포에는 앞단의 로그인이 반드시 필요하다.

| 파일 | 역할 |
|---|---|
| `serve.py` | 합성 데이터 서버. 세션, 만료, 로그아웃, 삭제 |
| `web/model.js` | 데이터를 화면 내용으로 바꿈 |
| `web/session.js` | 서버 통신과 잠금 |
| `web/app.js`, `web/style.css` | 화면 |
| `web/sw.js`, `web/manifest.webmanifest`, `web/icons/` | 홈 화면 설치 |

화면 코드를 `docs/`에 두지 않은 이유는 GitHub Pages를 켜면 `docs/`가 웹에 게시되기 때문이다. 가상 기록만 보여 주는 공개 시연판은 `docs/logos/`에 따로 만들며, 이 화면 코드를 고치면 `python3 scripts/logos_demo.py`로 맞춘다([설명](logos-demo.md)). NEXUS 관제판과는 코드, 데이터, 저장 이름을 공유하지 않는다. 설치 구조와 서비스 워커의 방식만 참고했다.

## 화면

| 탭 | 내용 |
|---|---|
| 연대기 | 최근 날짜부터. 질문, 답변, 내가 쓴 글 |
| 반복 | 같은 질문을 한 날마다 이어진 글을 비교. 같은 성경 장을 언급한 날 |
| 찾기 | 낱말과 성경 본문으로 찾기 |
| 성찰 | 내가 적은 성찰. AI의 추론은 근거 문장과 함께 따로 표시 |
| 간직한 말 | 내가 고른 문구. "지칠 때"처럼 내가 붙인 이름표로 찾기 |

- 모든 문구, 성찰, 추론에서 원문으로 이동할 수 있다. 근거가 연대기에 없는 추론은 표시하지 않는다.
- 접은 화면(폭 344px)은 한 줄과 아래쪽 탭, 폭 600px부터는 옆쪽 탭이며 반복 질문을 나란히 비교한다. 접거나 펼쳐도 보던 화면과 입력한 낱말이 유지된다.
- 문구와 성찰을 새로 표시하는 기능은 이 화면에 없다.

## #58과의 연결

`GET api/archive`의 응답은 #58의 `Archive.view()` 결과에 `schema`, `synthetic`, `expires_in`을 더한 것이다. 변환하지 않는다. 두 시험판이 함께 있으면 `test_matches_the_real_archive`가 형식과 삭제 결과를 자동으로 대조하고, `prototypes/journal/`이 없으면 건너뛴다.

실제 서버를 만들 때는 다음과 같이 연결한다.

| 화면의 요청 | #58의 기능 |
|---|---|
| 기록 읽기 | `Archive.view()` |
| 기록 삭제 | 그 줄의 `refs`에 있는 모든 번호에 `Archive.purge()` |

영구 삭제는 되돌릴 수 없고 다음 수집에서도 되살아나지 않는다. 내보내기 원본 파일과 백업은 따로 지워야 한다.

`synthetic: true`가 없는 데이터는 화면이 거부한다. 실제 연결은 승인 후 이 제한을 바꾸는 별도 작업이다.

## 보호 설계

| 위험 | 처리 | 상태 |
|---|---|---|
| 기기에 기록이 남음 | 메모리에만 둔다. 저장소, 주소창, 브라우저 로그에 쓰지 않고 응답에 `no-store`를 붙인다 | 시험함 |
| 서비스 워커 캐시 | 정해진 화면 파일 7개만 저장한다. `api/`는 처리하지 않는다 | 시험함 |
| 로그인 화면이 앱 대신 저장됨 | 다른 곳으로 넘겨진 응답은 저장하지 않는다 | 시험함 |
| 인증정보 노출 | 코드에 비밀값이 없다. 세션은 스크립트가 읽을 수 없는 쿠키(`__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`)에 둔다 | 시험함 |
| 세션 만료 | 서버가 결정한다. 10분간 쓰지 않거나 8시간이 지나면 끝난다. 화면은 인터넷이 없어도 마지막으로 허용된 시각에 스스로 지운다 | 시험함 |
| 로그아웃 | 화면을 먼저 지우고 서버 세션을 끝낸 뒤 `Clear-Site-Data`로 캐시를 지운다. 서버에 닿지 못하면 확인되지 않았다고 알린다 | 시험함 |
| 삭제 | 확인을 받고 원문, 문구, 성찰, 관련 추론을 함께 지운 뒤 서버에서 다시 읽는다 | 시험함 |
| 다른 사이트의 요청 | 호스트 이름과 전용 헤더를 확인하고 콘텐츠 보안 정책(CSP)으로 외부 연결을 막는다 | 시험함 |
| 서버 로그 | 이 서버는 요청 기록과 오류 내용을 남기지 않는다. 배포할 서비스의 접속 로그는 따로 확인해야 한다 | 일부 |
| 최근 앱 미리보기 | 화면이 숨겨지면 내용을 가리고, 돌아오면 세션을 다시 확인한다. Android가 그 전에 화면을 찍을 수 있어 보장하지 못한다 | 미검증 |

휴대폰을 잃어버렸을 때 모든 기기의 세션을 끊는 기능은 시험판에 없다. 배포할 때 앞단 로그인 서비스의 세션 취소 기능을 쓴다.

## 비공개 배포 후보

PC를 켜 두지 않는 방법의 비교는 [logos-demo.md](logos-demo.md#실제-기록용-비공개-경로)에 있다(#81).

공식 문서 사이트가 이 환경에서 열리지 않아 **검색 결과로만** 확인했다(2026-12-25). 가격과 조건은 가입 전에 다시 확인한다.

> **2026-12-27 기준 변경(#255):** 켜 둔 PC가 필요한 방법은 운영 기본값에서 제외한다(사용자 지시). 아래 비교에서 PC가 필요한 후보는 보조로만 본다.PC 없이 쓰는 후보의 비교는 [LOGOS 문서](logos-demo.md#실제-기록용-비공개-경로)에 있고, 어디에 저장할지는 사용자가 정한다.

| 후보 | 기록이 있는 곳 | 접근 제한 | 판단 |
|---|---|---|---|
| **Tailscale Serve + 내 PC** | 내 PC | 내 Tailscale 네트워크에 있는 기기만 | **1순위.** 기록을 외부 서버에 올리지 않는다. #58의 보관 장소와 같다. PC가 켜져 있어야 한다 |
| Cloudflare Access + 비공개 서버 | 서버 위치에 따라 다름 | 지정한 이메일만 로그인 | 2순위. PC가 꺼져도 되지만 기록이 Cloudflare를 지나거나 그곳에 저장된다 |
| Vercel Hobby | Vercel | 문서상 운영 주소는 보호 대상이 아님 | 제외 |
| GitHub Pages | GitHub | 비공개 게시는 Enterprise Cloud 조직만 | **금지** |

- Tailscale 개인 요금제는 비상업용으로 무료이다. Serve가 이 요금제에 포함되는지는 확정하지 못했다. HTTPS를 켜면 **기기 이름이 공개 인증서 기록에 남으므로** 먼저 뜻 없는 이름으로 바꾼다. 인터넷 공개 기능인 Funnel은 켜지 않는다.
- Tailscale만으로는 잠금 해제된 휴대폰을 다른 사람이 쓰는 경우를 막지 못한다. 서버에 본인 확인을 추가해야 한다.
- Cloudflare Access는 50명까지 무료로 안내된다. Pages를 쓰면 미리보기 주소와 `*.pages.dev`, 연결한 도메인을 각각 보호해야 한다.
- 로그인 뒤에 있는 앱은 `manifest` 링크에 `crossorigin="use-credentials"`가 필요하다. 이미 넣었다.

## 검증 범위

`tests/test_archive_ui.py`가 서버, 화면 계산, 설치 정보를 검사하며 `agent-run verify`에서 실행된다. Chromium 검사(`tests/archive_ui.browser.cjs`)는 Playwright가 있는 환경에서만 실행되고, 없으면 건너뛴다.

**확인하지 않은 것:** 실제 갤럭시에서의 설치, 아이콘, 전체 화면 실행, 접고 펴기, 삼성 인터넷, 로그인 서비스 뒤에서의 작동. 배포 후 별도로 검증한다.

## 실제 사용까지 남은 순서

1. 사용자가 #58의 순서대로 보관할 PC를 정한다.
2. 배포 방법을 승인한다. 계정 연결이 필요하므로 별도 승인 대상이다.
3. 본인 확인을 추가한 서버에 `Archive.view()`와 `purge()`를 연결하고 합성 데이터로 먼저 시험한다.
4. 갤럭시에서 설치와 로그아웃, 만료를 확인한 뒤 실제 기록을 연결한다.

## 참고

- [PWA 설치 조건 (MDN)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable), [설치 기준 (web.dev)](https://web.dev/articles/install-criteria)
- [Clear-Site-Data (MDN)](https://developer.mozilla.org/docs/Web/HTTP/Headers/Clear-Site-Data), [세션 관리 (OWASP)](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve), [Tailscale HTTPS](https://tailscale.com/kb/1153/enabling-https/), [무료 요금제](https://tailscale.com/kb/1154/free-plans)
- [Cloudflare Access](https://www.cloudflare.com/en-gb/sase/products/access/), [Pages 알려진 문제](https://developers.cloudflare.com/pages/platform/known-issues/)
- [Vercel 배포 보호](https://vercel.com/docs/deployment-protection), [GitHub Pages 비공개 게시](https://docs.github.com/en/enterprise-cloud@latest/pages/getting-started-with-github-pages/changing-the-visibility-of-your-github-pages-site)
