# LOGOS 휴대폰 시연판과 비공개 운영 경로

#81의 결과이다. 두 가지를 구분한다.

| | 시연판 | 실제 기록용 |
|---|---|---|
| 내용 | 시험용 가상 기록 | 내 기록 |
| 위치 | GitHub Pages(공개) | 로그인이 필요한 비공개 클라우드 |
| 상태 | 준비됨. `main` 병합을 승인하면 공개됨 | 방법만 비교함. 만들지 않음 |

**GitHub Pages 주소에는 실제 기록을 절대 넣지 않는다.** 누구나 볼 수 있고 접근을 제한할 수 없다.

## 시연판

예상 주소: `https://hansom81-art.github.io/AB-Management-Test/logos/` (병합 전에는 열리지 않는다)

### 휴대폰에서 쓰기

1. PR 병합을 승인한다. GitHub Pages가 자동으로 배포한다.
2. 갤럭시의 Chrome에서 위 주소를 연다.
3. 화면의 `홈 화면에 설치`를 누른다. 버튼이 없으면 Chrome 메뉴의 홈 화면 추가를 쓴다.

### 구조

화면은 `prototypes/archive-ui/web`(#59, PR #62)을 그대로 쓴다. 고칠 때는 원본을 고치고 아래 명령을 실행한다. 어긋나면 테스트가 실패한다.

```
python3 scripts/logos_demo.py
```

| 파일 | 역할 |
|---|---|
| `app.js`, `model.js`, `style.css`, `icons/` | 원본의 복사본. 직접 고치지 않는다 |
| `demo.js` | `synthetic.json`으로 만든 가상 기록. 합성 표시가 없는 데이터이면 명령이 멈춘다 |
| `session.js` | 정적 어댑터. 서버 대신 `demo.js`를 돌려주고 읽기 전용으로 바꾼다 |
| `index.html`, `demo.css` | 가상 기록 표시와 밝은 화면 |
| `sw.js`, `manifest.webmanifest` | 오프라인 실행과 설치 |

### 안전장치

- 화면 위에 `시험용 가상 기록` 띠가 항상 보인다. 앱 이름도 `LOGOS 시연`이다.
- 기록 쓰기, 올리기, 삭제, 로그인 기능이 없다. 찾기에 적은 낱말은 저장하거나 보내지 않는다.
- 콘텐츠 보안 정책의 `connect-src 'none'`이 화면 코드의 데이터 전송을 막는다. 접속 자체는 GitHub 서버에 남는다.
- NEXUS와 폴더, 설치 범위, 서비스 워커, 캐시 이름이 다르다. NEXUS 파일은 바꾸지 않았다.
- 새 버전은 앱을 완전히 닫았다가 다시 열 때 적용된다. 일부만 배포된 버전은 저장하지 않는다.

### 검증

`tests/test_logos_demo.py`가 GitHub Pages와 같은 하위 경로에서 Chromium으로 확인한다. Playwright가 없는 GitHub Actions에서는 브라우저 검사를 건너뛴다.

| 확인함 (Chromium) | 배포 후 확인할 것 |
|---|---|
| 폭 344, 690, 1280px에서 넘침 없음, 버튼 높이 44px 이상 | 주소가 열리고 `sw.js`의 `VERSION`이 저장소와 같은지 |
| 다크 모드에서도 밝은 화면 | 갤럭시에서 설치, 아이콘, 주소창 없는 실행 |
| 설치 조건, 앱 ID와 범위 | 접고 펼친 실제 화면, 삼성 인터넷 |
| 오프라인 실행, 버전 교체, NEXUS와 동시 사용 | 비행기 모드에서 다시 열기 |
| 외부 요청 없음, 전송 시도 차단 | NEXUS가 그대로 열리는지 |

되돌리려면 병합한 PR을 Revert한다. 이미 설치한 앱은 저장된 화면으로 계속 열릴 수 있으므로 휴대폰에서 직접 삭제한다.

## 실제 기록용 비공개 경로

조건은 PC를 켜 두지 않을 것, 본인만 접근할 것, 이미 쓰는 서비스나 무료 자원을 먼저 쓸 것이다. 공식 문서의 **검색 결과로만** 확인했으므로(2026-12-25) 가입 전에 다시 확인한다.

| 후보 | 비용과 결제 정보 | 본인 확인 | 장점과 한계 |
|---|---|---|---|
| **Firebase Spark** (추천) | 무료. 결제 수단 불필요. 한도를 넘으면 청구 대신 멈춤 | Google 로그인 + 내 계정 하나만 허용하는 규칙 | 전용 아이콘 앱으로 쓸 수 있다. 접근 규칙을 잘못 쓰면 기록이 노출되므로 규칙 시험이 필수이다 |
| Cloudflare Workers + Access + D1 | 무료(50명 미만). 무료 요금제도 **결제 정보 입력** 단계가 있음 | Cloudflare가 화면 앞에서 로그인 확인 | 화면까지 로그인 뒤에 두고 지금 서버 구조와 가장 비슷하다. D1은 저장 시 암호화된다고 안내한다 |
| Claude 비공개 아티팩트 | 저장 기능은 Pro 이상 구독에 포함 | Claude 로그인 | 새 가입이 없다. 저장 한도 20MB이며, 휴대폰 앱에서의 저장과 전용 아이콘은 확인하지 못했다 |
| Tailscale + 내 PC | [기존 비교](archive-ui.md#비공개-배포-후보) | | PC가 켜져 있어야 하므로 이번 조건에서 제외 |

세 후보 모두 기록이 Google, Cloudflare 또는 Anthropic의 서버에 저장된다. 서비스 제공자도 읽지 못하게 하려면 휴대폰에서 암호화해야 하지만, 비밀번호를 잊으면 복구할 수 없고 서버 쪽 분석도 할 수 없다.

### 추천 방법에서 사용자가 할 일

| 단계 | 할 일 | 넘겨주는 권한 |
|---|---|---|
| 1 | 기록을 Google 서버에 저장하는 것을 승인 | 자료의 외부 저장 |
| 2 | 이미 쓰는 Google 계정으로 Firebase 프로젝트 생성. 요금제는 Spark 유지 | 프로젝트 생성 |
| 3 | 배포 권한을 한 번 연결. 키를 이슈나 저장소에 적지 않음 | 이 프로젝트에만 한정한 배포 |
| 4 | 휴대폰에서 Google 로그인 한 번 | 로그인한 계정 확인 |

승인 후 Claude가 할 일은 다음과 같다.

1. 모든 접근을 막는 규칙으로 시작하고, 4단계에서 확인한 계정 하나만 허용한다.
2. `session.js`만 Google 로그인과 저장소 읽기로 바꾼다. 화면 코드는 그대로 쓴다.
3. 가상 기록으로 로그인하지 않은 접속, 다른 계정, 로그아웃, 삭제를 시험한다.
4. 갤럭시에서 확인한 뒤 실제 기록을 연결한다. 이때 `synthetic` 제한을 푸는 변경은 비공개 저장소에서 한다.

**아직 정하지 못한 것:** 저장 지역(서울 여부)과 저장 시 암호화 조건, 기록을 올리는 방법. 새 대화를 자동으로 가져오는 공식 방법은 찾지 못했으므로 [내보내기 파일](journal-archive.md)이 계속 필요하다.

## 참고

- [Firebase 요금제](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans), [Firebase 접근 규칙](https://firebase.google.com/docs/rules/basics)
- [Workers에 Access 적용](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [Zero Trust 가입 단계](https://developers.cloudflare.com/cloudflare-one/setup), [D1 한도](https://developers.cloudflare.com/d1/platform/limits), [D1 보안](https://developers.cloudflare.com/d1/platform/data-security)
- [Claude 아티팩트](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
