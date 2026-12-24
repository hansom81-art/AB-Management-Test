# 업무 ID와 이슈 사이의 중복 확인

`CCR_TRIGGER_EVENT`가 `issues.opened`인 세션에만 적용한다. N은 `CCR_TRIGGER_ISSUE_NUMBER`이다. 규약은 `docs/work-id.md`에 있다.

1. `agent_run.py claim` 직후, 작업 전에 `python3 scripts/agent-run/work.py check --issue N`을 실행하고 `decision`을 따른다.
   - `proceed`: 작업한다. `also_running`에 이슈가 있으면 그 기록과 PR을 읽고 겹치는 파일을 피한다.
   - `duplicate`: 작업하지 않는다. 이번 이슈에 `of` 이슈의 링크와 상태를 남기고 `finish --issue N failed --reason "중복: #번호"`로 끝낸다.
   - `review`: 후보 이슈를 읽는다. 다른 업무가 분명하면 근거를 남기고 진행한다. 같은 요청이면 `duplicate`처럼 처리한다. 판단할 수 없으면 `blocked`로 끝낸다.
   - `refuse`: 작업하지 않고 `blocked`로 끝낸다. 개인·병원 내용을 댓글에 옮기지 않는다.
2. `finish` 직후 `work.py card "#N"`으로 업무 카드를 갱신한다.
