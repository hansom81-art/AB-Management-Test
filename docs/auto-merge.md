# 자동 병합

사용자가 2026-12-25에 이 저장소의 업데이트와 수정은 계속 자동으로 병합하라고 지시했다. Claude는 PR을 만든 뒤 아래 명령을 실행한다.

```
python3 scripts/agent-run/merge.py --pr 번호
```

## 병합 조건 (모두 충족)

- 이 세션의 현재 `claude/` 브랜치와 커밋으로 만든, `main`으로 향하는 열린 PR
- 그 커밋에서 GitHub Actions의 `agent-run verify`가 성공
- `main`과 충돌 없음

## 사용자 승인이 필요한 파일

| 파일 | 이유 |
|---|---|
| `.github/` | 저장소 권한과 검증 방식을 바꿀 수 있음 |
| `.claude/settings*`, `.claude/hooks/`, `.mcp.json` | 이후 모든 세션에서 명령을 실행하거나 권한을 바꿀 수 있음 |
| `scripts/agent-run/merge.py`, `tests/test_merge.py` | 이 병합 조건 자체를 바꿈 |

비용 발생이나 새로운 외부 전송이 생기는 변경은 파일과 관계없이 승인을 받는다. 승인 기준 자체를 낮추거나 Claude의 권한을 넓히는 변경도 사용자가 직접 병합한다. 도구는 이를 내용으로 알아내지 못하므로 Claude가 판단한다. 전체 기준은 `.claude/rules/problem-solving.md` 6절에 있다.

## 한계

- 테스트가 찾지 못하는 문제는 그대로 병합될 수 있다.
- 다른 세션이 만든 PR은 병합하지 않는다.
- 자동 실행 설정의 지시문에 "사용자 승인 없이 병합하지 않는다"가 남아 있으면 새 세션이 병합하지 않을 수 있다.

## 되돌리기

PR 화면의 **Revert** 버튼으로 병합을 취소한다. 자동 병합을 끄려면 `.claude/rules/problem-solving.md` 6절의 자동 병합 항목을 지운다.
