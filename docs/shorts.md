# 영상 링크 분석·실행·브리핑

영상 링크를 주면 Claude가 내용을 분석하고, 할 수 있는 일을 실행한 뒤 결과를 알려 주는 절차이다(#85). 절차는 `.claude/skills/shorts/SKILL.md`에 있다.

## 사용

이 저장소의 Claude Code 세션에 링크를 보낸다. GPT를 거칠 때는 링크를 적은 이슈를 등록한다.

## 단계별 상태 (2026-12-25)

| 단계 | 상태 |
|---|---|
| 링크 받기, 중복 확인 | 사용 가능 |
| 영상 전체 보기 | **Gemini 연결이 필요함.** 클라우드 환경에서 YouTube는 차단되지만 Gemini 서버에는 접속된다. 실제 영상 분석은 미검증 |
| 연결 전의 대안 | 웹 검색으로 일부만 확인. #85에서 5개 중 3개 확인 |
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

연결하면 **공개 YouTube 주소와 질문이 Google로 전송된다.** 무료 등급에서는 입력과 결과가 제품 개선에 쓰이고 사람이 읽을 수 있다. 조건은 [video-archive.md](video-archive.md#확인한-조건)에 있다. 중단하려면 시크릿을 지운다.

**미검증:** 자리표시 헤더가 있는 요청에 실제 키가 붙는지, 무료 키로 이 모델을 쓸 수 있는지, 분석 품질. 연결한 뒤 #85의 영상으로 확인한다.
