# 하루 업무일지: ChatGPT 채팅에서 AB WORKSPACE까지

휴대폰의 ChatGPT 채팅 하나에 업무, 사진, 음성, 개인적인 질문을 섞어 말하면 업무 내용만 골라 [AB WORKSPACE](workspace.md)의 업무 현황, 프로젝트, 후속 일정으로 옮기는 방법이다(#169).

날짜 제목의 채팅을 날짜별로 쌓고 달력까지 잇는 다음 단계는 [work-records.md](work-records.md)에 있다(#281).

**지금은 지어낸 자료로만 작동하는 시험판이다. 완전 자동이 아니다.** 실제 업무 자료는 받는 프로그램이 거부한다. 이 저장소는 공개이므로 업무 원문, 사진, 이름을 넣지 않는다.

## 결론

- **외부 프로그램이 개인 ChatGPT 채팅의 전체 메시지, 사진, 음성을 읽는 공식 방법은 찾지 못했다.** 그래서 채팅 밖에서 가져오지 않고, 그 채팅의 GPT가 업무만 골라 비공개 Drive 폴더에 저장한다.
- 하루에 필요한 말은 한 문장이다: **"오늘 업무일지 마감"**.
- 이 말까지 없앨 후보는 채팅 안에 만드는 예약 작업이다. 실제로 확인하기 전에는 자동이라고 하지 않는다.

## 확인한 사실 (2026-12-26)

OpenAI와 Google의 도움말은 이 실행 환경에서 열리지 않아 **공식 도메인 검색 결과의 요약**으로 확인했다.

| 알아본 것 | 결과 | 근거 |
|---|---|---|
| 채팅 전체를 읽는 API | 개인 계정용은 찾지 못함. 웹에서 직접 요청하는 데이터 내보내기만 있음 | [내보내기](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) |
| 예약 작업이 그날의 채팅을 읽는가 | **채팅 안에 만든 작업**은 그 채팅으로 돌아와 기존 맥락을 쓴다고 안내한다. 따로 만든 작업은 매번 새 채팅에서 시작한다 | [예약 작업](https://learn.chatgpt.com/docs/automations) |
| 위 안내의 신뢰도 | 다른 채팅으로 가거나 요약된 옛 맥락을 받았다는 이용자 글이 있다 | [글 1](https://community.openai.com/t/scheduled-monitor-results-moved-to-a-separate-chat-how-to-verify-the-destination/1410562), [글 2](https://community.openai.com/t/possible-regression-scheduled-tasks-lost-access-to-recent-project-conversations-worked-in-october/1415103) |
| 예약 작업이 혼자 저장하는가 | 외부 자료를 바꾸는 동작은 승인을 기다리며 멈출 수 있다 | [예약 작업](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt) |
| GPT의 Drive 저장 | 지원하며 실행 전에 확인을 물을 수 있다. #83에서 실제로 저장한 기록이 있다 | [Drive 앱](https://help.openai.com/en/articles/10948259-google-drive-app-with-sync-self-service-setup) |
| 프로젝트 | 같은 프로젝트의 다른 채팅을 참고할 수 있지만 전체 원문을 준다는 뜻은 아니다. 휴대폰에서 채팅과 프로젝트 메뉴를 고정할 수 있다 | [프로젝트](https://help.openai.com/en/articles/10169521-projects-in-chatgpt) |
| Library | 올린 사진과 문서가 자동 저장된다. 음성은 언급이 없다. 원문 저장소로 쓰지 않는다 | [Library](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt) |
| 새 파일만 찾기 | Drive API의 변경 조회가 지원한다. Claude의 Drive 연결에서는 고친 시각으로 찾는 것을 실제로 확인했다 | [변경 조회](https://developers.google.com/workspace/drive/api/guides/manage-changes) |

## 흐름과 각 구간의 상태

```
ChatGPT 프로젝트의 그날 채팅 ─"오늘 업무일지 마감"→ GPT가 업무만 골라 JSON 저장
  → 비공개 Drive 수집함 → daily.py → private.json(본인용) ─승인한 것만→ workspace.json(팀용) → AB WORKSPACE
```

| 구간 | 상태 |
|---|---|
| 섞인 대화에서 업무만 고르기 | 합성 대화 하루 치를 **실제 ChatGPT**(일반 모바일 채팅)가 정리한 결과가 예시와 같은 업무 5건, 같은 상태·담당·예정일·제외 메시지였다. 말하지 않은 완료일 "오늘"을 하나 적어, 프로그램이 받지 않게 고쳤다. 1회 시험이다 |
| GPT가 Drive에 저장 | 2026-12-26에 비공개 폴더에 저장된 것을 Claude가 내려받아 확인([파일](../prototypes/work-journal/synthetic/gpt/journal-2026-03-04-001.json)). GPT는 승인 요청을 보지 못했다고 답함. **예약 작업의 무인 저장은 미확인** |
| Drive에서 읽기 | 무인으로 시작된 Claude 세션이 비공개 폴더의 합성 파일을 찾고 내려받아 원본과 같음을 확인 |
| 정리, 중복, 정정, 상충, 누락 | 합성 자료로 확인. `tests/test_work_journal.py` |
| AB WORKSPACE에 표시 | 합성 결과를 넣은 [공개 시험판](https://hansom81-art.github.io/AB-Management-Test/workspace/#work) |
| 매일 밤 자동으로 읽기 | **만들지 않음.** Claude의 예약 실행으로 할 수 있을 것으로 보이나 시험하지 않았다 |
| 실제 자료를 앱에 자동 반영 | **없음.** 로그인과 서버 측 권한이 있는 비공개 앱이 먼저 필요하다([workspace.md](workspace.md#팀-공유를-시작하기-전에)) |

## 사용 방법

1. [지침](../prototypes/work-journal/instructions.md)을 ChatGPT 프로젝트에 한 번 붙여넣고 프로젝트를 고정한다.
2. 날마다 채팅 하나에 자유롭게 말한다.
3. 끝에 "오늘 업무일지 마감"이라고 말한다. 중간에 남기려면 "업무 저장"이라고 한다.

매 메시지마다 저장하게 하지는 않았다. 저장할 때마다 승인 창이 뜰 수 있고, 뒤에 나온 정정이 앞의 저장과 어긋나기 쉽다.

```
python3 prototypes/work-journal/daily.py 수집함폴더 결과폴더 [--shared 승인목록.json]
```

종료 코드 1은 실패했거나 빠진 것이 있다는 뜻이다. 매번 모든 파일로 처음부터 다시 만들기 때문에 몇 번을 실행해도 결과가 같고, 빠진 파일은 넣고 다시 실행하면 채워진다.

| 결과 파일 | 내용 |
|---|---|
| `private.json` | 모든 기록, 인용한 말, 바뀐 이력, 후속 일정, 보류, 실패, 날짜별 누락 |
| `workspace.json` | 사람이 승인한 기록만. 인용한 말은 뺀다. 승인하지 않으면 비어 있다 |
| `current.json` | 지난 업무의 제목과 id. 수집함에 넣어 두면 다음 날의 GPT가 같은 업무로 이어 쓴다. 넣는 일은 아직 자동이 아니다 |

공개 시험판의 예시를 다시 만들 때:

```
python3 prototypes/work-journal/daily.py prototypes/work-journal/synthetic/inbox /tmp/journal --shared prototypes/work-journal/synthetic/shared.json --demo docs/workspace/journal.js
python3 -c "import sys, pathlib; sys.path.insert(0, 'scripts'); import dashboard_version as d; d.main(pathlib.Path('docs/workspace'))"
```

## 정리 규칙

GPT가 잘못 적을 수 있다고 보고 프로그램이 다시 확인한다.

| 상황 | 처리 |
|---|---|
| 개인적인 말, 인사 | 메시지 번호만 받는다. 내용은 저장하지 않는다 |
| 모든 메시지를 다뤘는가 | 업무에도 제외 목록에도 없는 번호, 건너뛴 파일 번호, 마감하지 않은 날을 알린다 |
| "다 됐나?", "끝난 것 같은데", 사진만 있음 | 완료로 적혀 와도 **확인 필요**로 바꾼다 |
| 담당자와 조치한 사람 | 인용한 말에 이름이 있고 추측이 아닐 때만 받는다. 아니면 미상 |
| "내일", "다음 주 월요일", "3월 10일" | 그날을 기준으로 다시 계산해 GPT의 날짜와 비교한다. 다르면 미확정 |
| 인용한 말에 없는 날짜 | 받지 않고 미확정으로 둔다 |
| "금요일쯤", "월말", "금요일" | 미확정. 일정의 맨 뒤에 "날짜 미확정"으로 보인다 |
| 같은 제목의 다음 진행 | 한 업무로 잇고 이력을 남긴다 |
| 날짜나 담당이 전과 다름 | 바꾸지 않고 상충으로 표시한다. 정정이라고 적힌 것만 바꾼다 |
| 같은 장비, 다른 제목 | 합치지 않고 "같은 업무일 수 있음"으로 표시한다 |
| 전화번호, 환자, 비밀번호 같은 표현 | 그 항목 전체를 받지 않고 이유만 남긴다 |
| 읽을 수 없는 파일이나 항목 | 그것만 실패로 남기고 나머지는 처리한다 |

일정은 앱 안에만 둔다. 외부 캘린더는 바꾸지 않는다.

## 한계

- GPT가 업무를 개인적인 말로 잘못 분류하면 알 수 없다. 저장할 때 알려 주는 제외 건수로만 짐작할 수 있다.
- 인용한 말이 실제 채팅과 같은지는 채팅 원문이 없어 확인할 수 없다. 합성 시험에서만 대조했다.
- 메시지 번호는 GPT가 센다. 채팅이 길면 틀릴 수 있고, 틀리면 누락이나 겹침으로 나온다.
- 사람 이름과 사진 속 개인정보는 자동으로 찾지 못한다.
- 말한 음성과 사진은 OpenAI로, 저장한 파일은 Google로 전송된다. **실제 병원 업무에 쓰기 전에 기관의 승인이 필요하다.**
