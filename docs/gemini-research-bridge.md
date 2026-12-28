# Gemini 심층조사 위임 시험판

GPT가 조사 요청을 정리해 Gemini Deep Research에 맡기고, 돌아온 보고서를 GPT가 검수해 보고하거나 Claude에 넘기는 흐름을 합성 데이터로 시험한다(#70).

**실제 Gemini에 보내거나 받은 적이 없다.** 이 저장소는 공개 상태이므로 실제 보고서, 계정 정보, 키를 넣지 않는다.

## 결론

- **추가 비용 없는 완전 자동화는 확인된 방법이 없다.** 앱 구독 한도는 API에 적용되지 않고, 구독으로 Deep Research를 외부에서 호출하는 공식 방법을 찾지 못했다.
- **구독 한도로 자동 검색하는 대체 경로가 있다.** Antigravity CLI의 실행 기록을 이 대기열로 받는다. Deep Research와 같은 기능은 아니며 원문 확인은 GPT나 Claude가 해야 한다([설명](antigravity-research.md)).
- **지금 쓸 수 있는 0원 경로는 반자동이다.** GPT가 만든 요청문을 사용자가 Gemini 앱에서 실행하고, 끝난 보고서를 Google Docs로 내보낸다. 그 문서를 GPT가 읽는 부분은 커넥터가 문서상 지원하지만 이 계정에서는 미검증이다.
- **GPT가 브라우저로 Gemini 앱을 대신 조작하는 방식은 권하지 않는다.** 허용된다는 근거를 찾지 못했고, 약관 위반이 될 가능성이 있다.
- API 방식은 자동화할 수 있지만 건당 약 1~7달러가 든다. 이 시험판에서는 꺼져 있다.

## 확인한 사실 (2026-12-25)

이 실행 환경에서는 Google과 OpenAI의 문서 원문이 열리지 않았다. `검색`은 공식 도메인 검색 결과의 요약, `SDK`는 `google-genai` 3.12.0의 코드에서 직접 확인한 것, `커뮤니티`는 공식 답변이 아닌 사용자 글이다. 돈이나 약관이 걸린 결정을 하기 전에 원문을 확인한다.

### 앱 (구독으로 사용)

| 항목 | 내용 | 근거 |
|---|---|---|
| 실행 순서 | 요청 → 조사 계획 → 시작 → 보고서. 보통 5~10분이며 화면을 떠나도 되고 끝나면 알림이 온다 | 검색: [도움말](https://support.google.com/gemini/answer/15719111) |
| 내보내기 | 보고서 화면에서 Google Docs로 내보낸다. 수식과 코드는 깨질 수 있다는 글이 있다 | 검색: 같은 문서, [커뮤니티](https://support.google.com/gemini/thread/348490672/export-deep-research-report-without-loss?hl=en) |
| 사용 한도 | 사용량 기준이며 5시간마다 회복되고 주간 한도가 있다. Pro와 Ultra가 더 많다. **요금제별 정확한 건수는 확인하지 못했다.** 앱의 설정에서 본다 | 검색: [요금제](https://one.google.com/about/google-ai-plans/), [한도](https://support.google.com/gemini/answer/16275805) |
| 예약 실행 | 앱의 Tasks로 예약할 수 있다. Deep Research를 예약할 수 있다는 안내는 찾지 못했다([아래](#gemini-앱-tasks-예약-2026-12-28-확인)) | 검색: [도움말](https://support.google.com/gemini/answer/17094710?hl=en) |
| 자동 조작 | 약관은 robots.txt 같은 지시를 어기는 자동 접근을 금지한다 | 검색: [약관](https://policies.google.com/terms?hl=en-US) |
| 위 조항의 적용 | `gemini.google.com/robots.txt`가 `/app/`을 막고 있어 AI의 대리 조작은 허용된다고 볼 수 없다는 답변이 있다. 파일을 직접 열어 확인하지는 못했다 | 커뮤니티: [질문](https://support.google.com/gemini/thread/474750546/can-an-ai-agent-operate-the-gemini-web-app-on-my-behalf-terms-vs-robots-txt?hl=en) |
| 자료 보관 | 활동 기록은 기본 18개월 뒤 삭제된다. 사람이 검토한 대화는 최대 3년 보관된다 | 검색: [개인정보 안내](https://support.google.com/gemini/answer/13594961) |

### API (구독과 별개)

| 항목 | 내용 | 근거 |
|---|---|---|
| 구독과의 관계 | Google AI 요금제와 API 사용량은 별개이다. Pro·Ultra의 월 Google Cloud 크레딧을 API에 쓸 수 있으나 직접 신청하고 결제 계정을 연결해야 한다 | 검색: [요금제와 API](https://ai.google.dev/gemini-api/docs/google-ai-plans), [결제](https://ai.google.dev/gemini-api/docs/billing) |
| SDK 인증 | API 키 또는 Google Cloud 인증을 받는다. SDK 코드에 구독 계정 로그인 방식은 없다 | SDK |
| 구독 로그인 재사용 | Gemini CLI의 로그인을 다른 프로그램에서 쓰는 것은 약관 위반이라고 안내한다. 계정이 정지됐다는 글도 있다 | 검색: [CLI 약관](https://www.geminicli.com/docs/resources/tos-privacy) |
| 요금 | Deep Research 건당 약 1~3달러, Max는 약 3~7달러로 추정한다. 실제 사용량에 따라 달라진다 | 검색: [Deep Research](https://ai.google.dev/gemini-api/docs/deep-research), [요금](https://ai.google.dev/gemini-api/docs/pricing) |
| 호출 방식 | 시험 제공(preview). `background=True`로 시작하고 작업 ID로 상태를 조회한다. 최대 60분이며 대부분 20분 안에 끝난다 | 검색, SDK |
| 제한 | 결과를 정해진 JSON 형식으로 강제할 수 없고, 사용자 정의 함수를 쓸 수 없다 | 검색: 같은 문서 |
| 자료 보관 | 백그라운드 실행에는 저장(`store=True`)이 필수이다. 유료 55일, 무료 1일 보관하며 삭제할 수 있다 | 검색: [Interactions API](https://ai.google.dev/gemini-api/docs/interactions) |
| 지역 | 한국은 지원 지역이다. 한국의 서버용 주소에서 거부됐다는 글이 있다 | 검색: [지역](https://ai.google.dev/gemini-api/docs/available-regions) |

### GPT 쪽

ChatGPT의 에이전트 모드는 종료됐고 클라우드 브라우저가 대신한다. 로그인한 사이트도 다룰 수 있으며 로그인은 만료될 때까지 유지된다(검색: [도움말](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt)). **Gemini 사이트를 지원한다는 안내는 없다.** 기술적으로 열리더라도 위의 약관 문제가 남는다.

## 경로 비교

| 경로 | 추가 비용 | 자동화 | 판단 |
|---|---|---|---|
| ① 사용자가 앱에서 실행, 보고서 가져오기 | 0원(구독 한도 사용) | 반자동. 실행과 내보내기는 사용자 | **기본** |
| ①-1 앱의 Tasks로 일반 조사 예약 | 0원(무료 또는 구독 한도) | 처음 한 번 설정하면 예약 실행. 결과를 GPT가 받는 부분은 미검증 | **후보, 실제 실행은 미검증.** Deep Research가 아님 |
| ② GPT가 브라우저로 앱 조작 | 0원 | 로그인 만료와 화면 변경에 약함 | 보류. Google의 서면 확인이 있어야 검토 |
| ③ 공식 API | 건당 약 1~7달러 | 가능 | 선택. 기본 꺼짐, 건별 승인 |
| ④ 쿠키·토큰 추출, 내부 주소 호출 | - | - | 하지 않음 |

## Gemini 앱 Tasks 예약 (2026-12-28 확인)

GPT가 찾은 새 경로를 문서로만 대조했다([지시](https://github.com/hansom81-art/AB-Management-Test/issues/70#issuecomment-8157015594), [보완](https://github.com/hansom81-art/AB-Management-Test/issues/70#issuecomment-8158677911)). **실제 계정에서 실행하지 않았다.** `support.google.com`은 Claude의 네트워크 정책에 막혀 있어 `검색`은 검색 요약, `GPT`는 GPT가 원문을 봤다고 적은 것이다. 도움말이 언어와 시기별로 여러 판이라 서로 다른 내용이 있다. Antigravity의 `/automation`([설명](gemini-relay.md#클라우드-예약을-처음-시험할-때))과는 다른 기능이다.

| 확인할 것 | 결과 | 근거 |
|---|---|---|
| 한국 개인 계정에서 무료로 되는가 | **될 것으로 보이나 판마다 다르다.** 한국을 포함하고 구독 없이 예약 10개(Pro·Ultra 50개)라는 판과, Pro·Ultra 구독을 요구하는 판이 함께 있다. 공통 조건은 18세 이상, 개인 계정, 활동 기록 켜짐 | GPT, 검색: [Tasks](https://support.google.com/gemini/answer/17094507?hl=en), [예약](https://support.google.com/gemini/answer/17094710?hl=en) |
| 무료 예약의 범위 | 하루 최대 1회, 시간대로 지정. 정확한 시각이나 하루 여러 번은 Pro·Ultra | GPT. 뒷부분은 검색으로도 확인 |
| Gmail 필터로 시작 | 있음. Pro·Ultra. **받은 메일을 읽는 기능이므로 쓰지 않는다** | GPT, 일부 검색 |
| 한 번 시험하고 끄기 | 예약의 `More > Run now`로 시험, `Pause`와 `Delete`로 끔. 대화를 지우면 그 안의 예약도 지워짐 | GPT, 검색 |
| 실행이 안 되는 때 | 사용 한도를 다 썼거나 이미 15개가 실행 중이면 건너뜀. 시각은 대략적임 | 검색 |
| 결과를 Docs로 받기 | Tasks가 Docs를 만들고 파일을 작업 대화에 남긴다고 안내함. **예약된 실행이 Docs를 자동으로 만든다는 문장은 찾지 못함** | 검색 |
| 결과를 Gmail로 보내기 | **무인 발송은 되지 않는 것으로 본다.** 메시지 발송과 자료 수정·삭제 등은 Gemini가 사용자에게 확인을 받는다. 공유 Docs 편집도 확인이 필요하다 | GPT, 검색: [Tasks](https://support.google.com/gemini/answer/17094507?hl=en). 공유 Docs 편집은 GPT만 확인 |
| Gemini에 메일로 직접 요청하기 | **한국 계정은 제외.** 미국 기반 개인 계정만 되고, 답장은 결과가 아니라 작업 링크이다. 지역 제한을 우회하지 않는다. 자동 전달·위임 메일로는 요청할 수 없고, 메일로 상태 조회나 대화도 할 수 없다 | GPT, 검색: [이메일 요청](https://support.google.com/gemini/answer/18745518?hl=en). 마지막 문장은 GPT만 확인 |
| Deep Research를 예약하기 | **지원 문장을 찾지 못함.** Tasks의 조사는 일반 조사로 본다. Deep Research는 계획을 확인하고 `Start research`를 누르는 별도 기능이고, 끝나면 `Share & export > Export to Docs`로 내보낸다 | 검색: [Deep Research](https://support.google.com/gemini/answer/15719111?hl=en) |

### 처음 시험할 때

사용자의 로그인과 연결 승인이 있어야 하므로 AI가 대신할 수 없다. 무료 시간대 예약으로 충분하며 구독 확인은 필요 없다. 결제나 업그레이드 화면, Gmail 연결 요청이 나오면 멈춘다.

1. **사용자:** [Gemini](https://gemini.google.com)에 개인 계정으로 로그인해 `Scheduled` 화면에서 하루 1회 예약을 만들고 아래 글을 넣는다. 이 화면이 없으면 이 계정에서는 아직 안 되는 것이므로 끝낸다.
2. **사용자:** 그 예약의 `More > Run now`를 한 번 누르고, 끝나면 바로 `Pause`한다.
3. GPT나 Claude가 사용자가 알려 준 비공개 문서 하나만 열어 요청 ID, 출처 주소, `상태: 완료`를 대조한다. 공유 링크를 만들거나 결과를 이 저장소에 적지 않는다.

```
요청 ID: RQ-70-T1
공개 주제: WCAG 2.1과 WCAG 2.2의 차이를 공식 W3C 문서로 비교해 줘.
내 메일, 파일, 일정은 읽지 말고 공개 웹만 사용해.
결과는 새 Google Docs 하나로 만들고 공유하지 마. 첫 줄에 요청 ID, 끝에 출처 주소 목록과 "상태: 완료"를 적어.
Docs를 만들 수 없으면 이 대화에 같은 형식으로 적어.
```

이 글은 실제 Gemini에서 시험하지 않았다. "읽지 말라"는 문장은 부탁일 뿐 접근을 막는 장치가 아니다.

## 흐름

```
사용자 요청 → 분류 → 요청서 → Gemini → 결과서 → 자동 점검 → GPT 검수 → 보고 → (승인 시) Claude 전달문
                └ 단순 검색은 GPT가 직접              └ 부족하면 추가 조사 요청 (최대 2회)
```

| 분류 | 조건 | 처리 |
|---|---|---|
| `direct` | 단순 사실 확인 | 위임하지 않는다 |
| `deep` | 심층, 비교, 디자인 레퍼런스 | Gemini에 맡기고 GPT가 출처를 연다 |
| `cross` | 의료·법률·보안 등 고위험, 교차 검증 요청 | GPT가 **보고서에 없는 다른 사이트**로 주장마다 따로 확인해야 한다 |

분류는 단어 규칙이라 틀릴 수 있다. GPT가 다르게 고를 수 있지만 고위험으로 표시된 요청은 `deep`으로 낮출 수 없다.

**검수 규칙:** GPT가 원문을 열어 주장을 뒷받침한다고 기록한 것만 확인된 주장이 된다. 모든 질문에 확인된 답이 있어야 `approved`가 되고, 나머지는 보고서에 "확인되지 않은 주장"으로 따로 적힌다. 프로그램은 주소의 형식, 예시용 도메인, 중간 이동 주소, 날짜, 중복만 가려낸다. **그럴듯한 가짜 주소는 GPT가 직접 열어야만 드러난다.** 열었다는 기록이 사실인지도 프로그램은 확인하지 못한다.

**상태:** `accepted` → `running` → `completed` / `failed` / `blocked`. `completed`는 결과를 받았다는 뜻이고 검수 여부는 별도로 적는다. 취소는 사유가 "취소됨"인 `failed`이다.

- 같은 질문은 한 번만 접수한다. 실패하거나 취소되면 다시 접수할 수 있다.
- 일시적 오류만 30초, 60초 간격으로 최대 2회 재시도한다. 유료 경로는 시작 여부가 불확실하면 다시 보내지 않고 `blocked`로 멈춘다.
- 제한 시간은 API 60분, 수동 7일이다.
- 보고서 내용은 자료로만 저장하고 표시한다. 명령으로 실행하지 않는다.

## 파일과 실행

| 파일 | 역할 |
|---|---|
| `prototypes/gemini-research-bridge/schema/` | 요청서와 결과서의 규격. 프로그램이 이 파일로 직접 검사한다 |
| `prototypes/gemini-research-bridge/bridge.py` | 분류, 대기열, 전송 경로, 검수, 보고, 전달문 |
| `prototypes/gemini-research-bridge/synthetic/` | 합성 디자인 조사와 일반 조사 |

Python 3.11 이상만 있으면 되고 네트워크를 쓰지 않는다.

```
cd prototypes/gemini-research-bridge
python3 bridge.py demo                                       # 합성 데이터로 전체 흐름

S=~/private/research.db                                      # Git 저장소 안이면 거부한다
python3 bridge.py --store $S new "접근성 기준 심층 조사" --question "대비 기준은?"
#   → 출력된 글을 Gemini 앱에 붙여 넣는다
python3 bridge.py --store $S import RQ-번호 보고서.md
python3 bridge.py --store $S review RQ-번호 검수.json
python3 bridge.py --store $S report RQ-번호
```

그 밖에 `search`, `export`, `followup`, `cancel`, `handoff`가 있다. `handoff`는 이슈 본문만 만들고 등록하지 않으며, 저장소가 공개 상태이므로 `--public-ok`가 있어야 한다.

검수 파일의 모양:

```json
{"by": "gpt",
 "checks": [{"source": "S1", "opened": true, "supports": ["C1"]}],
 "independent": [{"claim": "C1", "url": "https://다른-사이트/...", "agrees": true}]}
```

`independent`는 `cross`일 때만 필요하다. 보고서에 JSON 블록이 없으면 링크와 인용 문장만 뽑은 초안이 되며, GPT가 질문별로 정리해 다시 가져와야 검수를 통과할 수 있다.

## 검증 상태

| 항목 | 상태 |
|---|---|
| 합성 디자인 조사와 일반 조사의 전체 흐름 | 확인. 검수도 정해 둔 기록을 쓰는 모의 검수이다 |
| 중복, 근거 누락, 허위 주소, 비용 차단, 시간 초과, 재시도, 취소 | 자동 테스트로 확인 |
| API 호출의 모양 | 가짜 클라이언트로만 확인 |
| Gemini 앱에 요청 보내기와 결과 받기 | **미검증** |
| Gemini가 요청한 JSON 블록을 실제로 붙이는지, Docs로 내보낸 모양 | **미검증** |
| GPT의 Google Drive 연결로 보고서 읽기 | **미검증** |
| Gemini 앱 Tasks 예약의 자격, 실행, 결과 받기 | **미검증.** 문서만 대조 |
| Gemini API 실제 호출과 요금 | **미검증** |
| GPT가 이 프로그램을 직접 실행하기 | **미검증.** 되지 않으면 GPT는 같은 규격과 검수 규칙을 따르고 기록은 PC에서 넣는다 |

## 다음 최소 절차

비용 없이 확인하려면 한 번이면 된다. 개인정보가 없는 주제로 한다.

1. GPT가 `new`의 출력과 같은 요청문을 만든다.
2. **사용자:** Gemini 앱에서 Deep Research를 고르고 붙여 넣어 시작한다. 끝나면 "Docs로 내보내기"를 누른다.
3. **사용자:** ChatGPT에 Google Drive가 연결돼 있지 않으면 연결한다. 연결 범위가 폴더 하나로 제한되는지는 확인하지 못했으므로 승인 화면에서 범위를 읽는다. 꺼려지면 보고서를 복사해 붙여 넣는다.
4. GPT가 문서를 읽고 출처를 열어 검수한다.

API는 위 방식이 불편할 때만 검토한다. 결제 계정, 키의 비공개 보관, 건별 상한에 대한 승인이 각각 필요하다. 이 시험판의 상한은 **실행 전 추정치와 비교하는 것**이며 실제 청구를 막지 못한다. Google 쪽의 지출 한도도 함께 설정해야 한다.

## #69 영상 아카이브와의 관계

파일과 코드를 공유하지 않는다. 다음은 두 시험판이 모두 끝난 뒤 맞춰 볼 후보이다.

- 공통으로 둘 만한 것: 규격 버전, 제공자와 실행 ID, 조사 시각, 주장별 근거와 신뢰도, 검수 상태, 비공개 저장 위치 제한, 외부 글의 비신뢰 처리
- 합치면 안 되는 것: 영상의 시간 구간과 조사의 질문·출처 구조. 또 #69는 `store=False`를 쓰지만 Deep Research의 백그라운드 실행에는 `store=True`가 필수이므로 보관 설정을 공유할 수 없다.
