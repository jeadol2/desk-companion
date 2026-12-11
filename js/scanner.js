// QR·바코드 스캐너: 기기 내장 BarcodeDetector가 없으면 ZXing(WASM) 폴리필 사용
(() => {
  'use strict';
  const DC = window.DC;
  const { el, $, hm, dayStr } = DC;
  DC.typeLabels.scan = '스캔';

  const POLYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@2.3.1/dist/es/pure.js';
  const FORMATS = ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'data_matrix', 'pdf417'];
  const FORMAT_LABEL = {
    qr_code: 'QR 코드', ean_13: 'EAN-13', ean_8: 'EAN-8', upc_a: 'UPC-A', upc_e: 'UPC-E', code_128: 'Code 128',
    code_39: 'Code 39', code_93: 'Code 93', codabar: 'Codabar', itf: 'ITF', data_matrix: 'Data Matrix', pdf417: 'PDF417',
  };
  const MAX_SCANS = 1000;
  const scans = () => DC.S.scans || (DC.S.scans = []);
  const short = (s) => (s.length > 28 ? s.slice(0, 26) + '…' : s);

  // ---------- detector ----------
  let detP = null, detKind = '';
  function getDetector() {
    if (!detP) {
      detP = (async () => {
        if ('BarcodeDetector' in window) {
          try {
            const sup = await window.BarcodeDetector.getSupportedFormats();
            const f = FORMATS.filter((x) => sup.includes(x));
            if (f.length) { detKind = 'native'; return new window.BarcodeDetector({ formats: f }); }
          } catch (e) { /* fall through */ }
        }
        const m = await import(POLYFILL);
        detKind = 'zxing';
        return new m.BarcodeDetector({ formats: FORMATS });
      })();
      detP.catch(() => { detP = null; });
    }
    return detP;
  }

  // ---------- scanner session ----------
  let session = null;

  function openScanner() {
    DC.presence && DC.presence.pause('scanner');
    const video = el('video', { playsinline: '', autoplay: '' });
    video.muted = true;
    const msg = el('div', { class: 'scan-msg', text: '카메라를 준비하는 중…' });
    const view = el('div', { class: 'scan-view mirror' }, video, el('div', { class: 'scan-frame' }), el('div', { class: 'scan-line' }), msg);
    const result = el('div', { class: 'hidden' });
    const cont = el('input', { type: 'checkbox' }); cont.checked = !!DC.S.prefs.scanContinuous;
    cont.addEventListener('change', () => { DC.S.prefs.scanContinuous = cont.checked; DC.save(); });
    const fileIn = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
    fileIn.addEventListener('change', () => { const f = fileIn.files[0]; fileIn.value = ''; if (f) scanFile(f); });

    session = { video, msg, view, result, cont, stream: null, timer: null, paused: false, lastVal: '', lastAt: 0, devIdx: -1, deviceId: null, det: null };
    DC.openModal('스캔', el('div', {},
      view, result,
      el('div', { class: 'scan-tools' },
        el('button', { class: 'btn small', type: 'button', text: '카메라 전환', onclick: switchCam }),
        el('button', { class: 'btn small', type: 'button', text: '이미지로 스캔', onclick: () => fileIn.click() }),
        el('button', { class: 'btn small', type: 'button', text: '스캔 기록', onclick: () => setTimeout(historyModal, 0) }),
        fileIn),
      el('label', { class: 'toggle' }, el('span', { text: '연속 스캔 (자동 저장하고 계속 스캔)' }), cont)),
      [{ label: '닫기' }], { onClose: stopSession });
    startCamera();
  }

  async function startCamera() {
    const s = session;
    if (!s) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      s.msg.textContent = '이 환경에서는 카메라를 쓸 수 없어요 (HTTPS 필요) · 이미지로 스캔을 이용하세요';
      return;
    }
    stopStream(s);
    const video = { width: { ideal: 1280 }, height: { ideal: 720 } };
    if (s.deviceId) video.deviceId = { exact: s.deviceId }; else video.facingMode = { ideal: 'environment' };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      if (session !== s) { stream.getTracks().forEach((t) => t.stop()); return; }
      s.stream = stream;
      s.video.srcObject = stream;
      await s.video.play().catch(() => {});
      const fm = stream.getVideoTracks()[0].getSettings().facingMode;
      s.view.classList.toggle('mirror', fm !== 'environment');
      s.msg.textContent = '코드를 사각형 안에 맞춰 주세요';
      loop(s);
    } catch (e) {
      s.msg.textContent = e.name === 'NotAllowedError' ? '카메라 권한이 거부됐어요'
        : e.name === 'NotFoundError' ? '카메라를 찾지 못했어요 · 이미지로 스캔을 이용하세요'
        : `카메라 오류: ${e.message}`;
    }
  }

  async function switchCam() {
    const s = session;
    if (!s || !navigator.mediaDevices) return;
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (devs.length < 2) { DC.toast('전환할 다른 카메라가 없어요'); return; }
    s.devIdx = (s.devIdx + 1) % devs.length;
    s.deviceId = devs[s.devIdx].deviceId;
    startCamera();
  }

  function loop(s) {
    clearTimeout(s.timer);
    const step = async () => {
      if (session !== s) return;
      if (!s.det) {
        try { s.det = await getDetector(); }
        catch (e) { s.msg.textContent = '바코드 인식기를 불러오지 못했어요 (인터넷 연결 확인)'; return; }
      }
      if (!s.paused && s.video.readyState >= 2) {
        try {
          const codes = await s.det.detect(s.video);
          if (codes.length && session === s && !s.paused) onCode(codes[0]);
        } catch (e) { /* 프레임 오류 무시 */ }
      }
      if (session === s) s.timer = setTimeout(step, 250);
    };
    step();
  }

  function stopStream(s) {
    if (s && s.stream) { s.stream.getTracks().forEach((t) => t.stop()); s.stream = null; }
  }
  function stopSession() {
    const s = session;
    session = null;
    if (s) { clearTimeout(s.timer); stopStream(s); }
    DC.presence && DC.presence.resume('scanner');
  }

  async function scanFile(file) {
    try {
      const det = await getDetector();
      const bmp = await createImageBitmap(file);
      const codes = await det.detect(bmp);
      if (codes.length) onCode(codes[0], true);
      else DC.toast('이미지에서 코드를 찾지 못했어요');
    } catch (e) {
      DC.toast(`이미지 스캔 실패: ${e.message}`);
    }
  }

  // ---------- results ----------
  function onCode(code, force = false) {
    const s = session;
    const val = String(code.rawValue || '').trim();
    if (!val) return;
    const now = Date.now();
    if (s && !force && val === s.lastVal && now - s.lastAt < 3000) return;
    if (s) { s.lastVal = val; s.lastAt = now; }
    DC.ensureAudio(); DC.chime(1);
    if (navigator.vibrate) navigator.vibrate(60);
    if (handleCommand(val)) return;
    if (s && s.cont.checked) { saveScan(val, code.format, ''); DC.toast(`저장: ${short(val)}`); return; }
    showResult(val, code.format);
  }

  // dc: 로 시작하는 QR = 앱 명령 (NFC 카드 대신 QR 카드로도 쓸 수 있음)
  //   dc:checkin / dc:focus / dc:meeting / dc:away / dc:checkout
  //   dc:todo:할 일 내용
  function handleCommand(val) {
    const m = /^dc:(.+)$/i.exec(val);
    if (!m) return false;
    const body = m[1].trim();
    let mm;
    if ((mm = /^todo:(.+)$/i.exec(body))) {
      const text = mm[1].trim();
      DC.addTodo(text);
      DC.toast(`할 일 추가: ${short(text)}`);
      if (session) { session.paused = true; setTimeout(() => { if (session) session.paused = false; }, 1500); }
      return true;
    }
    if ((mm = /^(?:action[:=])?([a-z_]+)$/i.exec(body)) && DC.ACTIONS && DC.ACTIONS[mm[1]]) {
      DC.closeModal();
      DC.runAction(mm[1], { source: 'qr' });
      return true;
    }
    return false;
  }

  function saveScan(value, format, note) {
    const list = scans();
    list.unshift({ id: DC.uid(), ts: Date.now(), value, format: format || '', note: note || '' });
    if (list.length > MAX_SCANS) list.length = MAX_SCANS;
    DC.addLog('scan', note ? `${value} · ${note}` : value);
    DC.save();
  }

  function showResult(val, format) {
    const s = session;
    if (!s) { // 스캐너가 닫힌 상태(시뮬레이션 등)
      openScanner();
      setTimeout(() => showResult(val, format), 50);
      return;
    }
    s.paused = true;
    const memo = el('input', { type: 'text', placeholder: '메모 (선택) · 예: 수량 3, 냉장고 B칸' });
    const isUrl = /^https?:\/\//i.test(val);
    const done = (msg) => { if (msg) DC.toast(msg); s.result.className = 'hidden'; s.paused = false; s.lastAt = Date.now(); };
    s.result.className = 'scan-result';
    s.result.replaceChildren(
      el('div', { class: 'fmt', text: FORMAT_LABEL[format] || format || '코드' }),
      el('div', { class: 'val', text: val }),
      el('div', { style: 'margin-top:10px' }, memo),
      el('div', { class: 'scan-tools' },
        el('button', { class: 'btn small primary', type: 'button', text: '기록 저장', onclick: () => { saveScan(val, format, memo.value.trim()); done('스캔 기록에 저장했어요'); } }),
        el('button', { class: 'btn small', type: 'button', text: '할 일로', onclick: () => {
          const note = memo.value.trim();
          DC.addTodo(note ? `${note} (${val})` : val);
          done('할 일에 추가했어요');
        } }),
        el('button', { class: 'btn small', type: 'button', text: '복사', onclick: () => { DC.copyText(val); DC.toast('복사했어요'); } }),
        isUrl ? el('button', { class: 'btn small', type: 'button', text: '링크 열기', onclick: () => window.open(val, '_blank', 'noopener') }) : null,
        el('button', { class: 'btn small', type: 'button', text: '다시 스캔', onclick: () => done('') })));
  }

  // ---------- history ----------
  function historyModal() {
    const list = scans();
    const fmtTs = (ts) => { const d = new Date(ts); return dayStr(d) === dayStr() ? hm(d) : `${dayStr(d).slice(5).replace('-', '/')} ${hm(d)}`; };
    const items = list.slice(0, 200).map((x) => el('li', {},
      el('div', { class: 'row-main' },
        el('div', { class: 'row-title', text: x.value }),
        el('div', { class: 'row-sub', text: [fmtTs(x.ts), FORMAT_LABEL[x.format] || x.format, x.note].filter(Boolean).join(' · ') })),
      el('button', { class: 'btn small', type: 'button', text: '복사', onclick: () => { DC.copyText(x.value); DC.toast('복사했어요'); } })));
    if (!items.length) items.push(el('li', { class: 'empty', text: '아직 스캔 기록이 없어요' }));
    let clearArmed = false;
    DC.openModal(`스캔 기록 (${list.length})`, el('ul', { class: 'row-list' }, ...items), [
      { label: '전체 삭제', onClick: () => {
        if (!list.length) return false;
        if (!clearArmed) { clearArmed = true; DC.toast('한 번 더 누르면 모두 삭제돼요'); return false; }
        DC.S.scans = []; DC.save(); DC.toast('스캔 기록을 지웠어요');
      } },
      { label: 'CSV 저장', onClick: () => {
        const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
        const rows = list.map((x) => [`${dayStr(new Date(x.ts))} ${hm(x.ts)}`, FORMAT_LABEL[x.format] || x.format, x.value, x.note].map(q).join(','));
        DC.download(`스캔기록_${dayStr()}.csv`, '﻿' + ['일시,형식,값,메모', ...rows].join('\r\n'));
        return false;
      } },
      { label: '닫기', primary: true },
    ]);
  }

  $('#btnScan').addEventListener('click', openScanner);

  DC.scanner = {
    open: openScanner, historyModal, getDetector,
    get kind() { return detKind; },
    simulate: (value, format = 'qr_code') => {
      if (session) onCode({ rawValue: value, format }, true);
      else if (!handleCommand(value)) showResult(value, format);
    },
  };
})();
