# NEXUS 디자인 시스템

다른 앱을 만들 때는 이 값을 옮긴 [공통 앱 디자인](app-design.md)을 쓴다(#148). 이 문서는 NEXUS 화면의 기준이다.

2026-12-26, #116에서 만들고 #134에서 첫 화면을 사용자가 확정한 시안으로 바꿨다. 값의 원본은 `docs/dashboard/style.css` 맨 위이고, 이 문서는 각 값을 어디에 쓰는지 적는다. Apple의 디자인 원칙을 참고한 NEXUS 자체 값이며, Apple의 로고, 글꼴 파일, 이미지, CSS는 쓰지 않았다.

| 휴대폰 (이전 / 밝게 / 어둡게) | PC (이전 / 이후) |
|---|---|
| ![휴대폰](screens/nexus-116-phone.png) | ![PC](screens/nexus-116-pc.png) |

위는 #116의 기록이다. #134의 전후 화면은 아래이고, 같은 시각의 실제 공개 기록을 두 버전에 넣어 Chromium에서 찍었다.

| 344px | 430px |
|---|---|
| ![344px](screens/nexus-134-344.png) | ![430px](screens/nexus-134-430.png) |

[690px](screens/nexus-134-690.png) · [960px](screens/nexus-134-960.png) · [1280px](screens/nexus-134-1280.png)

## 첫 화면의 순서 (#134)

`NEXUS` 글자와 알림·설정 → `YOUR AI WORKSPACE`, 제목, 설명 → 같은 크기의 카드 네 장(진행 중, 완료, 조치 필요, 검증 중) → 프로젝트 목록. 카드는 접은 휴대폰에서도 2열이고 폭 900px부터 4열이다.

시안에 없지만 사실을 숨기지 않으려고 둔 것은 셋이다. 카드 아래의 `해결 중` 한 줄(0건이면 없음), 목록 아래의 `정리된 기록`, 맨 아래의 조회 시각과 새로고침이다.

### 전체 운영 지도 (#181)

목록과 Flow·Map 사이에 사용자 → GPT → Claude·Gemini → GitHub → NEXUS의 역할을 그린 도식이 있다. 확정된 순서를 바꾸지 않으려고 아래에 두고, 인사말 밑의 `전체 운영 지도 보기`로 한 번에 간다. [휴대폰 전후와 어두운 화면](screens/nexus-181-344.png) · [PC 전후](screens/nexus-181-1280.png)

- **개념도이다.** 실제 연결 상태는 읽지 않으며, 그 사실을 도식 위에 적는다. 상태는 [Map](nexus-map.md)에서 본다.
- 여기서만 색이 상태가 아니라 AI를 뜻한다(GPT 초록, Claude 주황, Gemini와 NEXUS 파랑). 이름을 항상 함께 적는다.
- 이미지나 SVG가 아니라 `index.html`의 목록이고 선은 CSS 테두리이다. 글자를 키우면 칸과 선이 함께 늘어난다.
- 공개 화면이므로 사람의 이름 대신 `사용자`라고 적는다.

## 참고한 원칙과 적용

Apple의 [디자인 안내](https://developer.apple.com/design/human-interface-guidelines/)는 원문을 직접 읽었다. `www.apple.com`은 개발 환경에서 차단되어, 홈페이지와 스토어는 GPT가 #116에 적은 조사(짧은 제목, 명확한 버튼 하나, 섹션별 카드)를 따랐다.

| 원칙 | 출처 | NEXUS에 적용한 것 |
|---|---|---|
| 중요한 것을 위에 둔다 | [Layout](https://developer.apple.com/design/human-interface-guidelines/layout) | 인사말 → 네 가지 건수 → 프로젝트 목록. 할 일은 알림 숫자로도 표시 |
| 자세한 내용은 단계적으로 보여 준다 | Layout | 로그와 단계는 카드를 눌러야 펼쳐진다 |
| 여백과 면으로 묶는다 | Layout | 테두리 대신 회색 바탕 위의 흰 면으로 구분 |
| 색만으로 뜻을 전하지 않는다 | [Color](https://developer.apple.com/design/human-interface-guidelines/color) | 상태마다 색과 글, 모양이 다른 아이콘을 함께 표시 |
| 같은 색을 다른 뜻으로 쓰지 않는다 | Color | 파랑은 누를 수 있는 것과 진행 중, 빨강은 장애, 주황은 확인이나 조치가 필요한 것 |
| 가는 글씨를 피하고 크기와 굵기로 위계를 만든다 | [Typography](https://developer.apple.com/design/human-interface-guidelines/typography) | 숫자의 굵기 700 |
| 글자를 키워도 내용이 잘리지 않는다 | Typography, Layout | 200% 확대에서 가로 넘침 없음 |
| 누르는 곳은 44pt 이상 | [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) | 버튼 44px, 접이식 제목 48px 이상 |

**일부러 따르지 않은 것:** Apple은 앱 안에 따로 밝기 설정을 두지 말고 기기 설정을 따르라고 권한다([Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode)). NEXUS는 #116의 지시에 따라 밝은 화면을 기본으로 하고 사용자가 어두운 화면을 고르게 했다.

## 토큰

| 토큰 | 밝게 | 어둡게 | 쓰는 곳 |
|---|---|---|---|
| `--bg` | `#f5f5f7` | `#000000` | 바탕, 고른 건수 칸 |
| `--card` | `#ffffff` | `#1c1c1e` | 카드, 채운 버튼의 글자 |
| `--text` / `--soft` | `#1d1d1f` / `#6e6e73` | `#f5f5f7` / `#aeaeb2` | 본문 / 보조 글 |
| `--line` / `--edge` | `#e5e5ea` / `#86868b` | `#3a3a3c` / `#7c7c80` | 구분선 / 버튼 윤곽 |
| `--go` | `#0066cc` | `#0091ff` | 주요 버튼, 링크, 진행 중 |
| `--ok` / `--ask` / `--bad` | `#008230` / `#bc4f00` / `#df142b` | `#30d158` / `#ff9230` / `#ff4245` | 완료 / 확인·조치 필요 / 장애 |

`--warm`(`#c55300` / `#ff9230`)은 `조치 필요` 카드의 아이콘에만 쓴다. 글자색은 두 바탕에서 4.5:1 이상, 윤곽과 아이콘은 3:1 이상이다(WCAG AA). `tests/test_dashboard.py`가 두 화면 모두 검사한다.

### 색의 근거 (#156)

Apple HIG [Color](https://developer.apple.com/design/human-interface-guidelines/color)의 견본 값(2025-06-09 갱신)과 developer.apple.com의 CSS를 2026-12-26에 직접 읽었다. `www.apple.com`은 개발 환경에서 차단되어 보지 못했다.

| 색 | Apple의 값 | 정한 값과 이유 |
|---|---|---|
| 밝은 중립색, 파랑 | 웹 CSS의 `#f5f5f7`, `#1d1d1f`, `#6e6e73`, `#86868b`, `#0066cc`. HIG 회색 5 `#e5e5ea` | 이미 같은 값이라 그대로 둔다 |
| 밝은 초록, 주황, 빨강 | HIG 고대비 `#008932`, `#c55300`, `#e9152d` | 회색 바탕에서 4.2:1이라 색조는 두고 4.5:1까지만 어둡게 했다. 아이콘용 `--warm`은 그대로 쓴다 |
| 어두운 상태색 | HIG 기본 `#0091ff`, `#30d158`, `#ff9230`, `#ff4245` | 그대로. 카드 위에서 4.9:1 이상 |
| 어두운 중립색 | 웹 CSS의 `#000000`, `#f5f5f7`. HIG 어두운 회색 6 `#1c1c1e`, 회색 4 `#3a3a3c`, 고대비 회색 `#aeaeb2`, 회색 2 `#7c7c80` | 푸른 기가 있던 바탕을 중립색으로 바꿨다 |

지시의 예시 중 `#007aff`, `#34c759`, `#ff9500`, `#ff3b30`은 흰 바탕에서 2.2~4.0:1이라 글자색으로 쓰지 않는다. 지금 HIG의 기본값은 각각 `#0088ff`, `#34c759`, `#ff8d28`, `#ff383c`이다. Apple은 값을 바꿀 수 있다고 안내하므로 자동으로 따라가지 않고 이 표를 기준으로 삼는다.

| 종류 | 값 |
|---|---|
| 글꼴 | `-apple-system, BlinkMacSystemFont, system-ui, "Noto Sans KR", sans-serif`. 글꼴 파일은 배포하지 않는다 |
| 제목 `--title` | 28px, 폭 640px부터 34px. 굵기 700 |
| 핵심 숫자 `--number` | 32px, 폭 640px부터 40px. 굵기 700 |
| 본문 / 카드 제목 / 보조 | 15~16px / 17px / 13~14px |
| 간격 `--s1`~`--s4` | 8, 16, 24, 32px |
| 모서리 `--round` | 20px |

크기는 `rem`으로 적어 브라우저의 글자 크기 설정을 따른다.

## 재사용 요소

| 요소 | 선택자 | 규칙 |
|---|---|---|
| 면 | `.card, nav button, dialog, .notice` | 흰 면과 옅은 그림자. 테두리는 이전 정보(점선)와 경고에만 쓴다 |
| 주요 버튼 | `.actions .main` | 한 묶음에 하나만 채운다 |
| 보조 버튼 | `button`, `.actions a` | 윤곽만 있다 |
| 상태 | `.badge`와 카드의 `go ok ask wait bad off` | 글과 색. 줄 앞의 `.tile` 아이콘이 상태마다 다르다 |
| 알림, 설정 | `dialog` | 헤더의 아이콘으로 연다. 조회에 실패하면 알림이 "최신 상태 미확인"으로 바뀌고 할 일이 없다고 하지 않는다 |
| 건수 | `nav button` | 아이콘에만 색을 쓰고 숫자는 검정. 모르는 값은 `–` |
| 진행 막대 | `progress` | 근거가 있는 단계의 수가 있을 때만 표시하고 `단계 3/6`을 함께 적는다 |
| 아이콘 | `index.html`의 `symbol` | 굵기 1.6의 선. 외부 아이콘 파일은 쓰지 않는다 |

새 요소를 만들 때는 위의 토큰만 쓰고, 색 값을 직접 적지 않는다. 그라데이션과 움직임은 쓰지 않는다. 반투명은 [공통 조건](app-design.md#반투명을-쓰는-조건-155)을 지킬 때 떠 있는 탐색과 컨트롤에만 쓴다.
