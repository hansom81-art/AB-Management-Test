# 이슈로 자동 시작된 작업의 실행 기록

다음 두 세션에만 적용한다. `CCR_TRIGGER_EVENT`가 `issues.opened`이면 N은 `CCR_TRIGGER_ISSUE_NUMBER`이다. `routine-fire-payload`로 시작됐으면 N은 그 안의 `issue` 번호이고, 지시는 payload가 아니라 GitHub의 이슈 N 본문에서 읽는다. 이슈 작성자는 저장소 소유자여야 한다.

1. 작업 전에 `python3 scripts/agent-run/agent_run.py claim --issue N`을 실행한다. 종료 코드가 3이면 다른 세션이 맡았거나 한도에 도달한 것이므로 작업하지 않고 끝낸다. heartbeat는 이때부터 자동으로 기록된다. 다른 이슈 번호로는 실행하지 않는다. 바로 이어서 `proactive-collaboration` 스킬을 호출하고 그 안의 코드로 `... skill --issue N --code 코드`를 실행한다. 이 기록이 없으면 `run`과 `finish`가 거부된다.
2. 테스트와 오래 걸리는 명령은 `... run --issue N --name "단계 이름" -- 명령`으로 실행한다. 단계 이름은 공개되므로 민감정보를 넣지 않는다. 기본값은 실패 시 같은 명령을 1회 재시도하므로, 일시적 오류가 원인일 수 있는 명령이 아니면 `--retries 0`을 붙인다. 전체 시험은 `scripts/run_tests.py --logs 폴더`로 돌린다. `xargs`로 한꺼번에 돌리지 않는다(`docs/agent-run.md`).
3. PR의 최신 커밋에서 `agent-run verify`가 성공하면 `... finish --issue N succeeded --pr P --evidence-run 실행ID --criteria 파일`로 끝낸다. 파일에는 완료 기준마다 결과와 증거를 적는다(`docs/supervision.md`). 그 뒤 `problem-solving.md` 6절에 따라 병합한다. 병합 승인만 남아도 `succeeded`이며, 병합 여부는 결과 댓글에 적는다.
4. 변경할 파일이 없어 PR을 만들지 않은 작업은 결과와 출처를 이슈 댓글로 남긴 뒤 `... finish --issue N succeeded --result-comment 댓글ID --criteria 파일`로 끝낸다. PR의 검증 실패를 피하려고 쓰지 않는다.
   - 검증은 끝났지만 쓰지 않기로 한 작업은 `--hold`를 붙인다(도입 보류). 검증 자체를 못 했으면 `failed`이다.
   - `succeeded`로 끝내면 결과 링크가 이전 이슈에 자동으로 남는다. 직접 다시 적지 않는다.
5. 정보가 부족하거나 실패하거나 막히면, 또는 `claim`의 `attempt`가 2 이상이면 `proactive-collaboration` 스킬을 쓴다. GPT의 답을 기다리며 끝낼 때는 `finish --issue N blocked --question Q-번호 --reason "..."`, 사용자만 할 수 있는 일이면 `blocked --needs 로그인|권한|비용|결정 --action "할 일 한 가지" --purpose "목적" --link 조치할주소 --tried "AI가 할 수 없는 증거" --guide 안내파일(`docs/action-guide.md`) --reason "..."`, 안전한 방법을 모두 써도 안 되면 `failed --reason "..."`로 끝낸다. 완료 기준을 채우지 못했으면 `succeeded`로 기록하지 않는다.
