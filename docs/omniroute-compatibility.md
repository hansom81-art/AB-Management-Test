# OmniRoute 설치 및 Claude Code 호환성 검증

이슈 #8 · 검증일 2026-12-25 · 대상 `omniroute@3.8.56`

## 결론

| 항목 | 상태 |
| --- | --- |
| 격리 설치, 서버 시작, 상태 확인 | **완료** (Linux x64, Node 22.24.0) |
| Claude Code 연결 설정 dry-run | **완료** |
| Claude Code CLI(2.1.358)가 게이트웨이에 도달 | **완료** (가짜 토큰으로 401 응답까지 확인) |
| 실제 모델 호출(응답, 스트리밍, 도구 사용) | **미검증** (공급자 계정과 비용이 필요) |
| Claude 클라우드 세션, Routines, 모바일 앱에서 사용 | **공식 지원 대상 아님** |

OmniRoute는 PC의 Claude Code CLI에 연결하는 용도로는 설정할 수 있다.
현재 쓰는 모바일 앱 + 클라우드 Routines 방식에는 맞지 않으므로 도입을 권하지 않는다.

## 배포 출처와 버전

- 저장소 <https://github.com/cheaper-inference/OmniRoute>, npm 패키지 [`omniroute`](https://www.npmjs.com/package/omniroute), MIT 라이선스
- npm의 빌드 출처 증명(provenance)에 기록된 저장소는 위 저장소이고, 커밋 `1644dcc`는 `v3.8.56` 태그와 일치한다. 증명의 서명 자체를 따로 검증하지는 않았다.
- 3.8.56은 검증 시점의 npm `latest`이지만, 게시된 지 약 4시간 된 버전이다(2026-12-24 12:47 UTC). 실사용 전에는 며칠 지켜보는 편이 안전하다.
- Node.js `>=22.22.2 <23` 또는 `>=24 <27`
- 설치 후 약 2.5GB. 공식 자체 호스팅 문서는 여유 RAM 약 2GB를 안내한다.

## 재현 방법

Linux에서 실행한다. `node`, `npm`, `curl`, `python3`, `openssl`, `unshare`가 필요하다.

```bash
bash scripts/omniroute/verify.sh
```

임시 디렉터리에 설치해 검증하고 끝나면 모두 지운다. 기존 Claude 설정과 자격 증명은 읽지 않는다.
서버는 외부 네트워크가 없는 공간에서 실행되므로 모델 호출이나 외부 노출이 일어날 수 없다.

- 패키지 본체는 sha512로 고정한다. 하위 의존성은 배포본에 잠금 파일이 없어 설치 시점에 따라 달라질 수 있다.
- 설치 스크립트는 실행하지 않는다(`--ignore-scripts`). Linux x64에서는 그래도 정상 작동했다. 설치 스크립트를 포함한 일반 설치, 그리고 Windows, macOS, Android는 검증하지 않았다.

## 검증 결과

| 검증 | 결과 |
| --- | --- |
| CLI 버전 3.8.56 | 통과 |
| 서버 시작, `/api/monitoring/health` 200, `omniroute health` | 통과 |
| `127.0.0.1`에만 바인딩 | 통과 |
| 키 없는 `/v1/models`, `/v1/messages` 요청을 401로 거부(Anthropic 오류 형식) | 통과 |
| `omniroute run claude --dry-run`이 연결 변수를 구성하고 토큰은 출력하지 않음 | 통과 |
| 실제 `claude` CLI가 게이트웨이의 401을 수신 | 통과 |
| `omniroute setup-claude --dry-run`(프로필 56개 미리보기, 파일 미생성) | 통과 |
| 해시가 다르면 설치 중단 | 통과 |

프로필 56개는 내장 목록 기준이며, 해당 모델을 실제로 쓸 수 있다는 뜻이 아니다.

실제 공급자 연결이 있어야 확인할 수 있는 항목: 모델 응답 품질, 스트리밍, 도구 호출, 프롬프트 캐시, 장애 시 자동 전환, 사용량과 비용 집계.

### 확인된 주의점

1. **기본 설정은 모든 네트워크에 열려 있고 API 키도 요구하지 않는다.** 반드시 `OMNIROUTE_SERVER_HOST=127.0.0.1`과 `REQUIRE_API_KEY=true`를 설정한다.
2. 공급자를 연결하지 않아도 시작할 때 `aihorde.net`, `api.github.com`, `openrouter.ai`, `registry.npmjs.org`에 접속을 시도한다.
3. `omniroute run claude --port <포트>`는 3.8.56에서 적용되지 않고 20128로 연결된다. 다른 포트를 쓰면 `--base-url`을 사용한다.

