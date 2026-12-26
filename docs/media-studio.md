# 무료 이미지·영상 제작

설명을 적으면 내 컴퓨터에서 이미지와 짧은 영상을 만드는 독립 모듈이다(#151). 코드는 `prototypes/media-studio`에 있고 NEXUS 화면이나 다른 앱의 자료를 읽지 않는다.

**추가 요금이 나올 수 없게 만들었다.** 고를 수 있는 유료 서비스가 없고, 제작 엔진은 키를 받지 않으며 외부 접속이 끊긴 상태로만 실행된다. 끊을 수 없는 컴퓨터에서는 실행을 거부한다. 전기료와 컴퓨터는 이미 있는 것을 쓴다.

## 쓰는 방법

Linux 또는 Windows의 WSL2가 필요하다(`git`, `cmake`, C++ 컴파일러, `ffmpeg`).

```
cd prototypes/media-studio
python3 studio.py setup      # 처음 한 번. NVIDIA GPU가 있으면 --cuda (미검증)
python3 serve.py             # 화면. http://localhost:8061
python3 studio.py image "a red boat on a calm lake"      # 화면 없이 바로 만들기
```

화면은 처음에 연결 코드를 묻는다. 코드는 `~/.nexus-media/pairing-code`에 있고 그 컴퓨터의 사용자만 읽을 수 있다. 결과와 기록도 `~/.nexus-media/jobs`에만 저장한다. 결과가 실수로 공개되지 않도록 Git 저장소 안에는 저장하지 않는다.

## 실제로 만든 결과 (2026-12-26)

RESULTS

## 필요한 사양

| | 최소 | 비고 |
|---|---|---|
| 메모리 | 남은 메모리 9GB | 부족하면 시작하지 않는다 |
| 디스크 | 설치 때 약 15GB, 설치 후 약 7.5GB | 부족하면 시작하지 않는다 |
| GPU | 없어도 된다 | 없으면 이미지 한 장에 십몇 분이 걸리고, 그동안 CPU를 모두 써서 전기와 발열이 는다 |

## 원본 Open Generative AI를 그대로 쓰지 않은 이유

[원본](https://github.com/Anil-matcha/Open-Generative-AI) v2.1.0(커밋 `e3940de`, MIT)의 코드와 문서를 확인했다.

- **로컬 모드에는 키가 필요 없다.** 이미지는 stable-diffusion.cpp, 영상은 따로 설치한 Wan2GP가 만든다. 단, 데스크톱 앱에서만 되고 웹 버전은 항상 유료 MuAPI를 쓴다.
- 같은 앱 안에 MuAPI 화면이 함께 있어 유료 경로를 완전히 막을 수 없고, 휴대폰에서 요청할 수 없다.
- 로컬 영상은 NVIDIA나 AMD GPU가 꼭 필요하다.

그래서 원본이 쓰는 것과 **같은 이미지 엔진과 같은 SDXL 모델**만 가져오고, 화면과 실행기는 새로 만들었다. 원본의 자체 테스트는 이 세션에서 실행이 차단되어 확인하지 못했다.

## 엔진과 모델 비교

이용 조건은 원본의 라이선스 파일이나 README에서 확인했다. `검색`은 검색 결과로만 확인한 것이다. 법률 자문이 아니다.

| 이름 | 용도 | GPU | 이용 조건 | 판단 |
|---|---|---|---|---|
| [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) | 엔진 | 없어도 됨 | MIT | **사용** |
| [SDXL Base 1.0](https://hub.docker.com/r/ai/stable-diffusion) | 이미지 | 없어도 됨 | [Open RAIL++-M](https://github.com/Stability-AI/generative-models/blob/main/model_licenses/LICENSE-SDXL1.0). 결과물에 권리를 주장하지 않지만 금지 용도가 있다. **의료 조언과 검사 결과 해석에는 쓸 수 없다** | **사용** |
| [Wan 2.1 1.3B](https://github.com/Wan-Video/Wan2.1) | 영상 | VRAM 8.19GB. RTX 4090에서 5초 영상에 약 4분(원본 설명) | Apache 2.0. 결과물에 권리를 주장하지 않음 | GPU PC가 있으면 1순위 |
| Z-Image Turbo | 이미지 | 권장 | Apache 2.0 (검색) | SDXL의 다음 후보 |
| FLUX.1 dev | 이미지 | 권장 | 비상업용 (검색) | 제외 |
| [HunyuanVideo 1.5](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5/blob/main/LICENSE) | 영상 | 필요 | **한국은 이용 허가 지역에서 빠져 있다** | 제외 |
| [ComfyUI](https://github.com/Comfy-Org/ComfyUI) | 화면과 엔진 | 권장 | GPL-3.0 | 기능은 많지만 Python 환경과 확장 관리가 커서 지금은 제외 |
| [Wan2GP](https://github.com/deepbeepmeep/Wan2GP) | 영상 엔진 | 필요 | 자체 라이선스. 회사 내 사용과 결과물 판매 가능, 유료 서비스에 넣는 것은 금지 | stable-diffusion.cpp도 Wan을 지원하므로 불필요 |

모델은 Docker가 [공식 계정](https://hub.docker.com/r/ai/stable-diffusion)으로 배포하는 원본 SDXL이며, 파일의 해시를 코드에 고정했다. 다르면 지우고 설치를 멈춘다.

## 영상은 어떻게 만드나

영상 전용 모델이 아니다. SDXL이 첫 그림을 그리고, 조금씩 확대하며 8번 다시 그린 뒤, ffmpeg가 사이를 채워 약 4초로 만든다. **천천히 다가가는 장면에는 맞지만 사람이 걷는 것 같은 움직임은 만들지 못한다.** 그런 영상에는 GPU와 Wan이 필요하다.

## 안전장치

| 위험 | 막는 방법 | 확인 |
|---|---|---|
| 유료 서비스로 연결 | 엔진을 네트워크가 없는 공간(`unshare --net`)에서 실행한다. 격리가 실제로 되었는지 매번 확인하고, 안 되면 거부한다. 설치 때도 정한 주소에서만 받는다 | 테스트 |
| 키나 토큰 유출 | 엔진에 환경 변수를 넘기지 않는다 | 테스트 |
| 다른 사람의 접속 | 이 컴퓨터에서만 열린다. 연결 코드, 10회 제한, 다른 사이트의 요청 거부 | 테스트 |
| 개인·병원 자료 섞임 | 다른 앱의 자료를 읽거나 파일을 올리는 기능이 없다. 설명은 결과 파일과 서버 출력에 남기지 않는다 | 코드 |

환자나 개인을 알아볼 수 있는 내용은 설명에 적지 않는다. 프로그램이 내용을 걸러 주지는 않는다.

## 아직 안 되는 것

- **실제 휴대폰:** 화면은 휴대폰 크기의 Chromium으로만 확인했다. 휴대폰에서 쓰려면 PC와 휴대폰을 잇는 비공개 터널이 필요하다. [비교 결과](archive-ui.md#비공개-배포-후보)의 Tailscale Serve가 1순위이고, `serve.py --name 터널이름`으로 그 주소만 허용한다. 새 서비스 가입이라 사용자가 정한다.
- **클라우드 세션은 상시 제작용이 아니다.** 끝나면 파일이 사라진다. 계속 쓰려면 켜 둘 컴퓨터가 필요하다.
- **GPU 빌드와 Wan:** 이 환경에 GPU가 없고, Wan을 받는 `huggingface.co`가 막혀 있어 시험하지 못했다.
