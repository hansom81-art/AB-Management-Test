# NEXUS 디자인 시스템

2026-12-26, #116에서 만들었다. 값의 원본은 `docs/dashboard/style.css` 맨 위이고, 이 문서는 각 값을 어디에 쓰는지 적는다. Apple의 디자인 원칙을 참고한 NEXUS 자체 값이며, Apple의 로고, 글꼴 파일, 이미지, CSS는 쓰지 않았다.

| 휴대폰 (이전 / 밝게 / 어둡게) | PC (이전 / 이후) |
|---|---|
| ![휴대폰](screens/nexus-116-phone.png) | ![PC](screens/nexus-116-pc.png) |

[펼친 화면 690px의 전후](screens/nexus-116-unfolded.png). 모두 Chromium에서 합성 데이터로 찍었다.

## 참고한 원칙과 적용

Apple의 [디자인 안내](https://developer.apple.com/design/human-interface-guidelines/)는 원문을 직접 읽었다. `www.apple.com`은 개발 환경에서 차단되어, 홈페이지와 스토어는 GPT가 #116에 적은 조사(짧은 제목, 명확한 버튼 하나, 섹션별 카드)를 따랐다.

| 원칙 | 출처 | NEXUS에 적용한 것 |
|---|---|---|
| 중요한 것을 위에 둔다 | [Layout](https://developer.apple.com/design/human-interface-guidelines/layout) | 연결 상태 → 필요한 조치 → 네 가지 건수 → 작업 카드 |
| 자세한 내용은 단계적으로 보여 준다 | Layout | 로그와 단계는 카드를 눌러야 펼쳐진다 |
| 여백과 면으로 묶는다 | Layout | 테두리 대신 회색 바탕 위의 흰 면으로 구분 |
| 색만으로 뜻을 전하지 않는다 | [Color](https://developer.apple.com/design/human-interface-guidelines/color) | 상태마다 색, 아이콘, 글을 함께 표시 |
| 같은 색을 다른 뜻으로 쓰지 않는다 | Color | 파랑은 누를 수 있는 것과 진행 중, 빨강은 장애, 갈색은 확인이나 조치가 필요한 것 |
| 가는 글씨를 피하고 크기와 굵기로 위계를 만든다 | [Typography](https://developer.apple.com/design/human-interface-guidelines/typography) | 숫자의 굵기를 300에서 600으로 바꿈 |
| 글자를 키워도 내용이 잘리지 않는다 | Typography, Layout | 200% 확대에서 가로 넘침 없음 |
| 누르는 곳은 44pt 이상 | [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) | 버튼 44px, 접이식 제목 48px 이상 |

**일부러 따르지 않은 것:** Apple은 앱 안에 따로 밝기 설정을 두지 말고 기기 설정을 따르라고 권한다([Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode)). NEXUS는 #116의 지시에 따라 밝은 화면을 기본으로 하고 사용자가 어두운 화면을 고르게 했다.

## 토큰

| 토큰 | 밝게 | 어둡게 | 쓰는 곳 |
|---|---|---|---|
| `--bg` | `#f5f5f7` | `#0d1117` | 바탕, 고른 건수 칸 |
| `--card` | `#ffffff` | `#161b22` | 카드, 채운 버튼의 글자 |
| `--text` / `--soft` | `#1d1d1f` / `#6e6e73` | `#e6edf3` / `#9aa5b1` | 본문 / 보조 글 |
| `--line` / `--edge` | `#e5e5ea` / `#86868b` | `#2a313b` / `#727d8a` | 구분선 / 버튼 윤곽 |
| `--go` | `#0066cc` | `#6cb6ff` | 주요 버튼, 링크, 진행 중 |
| `--ok` / `--ask` / `--bad` | `#1e7535` / `#8f5600` / `#c4231c` | `#57c785` / `#e3b341` / `#ff8a80` | 완료 / 확인·조치 필요 / 장애 |

글자색은 두 바탕에서 4.5:1 이상, 윤곽은 3:1 이상이다(WCAG AA). `tests/test_dashboard.py`가 두 화면 모두 검사한다.

| 종류 | 값 |
|---|---|
| 글꼴 | `-apple-system, BlinkMacSystemFont, system-ui, "Noto Sans KR", sans-serif`. 글꼴 파일은 배포하지 않는다 |
| 제목 `--title` | 28px, 폭 640px부터 34px. 굵기 700 |
| 핵심 숫자 `--number` | 32px, 폭 640px부터 40px. 굵기 600 |
| 본문 / 카드 제목 / 보조 | 15~16px / 17px / 13~14px |
| 간격 `--s1`~`--s4` | 8, 16, 24, 32px |
| 모서리 `--round` | 20px |

크기는 `rem`으로 적어 브라우저의 글자 크기 설정을 따른다.

## 재사용 요소

| 요소 | 선택자 | 규칙 |
|---|---|---|
| 면 | `.card, #need, nav, .notice` | 흰 면과 옅은 그림자. 테두리는 이전 정보(점선)와 경고에만 쓴다 |
| 주요 버튼 | `.primary`, `.actions .main` | 한 묶음에 하나만 채운다 |
| 보조 버튼 | `button`, `.actions a` | 윤곽만 있다 |
| 상태 | `.badge`와 카드의 `go ok ask wait bad off` | 색, 아이콘, 글을 함께 쓴다 |
| 필요한 조치 | `#need` | 건수, 첫 번째 일, 버튼 하나. 조회에 실패하면 "최신 상태 미확인"으로 바뀌고 할 일이 없다고 하지 않는다 |
| 건수 | `nav button` | 0건이면 색을 쓰지 않는다 |

새 요소를 만들 때는 위의 토큰만 쓰고, 색 값을 직접 적지 않는다. 그라데이션, 유리 효과, 움직임은 쓰지 않는다.
