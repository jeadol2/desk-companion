# Desk Companion

토스 프론트 1.5(LineageOS)를 책상용 업무 보조 화면으로 쓰기 위한 웹앱.

## 구조

| 파일 | 역할 |
|---|---|
| `index.html` | 화면 마크업 |
| `css/app.css` | 전체 스타일 |
| `js/app.js` | 코어: 시계, 일정(구글 캘린더), 할 일, 집중 타이머, 기록, 상태 화면, 설정. `window.DC` 공용 API 제공 |
| `js/mstodo.js` | Microsoft To Do 연동 (MSAL 로그인 + Graph API). HTTPS에서만 동작 |
| `js/work.js` | 카드/QR 동작(출근·집중·회의·자리비움·퇴근), 근무시간 집계 |
| `js/nfc.js` | Web NFC, USB NFC 리더(키보드 입력), 카드 등록·관리 |
| `js/scanner.js` | QR·바코드 스캔 (내장 BarcodeDetector → 없으면 ZXing WASM 폴리필) |
| `js/presence.js` | 카메라 자리 감지(움직임 + 선택적 얼굴 인식), 스트레칭 알림 |
| `js/dev.js` | 개발자 패널 (기기 없이 시뮬레이션) |
| `diag.html` | 기기 하드웨어 진단 페이지 |
| `apps-script/Code.gs` | 구글 캘린더 → JSON 웹 앱 |

데이터는 모두 브라우저 `localStorage`(`deskCompanion.v1`)에 저장.

## PC에서 개발

- `index.html?dev=1` 로 열면 개발자 패널(DEV)이 켜짐. 설정 → 개발 · 진단에서도 켤 수 있음.
- 카메라는 PC 웹캠으로, 없으면 스캔 화면의 "이미지로 스캔"으로 테스트.

## 카드 · QR 명령

NFC 카드는 시리얼 번호로 등록해 동작을 지정. 태그나 QR에 아래 텍스트를 넣으면 등록 없이 동작:

- `dc:checkin` `dc:focus` `dc:meeting` `dc:away` `dc:checkout`
- `dc:todo:할 일 내용` (QR)

## 기기 배포 시 필요 사항

- NFC·카메라·화면 꺼짐 방지는 **HTTPS**에서만 동작 → HTTPS 호스팅 필요
- 기기에서 먼저 `diag.html` 로 하드웨어 동작 확인

## Microsoft To Do 연결 (앱 등록)

1. https://entra.microsoft.com (또는 portal.azure.com) → **앱 등록** → **새 등록**
   - 지원되는 계정 유형: 개인 계정이면 "개인 Microsoft 계정만", 회사 계정이면 "조직 디렉터리의 계정"
   - 리디렉션 URI: 플랫폼 **단일 페이지 애플리케이션(SPA)**, 값은 앱 설정 화면에 표시되는 주소(예: `https://<아이디>.github.io/desk-companion/`)
2. 등록 후 **애플리케이션(클라이언트) ID** 복사
3. **API 사용 권한**에 Microsoft Graph 위임 권한 `Tasks.ReadWrite`, `User.Read` 추가 (기본으로 User.Read는 있음)
4. 앱 설정 → Microsoft To Do → 클라이언트 ID 입력, 계정 종류 선택 → **Microsoft 로그인**

클라이언트 ID는 비밀값이 아니며(공개 클라이언트), 토큰은 기기 브라우저에만 저장됨.
