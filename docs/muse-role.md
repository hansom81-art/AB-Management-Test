# Meta Muse 조사와 맡길 역할

GPT, Claude, Gemini와 함께 쓸 때 Muse에 무엇을 맡길지 정하기 위한 조사이다(#216, 2026-12-27 UTC). Muse VM의 연결은 [우편함](muse-mailbox.md)과 #212, 영상 아카이브는 #214가 맡는다.

**결론:** Muse는 핵심 경로에 넣지 않는다. 먼저 시험할 역할은 **공개 자료의 예약 동향 추적**이고, 그다음은 **로그인이 필요 없는 공개 화면의 실사용 검수**이다. 영상 분석, 코드 작업, 상태 감시는 기존 경로를 쓴다. 우리 계정의 Muse로 직접 시험한 것은 아직 없다.

## 조사 방법과 믿을 수 있는 정도

Google의 Deep Research 제품이 아니라 **일반 다중 출처 조사**이다. Claude가 검색하고, 찾은 공개 원문을 Gemini가 [중계](gemini-relay.md)로 읽었다.

| 표시 | 뜻 |
|---|---|
| **G** | Gemini가 그 주소를 연 기록이 있음 |
| **V** | Gemini에 영상을 보낸 사용 기록이 있음 |
| **S** | Claude가 검색 요약만 봄. 원문은 열지 못함 |
| **P** | GPT가 원문을 직접 열어 대조했다고 답함([Q-216-1](https://github.com/hansom81-art/AB-Management-Test/issues/216#issuecomment-8152629658), 2026-12-28) |
| **추정** | 위의 사실로 내린 판단 |

- Claude의 환경에서는 외부 사이트가 막혀 있어 **Claude는 어떤 원문도 직접 열지 못했고 영상도 보지 못했다.** G와 V도 Gemini의 답이며, GPT가 원문과 대조한 항목에만 P를 붙였다.
- 이름이 같은 밴드, 음반과 다른 회사의 제품은 뺐다. 같은 Meta 제품인 **Muse Spark**(모델)와 **Muse Code**(코딩 도구)도 이 문서의 Muse(개인 에이전트)와 다르다.

## 확인한 사실

| 항목 | 내용 | 근거 |
|---|---|---|
| 출시 | 2026-09-08 미국. 발표문은 12-18에 갱신됨 | G [Meta 발표](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/) ([실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037337401)) |
| 한국 | 2026-12-10 정식 출시 | G [이랜서 후기](https://www.elancer.co.kr/blog/detail/1234)(2026-12, 정확한 날짜 없음, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037539950)), S [Korea Times](https://www.koreatimes.co.kr/business/tech-science/20261210/metas-muse-enters-korea-as-ai-agent-race-heats-up) |
| 독립 실행 | 사용자마다 브라우저가 있는 클라우드 컴퓨터(Muse Secure VM). 앱을 닫아도 계속 작업 | G·P Meta 발표 |
| 승인 | 메일 발송, 구매 같은 민감한 작업 전에 확인. 별도 감시 에이전트(Sentinel)가 승인해야 외부와 통신 | G·P Meta 발표. Meta의 주장이며 독립 검증은 찾지 못함 |
| 비용 | 무료(주간 한도). Power 월 20달러에 주 5억 토큰, Maximum 월 100달러에 주 30억 토큰 | G·P [Meta 도움말](https://www.meta.com/help/subscriptions/1021145227643680/)("2주 전 갱신", [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037413142)) |
| 무료 한도의 크기 | 공식 숫자를 찾지 못함. 후기는 주 약 1억 토큰(비공식) | G 이랜서 후기 |
| 원화 요금 | 제3자 글로는 **웹 24,000원/119,000원, 앱 29,000원/149,000원.** 실제 결제 화면은 미확인. 앞의 값이 나온 영상은 앱 화면으로 적혀 있어 이 구분과 맞지 않음 | P [웹](https://webdoumi.com/web/meta-muse-token-usage-wd/), P [앱](https://techers.kr/meta-muse-korea-signup-guide/), V [영상 구간](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038025315), S [Retail News](https://retailnews.asia/meta-rolls-out-muse-ai-agent-in-korea-with-paid-tiers-from-29000-won) |
| 학습 사용 | 기본으로 켜짐. 설정에서 끌 수 있음 | G [DataCamp](https://www.datacamp.com/tutorial/meta-muse-tutorial)(2026-10-26, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037919247)), 이랜서 후기 |
| 커넥터 | Gmail, Google Calendar 등. **Meta가 만든 YouTube 커넥터는 없음.** 제3자 글의 내용이며 직접 시험하지 않음. GitHub는 기본 제공이라는 글과 아직이라는 글이 엇갈리고 GPT도 확인하지 못함 | G·P [커넥터 목록](https://postfa.st/blog/meta-muse-connectors-list)(2026-12-13, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038325077)), 이랜서 후기, S 검색 |
| 보안 사고 | 2026-09 Mac 앱의 결함으로 같은 PC의 악성코드가 Muse 세션을 빼앗을 수 있었음. 이후 수정됨 | G [Cybersecurity News](https://cybersecuritynews.com/metas-muse-ai-agent-0-day-vulnerability/)(2026-09-22, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037576748)), 수정은 S [Gizmodo](https://gizmodo.com/meta-just-patched-a-major-zero-day-vulnerability-in-its-muse-ai-assistant-2000815429) |

### 실제 사용 사례

영상은 게시일을 확인하지 못했다. 원문이나 화면에 나온 결과만 적는다.

| 출처 | 잘된 것 | 안 된 것 |
|---|---|---|
| V 한국어 [설정부터 앱 만들기까지](https://www.youtube.com/watch?v=cC66MubP7Xw) ([전체](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037505190), [구간](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037993878)) | 매일 8시 뉴스 예약과 취소, G마켓·11번가 가격 비교, 기록용 앱 만들기 | 쿠팡은 접속 거부, 네이버 쇼핑은 본인확인에서 막힘 |
| V 한국어 [설치부터 활용까지](https://www.youtube.com/watch?v=PonTdomuW5E) ([전체](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037412789), [구간](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037877578)) | Drive의 일정표를 읽어 알림 16개 등록, 아침 뉴스 요약 | 알림과 가격은 다시 확인하라고 안내 |
| V 영어 [hands on review](https://www.youtube.com/watch?v=q_PKk3MiR9Y) (3개 구간: [기부](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037877245), [금액](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038295348), [매물](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037877075)) | 브라우저 조작, 500달러 미만 매물 찾기 | 5달러 기부의 승인 화면에 예상 총액이 10달러로 나옴. 이유는 미확인 |
| V 영어 [I Tried Meta's New AI Agent](https://www.youtube.com/watch?v=md1dIsBqRh8) ([구간](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038324149)) | 항공권 조사, 판매자에게 보낼 글과 메일 초안 | 협상은 이 구간에서 초안까지만 보임 |
| G [SBS 비교 시험](https://premium.sbs.co.kr/article/y0F3ctfrqO)(2026-12-24, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037539315)) | 12문항에서 세세한 조건을 가장 잘 맞추고 권한을 묻는 정도도 적당했다는 평가 | 구체적 실패는 글에 없음 |
| G [TechRadar](https://www.techradar.com/ai-platforms-assistants/metas-chief-ai-officer-says-its-muse-ai-can-save-you-usd1-000-i-tried-it-myself-and-saved-just-usd35)(2026-09-24, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038537930)) | 안 쓰는 구독 찾기 | 목표 1,000달러 중 35달러만 절약 |
| G [Lenny's Newsletter](https://www.lennysnewsletter.com/p/muse-review-the-personal-ai-agent)(2026-09-16, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038456100)) | 일정 정리, 가족용 PDF | 운동화 구매는 "not great" |
| G DataCamp가 인용한 다른 매체 | - | 항공권 예약 중 CAPTCHA에서 30분 실패(Slate), Amazon 차단(CNN) |
| S [파이낸셜포스트](https://www.financialpost.co.kr/news/articleView.html?idxno=307032) | - | "그럴듯하게 말하는 것과 실제로 완료한 것은 다르다" |

**되풀이된 점:** 읽고 모으고 초안을 쓰는 일은 잘된다. 자동 접속을 막는 사이트, 본인확인, 결제에서 멈춘다. 완료했다는 말은 결과로 다시 확인해야 한다.

## 기존 AI와 비교한 역할

판단 칸은 추정이다.

| 업무 | Muse | 이미 있는 것 | 판단 |
|---|---|---|---|
| 동향 추적 | 예약 실행을 화면에서 확인(V). 무료 한도 사용. 원본 자료의 형태가 바뀌면 조용히 나빠질 수 있음(G [DEV](https://dev.to/ying_liao_0a481102ff971b4/automating-real-work-with-muse-connectors-scheduled-tasks-58co), 9-30, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037539417)) | Claude 검색 + Gemini 읽기. 검증됐지만 Claude 한도를 씀 | **1순위 시험** |
| 실사용 검수 | 코드를 모르는 외부 사용자처럼 화면을 조작 | GitHub Actions의 브라우저 시험. 같은 조건을 정확히 반복 | **2순위 시험.** 정해진 검사는 기존 것, 헷갈리는 곳 찾기만 Muse |
| 영상 링크 접수와 보관 | YouTube 커넥터 없음(G). 본 영상들에 YouTube 분석 시연이 없음(V) | Gemini 중계와 #214 접수대 | **3순위 확인.** 실패하면 제외 |
| 웹 조작 | 공개 검색과 비교는 됨. 막는 사이트가 많음 | 없음 | 필요할 때만. 결제, 게시, 예약은 맡기지 않음 |
| 독립 실행, 코드 | 켜 둔 PC가 필요 없는 컴퓨터 | Claude 클라우드 세션, GitHub Actions | 중복. 맡기지 않음 |
| 상태 감시, 배정, 여러 AI 토론 | [영상](https://www.youtube.com/shorts/3KURpSslRBY)에 GPT와 Claude를 부르는 시연은 있음(V, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038294831)). 비용과 품질 근거는 없음 | NEXUS, 예약 점검, 이슈 통신 | 중복. Room 보류(#141) 유지 |

**나눠 맡는 방법(추정):** GPT는 지시와 검수, Claude는 구현과 검증, Gemini는 영상과 원문 읽기, Muse는 공개 자료를 정해진 시각에 모으는 일. Muse의 결과는 자료일 뿐이며 Claude나 GPT가 출처를 확인한 뒤에만 쓴다.

**권한 경계:** 개인·병원 자료, 개인 Gmail, 결제 수단, 소유자의 GitHub 토큰을 연결하지 않는다. 권한은 `항상 묻기`, 학습 사용은 끔으로 둔다. Sentinel이 숨긴다는 것은 Muse에 연결한 계정의 인증정보이다. VM에 직접 로그인한 다른 AI의 인증 파일까지 보호되는지는 확인하지 못했다.

## 시험할 업무 3개

#212의 왕복이 확인된 뒤 시작한다. 모두 공개 자료, 무료 한도, 로그인 없음이 조건이다. 결제나 새 권한을 요구하거나 주간 한도의 30%를 넘으면 멈춘다. 숫자는 처음 정하는 기준이며 공식 값이 아니다.

| 업무 | 방법 | 성공 기준 | 비교 대상 |
|---|---|---|---|
| 1. AI 동향 브리핑 | 같은 주제를 5일 동안 매일 같은 시각에 예약. 항목마다 주소와 게시일 | 5회 중 4회 이상이 15분 안에 도착, 주소 90% 이상이 열리고 내용과 일치, 게시일 오류 5% 이하, 중복 0건, 설정 뒤 사용자 조작 0회 | 같은 날 Claude 검색 + Gemini 읽기의 결과와 걸린 시간 |
| 2. 공개 화면 검수 | 합성 자료로 만든 시험 화면에 결함 5개를 넣고 위치를 알리지 않음. 결함 없는 화면도 하나 줌 | 5개 중 4개 이상 발견, 거짓 지적 1개 이하, 찾은 것마다 재현 순서, 하지 않은 일을 했다고 한 것 0건 | 같은 화면의 GitHub Actions 브라우저 시험 |
| 3. 공개 영상 5개 정리 | 쇼츠 2개, 일반 3개(외국어 1개 이상). 장면마다 시각과 문구 | 문구의 80% 이상이 중계의 `verify`에서 `구간 확인`, 보지 못한 영상은 못 봤다고 답함 | 같은 영상의 Gemini 중계 결과 |

1이 실패하면 Muse를 정기 업무에 쓰지 않는다. 2나 3이 실패하면 그 역할만 뺀다. 결과는 GPT가 원본과 대조한다.

**시작 전에 바꿀 것(2026-12-28):** #292부터 Gemini 중계는 [정해진 시험 자료](gemini-relay.md)만 받는다. 그래서 1의 비교 대상은 Claude 검색과 GPT의 원문 대조로 바꾼다. 3은 `verify`로 채점할 수 없으므로 무료이고 안전한 채점 방법이 확인될 때까지 **보류**한다. 역할 순위는 그대로이다. GPT도 바꿀 근거가 부족하다고 답했다.

## Deep Research를 자동으로 돌릴 수 있는가

기존 구독만으로 무인 실행하는 공식 경로는 **찾지 못했다.**

- Google AI 구독에는 Deep Research 같은 에이전트의 **전용 할당량**이 없고 유료 키가 필요하다: "Google AI plans do not include subscription quota for agents like Deep Research" (G [요금제와 API](https://aistudio.google.com/docs/google-ai-plans), [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037576914)).
- **정정(2026-12-28):** 구독에 API 혜택이 아예 없는 것은 아니다. Pro·Ultra에는 월 API 크레딧이 있다(P, 같은 문서). 위 실행에서 Gemini가 크레딧 금액($10, $40/$100)을 구독 요금으로 적었는데 저장소의 기록과 대조하지 않아 빠졌다. 쓰려면 유료 결제를 연결해야 하고 먼저 충전하거나 추가 비용이 생길 수 있으므로 **사용자의 비용 승인 없이 켜지 않는다.** 조건은 [영상 아카이브 문서](video-archive.md)의 `Google AI 구독` 줄에 있다.
- 앱의 Deep Research는 [사람이 시작한다](gemini-research-bridge.md).
- **새 후보:** Gemini API의 Managed Agents는 예약 실행을 지원하고 결제 없는 프로젝트에서도 시험할 수 있다(G [Google 글](https://blog.google/innovation-and-ai/technology/developers-tools/expanding-managed-agents-gemini-api-3-6-flash-hooks/), 2026-07-28, [실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52038294904)). Deep Research에 적용된다는 말은 없다. 우리 무료 키의 Google 검색은 이번에도 429였으므로([실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037877789)) 검색까지 되는지는 미검증이다.

## 근거로 쓰지 않은 것

| 자료 | 이유 |
|---|---|
| Meta의 보안 설명 글과 보안 안내, CNN, 파이낸셜포스트 | Gemini가 페이지를 열지 못함. 위에 S나 재인용으로 표시한 것만 씀 |
| 영상 3개의 전체 답([1](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037413025), [2](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037505016), [3](https://github.com/hansom81-art/AB-Management-Test/actions/runs/52037993534)) | 영상을 사용한 기록이 없는 `unproven`. 1과 2는 구간을 잘라 다시 물어 그 구간만 씀. 3은 뺌 |
