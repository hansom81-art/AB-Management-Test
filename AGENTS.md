# 이 저장소에서 일하는 AI에게

작업 전에 [docs/collaboration.md](docs/collaboration.md)를 읽는다. 모든 AI의 공통 규칙과 통신 형식의 원본이다. 처음 참여하면 그 문서의 "새 AI가 참여할 때"를 먼저 끝낸다.

승인이 필요한 일은 [.claude/rules/problem-solving.md](.claude/rules/problem-solving.md) 6절을 따른다. 공개 저장소이므로 비밀값, 개인·병원 정보를 적지 않는다.

로고, 화면, 문구의 최종본은 기억으로 고르지 않고 [docs/approved-assets.md](docs/approved-assets.md)의 목록에서 찾는다. `python3 scripts/approved.py open 이름`이 성공한 것만 보여 주거나 쓴다. 명령을 실행할 수 없으면 `design/approved.json`에서 `state`가 `approved`인 항목을 찾아 SHA-256을 대조한다. 원본을 열 수 없으면 "승인본 미확보"라고 답하고 비슷한 것으로 대신하지 않는다.
