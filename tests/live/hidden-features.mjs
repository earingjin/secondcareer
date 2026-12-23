// 화면에서 숨긴 기능의 테스트를 건너뛰는 사유를 한 곳에서 관리한다.
// 기능을 다시 노출하면 해당 상수를 false 로 바꿔 테스트를 되살린다.

// 계정 기반 진단 접속 주소 설정(진단 링크 관리 화면의 "주소 저장" 버튼과 #assessment-url 입력).
// src/live/app.js 의 SHOW_ACCOUNT_URL_SETTINGS=false 로 숨겨졌다(커밋 c1ab86c "시범사용 ux 1차 개선").
// 무로그인 공용 링크 관리 화면이 이를 대체했다.
export const ACCOUNT_URL_UI_HIDDEN = true;
export const ACCOUNT_URL_UI_REASON =
  '숨김 기능: 계정 기반 진단 주소 설정 UI(SHOW_ACCOUNT_URL_SETTINGS=false, 커밋 c1ab86c). 다시 노출하면 tests/live/hidden-features.mjs 의 ACCOUNT_URL_UI_HIDDEN 을 false 로 바꾼다.';
