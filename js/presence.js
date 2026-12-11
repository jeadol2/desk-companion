// 자리 감지: 카메라 프레임의 움직임(기본) + 얼굴 인식(선택, 정밀 모드)
// 영상은 저장·전송하지 않음. 1초마다 64×48 흑백 축소 이미지로 변화량만 계산.
(() => {
  'use strict';
  const DC = window.DC;
  const { el, $, hm, svgIcon, fmtDur, clamp, MIN } = DC;
  DC.typeLabels.away = '자리';

  const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
  const W = 64, H = 48, PIX_DIFF = 18, MOTION_RATIO = 0.012;

  const P = () => DC.S.prefs;
  const awayMs = () => (P().presenceAwayMin || 3) * MIN;
  const sitMs = () => (P().sitRemindMin || 50) * MIN;

  const st = {
    running: false, starting: false, paused: new Set(), stream: null, video: null, ctx: null, prev: null, timer: null,
    face: null, faceLoading: false, error: null, level: 0,
    lastSeen: Date.now(), lastFace: 0, away: false, awaySince: 0, sitStart: Date.now(), snoozeUntil: 0,
  };

  // ---------- chip ----------
  const chip = el('button', { class: 'hw-chip hidden', 'aria-label': '자리 감지', html: svgIcon('cam') });
  $('#hwChips').prepend(chip);
  function setChip() {
    chip.classList.toggle('hidden', !P().presence);
    chip.dataset.state = st.error ? 'warn' : st.running ? 'on' : 'off';
    chip.title = st.error || (st.running ? '자리 감지 중 (카메라 사용 중)' : '자리 감지 일시정지');
  }
  chip.addEventListener('click', () => statusModal());

  // ---------- camera ----------
  async function start() {
    if (st.running || st.starting || st.paused.size || !P().presence) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      st.error = '카메라를 쓸 수 없는 환경이에요 (HTTPS 필요)'; setChip(); return;
    }
    st.starting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user', frameRate: { ideal: 10, max: 15 } }, audio: false,
      });
      if (st.paused.size || !P().presence) { stream.getTracks().forEach((t) => t.stop()); return; }
      const video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.srcObject = stream;
      await video.play();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      Object.assign(st, { stream, video, ctx: c.getContext('2d', { willReadFrequently: true }), prev: null, running: true, error: null, lastSeen: Date.now() });
      st.timer = setInterval(sample, 1000);
      if (P().presenceFace) loadFace();
    } catch (e) {
      st.error = e.name === 'NotAllowedError' ? '카메라 권한이 거부됐어요' : e.name === 'NotFoundError' ? '카메라를 찾지 못했어요' : `카메라 오류: ${e.message}`;
    } finally {
      st.starting = false;
      setChip();
    }
  }
  function stopStream() {
    clearInterval(st.timer); st.timer = null;
    if (st.stream) st.stream.getTracks().forEach((t) => t.stop());
    st.stream = null; st.video = null; st.running = false;
  }
  function stop() { stopStream(); if (st.away) back('off'); st.error = null; setChip(); }
  function pause(reason) { st.paused.add(reason); if (st.running) { stopStream(); setChip(); } }
  function resume(reason) {
    st.paused.delete(reason);
    st.lastSeen = Date.now();
    if (!st.paused.size) start();
  }

  async function loadFace() {
    if (st.face || st.faceLoading) return;
    st.faceLoading = true;
    try {
      const v = await import(`${VISION}/vision_bundle.mjs`);
      const files = await v.FilesetResolver.forVisionTasks(`${VISION}/wasm`);
      st.face = await v.FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: 0.5,
      });
      DC.toast('정밀 모드(얼굴 인식) 준비 완료');
    } catch (e) {
      console.error(e);
      DC.toast('얼굴 인식을 불러오지 못해 움직임 감지만 사용해요');
    } finally {
      st.faceLoading = false;
    }
  }
  function unloadFace() { if (st.face) { try { st.face.close(); } catch (e) {} st.face = null; } }

  // ---------- detection ----------
  function sample() {
    if (!st.running || !st.video || st.video.readyState < 2) return;
    const now = Date.now();
    st.ctx.drawImage(st.video, 0, 0, W, H);
    const d = st.ctx.getImageData(0, 0, W, H).data;
    const g = new Uint8Array(W * H);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    let changed = 0;
    const hadPrev = !!st.prev;
    if (hadPrev) for (let j = 0; j < g.length; j++) if (Math.abs(g[j] - st.prev[j]) > PIX_DIFF) changed++;
    st.prev = g;
    st.level = changed / g.length;
    let seen = hadPrev && st.level > MOTION_RATIO;
    if (st.face) {
      try {
        const r = st.face.detectForVideo(st.video, performance.now());
        if (r.detections && r.detections.length) { seen = true; st.lastFace = now; }
      } catch (e) { /* ignore */ }
    }
    update(seen, now);
  }

  function update(seen, now) {
    if (seen) {
      st.lastSeen = now;
      if (st.away) back('auto');
    } else if (!st.away && now - st.lastSeen > awayMs()) {
      goAway(st.lastSeen);
    }
    const t = DC.timer();
    const focusing = t.running && t.mode === 'focus'; // 집중 중에는 방해하지 않음
    if (!st.away && P().sitRemind !== false && !focusing && now >= st.snoozeUntil && now - st.sitStart > sitMs()) remind();
  }

  // ---------- away screen ----------
  let awayEl = null;
  function goAway(since = Date.now()) {
    if (st.away) return;
    st.away = true; st.awaySince = since;
    if (DC.statusCur) return; // 회의 등 상태 화면이 이미 떠 있으면 그대로 둠
    awayEl = el('div', { class: 'away-screen' }, el('div', { class: 't' }), el('div', { class: 's' }));
    awayEl.addEventListener('click', () => back('tap'));
    document.body.append(awayEl);
    renderAway();
  }
  function renderAway() {
    if (!awayEl) return;
    awayEl.querySelector('.t').textContent = hm(new Date());
    awayEl.querySelector('.s').textContent = `자리 비움 · ${hm(st.awaySince)}부터 · 곧 돌아옵니다`;
  }
  function back(reason) {
    if (!st.away) return;
    const now = Date.now(), ms = now - st.awaySince;
    st.away = false;
    if (awayEl) {
      awayEl.remove(); awayEl = null;
      if (ms >= MIN) DC.addLog('away', `자리 비움 ${fmtDur(ms)} (자동 감지 ${hm(st.awaySince)}~${hm(now)})`);
      if (reason !== 'off') DC.toast(`다시 오셨네요 · ${fmtDur(ms)} 자리 비움`);
    }
    st.lastSeen = now;
    st.sitStart = now; // 자리를 비웠다 왔으니 앉은 시간 초기화
  }
  DC.onTick.push(renderAway);

  // ---------- sitting reminder ----------
  function remind() {
    st.snoozeUntil = Date.now() + 10 * MIN;
    const mins = Math.round((Date.now() - st.sitStart) / MIN);
    DC.chime(2);
    DC.openModal('잠깐 일어나 볼까요?', el('div', { class: 'stretch' },
      el('div', { class: 'emoji', text: '🧘' }),
      el('div', { class: 'help', text: `${mins}분째 앉아 계셨어요. 1~2분 스트레칭하고 물 한 잔 어때요?` })), [
      { label: '10분 뒤에', onClick: () => { st.snoozeUntil = Date.now() + 10 * MIN; } },
      { label: '스트레칭 했어요', primary: true, onClick: () => { st.sitStart = Date.now(); st.snoozeUntil = 0; } },
    ]);
  }

  // ---------- UI ----------
  function statusModal() {
    const now = Date.now();
    const dl = el('dl', { class: 'kv' });
    const row = (k, v) => dl.append(el('dt', { text: k }), el('dd', { text: v }));
    row('상태', st.error ? st.error : st.running ? (st.away ? '자리 비움' : '감지 중') : st.paused.size ? '일시정지 (스캐너 사용 중)' : '꺼짐');
    row('마지막 감지', hm(st.lastSeen));
    row('계속 앉아 있은 시간', fmtDur(now - st.sitStart));
    row('현재 움직임', `${(st.level * 100).toFixed(1)}% (기준 ${(MOTION_RATIO * 100).toFixed(1)}%)`);
    row('얼굴 인식', st.face ? '켜짐' : st.faceLoading ? '불러오는 중' : '꺼짐');
    DC.openModal('자리 감지', el('div', {}, dl,
      el('div', { class: 'help', style: 'margin-top:14px', text: '카메라 영상은 저장하거나 전송하지 않아요. 1초마다 아주 작은 흑백 이미지로 움직임만 계산하고 바로 버려요.' })), [
      { label: st.running ? '일시 끄기' : '다시 켜기', onClick: () => { if (st.running) { pause('user'); DC.toast('자리 감지를 껐어요'); } else { resume('user'); } } },
      { label: '닫기', primary: true },
    ]);
  }

  DC.settingsSections.push(() => {
    const cb = (v) => { const c = el('input', { type: 'checkbox' }); c.checked = !!v; return c; };
    const on = cb(P().presence), face = cb(P().presenceFace), sit = cb(P().sitRemind !== false);
    const awayN = el('input', { type: 'number', min: '1', max: '30', value: String(P().presenceAwayMin || 3), style: 'width:84px' });
    const sitN = el('input', { type: 'number', min: '10', max: '180', value: String(P().sitRemindMin || 50), style: 'width:84px' });
    return {
      el: el('div', {},
        el('div', { class: 'field-label', text: '자리 감지 (카메라)' }),
        el('label', { class: 'toggle' }, el('span', { text: '자리 감지 사용' }), on),
        el('div', { class: 'form-row' }, el('span', { class: 'help', text: '움직임이 없으면 자리 비움으로 처리:' }), awayN, el('span', { class: 'help', text: '분' })),
        el('label', { class: 'toggle' }, el('span', { text: '오래 앉아 있으면 스트레칭 알림' }), sit),
        el('div', { class: 'form-row' }, el('span', { class: 'help', text: '알림 기준:' }), sitN, el('span', { class: 'help', text: '분' })),
        el('label', { class: 'toggle' }, el('span', { text: '정밀 모드 · 얼굴 인식 추가 (처음 한 번 약 15MB 내려받음)' }), face),
        el('div', { class: 'help', text: '영상은 저장·전송하지 않고 기기 안에서만 처리해요. 사무실 카메라 사용은 기관 정책을 확인해 주세요.' })),
      save: () => {
        const was = !!P().presence;
        P().presence = on.checked;
        P().presenceFace = face.checked;
        P().sitRemind = sit.checked;
        P().presenceAwayMin = clamp(Number(awayN.value) || 3, 1, 30);
        P().sitRemindMin = clamp(Number(sitN.value) || 50, 10, 180);
        if (!P().presenceFace) unloadFace();
        if (P().presence && !was) { st.paused.delete('user'); st.sitStart = Date.now(); start(); }
        else if (!P().presence && was) stop();
        else if (P().presence && P().presenceFace && st.running) loadFace();
        setChip();
      },
    };
  });

  document.addEventListener('visibilitychange', () => {
    if (!P().presence) return;
    if (document.visibilityState === 'hidden') pause('hidden'); else resume('hidden');
  });

  setChip();
  if (P().presence) start();

  DC.presence = {
    start, stop, pause, resume, statusModal,
    simulate(kind) {
      if (kind === 'away') goAway(Date.now() - awayMs());
      else if (kind === 'back') back('sim');
      else if (kind === 'remind') remind();
    },
    get state() { return st; },
  };
})();
