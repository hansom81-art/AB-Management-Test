# 공식 로고 적용

NEXUS, AB WORKSPACE, BCH는 서로 다른 브랜드이며 로고를 섞어 쓰지 않는다(#123). 지금 아이콘은 `nexus-5`, `ab-3`, `bch-1`이다. 사용자가 2026-12-28에 다시 첨부하고 교체를 지시한 로고로 만들었다([#244](https://github.com/hansom81-art/AB-Management-Test/issues/244#issuecomment-8123917483)).

| 브랜드 | 확정된 모양 | 적용할 앱 |
|---|---|---|
| NEXUS | 은색 4방향 별, 붉은 수정과 붉은 띠, 아래 네이비 `NEXUS` 글씨 | `docs/dashboard/` |
| AB WORKSPACE | 은색 원형 테두리와 네이비 안쪽 테두리, 네이비 AB, A 안의 시안 평행사변형 | `docs/workspace/` |
| BCH 영상 아카이브 | 짙은 녹색 원형, 에메랄드 재생 삼각형, 흰 `BCH VIDEO ARCHIVE` | `docs/archive/`와 그 원본 `prototypes/video-knowledge-archive/web/` |

설명을 보고 비슷하게 다시 그린 것은 공식 로고가 아니다. 반드시 원본 파일에서 잘라 쓴다.

## 적용한 원본

| | NEXUS | AB WORKSPACE | BCH |
|---|---|---|---|
| 승인본 목록 | `nexus/logo@5` | `ab-workspace/logo@3` | `bch/logo@1` |
| 파일 | [`nexus-logo-5.png`](../design/approved/nexus-logo-5.png) | [`ab-workspace-logo-3.webp`](../design/approved/ab-workspace-logo-3.webp) | [`bch-logo-1.webp`](../design/approved/bch-logo-1.webp) |
| 크기 | 512×512px | 1536×1439px | 1536×1024px |
| SHA-256 앞자리 | `460ddbde` | `07d595b7` | `41bab826` |
| 자른 방법 | `--box 78,70,436,416 --small 125,62,390,351` | `--round --box 92,56,1461,1421` | `--box 300,40,1240,990` |

- NEXUS는 개별 파일을 받지 못해 받은 합본의 가운데 칸을 무손실로 잘라 등록했다. 512px 아이콘은 1.01배 확대이다. 바깥의 남색 바탕과 흰 타일의 둥근 모서리는 쓰지 않는다. 휴대폰이 아이콘을 직접 둥글게 자르므로 테두리가 두 겹이 된다.
- AB는 원 바깥의 그림자가 원본에서 아래쪽이 잘려 있어 은색 테두리를 따라 원으로 잘랐다. 그림자만 빠지고 바탕색은 원본과 같다.
- 받은 AB와 BCH 파일은 이름이 `.png`이지만 실제로는 WebP이다. 바이트를 바꾸지 않고 확장자만 바로잡아 보관했다.
- 2026-12-27에 승인됐다고 적힌 ChatGPT Library의 원본과 바이트가 같은지는 확인하지 못했다.

[아이콘 모음](screens/logos-244-icons.png): 줄마다 왼쪽부터 512px, 원으로 자른 maskable 512px, 192px 두 가지, 그 아래 96px과 favicon(오른쪽은 4배 확대). 휴대폰 화면을 찍은 것이 아니라 파일을 같은 모양으로 잘라 본 것이다.

앱 상단의 `AB WORKSPACE` 이름은 화면 글꼴로 적는다.

시안이 바뀌면 아래 순서로 다시 만든다.

## 로고를 바꾸는 순서

1. 파일 이름과 모양을 위 표, #123의 답변과 대조한다.
2. 이미지에서 심벌과 글씨가 모두 들어가는 사각형과, favicon에 쓸 심벌만의 사각형을 정한다.
3. Pillow가 있는 환경에서 실행한다. `--name`은 매번 새 이름을 쓴다. 이름이 같으면 설치된 앱이 아이콘 변경을 알아채지 못할 수 있다.

```
python3 scripts/brand_assets.py 원본.png --box 왼쪽,위,오른쪽,아래 --small 왼쪽,위,오른쪽,아래 --name nexus-6
```

둥근 로고 바깥에 그림자가 있으면 `--round`를 붙이고 `--box`를 테두리에 꼭 맞춘다. NEXUS가 아닌 앱은 `--app 앱폴더`를 붙인다. `--app docs/archive`는 원본 화면(`prototypes/video-knowledge-archive/web`)까지 함께 바꾼다. 도구는 그 앱 브랜드의 현재 [승인본](approved-assets.md)이 아닌 파일을 거부한다. 새 시안은 먼저 등록한다.

| 바뀌는 곳 | 내용 |
|---|---|
| favicon | 48px. 글씨를 읽을 수 없는 크기라 심벌만 넣는다 |
| 첫 화면 상단 | 192px 아이콘을 44px로 표시 |
| 하위 화면 | 앱 폴더 안의 다른 화면(예: `workspace/alert/`)의 상단, favicon, 알림 아이콘 |
| 다른 앱의 화면 | 이 앱의 아이콘을 빌려 쓰는 화면(예: `docs/install/`의 favicon) |
| `apple-touch-icon` | 192px. 매니페스트를 쓰지 않는 바로가기가 48px favicon을 확대해 흐려지는 것을 막는다 |
| 홈 화면 아이콘 | 192px, 512px와 각각의 maskable. maskable은 심벌과 글씨 전체가 지름 80%의 안전 원 안에 들어간다. 일반 아이콘도 원으로 잘려도 온전하다 |
| 시작 화면 | Android는 아이콘과 `background_color`로 만든다. 배경색을 원본의 바탕색에 맞춘다 |
| 캐시 | 서비스워커 목록과 화면 버전을 갱신하고 쓰지 않는 이전 아이콘을 지운다 |

도구는 자르고, 같은 비율로 크기를 바꾸고, 가운데에 놓기만 한다. 그림이 잘리거나 바탕이 단색이 아니면 거부한다. 결과의 `enlarged`가 숫자이면 원본이 작아 확대된 것이므로 흐려졌는지 확인한다.

4. AB WORKSPACE이면 업무 요청 알림의 설치 코드에도 로고가 들어 있으므로 다시 만들고 화면 버전을 갱신한다. 이미 설치한 사람의 코드에는 새로 붙여 넣기 전까지 이전 로고가 남는다.

```
python3 prototypes/request-alert/build.py
python3 -c 'import sys, pathlib; sys.path.insert(0, "scripts"); import dashboard_version as d; d.main(pathlib.Path("docs/workspace"))'
```

5. 앱 설명 문서(`docs/dashboard.md`, `docs/workspace.md`)의 아이콘 설명과 이 문서의 상태를 고치고, 화면 시험과 배포된 주소의 버전, 아이콘을 확인한다.

첫 화면 상단에는 기존 글자 `NEXUS` 왼쪽에 같은 아이콘을 둔다(#145). 나머지 배치는 사용자가 확정한 시안(#134)을 유지한다.
