# DESIGN STUDIO: 원본을 바로 찾아 필요한 부분만 고치기

GPT와 Claude가 승인 원본을 정확히 열고, 말한 부분만 바꾸고, 나머지가 그대로인지 확인하는 공통 절차이다(#243). 무엇이 최종본인지는 [approved-assets.md](approved-assets.md)의 목록이 정한다.

![왼쪽 현재 승인본, 오른쪽 시안 3](screens/design-243-compare.png)

시안 3과 4는 이 도구의 시험 결과이다. 사용자가 #244에서 승인한 `NEXUS_최종로고_2026-12-27_RED.png`와 **다른 파일**이므로 그 대신 쓰지 않는다. 그 원본이 등록되면 두 시안은 자동으로 오래된 시안이 된다.

## 말과 명령

| 사용자의 말 | 할 일 |
|---|---|
| "최종 시안 보여줘" | `python3 scripts/approved.py open nexus 로고`. 성공한 파일만 보여 준다 |
| "가운데 수정만 붉게" | `python3 scripts/design_edit.py recolor 원본 --regions 수정 --color 붉게 --out 시안.png` |
| "수정과 띠만 붉게" | 위와 같고 `--regions 수정,띠` |
| "원본과 비교해 줘" | `python3 scripts/design_edit.py compare 원본 시안.png --out 비교.png` |
| "만든 시안 보여줘" | `python3 scripts/approved.py drafts nexus`. 반드시 "승인 전 시안"이라고 말한다 |
| "이 시안 승인" | 아래 [승인](#승인) |

영역의 이름과 좌표는 [`design/regions.json`](../design/regions.json)에 있고 원본의 SHA-256에 묶여 있다. 등록되지 않은 원본, 영역, 색은 거부한다. 새 원본을 고칠 때는 영역을 먼저 등록하고, 경계를 확대해 눈으로 확인한다.

## 새로 만들기와 고치기는 다르다

| | 새로 만들기 | 승인본 고치기 |
|---|---|---|
| 도구 | 이미지 생성 | `design_edit.py`만 |
| 생성한 그림을 쓸 때 | 새 시안으로 등록 | `compose`로 정한 영역만 옮긴다. 생성본을 그대로 쓰지 않는다 |
| 합격 기준 | 사용자의 선택 | **영역 밖에서 바뀐 픽셀 0** |

- 원본은 읽기만 한다. 이미 있는 파일에는 저장하지 않는다.
- 저장할 파일을 다시 읽어 원본과 전체 픽셀을 비교하고, 영역 밖이 한 픽셀이라도 다르면 만들지 않는다. 다른 도구의 결과는 `guard 원본 결과 --regions 영역`으로 검사한다(불합격은 종료 코드 4).
- 색은 색상만 돌린다. 밝기와 면의 명암은 원본을 따르고, 흰색과 회색은 그대로이다.
- SVG는 `svg 원본.svg --layer ID --color "#c81e1e"`로 한 레이어만 바꾼다. 그라데이션이나 이름이 겹치는 레이어는 거부한다.

## 시안 등록

```
python3 scripts/approved.py add --draft --project nexus --asset logo --describe "무엇을 바꿨는지" --source "만든 방법" \
  --sha256 해시 --evidence 지시한_이슈 --parent nexus/logo@2 --edit '{"regions":["crystal"],"color":"red"}'
python3 scripts/approved.py got nexus/logo@4 시안.png     # 공개해도 되는 것만. design/drafts/에 보관
```

- `parent`는 바탕이 된 승인본이다. 승인본이 바뀌면 이전 승인본으로 만든 시안은 **오래된 시안**으로 거부된다.
- PR마다 GitHub Actions가 원본에서 시안을 다시 만들어 등록된 파일과 픽셀까지 같은지 확인한다.
- 비공개 원본이나 개인·병원 자료로 만든 시안은 저장소에 올리지 않고 비공개 보관함에만 둔다. 이름은 `시안-승인전-`으로 시작한다.

## 승인

1. 사용자가 어느 시안인지 말하고 승인한다. GPT는 이슈 댓글에 **승인한 말, 날짜, 시안 ID, SHA-256**을 함께 적는다. 해시가 없는 글은 거부된다.
2. `python3 scripts/approved.py approve nexus/logo@4 --approved-on 날짜 --evidence 댓글링크`
3. 승인본이 바뀌면 보관함 사본(`kept`)과 앱 아이콘([brand.md](brand.md))을 이어서 처리한다. 승인 전에는 앱에 적용하지 않는다.

## ChatGPT 채팅에서 하는 방법

`design_edit.py`는 표준 라이브러리만 쓰는 파일 하나이다. Python이 있는 곳이면 설치 없이 같은 결과가 나온다.

1. GitHub 연결로 `design/approved.json`을 읽고 `state`가 `approved`인 항목을 고른다.
2. 원본을 GitHub의 `file`이나 Drive 보관함에서 열어 Python 작업 공간에 넣고 SHA-256을 대조한다. 다르면 멈춘다.
3. `scripts/design_edit.py`와 `design/regions.json`을 같은 공간에 두고 `--map regions.json`을 붙여 실행한다.
4. 결과가 `"ok": true`일 때만 그 PNG를 채팅에 보여 주고 "승인 전 시안"이라고 적는다. ChatGPT의 이미지 생성으로 대신하지 않는다.
5. 2번이나 3번이 안 되면 Claude에게 이슈로 맡긴다. Claude가 만든 시안은 보관함의 `시안-승인전-…` 파일로 채팅에 보여 준다.

| 구간 | 상태 |
|---|---|
| 목록 읽기 | GitHub 연결은 저장소를 읽을 수 있다([공식 도움말](https://help.openai.com/en/articles/11145903-connecting-github-to-chatgpt)). 읽기 전용이다 |
| 원본을 Python까지 전달 | 공식 문서에 없음. **미검증**. GPT에게 실제 시험을 요청함(#243) |
| 채팅에서 편집하고 표시 | 도구는 준비됨. 실제 채팅에서는 **미검증** |
| Claude가 만든 시안을 채팅에 표시 | Drive에 올려 둠. 실제 채팅에서는 **미검증** |
| ChatGPT의 이미지 편집 | 선택한 영역 밖이 바뀔 수 있다고 [공식 도움말](https://help.openai.com/en/articles/9055440-editing-your-images-with-dall-e)이 안내한다. 승인본에는 쓰지 않는다 |

**음성:** 받아쓰기(Dictation)는 말을 글로 바꿔 확인한 뒤 보내므로 글로 쓴 지시와 같다. 디자인 지시에는 이것을 쓴다. 실시간 음성(Voice)은 연결한 앱을 쓸 수 있는 경우가 있지만 받아 적은 글이 정확하지 않을 수 있고, 승인은 말로 할 수 없고 화면에서 눌러야 한다([공식 도움말](https://help.openai.com/en/articles/20001274-chatgpt-voice)). Python 실행까지 되는지는 확인하지 못했다.

OpenAI와 Canva의 문서는 이 세션에서 직접 열 수 없어 검색 결과의 요약으로 확인했다.

## 도구 비교 (2026-12-27)

| 도구 | 비용 | 시험 결과 | 판단 |
|---|---|---|---|
| `design_edit.py` | 0원 | 실제 NEXUS 원본에서 영역 밖 변화 0. GitHub Actions에서도 실행 | **사용** |
| Pillow 13.0, OpenCV 5.1 | 0원 | 같은 파일을 따로 읽어 픽셀이 같고 영역 밖 변화가 0인 것을 대조 | 대조용. 설치가 필요해 기본 도구에서는 제외 |
| GIMP 2.10 | 0원 | 명령만으로 선택 영역의 색을 바꿈(4.5초). 다각형 경계에서 43픽셀이 이 도구의 계산과 다름 | 손으로 그린 복잡한 선택이 필요할 때. 결과는 `guard`로 검사 |
| Inkscape 1.2 | 0원 | 합성 SVG를 그려, 바꾼 레이어의 범위 안에서만 달라진 것을 확인 | SVG 원본이 생기면 그려서 대조하는 용도. 지금 승인본은 모두 PNG |
| [Canva MCP](https://www.canva.dev/docs/apps/mcp/tools/) | 무료 플랜 있음 | 실행하지 않음. 레이어 분리는 모든 플랜에서 되지만 **무손실 PNG 내보내기는 유료 플랜부터**라고 안내한다 | 정밀 편집에서는 제외. 새 포스터나 배너에는 후보 |

Canva는 그림을 AI로 나눠 새 디자인을 만들고 무료 플랜은 표준 품질로 내보내므로, 영역 밖 픽셀 0을 보장할 근거가 없다. 시험하려면 새 외부 서비스에 원본을 보내고 사용자가 로그인해야 하는데, 이미 기준을 통과한 무료 경로가 있어 요청하지 않는다.

## 한계

- 8비트 RGB와 RGBA PNG만 다룬다. 투명색 지정, 16비트, JPEG는 거부한다.
- 영역의 경계는 사람이 정한 좌표이다. 도구는 영역 밖이 그대로인 것만 증명하고, 영역 안이 보기 좋은지는 사용자가 정한다.
- 별도의 썸네일은 만들지 않는다. 해시가 다른 두 번째 파일이 생기므로 NEXUS는 원본을 대조한 뒤 작게 보여 준다.
