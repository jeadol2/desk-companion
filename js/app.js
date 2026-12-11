(() => {
  'use strict';
  // 다른 모듈(work/nfc/scanner/presence/dev)이 사용하는 공용 API
  const DC = window.DC = { onTick: [], onMinute: [], onRollover: [], settingsSections: [], typeLabels: {} };
  const runHooks = (list, ...args) => { for (const fn of list) { try { fn(...args); } catch (e) { console.error(e); } } };
  const KEY = 'deskCompanion.v1';
  const FOCUS_MS = 25 * 60 * 1000;
  const BREAK_MS = 5 * 60 * 1000;
  const SYNC_EVERY_MS = 5 * 60 * 1000;
  const LOG_KEEP_DAYS = 30;
  const RING_C = 2 * Math.PI * 52;
  const DAY = 864e5, HOUR = 36e5, MIN = 6e4;

  // ---------- icons ----------
  const ICONS = {
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    pen: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M14.5 7.5l2 2"/>',
    checkSq: '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M8.5 12.3l2.4 2.4 4.6-5"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    signal: '<circle cx="12" cy="12" r="2.5"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="4.5" cy="12" r=".8" fill="currentColor"/><circle cx="4.5" cy="17.5" r=".8" fill="currentColor"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
    swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="7" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.6" y="5.5" width="3.4" height="13" rx="1" fill="currentColor" stroke="none"/>',
    rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4.5h-4.5"/>',
    x: '<path d="M7 7l10 10M17 7L7 17"/>',
    scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M4 12h16"/>',
    nfc: '<path d="M6 8.5a5 5 0 0 1 0 7M9.5 6a9 9 0 0 1 0 12M13 3.5a13 13 0 0 1 0 17"/>',
    cam: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13.5" r="3.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  };
  const svgIcon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  document.querySelectorAll('[data-icon]').forEach((n) => { n.innerHTML = svgIcon(n.dataset.icon); });

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, '0');
  const dayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = (d) => { d = new Date(d); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const fmtDur = (ms) => {
    const m = Math.max(1, Math.ceil(ms / MIN));
    if (m < 60) return `${m}분`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h}시간 ${r}분` : `${h}시간`;
  };
  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v; // 정적인 아이콘 마크업에만 사용
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of kids) if (c != null && c !== false) e.append(c);
    return e;
  };

  // ---------- state ----------
  const defaults = () => ({
    day: dayStr(), todos: [], events: [], logs: [], focus: {},
    timer: { mode: 'focus', running: false, endAt: 0, remaining: FOCUS_MS },
    cal: { url: '', token: '', events: [], fetchedAt: 0, error: null },
    prefs: { lite: false, workStart: '09:00', workEnd: '18:00' },
  });
  let S;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY)) || {};
    const d = defaults();
    S = Object.assign(d, raw);
    S.cal = Object.assign(d.cal, raw.cal || {});
    S.prefs = Object.assign(d.prefs, raw.prefs || {});
  } catch (e) { S = defaults(); }
  // v0 → v1: 수동 일정 {time,title} → {start,end,title}
  const base0 = new Date(S.day + 'T00:00').getTime();
  S.events = S.events.map((e) => (e.time ? { id: e.id, title: e.title, start: base0 + toMin(e.time) * MIN, end: base0 + toMin(e.time) * MIN + HOUR } : e));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

  function rollover() {
    const today = dayStr();
    if (S.day === today) return false;
    S.todos = S.todos.filter((t) => !t.done).map((t) => ({ ...t, carried: true }));
    S.events = [];
    const cutoff = Date.now() - LOG_KEEP_DAYS * DAY;
    S.logs = S.logs.filter((l) => l.ts >= cutoff);
    S.day = today;
    save();
    return true;
  }

  // ---------- events (Google + manual) ----------
  const MANUAL_COLOR = '#8fb0ff';
  function allEvents() {
    const g = (S.cal.events || []).map((e) => ({ ...e, source: 'google', color: e.color || '#7aa2ff' }));
    const m = S.events.map((e) => ({ ...e, source: 'manual', allDay: false, color: MANUAL_COLOR, location: '' }));
    return [...g, ...m].sort((a, b) => a.start - b.start || a.end - b.end);
  }
  function eventsOn(day0) {
    return allEvents().filter((e) => e.start < day0 + DAY && e.end > day0);
  }
  function scheduleState(now = Date.now()) {
    const day0 = startOfDay(now);
    const today = eventsOn(day0);
    const timed = today.filter((e) => !e.allDay);
    const current = timed.find((e) => e.start <= now && e.end > now) || null;
    const next = timed.find((e) => e.start > now) || null;
    const tomorrow = eventsOn(day0 + DAY).filter((e) => !e.allDay)[0] || null;
    return { day0, today, timed, allDay: today.filter((e) => e.allDay), current, next, tomorrow };
  }

  // ---------- audio / wake lock ----------
  let actx = null;
  function ensureAudio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    if (actx && actx.state === 'suspended') actx.resume();
  }
  function chime(n = 1) {
    if (!actx) return;
    const t0 = actx.currentTime + 0.02;
    const notes = [880, 1174.7, 1318.5];
    for (let i = 0; i < n; i++) {
      const off = i * 0.32;
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = notes[i % notes.length];
      o.connect(g).connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.3, t0 + off + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.6);
      o.start(t0 + off); o.stop(t0 + off + 0.65);
    }
  }
  let wakeLock = null, wakePending = false;
  async function requestWake() {
    if (wakeLock || wakePending || !('wakeLock' in navigator)) return;
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) {} finally { wakePending = false; }
  }
  document.addEventListener('pointerdown', () => { ensureAudio(); requestWake(); });

  // ---------- toast / flash ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }
  function flash() { const f = $('#flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

  // ---------- ambient palette by time of day ----------
  const PALETTES = [
    { from: 0,  a: ['#1b2a6b', '#3b1f6e', '#0e3a5a'] },  // 밤
    { from: 6,  a: ['#ff8a5b', '#ffc46b', '#3a7bd5'] },  // 아침
    { from: 11, a: ['#3a7bd5', '#00b4e6', '#6a5cff'] },  // 낮
    { from: 17, a: ['#ff5e8a', '#8a5cff', '#ff9a5b'] },  // 저녁
    { from: 21, a: ['#24307a', '#6a3fa0', '#123f6a'] },  // 늦은 밤
  ];
  let lastPalette = -1;
  function applyAmbient(now) {
    const h = now.getHours();
    let idx = 0;
    PALETTES.forEach((p, i) => { if (h >= p.from) idx = i; });
    if (idx === lastPalette) return;
    lastPalette = idx;
    const root = document.documentElement.style;
    PALETTES[idx].a.forEach((c, i) => root.setProperty(`--a${i + 1}`, c));
  }
  function applyPrefs() { document.body.classList.toggle('lite', !!S.prefs.lite); }

  // ---------- hero ----------
  const dateFmt = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
  function greeting(h) {
    if (h < 5) return '늦은 밤이에요. 무리하지 마세요';
    if (h < 11) return '좋은 아침이에요';
    if (h < 14) return '점심 맛있게 드세요';
    if (h < 18) return '오후도 순조롭게';
    if (h < 22) return '오늘도 수고 많으셨어요';
    return '늦은 밤이에요. 무리하지 마세요';
  }
  function renderClock(now) {
    $('#date').textContent = dateFmt.format(now);
    $('#greet').textContent = greeting(now.getHours());
    $('#hh').textContent = pad(now.getHours());
    $('#mm').textContent = pad(now.getMinutes());
    $('#sec').textContent = pad(now.getSeconds());
    $('#minuteFill').style.width = `${(now.getSeconds() / 60) * 100}%`;

    $('#workday').textContent = (DC.workdayText || defaultWorkdayText)(now);
  }
  function defaultWorkdayText(now) {
    const d0 = startOfDay(now);
    const ws = d0 + toMin(S.prefs.workStart) * MIN, we = d0 + toMin(S.prefs.workEnd) * MIN, t = now.getTime();
    let w;
    if (we <= ws) w = '';
    else if (t < ws) w = `업무 시작까지 ${fmtDur(ws - t)}`;
    else if (t < we) w = `퇴근까지 ${fmtDur(we - t)} · 오늘 업무 ${Math.round(((t - ws) / (we - ws)) * 100)}% 지남`;
    else w = '오늘 업무 시간 끝. 수고하셨어요';
    return w;
  }

  const alerted = new Set();
  let pillKey = '';
  function renderPill(now) {
    const t = now.getTime();
    const st = scheduleState(t);
    let kind = 'none', tag = '', title = '', rel = '', fill = 0;
    if (st.next && st.next.start - t <= 10 * MIN) {
      kind = 'soon'; tag = '곧 시작'; title = st.next.title; rel = `${hm(st.next.start)} · ${fmtDur(st.next.start - t)} 후`;
    } else if (st.current) {
      kind = 'now'; tag = '진행 중'; title = st.current.title;
      rel = `${fmtDur(st.current.end - t)} 남음`;
      fill = ((t - st.current.start) / (st.current.end - st.current.start)) * 100;
    } else if (st.next) {
      kind = 'next'; tag = '다음'; title = st.next.title; rel = `${hm(st.next.start)} · ${fmtDur(st.next.start - t)} 후`;
    } else if (st.tomorrow) {
      kind = 'tomorrow'; tag = '내일'; title = st.tomorrow.title; rel = `${hm(st.tomorrow.start)} 첫 일정`;
    } else {
      title = st.today.length ? '오늘 남은 일정이 없어요' : '오늘은 일정이 없어요';
    }
    const key = [kind, tag, title, rel].join('|');
    if (key !== pillKey) {
      pillKey = key;
      const pill = $('#pill');
      pill.dataset.kind = kind;
      $('#pillBody').replaceWith(el('span', { id: 'pillBody', style: 'display:contents' },
        tag ? el('span', { class: 'pill-tag', text: tag }) : null,
        el('span', { class: 'pill-title', text: title }),
        rel ? el('span', { class: 'pill-rel', text: rel }) : null));
    }
    $('#pillFill').style.width = `${clamp(fill, 0, 100)}%`;
    if (kind === 'soon' && !alerted.has(st.next.id)) {
      alerted.add(st.next.id); chime(2); toast(`곧 시작: ${st.next.title}`);
    }
  }

  // ---------- timeline ----------
  function renderTimeline() {
    const now = Date.now();
    const st = scheduleState(now);
    const d0 = st.day0;
    const ws = toMin(S.prefs.workStart) / 60, we = toMin(S.prefs.workEnd) / 60;
    let sH = Math.min(8, Math.floor(ws)), eH = Math.max(20, Math.ceil(we));
    for (const e of st.timed) {
      sH = Math.min(sH, Math.floor((Math.max(e.start, d0) - d0) / HOUR));
      eH = Math.max(eH, Math.ceil((Math.min(e.end, d0 + DAY) - d0) / HOUR));
    }
    sH = clamp(sH, 0, 23); eH = clamp(eH, sH + 1, 24);
    const r0 = d0 + sH * HOUR, r1 = d0 + eH * HOUR;
    const pct = (t) => ((clamp(t, r0, r1) - r0) / (r1 - r0)) * 100;

    // lane layout (최대 3줄)
    const lanes = [];
    const placed = st.timed.map((e) => {
      let i = lanes.findIndex((end) => end <= e.start);
      if (i < 0) {
        if (lanes.length < 3) { lanes.push(0); i = lanes.length - 1; }
        else i = lanes.indexOf(Math.min(...lanes));
      }
      lanes[i] = Math.max(lanes[i], e.end);
      return { e, lane: i };
    });
    const n = Math.max(1, lanes.length);
    const tl = $('#timeline');
    tl.style.height = `${n === 1 ? 40 : n * 20 + 8}px`;
    const kids = [
      el('div', { class: 'tl-work', style: `left:${pct(d0 + ws * HOUR)}%;width:${pct(d0 + we * HOUR) - pct(d0 + ws * HOUR)}%` }),
    ];
    const laneH = (100 - 8) / n;
    for (const { e, lane } of placed) {
      const left = pct(e.start), width = Math.max(0.8, pct(e.end) - left);
      kids.push(el('div', { class: 'tl-ev', title: `${hm(e.start)}–${hm(e.end)} ${e.title}`,
        style: `--c:${e.color};left:${left}%;width:${width}%;top:${4 + lane * laneH}%;height:${laneH - 4}%`, text: e.title }));
    }
    kids.push(el('div', { class: 'tl-past', style: `width:${pct(now)}%` }));
    if (now >= r0 && now <= r1) kids.push(el('div', { class: 'tl-now', style: `left:${pct(now)}%` }));
    tl.replaceChildren(...kids);

    const step = eH - sH > 10 ? 2 : 1;
    const hours = [];
    for (let h = sH; h <= eH; h += step) {
      if (h === sH || h === eH) continue;
      hours.push(el('span', { style: `left:${((h - sH) / (eH - sH)) * 100}%`, text: String(h) }));
    }
    $('#tlHours').replaceChildren(...hours);
  }

  // ---------- agenda ----------
  function renderAgenda() {
    const now = Date.now();
    const st = scheduleState(now);
    $('#allday').replaceChildren(...st.allDay.map((e) => el('span', { style: `--c:${e.color}`, text: e.title })));
    $('#allday').classList.toggle('hidden', !st.allDay.length);
    const ul = $('#agendaList');
    const items = st.timed.map((e) => {
      const cls = e.end <= now ? ' past' : e.start <= now ? ' now' : '';
      const meta = [e.location, e.source === 'manual' ? '직접 입력' : null].filter(Boolean).join(' · ');
      return el('li', { class: 'ag' + cls },
        el('i', { class: 'ag-bar', style: `--c:${e.color}` }),
        el('div', { class: 'ag-time' }, hm(e.start), el('small', { text: hm(e.end) })),
        el('div', { class: 'ag-main' },
          el('div', { class: 'ag-title', text: e.title }),
          meta ? el('div', { class: 'ag-meta', text: meta }) : null),
        e.source === 'manual' ? el('button', { class: 'ibtn', 'aria-label': '일정 삭제', html: svgIcon('x'),
          onclick: () => { S.events = S.events.filter((x) => x.id !== e.id); save(); renderSchedule(); } }) : null);
    });
    if (!items.length) {
      items.push(el('li', { class: 'empty', text: S.cal.url ? '오늘은 일정이 없어요' : '우측 상단에서 구글 캘린더를 연결하거나 + 로 직접 추가하세요' }));
    }
    ul.replaceChildren(...items);
    const left = st.timed.filter((e) => e.end > now).length;
    $('#agendaMeta').textContent = st.timed.length ? `남은 일정 ${left}개` : '';
  }
  function renderSchedule() { pillKey = ''; renderAgenda(); renderTimeline(); renderPill(new Date()); }

  function eventModal() {
    const d = new Date(); d.setHours(d.getHours() + 1, 0, 0, 0);
    const start = el('input', { type: 'time', value: hm(d) });
    const end = el('input', { type: 'time', value: hm(d.getTime() + HOUR) });
    const title = el('input', { type: 'text', placeholder: '일정 제목', 'data-focus': '' });
    start.addEventListener('change', () => { if (start.value) end.value = hm(new Date(`2000-01-01T${start.value}`).getTime() + HOUR); });
    openModal('일정 추가', el('div', { class: 'form-col' },
      title, el('div', { class: 'form-row' }, start, el('span', { text: '–' }), end),
      el('div', { class: 'help', text: '직접 추가한 일정은 오늘 하루만 표시돼요. 구글 캘린더 일정은 자동으로 불러와요.' })), [
      { label: '취소' },
      { label: '추가', primary: true, onClick: () => {
        const t = title.value.trim();
        if (!start.value || !t) return false;
        const d0 = startOfDay();
        const s = d0 + toMin(start.value) * MIN;
        let e = end.value ? d0 + toMin(end.value) * MIN : s + HOUR;
        if (e <= s) e = s + 30 * MIN;
        S.events.push({ id: uid(), title: t, start: s, end: e });
        save(); renderSchedule();
      } },
    ]);
  }

  // ---------- Google Calendar sync ----------
  let syncing = false;
  function setSyncChip() {
    const chip = $('#syncChip'), txt = $('#syncText');
    if (!S.cal.url) { chip.dataset.state = 'off'; txt.textContent = '캘린더 연결'; return; }
    if (syncing) { chip.dataset.state = 'syncing'; txt.textContent = '동기화 중'; return; }
    if (S.cal.error) { chip.dataset.state = 'error'; txt.textContent = S.cal.fetchedAt ? `오프라인 · ${hm(S.cal.fetchedAt)}` : '연결 오류'; return; }
    chip.dataset.state = 'ok'; txt.textContent = S.cal.fetchedAt ? `${hm(S.cal.fetchedAt)} 동기화` : '대기';
  }
  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const cb = '__dcCb_' + uid();
      const s = document.createElement('script');
      const timer = setTimeout(() => { cleanup(); reject(new Error('응답 없음 (배포 액세스가 "모든 사용자"인지 확인)')); }, 15000);
      function cleanup() { clearTimeout(timer); delete window[cb]; s.remove(); }
      window[cb] = (data) => { cleanup(); resolve(data); };
      s.onerror = () => { cleanup(); reject(new Error('연결 실패 (URL·배포 권한 확인)')); };
      s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.append(s);
    });
  }
  async function getJSON(url) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      return jsonp(url); // file:// 등에서 CORS가 막히면 JSONP로 재시도
    }
  }
  async function syncCalendar(verbose = false) {
    if (!S.cal.url || syncing) return null;
    syncing = true; setSyncChip();
    try {
      const u = new URL(S.cal.url);
      const from = startOfDay();
      u.searchParams.set('token', S.cal.token || '');
      u.searchParams.set('from', String(from));
      u.searchParams.set('to', String(from + 2 * DAY));
      const data = await getJSON(u.toString());
      if (!data || !data.ok) throw new Error(data && data.error === 'unauthorized' ? '토큰이 맞지 않아요' : '응답 형식 오류');
      S.cal.events = (data.events || []).map((e) => ({
        id: String(e.id), title: String(e.title || '(제목 없음)'), start: Number(e.start), end: Number(e.end),
        allDay: !!e.allDay, location: String(e.location || ''), color: /^#[0-9a-f]{3,8}$/i.test(e.color) ? e.color : null,
      }));
      S.cal.fetchedAt = Date.now(); S.cal.error = null;
      save();
      if (verbose) toast(`일정 ${S.cal.events.length}개를 불러왔어요`);
      return { ok: true, count: S.cal.events.length };
    } catch (err) {
      S.cal.error = String((err && err.message) || err);
      S.cal.lastTry = Date.now();
      save();
      if (verbose) toast('동기화 실패: ' + S.cal.error);
      return { ok: false, error: S.cal.error };
    } finally {
      syncing = false; setSyncChip(); renderSchedule();
    }
  }
  function maybeSync() {
    if (!S.cal.url || syncing || !navigator.onLine) return;
    const last = Math.max(S.cal.fetchedAt || 0, S.cal.lastTry || 0);
    if (Date.now() - last >= SYNC_EVERY_MS) syncCalendar();
  }
  window.addEventListener('online', () => syncCalendar());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { requestWake(); maybeSync(); }
  });

  // ---------- settings ----------
  function settingsModal() {
    const url = el('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/.../exec', value: S.cal.url });
    const token = el('input', { type: 'text', placeholder: 'Apps Script에 적은 TOKEN', value: S.cal.token });
    const status = el('div', { class: 'status-line' });
    const showStatus = () => {
      status.className = 'status-line';
      if (!S.cal.url) status.textContent = '아직 연결되지 않았어요';
      else if (S.cal.error) { status.classList.add('err'); status.textContent = `오류: ${S.cal.error}`; }
      else if (S.cal.fetchedAt) { status.classList.add('ok'); status.textContent = `연결됨 · ${hm(S.cal.fetchedAt)}에 일정 ${S.cal.events.length}개 동기화`; }
    };
    showStatus();
    const ws = el('input', { type: 'time', value: S.prefs.workStart });
    const we = el('input', { type: 'time', value: S.prefs.workEnd });
    const lite = el('input', { type: 'checkbox' }); lite.checked = !!S.prefs.lite;
    const commitCal = () => { S.cal.url = url.value.trim(); S.cal.token = token.value.trim(); if (!S.cal.url) { S.cal.events = []; S.cal.error = null; S.cal.fetchedAt = 0; } save(); };
    const testBtn = el('button', { class: 'btn', type: 'button', text: '연결 테스트', onclick: async () => {
      commitCal();
      if (!S.cal.url) { showStatus(); return; }
      status.className = 'status-line'; status.textContent = '연결하는 중…';
      await syncCalendar(true);
      showStatus();
    } });

    const extra = DC.settingsSections.map((fn) => { try { return fn(); } catch (e) { console.error(e); return null; } }).filter(Boolean);
    openModal('설정', el('div', {},
      el('div', { class: 'field-label', text: '구글 캘린더' }),
      el('div', { class: 'form-col' }, url, token, el('div', { class: 'form-row' }, testBtn)),
      status,
      el('div', { class: 'help', style: 'margin-top:10px',
        html: '연결 방법: <code>apps-script/Code.gs</code>를 Apps Script에 붙여넣고 TOKEN을 바꾼 뒤, <b>웹 앱</b>(실행: 나 / 액세스: 모든 사용자)으로 배포하세요. 발급된 <code>/exec</code> URL과 TOKEN을 위에 입력하면 5분마다 자동으로 동기화돼요.' }),
      el('div', { class: 'field-label', text: '업무 시간' }),
      el('div', { class: 'form-row' }, ws, el('span', { text: '–' }), we),
      ...extra.map((x) => x.el),
      el('div', { class: 'field-label', text: '화면' }),
      el('label', { class: 'toggle' }, el('span', { text: '저전력 모드 (배경 애니메이션·블러 끄기)' }), lite),
    ), [
      { label: '닫기' },
      { label: '저장', primary: true, onClick: () => {
        const changed = url.value.trim() !== S.cal.url || token.value.trim() !== S.cal.token;
        commitCal();
        if (ws.value) S.prefs.workStart = ws.value;
        if (we.value) S.prefs.workEnd = we.value;
        S.prefs.lite = lite.checked;
        for (const x of extra) { try { x.save && x.save(); } catch (e) { console.error(e); } }
        save(); applyPrefs(); setSyncChip(); renderSchedule();
        if (changed && S.cal.url) syncCalendar(true);
      } },
    ]);
  }

  // ---------- todos (저장소: 로컬 또는 Microsoft To Do) ----------
  const CHECK_SVG = '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const localStore = {
    key: 'local',
    list: () => S.todos,
    add(text) { S.todos.push({ id: uid(), text, done: false }); save(); renderTodos(); },
    toggle(id) { const t = S.todos.find((x) => x.id === id); if (t) { t.done = !t.done; save(); } return t ? t.done : false; },
    remove(id) { S.todos = S.todos.filter((x) => x.id !== id); save(); renderTodos(); },
    label: () => '',
    emptyText: '오늘 할 일을 적어 보세요. 못 끝낸 일은 내일로 자동 이월돼요.',
  };
  let todoStore = localStore;
  const todoList = () => todoStore.list();
  function setTodoStore(store) { todoStore = store || localStore; renderTodos(); }
  function addTodo(text) { text = String(text || '').trim(); if (text) todoStore.add(text); }

  function renderTodos() {
    const list = [...todoList()].sort((a, b) => a.done - b.done || (b.important ? 1 : 0) - (a.important ? 1 : 0));
    const items = list.map((t) => {
      const del = el('button', { class: 'ibtn', 'aria-label': '할 일 삭제', html: svgIcon('x'),
        onclick: (ev) => {
          ev.stopPropagation();
          if (todoStore.confirmDelete && !del.classList.contains('armed')) {
            del.classList.add('armed'); toast('한 번 더 누르면 삭제돼요');
            setTimeout(() => del.classList.remove('armed'), 3000);
            return;
          }
          todoStore.remove(t.id);
        } });
      const li = el('li', { class: 'todo' + (t.done ? ' done' : '') },
        el('span', { class: 'check', html: CHECK_SVG }),
        t.important ? el('span', { class: 'star', text: '★' }) : null,
        el('span', { class: 'todo-text', text: t.text }),
        t.carried && !t.done ? el('span', { class: 'badge', text: '이월' }) : null,
        t.dueLabel && !t.done ? el('span', { class: 'badge' + (t.overdue ? ' overdue' : ' due'), text: t.dueLabel }) : null,
        del);
      li.addEventListener('click', () => {
        const done = todoStore.toggle(t.id);
        li.classList.toggle('done', done);
        if (done) chime(1);
        setTimeout(renderTodos, 450);
        renderTodoStats();
      });
      return li;
    });
    if (!items.length) items.push(el('li', { class: 'empty', text: todoStore.emptyText }));
    $('#todoList').replaceChildren(...items);
    renderTodoStats();
  }
  function renderTodoStats() {
    const all = todoList();
    const done = all.filter((t) => t.done).length, total = all.length;
    $('#todoCount').textContent = total ? `${done} / ${total} 완료` : '';
    $('#todoBar').style.width = total ? `${(done / total) * 100}%` : '0';
    $('#todoSrc').textContent = todoStore.label();
  }
  $('#todoForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#todoInput').value.trim();
    if (!v) return;
    $('#todoInput').value = '';
    addTodo(v);
  });

  // ---------- focus timer ----------
  function ringMarkup(id) {
    return `<svg class="ring" viewBox="0 0 120 120">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" style="stop-color:var(--r1)"/><stop offset="1" style="stop-color:var(--r2)"/></linearGradient></defs>
      <circle class="ring-track" cx="60" cy="60" r="52"/>
      <circle class="ring-prog" cx="60" cy="60" r="52" stroke="url(#${id})" transform="rotate(-90 60 60)"/>
    </svg>
    <div class="ring-center"><div class="ring-time">25:00</div><div class="ring-mode">FOCUS</div></div>`;
  }
  $('#ringSmall').innerHTML = ringMarkup('ringGradA');
  $('#ringBig').innerHTML = ringMarkup('ringGradB');

  const T = () => S.timer;
  const durOf = (m) => (m === 'focus' ? FOCUS_MS : BREAK_MS);
  const remaining = () => (T().running ? Math.max(0, T().endAt - Date.now()) : T().remaining);
  function startPause() {
    const t = T();
    if (t.running) { t.remaining = Math.max(0, t.endAt - Date.now()); t.running = false; }
    else { t.endAt = Date.now() + t.remaining; t.running = true; }
    save(); renderTimer();
  }
  function resetTimer() { const t = T(); t.running = false; t.remaining = durOf(t.mode); save(); renderTimer(); }
  function switchMode() { const t = T(); t.mode = t.mode === 'focus' ? 'break' : 'focus'; resetTimer(); }
  function completeTimer() {
    const t = T(), wasFocus = t.mode === 'focus';
    if (wasFocus) {
      const f = S.focus[S.day] || (S.focus[S.day] = { sessions: 0, minutes: 0 });
      f.sessions++; f.minutes += FOCUS_MS / MIN;
      addLog('focus', `집중 ${FOCUS_MS / MIN}분 완료`);
    }
    t.mode = wasFocus ? 'break' : 'focus';
    t.running = false; t.remaining = durOf(t.mode);
    save(); chime(3); flash(); renderTimer();
    toast(wasFocus ? '집중 완료! 5분 쉬어 가요' : '휴식 끝! 다시 집중해 볼까요');
  }
  function renderTimer() {
    const t = T(), r = remaining(), s = Math.ceil(r / 1000), full = durOf(t.mode);
    const txt = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    const off = RING_C * (r / full);
    document.querySelectorAll('.ring-time').forEach((n) => { n.textContent = txt; });
    document.querySelectorAll('.ring-mode').forEach((n) => { n.textContent = t.mode === 'focus' ? 'FOCUS' : 'BREAK'; });
    document.querySelectorAll('.ring-prog').forEach((n) => { n.style.strokeDashoffset = off; });
    const icon = svgIcon(t.running ? 'pause' : 'play');
    for (const id of ['#timerStart', '#immStart']) {
      const b = $(id);
      if (b.dataset.state !== String(t.running)) { b.dataset.state = String(t.running); b.innerHTML = icon; b.setAttribute('aria-label', t.running ? '일시정지' : '시작'); }
    }
    const mood = t.running ? t.mode : '';
    if (document.body.dataset.mood !== mood) document.body.dataset.mood = mood;
    const f = S.focus[S.day];
    $('#focusStat').textContent = f ? `오늘 ${f.sessions}회 · ${f.minutes}분` : '오늘 기록 없음';
    const target = todoList().find((x) => !x.done);
    $('#immTarget').replaceChildren(...(t.mode === 'focus'
      ? (target ? ['지금 집중할 일 · ', el('b', { text: target.text })] : ['한 가지 일에만 집중해 보세요'])
      : ['잠깐 일어나서 스트레칭해요']));
  }
  $('#timerStart').addEventListener('click', startPause);
  $('#timerReset').addEventListener('click', resetTimer);
  $('#timerMode').addEventListener('click', switchMode);
  const openImmersive = () => $('#immersive').classList.remove('hidden');
  function startFocus() {
    const t = T();
    t.mode = 'focus'; t.remaining = FOCUS_MS; t.endAt = Date.now() + FOCUS_MS; t.running = true;
    save(); renderTimer();
  }
  $('#ringSmall').addEventListener('click', openImmersive);
  $('#btnImmersive').addEventListener('click', openImmersive);
  $('#immStart').addEventListener('click', (e) => { e.stopPropagation(); startPause(); });
  $('#immReset').addEventListener('click', (e) => { e.stopPropagation(); resetTimer(); });
  $('#immersive').addEventListener('click', (e) => { if (!e.target.closest('button')) $('#immersive').classList.add('hidden'); });

  // ---------- logs ----------
  const TYPE_LABEL = DC.typeLabels;
  Object.assign(TYPE_LABEL, { memo: '메모', log: '업무', focus: '집중' });
  function addLog(type, text) { S.logs.push({ id: uid(), ts: Date.now(), type, text }); save(); }
  function textModal(title, placeholder, type) {
    const ta = el('textarea', { rows: '4', placeholder });
    openModal(title, ta, [
      { label: '취소' },
      { label: '저장', primary: true, onClick: () => {
        const v = ta.value.trim();
        if (!v) return false;
        addLog(type, v); toast('저장했어요');
      } },
    ]);
  }
  function logsModal() {
    const todays = S.logs.filter((l) => dayStr(new Date(l.ts)) === S.day);
    const st = scheduleState();
    const items = todays.map((l) => el('li', {},
      el('span', { class: 'log-time', text: hm(l.ts) }),
      el('span', { class: 'log-type t-' + l.type, text: TYPE_LABEL[l.type] || l.type }),
      el('span', { class: 'log-text', text: l.text })));
    if (!items.length) items.push(el('li', { class: 'empty', text: '오늘 남긴 기록이 없어요' }));
    const exportText = () => [
      `[${S.day} 업무 기록]`,
      ...todays.map((l) => `${hm(l.ts)} [${TYPE_LABEL[l.type] || l.type}] ${l.text}`),
      '', '[오늘 일정]',
      ...st.timed.map((e) => `${hm(e.start)}–${hm(e.end)} ${e.title}`),
      '', '[할 일]',
      ...todoList().map((t) => `${t.done ? '✓' : '☐'} ${t.text}`),
    ].join('\n');
    openModal('오늘 기록', el('ul', { class: 'log-list' }, ...items), [
      { label: '닫기' },
      { label: '복사', onClick: () => { copyText(exportText()); toast('복사했어요'); } },
      { label: '파일 저장', primary: true, onClick: () => download(`업무기록_${S.day}.txt`, exportText()) },
    ]);
  }
  function copyText(s) {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(s).catch(() => copyFallback(s));
    else copyFallback(s);
  }
  function copyFallback(s) {
    const ta = el('textarea'); ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
  }
  function download(name, s) {
    const url = URL.createObjectURL(new Blob([s], { type: 'text/plain;charset=utf-8' }));
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  // ---------- status screen ----------
  const STATUSES = [
    { key: 'focus', label: '집중 중', sub: '급한 일이 아니면 잠시 후에 말씀해 주세요', c1: '#ff5f45', c2: '#b0124f' },
    { key: 'meeting', label: '회의 중', sub: '회의가 끝나면 연락드릴게요', c1: '#8a5cff', c2: '#3a1f9e' },
    { key: 'away', label: '자리 비움', sub: '곧 돌아옵니다', c1: '#5b6b82', c2: '#232b3a' },
    { key: 'open', label: '말 걸어도 OK', sub: '편하게 말씀해 주세요', c1: '#1fd18f', c2: '#137a8f' },
  ];
  function statusModal() {
    const grid = el('div', { class: 'status-grid' }, ...STATUSES.map((st) =>
      el('button', { class: 'status-opt', style: `--c1:${st.c1};--c2:${st.c2}`, text: st.label,
        onclick: () => { closeModal(); showStatus(st); } })));
    openModal('상태 표시', grid, [{ label: '취소' }]);
  }
  let statusCur = null; // { st, since, onClose }
  function showStatus(st, opts = {}) {
    if (typeof st === 'string') st = STATUSES.find((x) => x.key === st);
    if (!st) return;
    if (statusCur) hideStatus('replaced');
    statusCur = { st, since: Date.now(), onClose: opts.onClose || null };
    const scr = $('#statusScreen');
    scr.style.setProperty('--c1', st.c1); scr.style.setProperty('--c2', st.c2);
    $('#stLabel').textContent = st.label;
    $('#stSub').textContent = st.sub;
    $('#stSince').textContent = `${hm(Date.now())}부터`;
    if (opts.sub) $('#stSub').textContent = opts.sub;
    scr.classList.remove('hidden');
  }
  function hideStatus(reason = 'tap') {
    $('#statusScreen').classList.add('hidden');
    const cur = statusCur; statusCur = null;
    if (cur && cur.onClose) { try { cur.onClose(reason, Date.now() - cur.since); } catch (e) { console.error(e); } }
  }
  $('#statusScreen').addEventListener('click', (e) => {
    if (e.target.closest('#stRotate')) { $('#stInner').classList.toggle('rot'); return; }
    hideStatus('tap');
  });

  // ---------- modal ----------
  let modalOnClose = null;
  function fireModalClose() { const f = modalOnClose; modalOnClose = null; if (f) { try { f(); } catch (e) { console.error(e); } } }
  function openModal(title, body, actions, opts = {}) {
    fireModalClose();
    modalOnClose = opts.onClose || null;
    $('#mTitle').textContent = title;
    $('#mBody').replaceChildren(body);
    $('#mActions').replaceChildren(...actions.map((act) =>
      el('button', { class: 'btn' + (act.primary ? ' primary' : ''), text: act.label,
        onclick: () => { if (act.onClick && act.onClick() === false) return; closeModal(); } })));
    $('#overlay').classList.remove('hidden');
    const f = body.querySelector('[data-focus]') || (body.matches('input,textarea') ? body : null);
    if (f) setTimeout(() => f.focus(), 60);
  }
  function closeModal() { $('#overlay').classList.add('hidden'); fireModalClose(); }
  $('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(); if (statusCur) hideStatus('tap'); $('#immersive').classList.add('hidden'); }
  });

  // ---------- wiring ----------
  $('#addEvent').addEventListener('click', eventModal);
  $('#btnSettings').addEventListener('click', settingsModal);
  $('#syncChip').addEventListener('click', () => (S.cal.url ? syncCalendar(true) : settingsModal()));
  $('#btnMemo').addEventListener('click', () => textModal('메모', '떠오른 생각을 적어 두세요', 'memo'));
  $('#btnLog').addEventListener('click', () => textModal('업무 기록', '방금 끝낸 일을 짧게 적어 두세요 (주간 보고용)', 'log'));
  $('#btnStatus').addEventListener('click', statusModal);
  $('#btnLogs').addEventListener('click', logsModal);
  $('#clock').addEventListener('dblclick', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
  });

  // ---------- main loop ----------
  let lastMin = -1;
  function tick() {
    const now = new Date();
    if (rollover()) { renderTodos(); renderSchedule(); syncCalendar(); runHooks(DC.onRollover, now); }
    applyAmbient(now);
    renderClock(now);
    renderPill(now);
    if (now.getMinutes() !== lastMin) {
      lastMin = now.getMinutes();
      renderAgenda(); renderTimeline(); setSyncChip(); maybeSync();
      runHooks(DC.onMinute, now);
    }
    runHooks(DC.onTick, now);
    if (T().running && remaining() <= 0) completeTimer();
    else renderTimer();
  }

  // 주의: Object.assign은 getter를 값으로 복사하므로 실시간 값은 defineProperty로 노출
  Object.defineProperty(DC, 'S', { get: () => S });
  Object.defineProperty(DC, 'statusCur', { get: () => statusCur });
  Object.assign(DC, {
    save, el, svgIcon, ICONS, $, pad, hm, dayStr, uid, toMin, startOfDay, fmtDur, clamp,
    MIN, HOUR, DAY, FOCUS_MS, BREAK_MS,
    toast, flash, chime, ensureAudio, openModal, closeModal, addLog, copyText, download,
    scheduleState, renderSchedule, renderTodos, todoList, addTodo, setTodoStore, localStore, renderTimer, startPause, resetTimer, startFocus, openImmersive,
    showStatus, hideStatus, defaultWorkdayText, STATUSES,
    timer: () => S.timer, settingsModal,
  });

  applyPrefs();
  rollover();
  renderTodos();
  renderSchedule();
  setSyncChip();
  tick();
  setInterval(tick, 500);
  if (S.cal.url) syncCalendar();
})();
