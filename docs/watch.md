# watch 스킬

영상에서 화면을 뽑아 Claude가 직접 보고 답하게 하는 스킬이다. 파일은 `.claude/skills/watch/`에 있다.

- 원본: https://github.com/bradautomates/claude-video (MIT)
- 고정 버전: 0.3.2, 커밋 `03ceb42f7fa2c4439aca01752118044baabffb8f`
- 원본과 다른 점: `SKILL.md`에 "Repository rules" 추가, `LICENSE` 포함. 배포용 파일은 제외. 실행 코드는 원본 그대로이다.
- 원본 플러그인의 세션 시작 훅은 설치하지 않았다.

## 사용

이 저장소의 Claude Code 세션에서 영상 파일과 질문을 함께 준다.

```
/watch 영상파일.mp4 화면에 어떤 글자가 나오나?
```

## 범위와 한계

- 이 저장소의 Claude Code 세션에만 적용된다. 일반 Claude 채팅에는 적용되지 않는다.
- 로컬 영상 파일의 화면만 분석한다. 자막이 없으면 음성 내용은 알 수 없다.
- 영상 주소를 쓰려면 `yt-dlp`와 해당 사이트의 접속 허용이 필요하다. 2026-12-25 기준 클라우드 환경에는 `yt-dlp`가 없고 YouTube는 차단(403)되어 있다.

## 외부 전송

원본 코드는 API 키가 있으면 Gemini로 영상을, Groq나 OpenAI로 음성을 보낼 수 있다. 저장소 규칙으로 `--engine local --no-whisper`만 쓰게 했다. 이것은 Claude에게 주는 지시이며 기술적 차단은 아니므로 API 키를 등록하지 않는다.
