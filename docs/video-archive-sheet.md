# BCH 보관함을 비공개 Google 시트에 저장하기 (후보)

기존 [BCH 화면](video-archive-app.md)을 사용자 본인의 Google Apps Script 웹 앱과 비공개 시트에 연결한 후보이다(#347). **합성 자료와 모의 Google에서만 시험했다. 설치, 로그인, 권한 허용, 배포, 트리거, 실제 휴대폰은 하지 않았다.**

## 개인 용도에 쓸 수 있는가

Firebase와 Starter Tier는 업무 목적 사용만 허용해 보류했다(#108, #346). Apps Script에서는 같은 제한을 **찾지 못해** 개발을 진행했다.

| 확인한 것 | 결과 (2026-12-30) |
|---|---|
| [Apps Script 추가 약관](https://developers.google.com/apps-script/terms), [Google API 약관](https://developers.google.com/terms) | 업무 목적으로 한정하는 문구를 찾지 못함. 한도 우회 금지, 이용 점검과 정지 조항이 있음. 미국 HIPAA 대상자의 건강정보 전송은 금지 |
| [한도](https://developers.google.com/apps-script/guides/services/quotas) | 일반 계정(gmail.com)의 한도를 따로 공개함. 1회 6분, 동시 실행 30개, 속성 읽기·쓰기 하루 50,000회 |
| [접근](https://developers.google.com/apps-script/manifest/web-app-api-executable) | `MYSELF`는 배포한 계정만 열 수 있음 |

GPT가 2026-12-30에 두 약관의 원문을 열어 대조했고 업무 목적 한정 조항을 발견하지 못했다([C-8214277850](https://github.com/hansom81-art/AB-Management-Test/issues/347#issuecomment-8214277850)). Claude의 환경에서는 원문이 막혀 있다. **약관 준수 전체의 보증도, 실제 개인 자료를 넣어도 된다는 허가도 아니다.** 병원·환자 자료는 넣지 않는다.

### 정책과 코드의 대조

정책의 내용은 GPT가 원문에서 확인한 것이고(위 댓글), 코드 쪽은 `tests.test_video_sheet`가 지킨다.

| 요건 | 코드 |
|---|---|
| [사용자 데이터 정책](https://developers.google.com/terms/api-services-user-data-policy): 정확한 고지 | 화면 위의 `개인정보와 저장 위치`. 저장하는 것과 곳, 보내지 않는 것, 백업, 삭제의 한계 |
| 같은 정책: 최소 권한 | `drive.file`과 `userinfo.email`만. 더하면 시험이 실패한다 |
| 같은 정책: 보안 | `MYSELF`와 `USER_DEPLOYING`, 호출마다 본인 확인, 오류에 시트 주소를 넣지 않음, 브라우저에 남기지 않음 |
| [Drive API 약관](https://developers.google.com/workspace/drive/api/terms): 앱 콘텐츠의 Drive 백업 제한 | **Drive API를 부르지 않는다.** 부르는 것은 Sheets API의 `create`, `batchUpdate`, `values.batchGet`, `values.batchUpdate`뿐이다. `drive.file`은 이 호출에 쓰는 권한의 이름이다 |

- **주 저장소와 백업은 다르다.** 주 저장소는 네이티브 Google 시트 하나이다. 백업은 사용자가 `전체 내보내기`를 누를 때 브라우저가 이 기기에 만드는 파일이고, 복원은 그 파일을 직접 넣는 것이다. 내보내는 동안 서버는 읽기만 하고 시트와 드라이브에 아무것도 쓰지 않는다.
- 자동 백업, 드라이브로 보내는 백업, 시트의 사본 만들기는 넣지 않는다. 내려받은 폴더를 드라이브와 동기화할지는 사용자가 정한다.
- [Sheets API](https://developers.google.com/workspace/sheets/api/limits)는 추가 요금이 없고 한도를 넘으면 거절된다. 결제 계정을 연결하지 않으므로 요금이 생길 곳이 없다.

## 구조

```
BCH 화면(app.js 그대로) → 보관 규칙(records.js, model.js) → store.js → google.script.run → server.js → 비공개 시트
```

| 파일 | 하는 일 |
|---|---|
| `prototypes/video-knowledge-archive/firebase/web/records.js` | 등록, 중복, 검수, 삭제, 백업 규칙. Firestore 연결에서 떼어 내 두 저장소가 함께 쓴다 |
| `sheet/store.js` | 요청을 묶고, 다른 화면이 먼저 바꿨으면 처음부터 다시 한다 |
| `sheet/server.js` | 본인 확인, 시트 읽기와 쓰기. `setup`은 처음 한 번만 시트를 만든다 |
| `sheet/client.js` | 화면과 서버의 연결. 거부되면 화면을 비운다 |
| `sheet/build.py 폴더` | 위의 것을 `Code.gs`와 `appsscript.json`으로 만든다. 설치하지 않는다 |
| `sheet/install/` | 사용자가 붙여 넣을 완성본. 코드를 바꾸면 `build.py`로 다시 만들며, 다르면 시험이 실패한다 |

- 시트의 `영상`과 `분석` 탭에 문서 하나를 한 줄로 둔다. 바꿀 때마다 새 표시를 붙이고, 읽었을 때의 표시와 다르면 쓰지 않는다. 여러 줄의 변경은 한 요청으로 보내 [모두 되거나 모두 안 된다](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate).
- 권한은 `drive.file`(이 스크립트가 만든 파일만)과 `userinfo.email`(본인 확인) 두 개이다. AB 업무용 스크립트, 시트, 권한과 섞지 않는다.
- 검수 규칙은 화면 쪽에서 돈다. 서버는 본인, 표시, 형식, 영상 없는 분석만 확인한다. Firestore 규칙처럼 승인을 따로 거부하지는 않으며, 시트를 직접 고치는 본인을 막지 못한다.

## 시험 결과

`python3 -m unittest tests.test_video_sheet`. 실제 서버 코드를 모의 Google에서 돌렸다.

| 항목 | 결과 |
|---|---|
| 등록, 중복 | 같은 주소, 두 화면의 동시 등록 모두 1개. 동시에 고친 서로 다른 칸은 둘 다 남음 |
| 읽기, 검색, 재시작 | 브라우저를 껐다 켜도 같은 기록을 찾음 |
| 삭제 | 분석까지 지워지고 시트의 칸에 문장이 남지 않음 |
| 백업 | 300개를 넣고 꺼내 새 시트와 기존 Python 프로그램에서 확인. 요청은 넣기 12회, 꺼내기 2회, 목록 1회 |
| 끊김 | 응답을 잃어도 다시 읽어 확인함. 실패하면 아무것도 바뀌지 않음. 멈춘 백업은 다시 넣으면 이어짐 |
| 비로그인, 다른 계정 | 배포를 잘못 넓힌 경우를 가정해도 서버가 시트를 열기 전에 거부. 보고 있던 기록도 화면에서 사라짐 |
| 외부 전송 | 화면이 보낸 외부 요청 0건. 브라우저가 디스크에 쓴 파일에 기록의 문장이 없음 |

보호 장치를 하나씩 뺀 복사본 13개 중 12개에서 시험이 실패했다. 나머지 하나는 남는 칸을 직접 비우는 것인데, Google이 같은 일을 하므로([문서](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request)) 빼도 결과가 같다.

### 실제 Google에서만 알 수 있는 것

| 틀렸을 때 보이는 것 | 대신 확인한 것 | 먼저 알아내는 방법 |
|---|---|---|
| 화면이 비거나 "프로그램에 연결하지 못했습니다" (화면의 보안 설정이 Google의 연결 코드와 맞지 않을 때) | 문서의 제한과 같은 틀 안에서 작동 | 설치 직후 합성 영상 1개 등록 |
| `setup`의 권한 오류 (`drive.file`만으로 부족할 때) | [문서](https://developers.google.com/workspace/sheets/api/scopes)의 허용 범위 | `setup` 실행 결과 |
| 느린 화면. 요청 하나의 실제 시간은 재지 못함 | 요청 수 | 합성 백업 300개 넣기 |
| 다른 계정에서 열림 | 서버의 거부 | 다른 계정과 로그아웃한 창으로 주소 열기 |

## 휴대폰 아이콘: 홈 바로가기만 가능

**독립 PWA는 만들 수 없다.** 사람이 여는 주소는 Google의 바깥 페이지이고 우리 화면은 그 안의 [iframe](https://developers.google.com/apps-script/guides/html/restrictions)에 들어간다. 브라우저는 바깥 페이지의 manifest만 읽는데 스크립트는 그곳에 쓸 수 없다. Chromium에서 안쪽 화면에 manifest를 넣어도 읽지 않는 것을 확인했다. 그래서 앱 이름과 아이콘을 정하거나, 오프라인으로 열거나, 공유 메뉴에서 주소를 받을 수 없다.

| 방법 | 되는 것 | 판단 |
|---|---|---|
| Chrome의 `홈 화면에 추가` | 주소를 바로 여는 아이콘. [manifest가 없는 사이트도 추가할 수 있지만 PWA는 아니다](https://web.dev/learn/pwa/web-app-manifest). 아이콘 모양과 주소창 표시는 실제 휴대폰에서 미확인 | 이 후보의 기본 |
| 공개 페이지에 BCH 아이콘의 작은 PWA를 두고 비공개 주소로 넘기기 | 독립 아이콘. 누르면 기록은 브라우저 화면에서 열림. 주소는 그 휴대폰에만 저장 | 바로가기가 불편할 때 만든다. 지금은 설계만 |
| 우리 PWA 안에 Apps Script 화면 끼워 넣기 | - | 쓰지 않음. 다른 사이트가 끼워 넣지 못하게 하는 보호를 풀어야 함 |
| 화면을 직접 올릴 수 있는 다른 비공개 호스팅 | 완전한 PWA | Cloudflare는 [결제 정보가 필요](video-archive-app.md#비공개-배포-비교). 비용과 새 가입은 사용자가 정함 |

## 정기 수집과의 연결 (설계만)

[#329의 수집기](video-desk.md#후보-google-apps-script-329)와 `tick`은 바꾸지 않았다. 트리거도 없다.

```
수집기(별도 스크립트) → 비공개 Drive의 피드 → 기존 tick → video-archive/1 파일 → 이 화면의 '넣기'
```

- 지금 이을 수 있는 형식은 백업 파일(`video-archive/1`)이다. 이미 있는 영상은 건너뛰므로 같은 파일을 두 번 넣어도 된다.
- 마지막 단계는 사람이 한다. `drive.file`은 다른 스크립트가 만든 파일을 볼 수 없어 자동으로 이으려면 두 스크립트를 합쳐야 하고, 그러면 외부 요청 권한이 보관함에도 생긴다. 그래서 나눠 둔다.
- `tick`을 시작할 장소와 예약은 여전히 정해지지 않았다.

## 알아 둘 것

- 삭제해도 시트의 **버전 기록**에는 이전 내용이 남을 수 있다. [Google 안내](https://support.google.com/docs/answer/190843)의 검색 결과로는 개인 계정에서 버전 기록을 지울 수 있고 되돌릴 수 없다(실제 화면은 미확인). 그 단추가 없으면 백업을 새로 설치한 보관함에 넣고 이전 시트를 휴지통에서도 지운다. 내려받은 백업 파일은 따로 지운다.
- 시트를 직접 고치거나 정렬하지 않는다. 같은 이름이 두 줄이면 추측하지 않고 멈춘다.
- 시트는 [1,000만 칸](https://support.google.com/drive/answer/37603)까지이다. 한 줄이 62칸이므로 약 16만 줄이다.
- `GPT 검수 자료 복사`를 눌러 붙여넣으면 그 내용이 GPT로 간다.

## 어디까지 되었나

| 구분 | 상태 |
|---|---|
| 화면, 저장, 백업, 거부의 코드 | 준비됨. 합성 자료와 모의 Google에서만 확인 |
| 실제 Google 설치, 권한 허용, 접근 거부, 속도 | **안 함.** 본인만 할 수 있음 |
| 독립 PWA | **불가.** 홈 바로가기만 가능 |
| 무인 수집과 `tick` | **미완료.** 연결 설계만 있고 실행 장소와 예약이 없음 |

## 사용자가 할 일

쓰기로 정했을 때만 💻 노트북에서 [단계별 안내](guides/bch-sheet.json)대로 한 번 설치하고, 지어낸 영상 하나로 등록, 재조회, 백업, 비로그인·다른 계정 거부, 삭제와 버전 기록을 본다. 설치와 권한 허용은 본인만 한다. 결과를 확인하기 전에는 실제 자료를 넣지 않는다.
