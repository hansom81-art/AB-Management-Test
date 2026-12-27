# 공식 로고 적용

AB WORKSPACE와 NEXUS는 서로 다른 브랜드이며 로고를 섞어 쓰지 않는다(#123). 현재 NEXUS 아이콘은 `nexus-4`이며, 사용자가 2026-12-26에 최종 승인한 정사각형 시안(심벌 아래에 `NEXUS` 글씨)으로 만들었다([#145](https://github.com/hansom81-art/AB-Management-Test/issues/145#issuecomment-8080496358)). AB WORKSPACE 아이콘은 `ab-2`이며, 2026-12-26의 최종 승인본(`ab-workspace/logo@2`)으로 만들었다(#167).

| 브랜드 | 확정된 모양 (#123의 설명) | 적용할 앱 |
|---|---|---|
| NEXUS | 은색 4방향 곡선 별 프레임, 푸른 세로 크리스털, 시안 수평 타원 고리, 그 아래 네이비 워드마크 | `docs/dashboard/` |
| BCH 영상 아카이브 | 승인 원본 미확보(#244). 아이콘은 아직 임시 | `docs/archive/`와 그 원본 `prototypes/video-knowledge-archive/web/` |
| AB WORKSPACE | 네이비 원 안의 얇은 AB, A 안의 가로로 긴 시안 평행사변형(#167). 삼각형은 이전 승인본 | `docs/workspace/` |

설명을 보고 비슷하게 다시 그린 것은 공식 로고가 아니다. 반드시 원본 파일에서 잘라 쓴다.

## 적용한 원본

| 항목 | 값 |
|---|---|
| 파일 | 사용자의 Google Drive `NEXUS-final-approved-app-icon.png`. [위치](https://github.com/hansom81-art/AB-Management-Test/issues/145#issuecomment-8080496358) |
| 크기 | 1254×1254px, 1,168,680바이트 |
| SHA-256 | `79c80e6624c68e3d373117983e08bee6c90585f0c529623a901372874dbd61fb` |
| 심벌과 글씨 | `--box 190,168,1075,1025`. 원본의 간격과 비율을 그대로 쓴다 |
| favicon용 심벌 | `--small 310,165,945,857` |

원본의 남색 바탕과 흰 타일의 둥근 모서리는 쓰지 않는다. 휴대폰이 아이콘을 직접 둥글게 자르므로 테두리가 두 겹이 된다. #123에서 쓴 이전 원본은 `NEXUS-AB-approved-original.png`이다.

[아이콘 모음](screens/nexus-145-icons.png): 위는 512px, 아래는 홈 화면 크기(168, 144, 96px)를 원과 둥근 사각형으로 자른 모습, 오른쪽은 favicon. 휴대폰 화면을 찍은 것이 아니라 파일을 같은 모양으로 잘라 본 것이다.

### AB WORKSPACE

| 항목 | 값 |
|---|---|
| 파일 | [`design/approved/ab-workspace-logo-2.png`](../design/approved/ab-workspace-logo-2.png). 승인본 목록의 `ab-workspace/logo@2`. [받은 위치](https://github.com/hansom81-art/AB-Management-Test/issues/167#issuecomment-8089185492) |
| 크기 | 1254×1254px, 754,284바이트 |
| SHA-256 | `ea3e977c60baa6e0625dc644ed25893a9aea15a208f4d722b78e90e81766c20a` |
| 심벌 | `--box 40,50,1200,1210 --name ab-2 --app docs/workspace`. 원이 1066×1072px이라 확대하지 않았다 |

[아이콘 모음](screens/workspace-167-icons.png): 위는 일반과 maskable 512px, 아래는 홈 화면 크기로 자른 모습, 오른쪽은 favicon(아래는 2배 확대). 이전 `ab-1`은 `ab-workspace/logo@1`로 만든 임시 아이콘이었다.

원본에는 `AB WORKSPACE` 글자 그림이 없다. 앱 상단의 이름은 화면 글꼴로 적는다.

시안이 바뀌면 아래 순서로 다시 만든다.

## 로고를 바꾸는 순서

1. 파일 이름과 모양을 위 표, #123의 답변과 대조한다.
2. 이미지에서 심벌과 글씨가 모두 들어가는 사각형과, favicon에 쓸 심벌만의 사각형을 정한다.
3. Pillow가 있는 환경에서 실행한다. `--name`은 매번 새 이름을 쓴다. 이름이 같으면 설치된 앱이 아이콘 변경을 알아채지 못할 수 있다.

```
python3 scripts/brand_assets.py 원본.png --box 왼쪽,위,오른쪽,아래 --small 왼쪽,위,오른쪽,아래 --name nexus-5
```

NEXUS가 아닌 앱은 `--app 앱폴더`를 붙인다. `--app docs/archive`는 원본 화면(`prototypes/video-knowledge-archive/web`)까지 함께 바꾼다. 도구는 그 앱 브랜드의 현재 [승인본](approved-assets.md)이 아닌 파일을 거부한다. 새 시안은 먼저 등록한다.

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