## 모바일 앱과 클라우드 Routines

- Claude Code 공식 문서는 클라우드 세션이 게이트웨이 배포에 포함되지 않는다고 명시한다: "Cloud sessions and Claude Tag aren't part of a gateway deployment" ([연결 문서](https://code.claude.com/docs/en/llm-gateway-connect)). Routines는 [클라우드에서 실행](https://code.claude.com/docs/en/routines)된다.
- 비-Anthropic 주소를 `ANTHROPIC_BASE_URL`로 쓰는 동안에는 휴대폰에서 PC 세션을 조작하는 Remote Control도 꺼진다(같은 문서).
- Anthropic은 외부 게이트웨이 제품을 보증하거나 감사하지 않으며, 게이트웨이로 비-Claude 모델에 연결하는 것을 지원하지 않는다 ([게이트웨이 문서](https://code.claude.com/docs/en/llm-gateway)).
- 클라우드 환경에 `ANTHROPIC_BASE_URL`을 넣는 우회 설정은 공식 지원이 아니므로 시험하지 않았다.

**상시 서버:** PC에서만 쓸 때는 필요 없고, 사용하는 동안 PC에서 OmniRoute를 켜 두면 된다. 여러 기기에서 쓰려면 별도 상시 서버가 필요하지만, 그 서버를 두어도 클라우드 Routines가 지원 대상이 되지는 않는다.

## 비용과 약관

- OmniRoute 자체는 무료다. 비용은 연결한 공급자 요금과, 필요하면 상시 서버 비용에서 발생한다.
- 게이트웨이용 자격 증명을 쓰면 Claude 구독 한도가 적용되지 않고, 게이트웨이가 쓰는 공급자 키의 소유자에게 토큰 단위로 청구된다 ([문서](https://code.claude.com/docs/en/llm-gateway#subscriptions-and-gateways)).
- **Claude 구독 로그인을 OmniRoute에 연결하지 않는다.** OmniRoute에는 Claude OAuth(`claude`)와 claude.ai 쿠키(`claude-web`) 공급자가 있다. Anthropic은 구독 OAuth를 Claude Code와 자사 앱의 통상적 사용 용도로 한정하고, 제3자 개발자가 Claude.ai 자격 증명을 수집, 저장, 중개하는 것을 금지한다 ([법률 문서](https://code.claude.com/docs/en/legal-and-compliance)). Claude를 연결하려면 Anthropic Console API 키를 쓴다.
- 무료 공급자 중에는 약관으로 프록시 사용을 금지하는 곳이 있다. `tos: avoid` 공급자를 자동 라우팅에서 제외하는지에 대해 OmniRoute 문서끼리 설명이 엇갈리므로([README](https://github.com/cheaper-inference/OmniRoute#readme)는 제외, [FREE_TIERS](https://github.com/cheaper-inference/OmniRoute/blob/main/docs/reference/FREE_TIERS.md)의 약관 표는 참고용 표시), `auto` 대신 모델을 직접 지정한다.

## 최소 설정

**PC** (macOS, Linux 셸 기준. 실제 모델 연동은 미검증)

```bash
npm install -g omniroute@3.8.56
OMNIROUTE_SERVER_HOST=127.0.0.1 REQUIRE_API_KEY=true omniroute serve --no-open
```

1. <http://localhost:20128>에서 관리자 비밀번호를 정하고, 공급자 API 키를 등록한 뒤 OmniRoute용 키를 발급한다.
2. `OMNIROUTE_API_KEY`에 발급한 키를 넣고 `omniroute run claude --api-key-env OMNIROUTE_API_KEY --model <모델> --dry-run`으로 확인한 뒤, `--dry-run`을 빼고 실행한다.

**모바일:** Claude 앱에서 할 수 있는 설정은 없다. 현재 방식을 그대로 쓰면 된다. Android에서는 OmniRoute가 [Termux 실행](https://github.com/cheaper-inference/OmniRoute/blob/main/docs/guides/TERMUX_GUIDE.md)을 안내하지만 Claude 앱과는 연결되지 않으며, 검증하지 않았다.
