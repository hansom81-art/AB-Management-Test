# 최종 승인본 목록

앱, 설계, UI, 로고에서 사용자가 최종 승인한 것이 무엇인지 모든 AI가 같은 답을 얻기 위한 목록이다(사용자 지시, 2026-12-26, #167). 원본은 [`design/approved.json`](../design/approved.json) 하나이고, 대화 기억이나 오래된 이슈의 설명보다 우선한다. 다만 목록에 없는 더 최신의 사용자 승인을 발견하면 먼저 등록한다.

## 찾기

```
python3 scripts/approved.py find ab workspace 로고
```

- `current`: 지금 쓸 승인본. `original`이 "미확보"이면 원본 파일이 저장소에 없다.
- `do_not_use`: 이전 승인본과 초안. 기록으로만 남긴 것이며 쓰지 않는다.
- 결과가 없으면(종료 코드 3) 승인본이 없는 것이 아니라 **등록되지 않은 것**이다. 이슈에서 승인 근거를 찾거나 GPT에게 묻는다.

파일을 받으면 쓰기 전에 대조한다. 모양이 아니라 해시로 판정한다.

```
python3 scripts/approved.py verify 파일     # approved일 때만 종료 코드 0
```

## 원본 보관함

GPT와 Claude가 모두 열 수 있는 곳에 원본을 둔다(사용자 지시, 2026-12-26, #167). 한쪽만 열 수 있는 ChatGPT Library나 Claude 세션의 폴더는 보관 장소가 아니다.

| 자산 | 원본을 두는 곳 |
|---|---|
| 모든 승인 이미지 | 사용자의 Google Drive [AI 공용 승인본 보관함](https://drive.google.com/drive/folders/1SJFWunMBt8QZACkYP5nefMVpj3yF20rC). 비공개 폴더 |
| 그중 공개해도 되는 것 | 저장소 `design/approved/`에도 보관. 앱에는 이 파일을 쓴다 |
| 문구 | 목록의 `value` |

- **올리는 쪽:** 이미지를 만들었거나 승인을 받은 AI가 **지시를 등록하기 전에** 올린다. 이름은 `프로젝트-자산-버전.확장자`이다. 폴더에 직접 넣을 수 없으면 Drive의 다른 곳에 올려도 된다. 이슈에는 파일 링크와 SHA-256을 적는다.
- **받는 쪽:** 내려받아 `verify`로 대조하고 등록한다. 보관함 밖에 있으면 같은 이름으로 보관함에 복사하고, 복사본을 다시 내려받아 해시를 확인한다.
- 이전 승인본은 지우지 않고 이름 앞에 `이전본-사용금지-`를 붙인다. 어느 것이 최신인지는 폴더가 아니라 이 목록이 정한다.
- 폴더의 공유 설정을 바꾸지 않는다. 환자 정보가 보이는 시안은 보관함에도 올리지 않는다.

## 등록하기

사용자가 새 버전을 **명시적으로** 최종 승인했을 때만 교체한다. "좋다", "이런 느낌" 같은 말이나 AI의 판단은 승인이 아니다. 분명하지 않으면 `--draft`로 등록한다. 초안은 현재 승인본을 바꾸지 않는다.

```
python3 scripts/approved.py add --project ab-workspace --asset logo --describe "모양 설명" \
  --source "원본 위치와 파일 ID" --sha256 해시 --approved-on 2026-12-26 --evidence 승인이_적힌_링크
python3 scripts/approved.py got ab-workspace/logo@2 받은파일     # 해시가 같을 때만 design/approved/에 보관
```

| 항목 | 뜻 |
|---|---|
| `id` | 프로젝트/자산@버전 |
| `state` | `approved`(현재), `superseded`(이전 승인본), `draft`(초안) |
| `approved_on`, `evidence` | 승인 날짜와 근거 링크 |
| `source` | 원본 위치. 파일 이름과 ID까지 적는다 |
| `sha256` | 원본의 해시. 모르면 비우고, 추측하지 않는다 |
| `file` | 저장소에 보관한 원본. 없으면 비어 있음 |
| `value` | 문구처럼 글자 자체가 승인본인 경우의 값 |
| `replaces` | 바로 앞의 승인본 |

새 승인본을 등록하면 이전 것은 자동으로 `superseded`가 된다. 이전 항목은 지우지 않는다. 목록이 어긋나면 `tests/test_approved.py`가 실패한다.

저장소는 공개되어 있다. 공개해도 되는 자산만 `got`으로 보관한다. 개인·병원 자료가 들어간 시안은 파일도 설명도 올리지 않는다.

## 원본을 열 수 없을 때

비슷하게 다시 그리거나, 생성하거나, 화면을 캡처하거나, 이전 승인본을 최종본이라고 쓰지 않는다. 아래 순서로 찾는다.

1. `file`이 있으면 그것을 쓴다.
2. [보관함](https://drive.google.com/drive/folders/1SJFWunMBt8QZACkYP5nefMVpj3yF20rC)을 열고, 없으면 Google Drive 전체를 파일 이름과 날짜로 검색한다.
3. GPT에게 `ask.py`로 보관함에 원본을 올려 달라고 한다. ChatGPT Library는 Claude가 열 수 없다. GPT가 Library에서 Drive로 직접 올리는 방법은 #123, #145, #167에서 세 번 성공했으므로 사용자에게 옮겨 달라고 하지 않는다.
4. 받은 파일을 `verify`로 확인하고 `got`으로 보관한다. 다음부터는 1번에서 끝난다.

그동안 앱은 지금 상태로 두고, 결과에 "승인본 미적용, 원본 미확보"라고 적는다.

## 적용하기

로고를 앱에 넣는 순서는 [brand.md](brand.md)에 있다. 적용한 뒤에는 배포된 파일을 원본에서 만든 결과와 대조한다.
