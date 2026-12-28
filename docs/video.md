# 영상 분석·실행·브리핑

영상을 주면 Claude가 내용을 보고 어떻게 할지 정한 뒤, 할 수 있는 일을 실행하고 결과를 알려 주는 절차이다(#85). 절차는 `.claude/skills/video/SKILL.md`에 있다.

## 사용

이 저장소의 Claude Code 세션에 링크나 영상 파일을 보낸다. 쇼츠와 긴 영상 모두 되고, 여러 개를 한 번에 보내도 된다. 설명은 없어도 된다. GPT를 거칠 때는 링크를 적은 이슈를 등록한다.

## 단계별 상태 (2026-12-25)

| 단계 | 상태 |
|---|---|
| 링크 받기, 중복 확인 | 사용 가능 |
| 영상 파일 보기 | 화면과 자막만 가능. 파일은 외부로 보내지 않음. 자막 없는 음성은 알 수 없음 |
| YouTube 링크로 영상 전체 보기 | **안 됨(#292).** 받은 링크와 질문은 무료 Gemini로 보내지 않는다. 내용까지 보려면 영상 파일이 필요하다 |
| 링크만 있을 때 | 공개 영상이라고 적혀 있으면 웹 검색으로 일부만 확인(#85에서 5개 중 3개). 아니면 보류 |
| 검증, 실행, 브리핑 | 기존 저장소 규칙을 사용 |

## Gemini 연결 (처음 한 번)

사용자만 할 수 있다. 키를 대화창, 이슈, 저장소에 적지 않는다. 아래 방법은 키를 세션 밖에 저장하므로 Claude도 읽을 수 없다. ([공식 문서](https://code.claude.com/docs/en/cloud-environments#add-network-secrets))

1. [Google AI Studio](https://aistudio.google.com/apikey)에서 결제를 연결하지 않은 키를 만든다.
2. [claude.ai/code](https://claude.ai/code)에서 자동 실행이 쓰는 환경의 편집 화면을 열고 **Network secrets** → **Add secret**을 누른다.
3. 아래처럼 적고 **Add**를 누른다.

| 칸 | 값 |
|---|---|
| Secret type | Bearer (그대로) |
| Allowed websites | `generativelanguage.googleapis.com` |
| Header name | `x-goog-api-key` |
| Prefix | 비움 |
| Value | 만든 키 |

연결해도 **정해진 공개 시험 영상과 시험 질문만 Google로 전송된다.** `.claude/skills/watch/scripts/boundary.py`가 전송 직전에 막으며 동의로 풀리지 않는다(#292). 무료 등급에서는 입력과 결과가 제품 개선에 쓰이고 사람이 읽을 수 있다. 조건은 [video-archive.md](video-archive.md#확인한-조건)에 있다. 중단하려면 시크릿을 지운다.

## GitHub Actions에 등록한 키 확인 (#87)

저장소 시크릿 `GEMINI_API_KEY`는 GitHub Actions에서만 쓰인다. **Claude 세션에는 전달되지 않으므로** 위의 Network secrets 연결을 대신하지 않는다. 세션에서 확인 명령이 `400`이고 내용이 `API_KEY_INVALID`이면 세션 쪽에 유효한 키가 연결되지 않은 것이다.

`.github/workflows/gemini-check.yml`은 모델 목록, 토큰 계산, 짧은 텍스트 응답 1회를 호출한다. 사용자가 AI Studio에서 이 키의 프로젝트가 무료 등급이라고 확인했으므로(#89) `--free-tier-confirmed`를 붙였다. 이 프로젝트에 결제를 연결하면 과금될 수 있으니 **먼저 이 옵션을 지운다.** `gemini-3.5-flash-lite`가 정해진 문장에 맞게 답하는 것을 확인했다. 영상 분석은 `--skip-video`로 생략한다. PR에서는 Gemini를 호출하지 않으므로(#292) 키를 확인하려면 Actions에서 이 workflow를 직접 실행한다.

## 실제 분석 기록

2026-12-25, #85의 49초 쇼츠를 당시 스킬의 명령으로 분석했다. 그 명령은 #292에서 없앴다. 세션에 키가 없어 GitHub Actions의 시크릿으로 [한 번 실행](https://github.com/hansom81-art/AB-Management-Test/actions/runs/51792789416)했고, 쓰고 난 workflow는 지웠다.

- `gemini-3.7-flash`는 두 번 모두 서버 과부하(503)로 실패했다. `gemini-3.5-flash-lite`가 바로 성공했다(5,026 토큰). 그래서 스킬에 모델 전환을 넣었다.
- 소개한 항목 5개를 모두 찾았다. 웹 검색으로는 3개까지만 알 수 있었다.
- 이 저장소의 Actions 기록은 공개된다. [Gemini 중계](gemini-relay.md)도 시험 자료만 보낸다.

2026-12-27, 사용자가 Network secret을 등록한 뒤 새 세션에서 자리표시 키로 확인했다(#241). 모델 목록, 토큰 계산, 텍스트 응답, 공개 쇼츠 분석이 모두 HTTP 200이었다. 실제 키는 세션에 보이지 않는다. 다시 확인하는 명령:

```
GEMINI_API_KEY=network-secret python3 scripts/gemini-check/check.py --free-tier-confirmed
```

**미검증:** 긴 영상을 나눈 분석, 원본 영상과 직접 대조한 정확도.
