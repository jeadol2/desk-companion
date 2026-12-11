// 카드/QR 동작(출근·집중·회의·자리비움·퇴근)과 근무시간 집계
(() => {
  'use strict';
  const DC = window.DC;
  const { el, $, hm, dayStr, startOfDay, fmtDur, toMin, MIN, HOUR, DAY } = DC;
  Object.assign(DC.typeLabels, { work: '근무', meeting: '회의', away: '자리' });

  const workMap = () => DC.S.work || (DC.S.work = {});
  const workOf = (day = DC.S.day) => workMap()[day] || (workMap()[day] = {});
  const fmtH = (ms) => `${(ms / HOUR).toFixed(1)}h`;

  // 근로기준법 휴게시간: 4시간 이상 30분, 8시간 이상 1시간
  function breakFor(span) {
    if (DC.S.prefs.breakAuto === false) return 0;
    return span >= 8 * HOUR ? HOUR : span >= 4 * HOUR ? 30 * MIN : 0;
  }
  function workedMs(day) {
    const w = workMap()[day];
    if (!w || !w.in) return 0;
    const end = w.out || (day === dayStr() ? Date.now() : w.in);
    const span = Math.max(0, end - w.in);
    return Math.max(0, span - breakFor(span));
  }
  function weekDays(ref = new Date()) {
    const d = new Date(ref); d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 월요일 시작
    return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x; });
  }
  function weekStats(ref) {
    const days = weekDays(ref).map((date) => ({ date, key: dayStr(date), ms: workedMs(dayStr(date)), w: workMap()[dayStr(date)] || {} }));
    return { days, total: days.reduce((a, b) => a + b.ms, 0) };
  }

  // 히어로 영역의 근무 문구
  DC.workdayText = (now) => {
    const w = workMap()[DC.S.day];
    if (w && w.in && !w.out) {
      const we = startOfDay(now) + toMin(DC.S.prefs.workEnd) * MIN;
      const left = we - now.getTime();
      return `출근 ${hm(w.in)} · 근무 ${fmtDur(workedMs(DC.S.day))}` + (left > 0 ? ` · 퇴근까지 ${fmtDur(left)}` : ' · 퇴근 시간이 지났어요');
    }
    if (w && w.out && w.in) return `퇴근 ${hm(w.out)} · 오늘 근무 ${fmtDur(workedMs(DC.S.day))} · 수고하셨어요`;
    return DC.defaultWorkdayText(now);
  };
  $('#workday').addEventListener('click', () => workModal());

  // ---------- actions ----------
  function ripple() {
    const r = el('div', { class: 'tap-ripple' });
    document.body.append(r);
    setTimeout(() => r.remove(), 1000);
  }

  function checkin() {
    const w = workOf();
    if (w.out) {
      delete w.out; DC.save();
      DC.addLog('work', '퇴근 취소 (다시 근무)');
      DC.toast('퇴근 기록을 취소하고 이어서 근무해요');
      return;
    }
    if (w.in) { DC.toast(`이미 ${hm(w.in)}에 출근했어요`); briefing(false); return; }
    w.in = Date.now(); DC.save();
    DC.addLog('work', '출근');
    DC.chime(2);
    briefing(true);
  }

  function briefing(fresh) {
    const now = Date.now();
    const st = DC.scheduleState(now);
    const left = st.timed.filter((e) => e.end > now);
    const todos = DC.todoList().filter((t) => !t.done);
    const carried = todos.filter((t) => t.carried).length;
    const body = el('div', {},
      el('div', { class: 'big-num' }, hm(workOf().in), el('small', { text: '출근' })),
      el('div', { class: 'field-label', text: `오늘 남은 일정 ${left.length}개` }),
      left.length
        ? el('ul', { class: 'row-list' }, ...left.slice(0, 5).map((e) => el('li', {},
            el('span', { class: 'ag-bar', style: `--c:${e.color};align-self:stretch` }),
            el('span', { class: 'ag-time', text: hm(e.start) }),
            el('div', { class: 'row-main' }, el('div', { class: 'row-title', text: e.title }),
              e.location ? el('div', { class: 'row-sub', text: e.location }) : null))))
        : el('div', { class: 'empty', text: '남은 일정이 없어요' }),
      el('div', { class: 'field-label', text: `할 일 ${todos.length}개` }),
      el('div', { class: 'help', text: todos.length
        ? `${carried ? `어제에서 넘어온 일 ${carried}개 포함 · ` : ''}먼저 할 일: ${todos[0].text}`
        : '할 일이 비어 있어요. 오늘 할 일을 적어 보세요.' }));
    DC.openModal(fresh ? '좋은 아침이에요 ☀️' : '오늘 브리핑', body, [{ label: '시작하기', primary: true }]);
  }

  function focusAction() {
    const t = DC.timer();
    if (t.running && t.mode === 'focus') { DC.openImmersive(); DC.toast('이미 집중하고 있어요'); return; }
    DC.closeModal();
    DC.startFocus();
    DC.openImmersive();
    DC.toast('집중 시작 · 25분');
  }

  function meeting() {
    const cur = DC.statusCur;
    if (cur && cur.st.key === 'meeting') { DC.hideStatus('card'); return; }
    const now = Date.now();
    const st = DC.scheduleState(now);
    const ev = st.current || (st.next && st.next.start - now < 15 * MIN ? st.next : null);
    const title = ev ? ev.title : '회의';
    DC.closeModal();
    DC.showStatus('meeting', {
      sub: ev ? `${hm(ev.end)} 종료 예정` : undefined, // 방문자에게 회의 제목은 보이지 않게
      onClose: (reason, ms) => {
        DC.addLog('meeting', `${title} · ${fmtDur(ms)}`);
        if (reason !== 'replaced') DC.toast(`회의 기록: ${title} · ${fmtDur(ms)}`);
      },
    });
  }

  function away() {
    const cur = DC.statusCur;
    if (cur && cur.st.key === 'away') { DC.hideStatus('card'); return; }
    DC.closeModal();
    DC.showStatus('away', {
      onClose: (reason, ms) => {
        DC.addLog('away', `자리 비움 ${fmtDur(ms)}`);
        if (reason !== 'replaced') DC.toast(`다시 오셨네요 · ${fmtDur(ms)} 자리 비움`);
      },
    });
  }

  function checkout() {
    const w = workOf();
    if (!w.in) DC.toast('출근 기록이 없어요. 근무시간 화면에서 직접 입력할 수 있어요');
    w.out = Date.now(); DC.save();
    DC.addLog('work', '퇴근');
    if (DC.statusCur) DC.hideStatus('card');
    if (DC.timer().running) DC.startPause();
    DC.chime(3);
    summary();
  }

  function summary() {
    const day = DC.S.day, w = workOf();
    const f = DC.S.focus[day] || { sessions: 0, minutes: 0 };
    const all = DC.todoList();
    const done = all.filter((t) => t.done).length, left = all.length - done;
    const logs = DC.S.logs.filter((l) => dayStr(new Date(l.ts)) === day && l.type === 'log').length;
    const week = weekStats();
    const dl = el('dl', { class: 'kv' });
    const row = (k, v) => { dl.append(el('dt', { text: k }), el('dd', { text: v })); };
    row('출근 · 퇴근', `${w.in ? hm(w.in) : '—'} · ${w.out ? hm(w.out) : '—'}`);
    row('집중', `${f.sessions}회 · ${f.minutes}분`);
    row('완료한 일', `${done}개`);
    row(all === DC.S.todos ? '남은 일 (내일로 이월)' : '남은 일', `${left}개`);
    row('업무 기록', `${logs}건`);
    row('이번 주 누적', fmtH(week.total));
    DC.openModal('오늘도 수고하셨어요 🌙', el('div', {},
      el('div', { class: 'big-num' }, fmtDur(workedMs(day)), el('small', { text: '오늘 근무' })),
      el('div', { style: 'height:14px' }), dl), [
      { label: '근무시간', onClick: () => { setTimeout(() => workModal(), 0); } },
      { label: '오늘 기록', onClick: () => { setTimeout(() => $('#btnLogs').click(), 0); } },
      { label: '확인', primary: true },
    ]);
  }

  DC.ACTIONS = {
    checkin: { label: '출근', run: checkin },
    focus: { label: '집중 시작', run: focusAction },
    meeting: { label: '회의 (시작/종료)', run: meeting },
    away: { label: '자리 비움 (시작/복귀)', run: away },
    checkout: { label: '퇴근', run: checkout },
  };
  DC.runAction = (key, ctx = {}) => {
    const a = DC.ACTIONS[key];
    if (!a) { DC.toast('알 수 없는 동작이에요'); return; }
    DC.ensureAudio();
    ripple();
    a.run(ctx);
  };

  // ---------- work hours modal ----------
  const DOW = ['월', '화', '수', '목', '금', '토', '일'];
  function workModal(ref = new Date(), selKey = dayStr()) {
    const body = el('div', {});
    const render = () => {
      const { days, total } = weekStats(ref);
      const sel = days.find((d) => d.key === selKey) || days[0];
      selKey = sel.key;
      const over = total - 40 * HOUR;
      const note = total > 52 * HOUR ? `⚠ 주 52시간을 ${fmtH(total - 52 * HOUR)} 넘었어요`
        : over > 0 ? `기준(40h)보다 ${fmtH(over)} 더 일했어요` : `기준(40h)까지 ${fmtH(-over)} 남았어요`;
      const maxMs = Math.max(10 * HOUR, ...days.map((d) => d.ms));
      const inI = el('input', { type: 'time', value: sel.w.in ? hm(sel.w.in) : '' });
      const outI = el('input', { type: 'time', value: sel.w.out ? hm(sel.w.out) : '' });
      body.replaceChildren(
        el('div', { class: 'form-row', style: 'justify-content:space-between' },
          el('button', { class: 'btn small', type: 'button', text: '◀ 이전 주', onclick: () => { ref = new Date(ref.getTime() - 7 * DAY); selKey = ''; render(); } }),
          el('span', { class: 'help', text: `${dayStr(days[0].date).slice(5)} ~ ${dayStr(days[6].date).slice(5)}` }),
          el('button', { class: 'btn small', type: 'button', text: '다음 주 ▶', onclick: () => { ref = new Date(ref.getTime() + 7 * DAY); selKey = ''; render(); } })),
        el('div', { class: 'big-num', style: 'margin-top:12px' }, fmtH(total), el('small', { text: '이번 주 근무' })),
        el('div', { class: 'help', style: total > 52 * HOUR ? 'color:var(--danger)' : '', text: note }),
        el('div', { class: 'week' }, ...days.map((d, i) => el('div', { class: 'col' + (d.key === selKey ? ' sel' : ''), onclick: () => { selKey = d.key; render(); } },
          el('span', { class: 'val', text: d.ms ? fmtH(d.ms) : '' }),
          el('div', { class: 'bar' + (d.ms > 8 * HOUR ? ' over' : '') + (d.key === dayStr() ? ' today' : ''), style: `height:${(d.ms / maxMs) * 100}%` }),
          el('span', { class: 'day', text: DOW[i] })))),
        el('div', { class: 'field-label', text: `${sel.key.slice(5).replace('-', '/')} (${DOW[days.indexOf(sel)]}) 기록 수정` }),
        el('div', { class: 'form-row' }, inI, el('span', { text: '–' }), outI,
          el('button', { class: 'btn small primary', type: 'button', text: '저장', onclick: () => {
            const base = startOfDay(sel.date);
            const w = workMap()[sel.key] || (workMap()[sel.key] = {});
            const ni = inI.value ? base + toMin(inI.value) * MIN : null;
            const no = outI.value ? base + toMin(outI.value) * MIN : null;
            if (ni && no && no <= ni) { DC.toast('퇴근 시각이 출근보다 빨라요'); return; }
            if (ni) w.in = ni; else delete w.in;
            if (no) w.out = no; else delete w.out;
            DC.save(); DC.toast('저장했어요'); render();
          } })),
        el('div', { class: 'help', style: 'margin-top:8px', text: DC.S.prefs.breakAuto === false ? '휴게시간을 빼지 않고 계산해요.' : '휴게시간(4시간 이상 30분, 8시간 이상 1시간)을 빼고 계산해요.' }));
    };
    render();
    DC.openModal('근무시간', body, [{ label: '닫기', primary: true }]);
  }

  DC.settingsSections.push(() => {
    const cb = el('input', { type: 'checkbox' }); cb.checked = DC.S.prefs.breakAuto !== false;
    return {
      el: el('div', {},
        el('div', { class: 'field-label', text: '근무시간 집계' }),
        el('label', { class: 'toggle' }, el('span', { text: '휴게시간 자동 제외 (4시간 이상 30분, 8시간 이상 1시간)' }), cb)),
      save: () => { DC.S.prefs.breakAuto = cb.checked; },
    };
  });

  DC.work = { workModal, workedMs, weekStats, summary, briefing };
})();
