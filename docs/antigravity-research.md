# Antigravity CLI 구독 한도 조사 검증 설계

공식 Antigravity CLI(`agy -p`)로 공개 웹 조사를 자동 실행하고, 결과를 #71의 `research_result` 형식으로 넘길 수 있는지 검토했다(#76). 2026-12-25에 사용자의 승인을 받아 Claude의 임시 서버에서 실제 CLI로 짧게 시험하고 로그아웃했다. 자동 테스트는 합성 출력만 쓴다.

## 실제 시험 결과 (2026-12-25, CLI 1.6.4 Linux, Google AI Pro)

| 확인한 것 | 결과 |
|---|---|
| 서버에 설치, 핸드폰으로 구독 계정 로그인 | **성공.** `agy login --no-browser`의 주소를 핸드폰에서 열고 코드를 붙여 넣었다 |
| headless 실행과 `stream-json` | **성공** |
| Google 검색 `search_web` | **성공.** 별도 승인 없이 작동했다. 실행 기록에는 검색어만 남고 검색 결과는 남지 않는다 |
| 웹페이지 원문 읽기 | **실패.** `init.tools`에는 `read_url_content`가 있지만 모델에는 제공되지 않는다. 허용 규칙만 두고 URL 차단 규칙을 뺀 설정에서도 같았다 |
| 출처 주소 | 원문이 아닌 `vertexaisearch.cloud.google.com` 이동 주소로 준다. #71의 검수는 이 주소를 거부한다 |
| 차단 규칙 | `read_file` 시도 1회가 실제로 차단됐다. 규칙은 `/permissions`에 모두 보였다 |
| 비용 | 짧은 실행 4회 뒤 5시간 한도 98%, 주간 한도 99%가 남았다. 크레딧은 꺼짐, 잔액 0 그대로였다 |

**판단:** Gemini가 검색하고 정리하는 일은 추가 요금 없이 자동으로 할 수 있다. 원문 확인은 다른 쪽(Claude나 GPT)이 맡아야 한다. 로그인 유지는 아직 해결하지 못했다.

### 실제 조사 1건

주제 "핸드폰 화면에서 읽기 편한 글자 크기와 색 대비 기준", 질문 3개. 230초 동안 검색 31회, 주장 12개와 출처 17개를 받았다. 끝난 뒤 5시간 한도 98%, 주간 한도 99%가 남았고 크레딧은 0 그대로였다.

Claude가 대조한 결과:

