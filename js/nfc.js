// NFC 카드: Web NFC(안드로이드 크롬) + USB NFC 리더(키보드 입력 방식) + 개발용 시뮬레이터
(() => {
  'use strict';
  const DC = window.DC;
  const { el, $, hm, dayStr, svgIcon } = DC;
  const SUPPORTED = 'NDEFReader' in window;

  let reader = null;
  let state = SUPPORTED ? 'idle' : 'unsupported'; // idle | scanning | need-permission | error | unsupported
  let pendingRegister = null;
  let usbSeen = false;

  const cards = () => DC.S.cards || (DC.S.cards = []);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  const fmtSerial = (id) => (id.match(/.{1,2}/g) || [id]).join(':').toUpperCase();

  // ---------- header chip ----------
  const chip = el('button', { class: 'hw-chip hidden', 'aria-label': 'NFC 카드', html: svgIcon('nfc') });
  $('#hwChips').append(chip);
  const STATE_TITLE = {
    scanning: 'NFC 카드 인식 중', 'need-permission': 'NFC 권한 필요 · 탭해서 시작', error: 'NFC를 시작할 수 없어요',
    idle: 'NFC 대기', unsupported: 'USB NFC 리더 사용 중',
  };
  function setChip() {
    const show = SUPPORTED || usbSeen || !!DC.devMode;
    chip.classList.toggle('hidden', !show);
    const on = state === 'scanning' || (!SUPPORTED && usbSeen);
    chip.dataset.state = on ? 'on' : (state === 'need-permission' || state === 'error') ? 'warn' : 'off';
    chip.title = STATE_TITLE[state] || '';
  }
  function pingChip() {
    chip.classList.remove('ping'); void chip.offsetWidth; chip.classList.add('ping');
  }
  chip.addEventListener('click', () => {
    if (SUPPORTED && state !== 'scanning') startReader(true);
    else cardsModal();
  });

  // ---------- Web NFC ----------
  async function startReader(fromGesture = false) {
    if (!SUPPORTED || state === 'scanning') return;
    try {
      reader = new NDEFReader();
      await reader.scan();
      state = 'scanning';
      reader.addEventListener('reading', onReading);
      reader.addEventListener('readingerror', () => DC.toast('카드를 읽지 못했어요. 다시 대 주세요'));
      if (fromGesture) DC.toast('NFC 카드 인식을 시작했어요');
    } catch (err) {
      state = err && err.name === 'NotAllowedError' ? 'need-permission' : 'error';
      if (fromGesture) DC.toast(state === 'need-permission' ? 'NFC 권한을 허용해 주세요' : 'NFC를 시작할 수 없어요 (기기 NFC 설정 확인)');
    }
    setChip();
  }
  function onReading(e) {
    let text = '';
    try {
      for (const r of e.message.records) {
        if (r.recordType === 'text' || r.recordType === 'url') {
          text = new TextDecoder(r.encoding || 'utf-8').decode(r.data);
          break;
        }
      }
    } catch (err) { /* 텍스트 레코드가 없어도 시리얼로 처리 */ }
    handleTag({ serial: e.serialNumber, text, source: 'nfc' });
  }

  // ---------- USB NFC 리더 (키보드처럼 UID + Enter를 빠르게 입력) ----------
  let buf = '', lastKey = 0;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const now = performance.now();
    if (now - lastKey > 60) buf = '';
    lastKey = now;
    if (e.key === 'Enter') {
      if (/^[0-9a-fA-F:]{6,}$/.test(buf)) {
        e.preventDefault();
        if (!usbSeen) { usbSeen = true; setChip(); }
        handleTag({ serial: buf, source: 'usb' });
      }
      buf = '';
    } else if (e.key.length === 1) {
      buf += e.key;
    }
  });

  // ---------- tag handling ----------
  function handleTag({ serial, text = '', source = 'nfc' }) {
    const id = norm(serial);
    pingChip();
    DC.ensureAudio();
    if (pendingRegister) { const f = pendingRegister; pendingRegister = null; f(id); return; }
    const m = /^dc:(?:action[:=])?([a-z_]+)$/i.exec(String(text).trim());
    if (m && DC.ACTIONS[m[1]]) { DC.runAction(m[1], { source }); return; }
    if (!id) { DC.toast('카드 번호를 읽을 수 없어요'); return; }
    const card = cards().find((c) => c.serial === id);
    if (card) {
      card.lastUsed = Date.now(); DC.save();
      DC.runAction(card.action, { source, card });
      return;
    }
    DC.chime(1);
    registerForm(id, true);
  }

  function actionSelect(value) {
    const sel = el('select', {}, ...Object.entries(DC.ACTIONS).map(([k, a]) => el('option', { value: k, text: a.label })));
    if (value) sel.value = value;
    return sel;
  }

  function registerForm(id, unknown) {
    const existing = cards().find((c) => c.serial === id);
    const sel = actionSelect(existing ? existing.action : 'checkin');
    const name = el('input', { type: 'text', placeholder: '카드 이름' });
    name.value = existing ? existing.name : `${DC.ACTIONS[sel.value].label.split(' ')[0]} 카드`;
    let touched = !!existing;
    name.addEventListener('input', () => { touched = true; });
    sel.addEventListener('change', () => { if (!touched) name.value = `${DC.ACTIONS[sel.value].label.split(' ')[0]} 카드`; });
    DC.openModal(existing ? '카드 수정' : unknown ? '새 카드를 찾았어요' : '카드 등록', el('div', { class: 'form-col' },
      el('div', { class: 'help', text: `카드 번호 ${fmtSerial(id)}` }),
      el('div', { class: 'field-label', text: '찍으면 할 일' }), sel,
      el('div', { class: 'field-label', text: '이름' }), name), [
      { label: '취소' },
      { label: existing ? '저장' : '등록', primary: true, onClick: () => {
        const nm = name.value.trim() || `${DC.ACTIONS[sel.value].label} 카드`;
        if (existing) { existing.action = sel.value; existing.name = nm; }
        else cards().push({ id: DC.uid(), serial: id, action: sel.value, name: nm, created: Date.now() });
        DC.save(); DC.toast(existing ? '카드를 수정했어요' : '카드를 등록했어요. 이제 찍어 보세요!');
        DC.dev && DC.dev.refresh();
      } },
    ]);
  }

  function waitForCard() {
    if (SUPPORTED && state !== 'scanning') startReader(true);
    DC.openModal('카드 등록', el('div', { class: 'wait-card' },
      el('div', { class: 'pulse-ring', html: svgIcon('nfc') }),
      el('div', { text: '등록할 카드를 기기에 대 주세요' }),
      el('div', { class: 'help', text: SUPPORTED ? '' : '이 기기는 Web NFC를 지원하지 않아요. USB NFC 리더나 개발자 패널로 테스트할 수 있어요.' })),
      [{ label: '취소' }], { onClose: () => { pendingRegister = null; } });
    pendingRegister = (id) => registerForm(id, false);
  }

  function cardsModal() {
    const list = cards();
    const items = list.map((c) => el('li', {},
      el('span', { class: 'hw-chip', 'data-state': 'on', html: svgIcon('nfc') }),
      el('div', { class: 'row-main' },
        el('div', { class: 'row-title', text: c.name }),
        el('div', { class: 'row-sub', text: `${(DC.ACTIONS[c.action] || {}).label || c.action} · ${fmtSerial(c.serial)}${c.lastUsed ? ` · 최근 ${dayStr(new Date(c.lastUsed)) === dayStr() ? hm(c.lastUsed) : dayStr(new Date(c.lastUsed)).slice(5)}` : ''}` })),
      el('button', { class: 'btn small', type: 'button', text: '수정', onclick: () => registerForm(c.serial, false) }),
      el('button', { class: 'btn small danger', type: 'button', text: '삭제', onclick: (ev) => {
        const b = ev.currentTarget;
        if (b.dataset.confirm) { DC.S.cards = cards().filter((x) => x.id !== c.id); DC.save(); cardsModal(); DC.dev && DC.dev.refresh(); }
        else { b.dataset.confirm = '1'; b.textContent = '정말 삭제'; }
      } })));
    if (!items.length) items.push(el('li', { class: 'empty', text: '등록된 카드가 없어요. NFC 스티커를 카드·코스터·키링에 붙여 등록해 보세요.' }));
    DC.openModal('NFC 카드', el('div', {},
      el('ul', { class: 'row-list' }, ...items),
      el('div', { class: 'help', style: 'margin-top:12px', text: `상태: ${STATE_TITLE[state]}${usbSeen ? ' · USB 리더 감지됨' : ''}` }),
      el('div', { class: 'help', html: '추천 태그: NTAG213/215 스티커. 태그에 텍스트 <code>dc:focus</code> 처럼 기록해 두면 등록 없이도 동작해요.' })), [
      { label: '닫기' },
      { label: '카드 추가', primary: true, onClick: () => { setTimeout(waitForCard, 0); } },
    ]);
  }

  DC.settingsSections.push(() => ({
    el: el('div', {},
      el('div', { class: 'field-label', text: 'NFC 카드' }),
      el('div', { class: 'form-row', style: 'justify-content:space-between' },
        el('span', { class: 'help', text: `등록된 카드 ${cards().length}개 · ${STATE_TITLE[state]}` }),
        el('button', { class: 'btn small', type: 'button', text: '카드 관리', onclick: () => { DC.closeModal(); cardsModal(); } }))),
  }));

  // ---------- init ----------
  if (SUPPORTED) {
    const p = navigator.permissions && navigator.permissions.query ? navigator.permissions.query({ name: 'nfc' }) : Promise.reject();
    p.then((res) => { if (res.state === 'granted') startReader(); else { state = 'need-permission'; setChip(); } })
      .catch(() => { state = 'need-permission'; setChip(); });
  }
  setChip();

  DC.nfc = {
    handleTag, cards, cardsModal, waitForCard, refresh: setChip,
    simulate: (serial, text = '') => handleTag({ serial, text, source: 'sim' }),
    get state() { return state; },
  };
})();
