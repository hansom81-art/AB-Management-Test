# 개인 지식 아카이브 통합: 현재 상태와 다음 단계

[영상 지식 보관함](video-archive.md)을 휴대폰용 앱으로 바꾸고 실제 Gemini 분석과 연결한 결과이다(#108). 저장, 검수, 파일 교환의 규칙은 기존 문서를 따른다.

## 목표 8개와 현재 구현

| 목표 | 상태 | 남은 것 |
|---|---|---|
| 1. 주소 등록, 원본 열람 | **작동.** 제목과 대표 이미지를 보여 주고 앱 안에서 재생한다([설명](#1단계-등록보관열람-148)). 휴대폰의 공유 메뉴로 받은 주소도 채운다(브라우저로만 시험) | 실제 휴대폰의 공유 메뉴 |
| 2. Gemini 분석·요약·번역 | **작동.** 공개 영상 1개를 등록부터 저장까지 실제로 확인. 결과는 항상 한국어 | 긴 영상, 원본과 대조한 정확도. 외국어 영상은 [중계에서 1개 시험](gemini-relay.md#외국어-영상)했고 보관함에는 아직 연결하지 않음 |
| 3. GPT 검증·쉬운 설명·활용 | **일부.** 검수 답에 `plain`(쉬운 설명)과 `use`(활용)를 추가 [이슈의 답을 바로 저장](#gpt의-이슈-답을-저장하기)한다. 원본을 직접 본 GPT 검수는 아직 없음 |
| 4. 저장·분류·검색 | **작동** | 검색은 낱말이 그대로 있을 때만 찾는다 |
| 5. 독립 스마트폰 아이콘 | **일부.** 설치 조건은 Chromium에서 통과. 공개 시연판을 만듦 | 내 기록용은 비공개 HTTPS 배포가 필요 |
| 6. 관심사 학습 | **일부.** 직접 표시한 관심도로 관심 주제를 계산 | 자동 추정은 하지 않음 |
| 7. 지정 채널 자동 수집 | 없음 | [로드맵](#자동-수집과-추천-로드맵) |
| 8. 맞춤 추천·정기 브리핑 | 없음 | 위와 같음 |

**중복:** 새 앱이나 새 저장 형식을 만들지 않았다. 기존 화면, `video-analysis/1`, 분석 해시, 버전, 검수 규칙을 그대로 쓴다.

**실행 제약:** Claude 세션에는 Gemini 키가 없고 YouTube가 막혀 있다. 그래서 실제 분석은 [공개 중계](gemini-relay.md)로만 시험할 수 있다.

## 저장 구조

| 항목 | 위치 | 비고 |
|---|---|---|
| 영상 ID, 원본 주소, 길이, 등록 시각 | `videos` | 등록 시각이 백업에 빠져 있던 것을 고침 |
| 제목, 분류, 태그 | 분석 결과. 사용자가 고친 값은 `edit` | |
| **채널, 언어, 관심도(1~3)** | `edit` | 새 항목. 사용자가 고치고 지울 수 있음. 자동으로 채우지 않음 |
| 요약, 주제, 타임스탬프, 주장, 모델, 지시문 버전 | `analyses.body` | 해시로 중복을 막고 이전 버전을 보관 |
| 출처와 검증 상태, 쉬운 설명, 활용 | `analyses.review` | 검수 전에는 `검수 대기` |
| 작업 상태, 오류, **연속 실패 횟수, 마지막 시도** | `videos` | 성공하면 0으로 돌아감 |
| 백업과 복원 | `video-archive/1` | 이전 백업도 읽는다. 새 백업은 이전 버전의 프로그램에 넣을 수 없다 |

- 이전 저장 파일은 처음 열 때 새 칸만 추가한다. 기존 기록은 바꾸지 않는다.
- 관심 주제는 저장하지 않고 매번 계산한다. 표시를 바꾸거나 영상을 지우면 바로 사라진다.

## 1단계: 등록·보관·열람 (#148)

사용자가 앱의 모양을 먼저 보고 정하기로 했다(2026-12-26). 그래서 `python3 serve.py`는 이제 **분석 없이** 시작한다. 요약, 번역, 검수, 추천은 화면에 나오지 않을 뿐 지우지 않았고, `--provider mock`, `gemini`, `relay`로 이전처럼 쓴다.

| 단계 | 방법 |
|---|---|
| 등록 | YouTube 주소를 넣으면 제목과 채널을 YouTube의 공식 안내 주소(oEmbed)에서 받는다. 받지 못해도 보관하고 제목을 직접 적을 수 있다 |
| 대표 이미지 | YouTube 공식 썸네일. 없으면 분류 이름을 보여 주고 그림을 지어내지 않는다 |
| 분류 | 제목과 태그의 낱말로 정한다(`sections.json`). 맞는 낱말이 없으면 `미분류`. 이름을 고르거나 새로 써서 바꾸고, 비우면 자동으로 돌아간다 |
| 홈 | 최근 추가, 중요 자료(내가 관심도를 정한 영상), 분류별 줄. 휴대폰은 옆으로 넘기고, 폭 900px부터는 네 장과 `전체 보기`. 빈 분류는 나오지 않는다 |
| 재생 | `재생`을 눌러야 YouTube 재생기를 불러온다. 쇼츠는 세로로 연다. 재생을 막은 영상은 `YouTube에서 열기`로 본다 |

**외부로 나가는 것:** 등록한 영상의 번호가 YouTube로 간다(제목, 이미지, 재생). 메모, 분류, 관심도는 보내지 않는다. `mock`은 아무것도 보내지 않는다.

**미검증:** 이 개발 환경에서는 YouTube가 차단되어 실제 제목, 이미지, 재생을 보지 못했고 같은 형식의 가짜 응답으로 시험했다. 틀렸으면 이미지 자리에 분류 이름이 나오거나 재생기에 오류가 나온다. 그때도 `YouTube에서 열기`는 작동한다. 공개 시연판에서 첫 영상을 눌러 보면 바로 알 수 있다.

추천 줄은 근거가 될 자료가 없어 만들지 않았다. 여러 영상의 분류 이름을 한 번에 바꾸는 기능도 없다.

## 화면

홈, 보관함(검색), 등록, 상세 화면이 있다. 모양은 [공통 앱 디자인](app-design.md)을 따르고 강조색만 앱 아이콘의 자주색을 쓴다(#148). 화면의 기능, 자료, 보안 설정은 바꾸지 않았다.

아래는 새 디자인만 적용했을 때의 전후이다. 1단계 화면은 [휴대폰](screens/archive-148-shelf-phone.png), [PC](screens/archive-148-shelf-pc.png)에 있다. 남색 칸은 YouTube 이미지가 들어갈 자리를 표시한 시험용 그림이다.

| 휴대폰 344px (이전 / 이후 / 어둡게) | PC 1280px (이전 / 이후) |
|---|---|
| ![휴대폰](screens/archive-148-phone.png) | ![PC](screens/archive-148-pc.png) |

합성 예시를 넣고 Chromium에서 찍었다. [상세 화면](screens/archive-148-video.png)

- 앱 ID, 아이콘, 범위, 캐시 이름이 NEXUS, LOGOS와 다르다.
- **기록은 브라우저에 저장하지 않는다.** 빈 화면 파일만 보관하므로 연결이 없으면 화면만 열리고 기록은 보이지 않는다.
- 다른 앱에서 공유한 주소는 등록 칸에 채우기만 한다. `분석하기`를 눌러야 전송된다.
- 화면은 켜 둔 컴퓨터의 `localhost`에서만 열린다. 로그인이 없으므로 이 제한을 풀지 않는다.

## 공개 시연판

`https://hansom81-art.github.io/AB-Management-Test/archive/`

합성 예시 13개와 공개 시험 영상 1개로 시작한다. 등록, 분류 수정, 삭제를 해 볼 수 있지만 **그 화면의 메모리에만 두며 새로 고치면 사라진다.** 대표 이미지와 재생 때문에 영상 번호가 YouTube로 가고, 그 밖의 곳으로는 보내지 못한다. 브라우저 안에서만 작동해 제목은 직접 적어야 한다. **내 기록은 이곳에 넣지 않는다.**

화면은 `prototypes/video-knowledge-archive/web`에서 고치고 `python3 scripts/archive_demo.py`를 실행한다. 어긋나면 테스트가 실패한다.

휴대폰에서 확인할 것: Chrome에서 주소를 열고 오른쪽 위의 `설치`를 누른 뒤 아이콘과 주소창 없는 실행, 접고 편 화면을 본다.

## 실제 통합 시험 (2026-12-25)

공개 영상 `WP6g1zump_o`, `gemini-3.5-flash-lite`, 보관함 코드 그대로.

```
python3 prototypes/video-knowledge-archive/serve.py --provider relay --relay-ref 브랜치
```

| 단계 | 결과 |
|---|---|
| 분석 | 4번째 호출에서 성공. 영상 3,300토큰, 합계 5,316토큰 ([실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51811278797)) |
| 앞선 실패 | [시간 초과](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51809732093), 503 두 번([1](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51811073563), [2](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51811271477)), [영상을 본 기록이 없는 답](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51811081657). 모두 저장하지 않고 오류로 표시함 |
| 구조 검증 | 통과. 모델은 소리도 들었다고 했으나 음성 토큰 기록이 없어 `음성을 분석하지 않은 결과`로 바꿔 저장 |
| 새 프로세스에서 읽기, 검색, 백업 복원 | 통과 |
| GPT 검수 | Q-108-1의 [답](https://github.com/hansom81-art/AB-Management-Test/issues/108#issuecomment-8071267213)을 저장. **반려, 원본 미열람.** 주장 5개 중 1개만 근거 확인. 내용이 틀렸다는 뜻은 아님 |

- 첫 분석은 명령으로 시작했다. 이어서 화면에서 주소 공유 → `분석하기` → 저장 → 프로그램 재시작 → 검색 → 열람을 확인했다. 이때 Gemini를 새로 부르지 않고 위 실행의 결과를 다시 받았다.
- `relay`는 **정해진 공개 시험 영상만** 받는다. 다른 주소는 보내기 전에 거부한다. 주소와 답이 공개 기록에 남기 때문이다.
- `--relay-ref`는 질문을 받는 workflow가 있는 브랜치이다. PR #105가 병합되면 생략한다.
- 비용: 결제를 연결하지 않은 키라는 확인(#89)에 근거해 0원으로 본다. 실제 청구 화면은 확인하지 않았다.

## GPT의 이슈 답을 저장하기

```
cd prototypes/video-knowledge-archive
python3 issue_review.py Q-108-1 public-test/WP6g1zump_o.json
```

GPT가 이슈에 쓴 답을 읽어 [검수 교환](video-exchange.md)의 규칙으로 저장한다. 사람이 답을 옮기거나 고쳐 쓰지 않는다. **공개 시험 영상만** 받는다. 이슈는 공개되므로 내 영상의 검수에는 쓰지 않는다.

- 질문할 때 답을 이 형식으로 요청한다: `해시 …`, `original: opened|not_opened`, 줄마다 `0-0 supported|disputed|unverified: 주소`, `쉬운 설명:`, `활용:`, `판정: approved|rejected`.
- 원본을 보지 않은 승인은 저장하지 않고 검수 대기로 둔다. 근거 주소가 없는 주장은 `unverified`로 낮춘다.
- 판정이나 해시가 없거나 서로 다른 것이 두 개이면 거부한다. GPT 앱이 쓰지 않은 댓글도 거부한다.
- 이미 저장한 답을 다시 넣으면 `already_reviewed`로 거부한다.
- 명령은 이어받은 세션이 실행한다. 답이 늦게 와도 세션은 자동으로 다시 시작된다([gpt-mailbox.md](gpt-mailbox.md)).

## 비공개 배포 비교

공식 문서의 **검색 결과로만** 확인했다. `firebase.google.com`과 `ai.google.dev`는 이 환경에서 열리지 않는다. PWA 설치 조건은 MDN 원문에서 확인했다.

| 후보 | 비용 | 접근 제한 | Gemini 키 | 자동 수집 | 판단 |
|---|---|---|---|---|---|
| **Firebase Spark + AI Logic** | 무료, 결제 정보 불필요 | Google 로그인 + 내 계정만 허용하는 규칙 | Google 서버에 보관되고 앱에는 넣지 않음 | 서버 기능(Cloud Functions)은 유료 요금제 전용 | **추천** |
| Cloudflare Workers + Access + D1 | 무료 한도. 가입 때 결제 정보 입력 단계가 있음 | 화면 앞에서 로그인 | 서버에 보관 | 무료로 5개 예약 가능 | 자동 수집까지 한곳에서 되지만 결제 정보가 필요 |
| 기존 구조 + 켜 둔 PC(Tailscale) | 무료 | 내 기기만 | 내 PC | 가능 | PC를 켜 두지 않는다는 조건(#81)에 맞지 않음 |
| GitHub Pages | 무료 | **없음** | 둘 수 없음 | - | 시연 전용 |

- **LOGOS 때와 달라진 점:** Firebase에서 Cloud Functions를 쓸 수 없어도 AI Logic이 키를 대신 보관한다. 무료 요금제에서 쓸 수 있고 공개 YouTube 주소를 지원한다고 안내한다.
- AI Logic은 2026-11-02부터 App Check가 자동 적용된다고 안내한다. 배포할 때 함께 설정해야 한다.
- **개인정보:** 무료 등급의 입력과 결과는 Google의 제품 개선에 쓰인다. 영상 주소와 분석만 보내고 메모, 관심도는 보내지 않는다.
- 저장을 Firestore로 옮기려면 검수 규칙과 중복 방지를 접근 규칙과 화면 코드로 다시 만들어야 한다. 지금의 Python 서버를 그대로 올릴 수는 없다.

### 사용자가 처음 한 번 할 일

1. 내 기록을 Google 서버에 저장하는 것을 승인한다.
2. Firebase 프로젝트를 Spark 요금제로 만들고, 그 프로젝트에만 한정한 배포 권한을 연결한다.

승인되면 [시험한 규칙](#firestore-접근-규칙과-무료-한도)으로 시작해 합성 자료로 실제 로그인, 다른 계정, 로그아웃을 시험하고, 통과한 뒤 실제 기록을 연결한다. 실제 기록을 다루는 코드와 자료는 비공개 저장소에 둔다.

## Firestore 접근 규칙과 무료 한도

실제 프로젝트를 만들기 전에 [규칙](../prototypes/video-knowledge-archive/firebase/firestore.rules)을 Google의 로컬 에뮬레이터로 시험했다. **실제 Google 로그인과 실제 Firebase에서는 시험하지 않았고, 화면은 아직 Firestore에 연결하지 않았다.**

저장소의 규칙은 아무도 들어갈 수 없는 상태이다. 배포할 때 비공개 저장소에서 `OWNER_UID`를 내 계정의 ID로 바꾼다.

| 규칙 | 시험한 것 |
|---|---|
| 내 Google 계정만 | 로그인 안 함, 다른 계정, 익명·비밀번호 로그인은 읽기, 쓰기, 삭제 모두 거부 |
| 같은 영상은 한 곳에만 | 영상 ID와 다른 주소, 주소 변경, 웹 주소가 아닌 값 거부 |
| 분석은 바뀌지 않음 | 본문 수정, 검수가 붙은 채 등록, 없는 영상의 분석 거부 |
| 검수 규칙 유지 | 원본을 보지 않은 분석이나 주소가 없는 분석의 승인, 이전 분석의 검수 거부 |
| 한도 보호 | 한 번에 50개 넘게 읽기, 하루 20회를 넘는 Gemini 기록, 횟수 되돌리기 거부 |

규칙을 일부러 하나씩 약하게 만든 11가지에서 시험이 모두 실패하는 것도 확인했다.

```
FIRESTORE_EMULATOR_JAR=받은파일.jar python3 -m unittest tests.test_firestore_rules
```

에뮬레이터는 `https://storage.googleapis.com/firebase-preview-drop/emulator/cloud-firestore-emulator-v1.20.2.jar`(SHA-256 `4a117fc297b1441eac1b7756e80442e86ef88865b9e3caf6f59eabf83da574f8`, `firebase-tools` 15.0.0이 쓰는 값)이고 Java 21에서 작동한다. 1.23.0은 더 새로운 Java가 필요하다. 파일이 없으면 이 시험을 건너뛰므로 **GitHub Actions에서는 실행되지 않는다.**

### 구조

| 위치 | 내용 |
|---|---|
| `videos/{영상 ID}` | 주소, 내 표시(`edit`), 목록용 요약(`card`), 작업 상태, 최신 분석(`latest`) |
| `videos/{영상 ID}/analyses/{해시}` | 분석 본문(글자 900,000자 미만), 화면·소리를 봤는지, 검수 |
| `calls/{날짜}` | 그날의 Gemini 요청 수(UTC) |

- 영상을 지울 때 분석은 따로 지워야 한다. Firestore는 아래 문서를 함께 지우지 않는다.
- 본문의 형식과 근거 주소는 규칙으로 검사할 수 없어 화면 코드가 맡는다.

### 무료 한도 안에서 쓸 수 있는 양

무료 한도는 저장 1GiB, 하루 읽기 50,000, 쓰기 20,000, 삭제 20,000이다([Google 문서](https://docs.cloud.google.com/firestore/quotas), 검색 결과로만 확인). 아래는 이 구조로 계산한 값이며 실제로 측정하지 않았다.

| 동작 | 쓰는 양 | 영상 1,000개일 때 |
|---|---|---|
| 목록 한 화면 | 읽기 최대 50 | 하루 약 1,000회 |
| 전체 검색 | 영상마다 읽기 1(`card`만 읽음) | 하루 약 50회 |
| 상세 보기 | 읽기 1 + 분석 버전 수 | 문제없음 |
| 저장 공간 | 영상당 10KB로 넉넉히 가정(시험 영상의 분석은 2.4KB) | 약 10MB |

- 새 분석은 Gemini 한도 때문에 하루 20회까지이므로 쓰기는 하루 100회 안팎이다.
- 한도를 넘었을 때 결제 정보가 없는 요금제에서 어떤 오류가 나는지는 문서로 확인하지 못했다. 배포할 때 결제 계정이 연결되지 않은 것을 먼저 확인한다.

## 자동 수집과 추천 로드맵

비공개 배포가 끝난 뒤 순서대로 한다. 대상 채널은 추측하지 않고 사용자가 고른다. 그 전에는 시험 채널 자료만 쓴다.

| 단계 | 방법 | 합격 기준 |
|---|---|---|
| 1. 채널 수집 | 공식 [푸시 알림 안내](https://developers.google.com/youtube/v3/guides/push_notifications)의 채널 피드, 또는 [Data API](https://developers.google.com/youtube/v3/docs/playlistItems/list)의 `playlistItems.list`(1회 1단위, 하루 기본 10,000단위) | 같은 피드를 3번 읽어도 추가 0개, 새 영상 1개는 1번만 등록, 잘린 피드는 기존 기록을 바꾸지 않음 |
| 2. 분석 대기열 | 등록과 분석을 분리. 지금의 하루 요청 한도와 실패 횟수를 사용 | 한도에 도달하면 멈추고 다음 날 이어감, 연속 3번 실패하면 사용자에게 표시, 중단 후 중복 분석 0 |
| 3. 추천 | 관심 주제와 태그가 겹치는 새 영상. 이유를 함께 표시 | 모든 추천에 이유가 있음, 관심도를 지우면 다음 추천에서 빠짐, 건강 영상은 미검증 표시 유지 |
| 4. 정기 브리핑 | 새 영상, 확인할 것, 추천을 한 화면으로 정리 | 새 소식이 없으면 보내지 않음, 미검수 내용을 확인된 것처럼 쓰지 않음, 2주 연속 누락 0 |

Firebase 무료 요금제에는 예약 실행이 없다. 1단계는 앱을 열 때 확인하거나 비공개 저장소의 GitHub Actions 예약을 쓰는 방법 중에서 시험해 정한다.

## 테스트

`python3 -m unittest tests.test_video_archive tests.test_archive_demo tests.test_issue_review`. 폭 280, 344, 430, 690, 960, 1280px, 어두운 화면, 글자 200%, 키보드 이동을 Chromium으로 확인한다. GitHub Actions에는 Playwright가 없어 브라우저 검사를 건너뛴다.

## 참고

- [PWA 설치 조건(MDN)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
- [Firebase 요금](https://firebase.google.com/pricing), [AI Logic](https://firebase.google.com/docs/ai-logic), [App Check](https://firebase.google.com/docs/ai-logic/app-check), [접근 규칙](https://firebase.google.com/docs/rules/basics)
- [Gemini 요금](https://ai.google.dev/gemini-api/docs/pricing), [영상 이해](https://ai.google.dev/gemini-api/docs/video-understanding)
- [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/), [YouTube 할당량](https://developers.google.com/youtube/v3/determine_quota_cost)
