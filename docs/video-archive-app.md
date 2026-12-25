# 개인 지식 아카이브 통합: 현재 상태와 다음 단계

[영상 지식 보관함](video-archive.md)을 휴대폰용 앱으로 바꾸고 실제 Gemini 분석과 연결한 결과이다(#108). 저장, 검수, 파일 교환의 규칙은 기존 문서를 따른다.

## 목표 8개와 현재 구현

| 목표 | 상태 | 남은 것 |
|---|---|---|
| 1. 주소 등록, 원본 열람 | **작동.** 휴대폰의 공유 메뉴로 받은 주소도 채운다(브라우저로만 시험) | 실제 휴대폰의 공유 메뉴 |
| 2. Gemini 분석·요약·번역 | **작동.** 공개 영상 1개를 등록부터 저장까지 실제로 확인. 결과는 항상 한국어 | 긴 영상, 외국어 영상, 원본과 대조한 정확도 |
| 3. GPT 검증·쉬운 설명·활용 | **일부.** 검수 답에 `plain`(쉬운 설명)과 `use`(활용)를 추가 | 원본을 직접 본 GPT 검수는 아직 없음 |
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

## 화면

홈, 보관함(검색), 등록, 상세 화면이 있다.

- 앱 ID, 아이콘, 범위, 캐시 이름이 NEXUS, LOGOS와 다르다.
- **기록은 브라우저에 저장하지 않는다.** 빈 화면 파일만 보관하므로 연결이 없으면 화면만 열리고 기록은 보이지 않는다.
- 다른 앱에서 공유한 주소는 등록 칸에 채우기만 한다. `분석하기`를 눌러야 전송된다.
- 화면은 켜 둔 컴퓨터의 `localhost`에서만 열린다. 로그인이 없으므로 이 제한을 풀지 않는다.

## 공개 시연판

`https://hansom81-art.github.io/AB-Management-Test/archive/`

합성 예시 3개와 공개 시험 영상 1개만 보여 준다. 등록, 수정, 검수 기능이 없고 외부로 아무것도 보내지 못한다. **내 기록은 이곳에 넣지 않는다.**

화면은 `prototypes/video-knowledge-archive/web`에서 고치고 `python3 scripts/archive_demo.py`를 실행한다. 어긋나면 테스트가 실패한다.

휴대폰에서 확인할 것: Chrome에서 주소를 열고 `홈 화면에 설치`를 누른 뒤 아이콘과 주소창 없는 실행, 접고 편 화면을 본다.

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
| GPT 검수 | Q-108-1로 요청. 원본을 직접 확인한 답이 오기 전에는 `검수 대기` |

- 첫 분석은 명령으로 시작했다. 이어서 화면에서 주소 공유 → `분석하기` → 저장 → 프로그램 재시작 → 검색 → 열람을 확인했다. 이때 Gemini를 새로 부르지 않고 위 실행의 결과를 다시 받았다.
- `relay`는 **정해진 공개 시험 영상만** 받는다. 다른 주소는 보내기 전에 거부한다. 주소와 답이 공개 기록에 남기 때문이다.
- `--relay-ref`는 질문을 받는 workflow가 있는 브랜치이다. PR #105가 병합되면 생략한다.
- 비용: 결제를 연결하지 않은 키라는 확인(#89)에 근거해 0원으로 본다. 실제 청구 화면은 확인하지 않았다.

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

승인되면 모든 접근을 막는 규칙으로 시작해 합성 자료로 로그인하지 않은 접속, 다른 계정, 로그아웃을 시험하고, 통과한 뒤 실제 기록을 연결한다. 실제 기록을 다루는 코드와 자료는 비공개 저장소에 둔다.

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

`python3 -m unittest tests.test_video_archive tests.test_archive_demo`. 폭 280, 344, 690, 1280px와 어두운 화면을 Chromium으로 확인한다. GitHub Actions에는 Playwright가 없어 브라우저 검사를 건너뛴다.

## 참고

- [PWA 설치 조건(MDN)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
- [Firebase 요금](https://firebase.google.com/pricing), [AI Logic](https://firebase.google.com/docs/ai-logic), [App Check](https://firebase.google.com/docs/ai-logic/app-check), [접근 규칙](https://firebase.google.com/docs/rules/basics)
- [Gemini 요금](https://ai.google.dev/gemini-api/docs/pricing), [영상 이해](https://ai.google.dev/gemini-api/docs/video-understanding)
- [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/), [YouTube 할당량](https://developers.google.com/youtube/v3/determine_quota_cost)
