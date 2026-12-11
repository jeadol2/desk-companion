/**
 * Desk Companion — 구글 캘린더 연동용 Apps Script
 *
 * [설정 방법]
 * 1. https://script.google.com 접속 → "새 프로젝트"
 * 2. 기본 코드를 지우고 이 파일 내용을 통째로 붙여넣기
 * 3. 아래 TOKEN 값을 아무도 모를 긴 문자열로 바꾸기 (예: 랜덤 영문+숫자 24자 이상)
 * 4. 좌측 ⚙ "프로젝트 설정" → 시간대를 "(GMT+09:00) 서울"로 설정
 * 5. 우측 상단 "배포" → "새 배포" → 유형 "웹 앱"
 *      - 다음 사용자 인증 정보로 실행: "나"
 *      - 액세스 권한이 있는 사용자: "모든 사용자"
 *    → 배포 → 캘린더 접근 권한 승인
 * 6. 발급된 웹 앱 URL(https://script.google.com/macros/s/.../exec)과 TOKEN을
 *    Desk Companion 화면 우측 상단 ⚙ 설정에 입력
 *
 * 코드를 수정한 뒤에는 "배포 관리" → 기존 배포 편집 → 버전 "새 버전"으로 다시 배포해야 반영됩니다.
 */

const TOKEN = 'CHANGE-ME-to-a-long-random-string';

// 가져올 캘린더 목록. 'primary' = 기본 캘린더. 다른 캘린더는 캘린더 설정의 "캘린더 ID"를 추가.
const CALENDAR_IDS = ['primary'];

// 내가 '거절'한 일정은 숨김
const HIDE_DECLINED = true;

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (TOKEN === 'CHANGE-ME-to-a-long-random-string' || p.token !== TOKEN) {
    return respond_({ ok: false, error: 'unauthorized' }, p.callback);
  }

  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from = Number(p.from) || dayStart.getTime();
  let to = Number(p.to) || from + 2 * 86400000;
  if (to - from > 14 * 86400000) to = from + 14 * 86400000; // 최대 14일

  const events = [];
  CALENDAR_IDS.forEach(function (id) {
    const cal = id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id);
    if (!cal) return;
    cal.getEvents(new Date(from), new Date(to)).forEach(function (ev) {
      if (HIDE_DECLINED) {
        try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (err) {}
      }
      events.push({
        id: ev.getId() + '_' + ev.getStartTime().getTime(),
        title: ev.getTitle() || '(제목 없음)',
        start: ev.getStartTime().getTime(),
        end: ev.getEndTime().getTime(),
        allDay: ev.isAllDayEvent(),
        location: ev.getLocation() || '',
        calendar: cal.getName(),
        color: ev.getColor ? colorOf_(ev, cal) : cal.getColor(),
      });
    });
  });
  events.sort(function (a, b) { return a.start - b.start; });

  return respond_({ ok: true, generatedAt: Date.now(), events: events }, p.callback);
}

// 일정별 색상이 지정돼 있으면 그 색, 아니면 캘린더 색
const EVENT_COLORS_ = {
  '1': '#7986cb', '2': '#33b679', '3': '#8e24aa', '4': '#e67c73', '5': '#f6bf26', '6': '#f4511e',
  '7': '#039be5', '8': '#616161', '9': '#3f51b5', '10': '#0b8043', '11': '#d50000',
};
function colorOf_(ev, cal) {
  const c = ev.getColor();
  return (c && EVENT_COLORS_[c]) || cal.getColor();
}

function respond_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback && /^[\w$.]+$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

// 스크립트 편집기에서 직접 실행해 권한 승인/동작 확인용
function testRun() {
  const out = doGet({ parameter: { token: TOKEN } });
  Logger.log(out.getContent());
}
