# 영상 지식 보관함 시험판

공개 영상 주소를 넣으면 Gemini가 영상을 분석하고, GPT가 검수한 결과를 휴대폰과 PC에서 찾아보는 흐름을 합성 자료로 시험한다(#69, 지시 원문 #68).

**Gemini 실제 호출과 GPT 자동 왕복은 확인하지 않았다.** 확인한 것은 모의 응답으로 도는 프로그램이다. 이 저장소는 공개 상태이므로 실제 영상 목록, 분석 결과, 키를 넣지 않는다.

## 실행

Python 3.11 이상만 있으면 된다. 시험판은 추가 설치와 비용이 없다.

```
python3 prototypes/video-knowledge-archive/serve.py
```

같은 PC의 브라우저에서 `http://localhost:8069/`를 열고 아래 주소를 넣어 본다. 실제로 있는 영상이 아니므로 "원본 열기"는 작동하지 않는다.

| 주소 | 결과 |
|---|---|
| `https://youtu.be/SYNTHETIC01` | 건강 인터뷰. 주장 표시와 시간 링크 |
| `https://youtu.be/SYNTHETIC02`, 길이 `1:10:00` | 세 구간 중 하나 실패, 누락 범위 표시 |
| `https://youtu.be/SYNTHETIC03`, `04`, `05` | 형식 오류, 429, 영상을 볼 수 없음 |

`synthetic/import-page-only.json`을 "파일 주고받기"에서 가져오면 원본 없는 결과가 "검증 대기"로 남는 것을 볼 수 있다.

## 흐름과 역할

| 단계 | 담당 | 상태 |
|---|---|---|
| 주소 추가 | 사용자 | 분석 대기 → 분석 중 |
| 영상 분석 | Gemini (시험판은 모의) | 검수 대기, 일부라도 실패하면 누락 범위 표시 |
| 검수 | GPT 또는 사용자 | 등록됨 또는 반려 |
| 저장, 검색, 수정, 내보내기 | 이 프로그램 | |

- **중복:** YouTube 주소는 형태가 달라도 영상 ID 하나로 저장한다. 같은 분석이나 검수 파일을 다시 넣어도 바뀌지 않는다.
- **원본 없는 결과:** 영상이 아닌 소개 글로 만든 분석(`watched: false`)과 주소 없는 분석은 "검증 대기"이며 승인할 수 없다. 영상을 직접 본 분석을 덮어쓰지도 못한다.
- **건강 주장:** 모델의 답은 `출연자 주장` 또는 `미확인`까지만 된다. `독립 검증`은 검수자가 출처 주소를 적어야 한다. 프로그램은 주소의 형식만 보고 내용은 확인하지 않는다.
- **다시 분석:** 이전 분석을 보관하고 검수를 다시 받는다. 태그, 분류, 메모는 유지한다. 실패하면 이전 결과가 그대로 남는다.
- **비신뢰 자료:** 분석 안의 글은 화면에 글자로만 표시하고 명령으로 처리하지 않는다.
- **전사 방지:** 항목마다 길이를 제한하고 정해지지 않은 항목이 있으면 거부한다.
- 삭제 기능은 없다.

## 파일 규격

| 규격 | 내용 |
|---|---|
| `video-content/1` | 모델이 한 구간에 대해 내는 답. [`schema/video-content-1.json`](schema/video-content-1.json) |
| `video-analysis/1` | 출처, 모델, 분석 시각, 구간별 결과. [`schema/video-analysis-1.json`](schema/video-analysis-1.json) |
| `review-request/1` | 검수할 목록. 답의 형식(`answer_format`)이 함께 들어 있다 |
| `review-result/1` | 검수 결정. `digest`가 달라졌으면(그 사이 다시 분석) 거부한다 |
| `archive-export/1` | 전체 백업. 이미 있는 영상은 덮어쓰지 않는다. 이전 분석 기록은 들어 있지 않다 |

`provider`, `watched`, `reviewer`는 파일을 만든 쪽의 표시이며 이 프로그램이 신원을 증명하지는 않는다.

## 실제 영상에 쓰려면

별도 승인 뒤에만 한다. `--real`은 자료를 `~/.video-archive/real.db`에 따로 저장하고 합성 자료를 받지 않는다.

```
pip install google-genai==3.12.0
GEMINI_API_KEY=... python3 prototypes/video-knowledge-archive/serve.py --real
```

- 키가 없으면 요청을 보내지 않는다. 이때도 다른 곳에서 만든 `video-analysis/1` 파일은 가져올 수 있다.
- **영상 주소가 Google로 전송된다.** 키는 저장하거나 화면에 보내지 않는다.
- 429와 서버 오류는 5초, 20초(또는 서버가 정한 시간, 60초까지) 뒤 두 번만 다시 시도한다. 제한 시간은 요청당 300초이고, 시간이 지난 요청은 이미 처리됐을 수 있어 다시 보내지 않는다. SDK의 자체 재시도는 끈다.
- 30분마다 나누어 한 번에 하나씩 보낸다. 길이를 적지 않으면 나누지 않는다.
- 응답의 사용량에 영상 토큰이 없으면 영상을 보지 않은 것으로 보고 "검증 대기"로 둔다.
- `127.0.0.1`에서만 열리고 로그인이 없다. 휴대폰에서 쓰려면 본인 확인이 있는 비공개 연결이 필요하다([후보](../../docs/call-log.md#비공개-호스팅-후보)).
- **결제가 연결된 프로젝트의 키는 요금이 나올 수 있고 프로그램이 이를 알아낼 수 없다.** 결제가 연결되지 않은 프로젝트의 키를 쓴다.

## Gemini 조사 결과 (2026-12-25)

이 환경에서 `ai.google.dev`가 차단되어 **원문을 열지 못했다.** "검색"은 공식 문서의 검색 결과, "SDK"는 공식 `google-genai` 3.12.0의 코드로 확인한 것이다. 실제 연결 전에 원문을 다시 확인한다.

| 항목 | 내용 | 근거 |
|---|---|---|
| 호출 방법 | 새 코드에는 Interactions API를 권장한다. `generateContent`는 "Legacy"로 표시되지만 계속 지원한다 | 검색, SDK |
| 영상 입력 | `{"type": "video", "uri": "YouTube 주소"}`. 주소를 글이 아닌 영상으로 전달한다. 공개 영상만 되고 비공개와 일부 공개는 안 된다. 미리보기 기능이라 조건이 바뀔 수 있다 | [검색](https://ai.google.dev/gemini-api/docs/video-understanding), SDK |
| 구간 지정 | `processing`의 `start_offset`, `end_offset`("1800s" 형식) | SDK |
| 길이 | 무료는 YouTube 하루 8시간. 100만 토큰 모델에서 기본 해상도로 약 3시간, 고해상도로 약 1시간 | 검색 |
| 시각 | MM:SS로 다룬다. 기본은 1초에 1장이라 빠른 장면을 놓칠 수 있다. 정확도 수치는 찾지 못했다 | 검색 |
| 모델 | 기본값 `gemini-3.8-flash`. 영상 입력과 구조화 출력 지원. `GEMINI_MODEL`로 바꾼다 | [검색](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash) |
| 비용 | 무료 등급의 입력과 출력은 무료. 유료 입력은 100만 토큰당 $0.75이고 **2027-01-01부터 $1.50** | [검색](https://ai.google.dev/gemini-api/docs/pricing) |
| 무료 횟수 | 이 모델의 분당·일일 한도는 찾지 못했다. AI Studio에서 확인한다. 한도는 키가 아니라 프로젝트 단위이고 하루 한도는 태평양 시간 자정에 초기화된다 | [검색](https://ai.google.dev/gemini-api/docs/rate-limits) |
| 구조화 출력 | JSON Schema 일부만 지원하며 글자 수 제한은 무시한다. 그래서 받은 뒤 다시 검사한다 | [검색](https://ai.google.dev/gemini-api/docs/structured-output), SDK |
| 오류 | 403은 권한 없음, 유출된 키, 무료 등급 대상 아님, 미납 등. 429는 한도 초과. 402는 선불 잔액 소진 | [검색](https://ai.google.dev/gemini-api/docs/generate-content/api-errors) |
| 키 | SDK는 `GOOGLE_API_KEY`를 `GEMINI_API_KEY`보다 먼저 쓴다. 이 프로그램은 `GEMINI_API_KEY`만 읽는다 | SDK |
| 자료 처리 | 무료 등급의 입력과 출력은 제품 개선에 쓰이고 사람이 볼 수 있다. 민감하거나 개인적인 정보를 보내지 말라고 안내한다 | [검색](https://ai.google.dev/gemini-api/terms) |
| 저장 | Interactions API는 기본으로 요청을 저장한다(무료 1일, 유료 55일). 이 프로그램은 `store=False`로 보낸다 | 검색, SDK |

API는 Gemini 앱과 별개이다. 앱에 로그인되어 있거나 앱을 구독해도 API 키를 따로 만들어야 하고, 한도와 요금은 키가 속한 프로젝트를 따른다. 이 문장은 일반 지식이며 이번 검색으로 확인하지는 않았다.

## GPT에게 결과를 전달하는 방법

GPT는 Gemini를 직접 호출하는 도구가 없다. 어떤 방법이든 파일 규격은 같다.

| 후보 | 사용자 손이 가는 정도 | 노출 범위 | 필요한 승인 |
|---|---|---|---|
| **파일을 대화에 첨부** | 매번 내보내고 가져온다 | 첨부한 파일만 | 없음 |
| **전용 Google 계정의 Drive 폴더** | 처음 한 번 연결 | ChatGPT의 Drive 연결은 폴더가 아니라 [계정이 볼 수 있는 전체](https://help.openai.com/en/articles/10929079-google-drive-app-and-setup-in-chatgpt)를 다룬다. 그래서 자료만 담은 별도 계정이 안전하다 | 계정, Drive 연결, 이 프로그램의 Drive 접근 |
| PC의 프로그램에 GPT가 직접 접속(MCP, Actions) | 처음 설정이 복잡하다 | PC를 인터넷에 열어야 한다 | 로그인 서비스, 공개 주소 |
| 비공개 GitHub 저장소 | 처음 한 번 연결 | 저장소 하나로 제한할 수 있다 | 저장소 생성, 권한 부여 |

**권장:** 먼저 파일 첨부로 실제 검수 품질을 확인하고, 쓸 만하면 전용 계정의 Drive를 시험한다. 개인 요금제의 ChatGPT가 Drive에 파일을 **쓸 수 있는지는 확인하지 못했다.** 읽기만 되면 검수 결과는 계속 손으로 가져와야 한다.

자동 왕복을 검증하는 순서(승인 후):

1. 합성 `review-request/1` 파일 하나를 폴더에 두고 GPT가 `id`와 `digest`를 그대로 읽는지 본다.
2. GPT가 `review-result/1` 파일을 직접 쓰는지 본다. 못 쓰면 여기서 멈추고 다른 후보로 바꾼다.
3. 프로그램이 새 파일을 한 번만 반영하고, 오래된 `digest`를 거부하는지 본다.
4. 연결을 끊었을 때 GPT의 접근이 실제로 막히는지 본다.

## 검증 범위

```
python3 -m unittest tests.test_video_archive -v
```

`tests/test_video_archive.py`가 전체 흐름, 중복, 오류, 재시작, 백업, 접근 차단을 검사하고, `tests/video_archive.browser.cjs`가 Chromium에서 폭 344, 412, 690, 1280px를 확인한다. `google-genai`가 설치되어 있으면 공식 SDK가 보내는 요청을 PC 안의 가짜 서버로 확인한다. Playwright나 SDK가 없으면 그 검사만 건너뛴다(현재 GitHub Actions 포함).

화면: [PC](screens/pc.png), [휴대폰](screens/phone.png)

**확인하지 않은 것:** Gemini 실제 응답과 분석 품질, 긴 영상을 나눴을 때 모델이 시각을 전체 영상 기준으로 쓰는지, 무료 한도, GPT의 실제 검수, 실제 휴대폰.

## 남은 최소 조치 (사용자)

실제 분석을 시험하려면 **결제가 연결되지 않은 프로젝트의 Gemini API 키**와 영상 주소를 Google로 보내는 것에 대한 승인이 필요하다. 키는 대화나 이슈에 적지 말고 PC의 환경변수로만 넣는다. 첫 시험은 짧고 민감하지 않은 공개 영상 하나로 한다.