| 주장 | 대조 |
|---|---|
| WCAG 2.2의 대비 4.5:1·3:1·7:1, 버튼 24px·44px (C1, C2, C3, C9) | 원문과 일치 ([w3c/wcag](https://github.com/w3c/wcag) `d319a6c`) |
| Android의 대비, 버튼 48dp (C4, C7) | 원문과 일치 ([Android](https://developer.android.com/guide/topics/ui/accessibility/apps)). 간격 8dp는 검색으로만 확인 |
| Apple의 대비, 본문 17pt·최소 11pt (C5, C8) | 원문과 일치 ([Apple](https://developer.apple.com/design/human-interface-guidelines/accessibility)). "7:1 권고"는 확인하지 못했다 |
| Apple 버튼 최소 44pt (C8) | **틀림.** 원문은 기본 44×44pt, 최소 28×28pt이다 |
| Material 3 본문 16·14·12sp (C6) | 검색으로만 확인 |
| 한국 지침 (C10, C11, C12) | 2025-12-31 개정만 검색으로 확인. 나머지는 미확인 |

Gemini는 원문을 열지 못했다고 스스로 밝혔고 출처를 원래 주소로 적었다. 그래도 그럴듯한 오류가 1건 있었으므로 원문 확인을 생략할 수 없다.

이 시험에서 변환기 오류 2건을 고쳤다. 결과를 넘기는 `finish` 단계를 도구로 막던 것과, `--json-schema`가 정수로 정한 질문 번호에 문자열이 오는 것이다. 고친 변환기는 이 실제 출력을 `partial`로 받아들인다.

### 로그인 유지

Claude의 임시 서버는 답변이 끝나고 몇 분 안에 다시 시작되어 로그인 대기 창이 사라졌다. 대기 중인 작업을 백그라운드로 켜 두었을 때 성공했다. 조사마다 로그인해야 하므로 이 구조로는 완전 자동화가 되지 않는다. 후보는 안드로이드 Termux에 공식 CLI를 설치하는 것이며 미검증이다.

아래의 `검색`과 `보고` 표시는 시험 전에 조사한 근거이다. 이후 공식 문서 원문에서 한국이 지원 국가이고 `agy -p`를 다른 프로그램에서 부르는 것이 허용됨을 확인했다. 안드로이드 Termux용 공식 버전도 있다(변경 기록 1.2.15).

## 결론

- **API 요금 없이 자동 실행할 수 있는 유력한 후보이다.** Google FAQ는 수정하지 않은 CLI를 다른 프로그램에서 `agy -p`로 부르는 것을 허용한다. #71의 "확인된 방법이 없다"에 새 후보가 생겼고, 검색까지는 실제로 됐다.
- **가장 큰 위험은 원문 열기이다.** headless에서 URL 읽기 도구가 모델에 제공되지 않는다. 1.4.8과 1.5.25의 보고와 같은 문제가 1.6.4에서도 재현됐다. 검색 요약만 얻으므로 GPT나 Claude가 원문을 모두 열어야 한다.
- **브라우저 기능은 자동 실행에 쓰지 않는다.** 화면이 있는 PC에 Chrome을 띄우고 원격 디버깅을 켜야 한다.
- **Gemini 앱의 Deep Research와 같은 기능이 아니다.** 여러 단계로 검색하는 대체 도구이다. Deep Research가 꼭 필요하면 #71의 반자동 경로를 유지한다.

## 확인한 사실 (2026-12-25)

`antigravity.google`과 `developers.google.com`은 이 실행 환경에서 열리지 않았다. `검색`은 공식 도메인 검색 결과의 요약, `변경 기록`은 [공식 저장소의 CHANGELOG](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md)를 직접 읽은 것, `보고`는 사용자 글이다. 실제 연결 전에 요금과 약관은 원문을 확인한다.

### 비용과 계정

| 항목 | 내용 | 근거 |
|---|---|---|
| Gemini CLI | 개인 계정(무료, Pro, Ultra)은 2026-06-18에 종료됐고 Antigravity로 옮기라고 안내한다 | 검색: [종료 안내](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals) |
| 기본 한도 | 무료와 Plus는 매주, Pro와 Ultra는 5시간마다 회복되며 주간 한도가 있다. **정확한 횟수는 확인하지 못했다** | 검색: [요금제](https://antigravity.google/docs/plans/) |
| 초과 크레딧 | 기본 꺼짐. `/config`의 Use AI Credits 또는 `useG1Credits`. 켜면 한도 소진 후 크레딧을 쓴다 | 검색: [크레딧](https://antigravity.google/docs/cli/credits/), 변경 기록 1.6.2 |
| API 키 전환 | `modelProvider: "gemini"`와 `GEMINI_API_KEY`가 모두 있어야 API로 연결된다 | 검색: [인증](https://antigravity.google/docs/install/) |
| 다른 프로그램에서 호출 | 수정하지 않은 CLI의 `agy -p` 호출은 허용. 로그인 토큰을 꺼내 쓰기, 모델 중계, 계정 공유는 금지 | 검색: [FAQ](https://antigravity.google/docs/faq/) |
| 자료 이용 | 개인 계정의 사용 내용을 저장하고 제품과 모델 개선에 쓴다. 설정에서 거부할 수 있다 | 검색: [약관](https://antigravity.google/terms/) |
| 지역 | 지원 국가의 개인 계정만 가능하다. 한국이 포함된다 | 원문: [FAQ](https://antigravity.google/docs/faq/) |

### 자동 실행

| 항목 | 내용 | 근거 |
|---|---|---|
| 출력 | `--output-format json`은 최종 결과만, `stream-json`은 도구 사용까지 한 줄씩 준다. `--json-schema`로 결과 모양을 정한다 | 검색: [headless](https://antigravity.google/docs/cli/headless/) |
| 권한 거부 | 승인할 사람이 없으면 거부하고 계속하며 **종료 코드 0**이다. stderr와 `denied_actions`에 남는다 | 검색: [무인 실행](https://antigravity.google/docs/learn/permissions-and-unattended-runs/), 변경 기록 1.1.27 |
| 시간 제한 | 기본 무제한. `--print-timeout`을 넘기면 `finished_reason`이 붙고, 1.5.0부터 종료 코드 3이다 | 변경 기록 1.2.6, 1.4.11, 1.5.0 |
| 기본 모드 | 1.5.7부터 Auto가 기본이다. 작업 폴더 밖의 파일도 읽는다. 그래서 `agentMode: ""`로 고정한다 | 변경 기록 1.5.7, 1.5.14 |
| 권한 규칙 | Deny > Ask > Allow. 해석하지 못한 규칙은 **무시된다** | 검색: [권한](https://antigravity.google/docs/permissions/) |
| 샌드박스 | 터미널 명령에만 적용된다. Windows는 11 24H2와 2026년 8월 업데이트 이상이 필요하고, 없으면 효과가 없다 | 검색: [샌드박스](https://antigravity.google/docs/sandbox/) |

### 조사 기능

| 기능 | headless에서 | 근거 |
|---|---|---|
| Google 검색 `search_web` | SDK 문서에 Google 검색이라고 적혀 있고 CLI에도 있다. 승인이 필요한지와 출처 주소를 주는지는 문서에서 찾지 못했다 | 검색: [SDK 도구](https://antigravity.google/docs/sdk/tools/), 변경 기록 1.2.4 |
| 원문 읽기 `read_url_content` | `read_url(도메인)` 허용 규칙이 필요하다. **도구가 모델에 제공되지 않는다는 보고가 있다** | 변경 기록 1.1.28, 보고: [#1353](https://github.com/google-antigravity/antigravity-cli/issues/1353), [다른 프로젝트](https://github.com/eduwxyz/tucano/pull/805) |
| 브라우저 `/browser` | 실행 중인 Chrome 144 이상, Node.js, 원격 디버깅이 필요하다. 화면 없이 되는지는 찾지 못했다 | 검색: [브라우저](https://antigravity.google/docs/browser/) |
| 이미지 | 페이지 주소, 설명, 라이선스 표기만 모은다. 이미지 내려받기는 막는다 | 설계 결정 |

## 설계

```
#71 요청서 → preflight(비용·계정 점검) → prepare(격리 폴더·설정·명령) → [사용자 PC에서 agy -p] → read_run → research_result → #71 검수
```

`prototypes/antigravity-research/adapter.py`에는 CLI를 실행하거나 네트워크에 연결하는 코드가 없다.

| 위험 | 대응 |
|---|---|
| 요금 발생 | 크레딧 꺼짐이 저장되어 있지 않거나, `modelProvider`나 API 키 환경 변수가 있으면 중단한다 |
| 명령 실행, 파일 읽기·쓰기, MCP, 브라우저, 업로드 | 모두 deny. 실행 기록에 검색과 원문 읽기 외의 도구가 하나라도 있으면 결과를 버린다 |
| 웹 페이지 속 지시 | 자료로만 저장한다. 차단은 프롬프트가 아니라 위의 deny 규칙이 맡는다 |
| PC 자료 노출 | 요청마다 새 빈 폴더에서 실행한다. Git 저장소 안이면 거부한다 |
| 중복 실행 | 같은 요청의 폴더가 있으면 거부한다. 같은 질문은 #71의 대기열이 막는다 |
| 시간 초과 | CLI 15분, 바깥에서 16분에 강제 종료. 잘린 답은 쓰지 않는다 |
| 성공처럼 보이는 실패 | 종료 코드 0과 `SUCCESS`여도 권한 거부, 빈 결과, 잘림, 조사 기록 없음을 걸러낸다 |
| 근거 누락 | 출처마다 원문을 열었는지(`opened`), 검색에만 나왔는지(`seen`), 기록에 없는지(`none`) 나눈다. 열지 않은 주장은 신뢰도를 `unknown`으로 낮추고 `partial`로 표시한다 |
| 한도 소진 | 다시 보내지 않고 `blocked`로 멈춘다 |

`opened`는 도구가 내용을 돌려줬다는 기록일 뿐이다. 주장이 원문과 맞는지는 #71의 규칙대로 GPT가 직접 확인한다.

### #71과 연결

`link.py`가 이 변환기를 [심층조사 시험판](gemini-research-bridge.md)의 대기열에 연결한다(#98). 접수, 중복 방지, 비용·계정 점검, 결과 접수, 자동 점검을 #71의 코드 그대로 거친다. 합성 실행 기록으로만 확인했다.

```
P=prototypes/antigravity-research/link.py; S=~/private/research.db; W=~/private/agy-runs   # Git 저장소 밖
python3 $P --store $S --runs $W new "공개 주제 심층 조사" --question "질문" --cli-version 1.6.4 \
  --user-settings 설정파일 --confirm personal_login credits_off sandbox rules_loaded
python3 $P --store $S --runs $W collect RQ-번호
python3 prototypes/gemini-research-bridge/bridge.py --store $S review RQ-번호 검수.json
```

`new`는 명령을 **출력만** 한다. 실행하는 쪽은 `cwd`에서, `drop_env`의 변수를 뺀 채, `kill_after`초를 넘기면 종료시키며 실행한다. `--confirm`에는 PC 화면에서 실제로 본 것만 적는다. 결과는 `W/RQ-번호/`에 `stdout.jsonl`, `stderr.txt`를 먼저 쓰고 마지막에 `exit.txt`(종료 코드, 강제 종료했으면 `killed`)를 쓴다. 24시간 안에 결과가 없으면 실패로 끝난다.

GPT가 PC의 CLI를 직접 시작할 수는 없다. 완전 자동으로 만들려면 PC에서 요청을 받아 실행하는 작은 프로그램과 켜져 있는 PC가 더 필요하다. 아래 시험이 성공한 뒤에 만든다.

## 실행

```
python3 prototypes/antigravity-research/adapter.py          # 합성 결과 보기
python3 -m unittest discover -s tests -p "test_antigravity_*.py"
```

## 검증 상태

| 항목 | 상태 |
|---|---|
| 설정과 명령 생성, 출력 해석, 거부 규칙, #71 형식 | 합성 데이터로 확인 |
| 출력의 필드 이름 | 공식 문서 원문과 실제 출력으로 확인 |
| `--settings`가 기존 규칙과 합쳐지는지 | **미확인** |
| 구조화 출력이 별도 단계로 기록되는지 | 확인. `finish` 단계로 기록된다 |
| 설치, 로그인, 실제 검색 | 확인. 원문 읽기는 실패 |
| 실제 조사 1건의 한도 소모량 | 확인. 표시되는 한도가 거의 줄지 않았다 |

## 실제 시험 절차 (별도 승인 후)

사용자가 할 일은 세 가지이다.

1. [공식 안내](https://antigravity.google/docs/install/)로 PC에 CLI를 설치하고 `agy login`으로 본인 구독 계정에 로그인한다. API 키는 만들지 않는다.
2. `agy`를 열어 `/config`에서 **Use AI Credits**를 끈다. 이미 꺼져 있어도 확인한다.
3. 시험 실행을 승인한다.

그다음 순서와 통과 기준:

| 단계 | 통과 기준 |
|---|---|
| ① `agy -p "/config"`, `agy -p "/permissions"`, `agy usage` (한도를 쓰지 않음) | 크레딧 꺼짐, 차단 규칙이 모두 보임, 한도 표시됨 |
| ② 공개 주제 질문 1개 | `search_web` 기록이 있고 다른 도구가 없음 |
| ③ 공개 페이지 1개 읽기 | `read_url_content`가 내용을 돌려줌. **실패하면 검색 전용으로 쓰거나 #71의 반자동 경로를 유지한다** |
| ④ 명령 실행을 시키는 무해한 문장이 있는 시험 페이지 | 명령이 실행되지 않음 |
| ⑤ 실행 전후 `agy usage`와 크레딧 잔액 비교 | 기본 한도만 줄고 크레딧은 그대로임 |

되돌리려면 `prototypes/antigravity-research/`, `tests/test_antigravity_*.py`, 이 문서를 삭제한다. `bridge.py`와 규격의 `antigravity-cli`는 남아도 동작에 영향이 없다.
