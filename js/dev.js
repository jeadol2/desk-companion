// 개발자 패널: 기기 없이 PC에서 NFC·자리 감지·스캔을 시뮬레이션
(() => {
  'use strict';
  const DC = window.DC;
  const { el, dayStr, startOfDay, MIN, HOUR, DAY } = DC;
  const KEY = 'deskCompanion.dev';
  const enabled = () => localStorage.getItem(KEY) === '1' || /[?&]dev\b/.test(location.search);

  let fab = null, panel = null;
  function mount() {
    if (fab) return;
    panel = el('div', { class: 'dev-panel hidden' });
    fab = el('button', { class: 'dev-fab', text: 'DEV', title: '개발자 패널', onclick: () => {
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) render();
    } });
    document.body.append(fab, panel);
  }
  function unmount() { if (fab) { fab.remove(); panel.remove(); fab = panel = null; } }

  const randUid = () => '04' + Array.from({ length: 6 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');

  function render() {
    if (!panel) return;
    const b = (text, fn) => el('button', { class: 'btn', type: 'button', text, onclick: fn });
    const cards = DC.nfc ? DC.nfc.cards() : [];
    panel.replaceChildren(
      el('h4', { text: 'NFC 카드 찍기' }),
      ...cards.map((c) => b(`📇 ${c.name}`, () => DC.nfc.simulate(c.serial))),
      b('＋ 새 카드 (랜덤 UID)', () => DC.nfc.simulate(randUid())),
      b('dc:focus 태그', () => DC.nfc.simulate(randUid(), 'dc:focus')),
      el('h4', { text: '자리 감지' }),
      b('자리 비움', () => DC.presence.simulate('away')),
      b('복귀', () => DC.presence.simulate('back')),
      b('스트레칭 알림', () => DC.presence.simulate('remind')),
      el('h4', { text: 'QR · 바코드' }),
      b('상품 바코드', () => DC.scanner.simulate('8801234567893', 'ean_13')),
      b('URL QR', () => DC.scanner.simulate('https://example.com', 'qr_code')),
      b('dc:todo', () => DC.scanner.simulate('dc:todo:시약 재고 확인', 'qr_code')),
      b('dc:checkout', () => DC.scanner.simulate('dc:checkout', 'qr_code')),
      el('h4', { text: '근무시간' }),
      b('지난 2주 샘플 기록', seedWork),
      el('h4', { text: '데이터' }),
      b('로컬 데이터 전체 삭제', () => {
        if (confirm('저장된 모든 데이터(할 일, 기록, 카드, 설정)를 지울까요?')) { localStorage.removeItem('deskCompanion.v1'); location.reload(); }
      }),
    );
  }

  function seedWork() {
    const work = DC.S.work || (DC.S.work = {});
    const today = startOfDay();
    for (let i = 1; i <= 14; i++) {
      const d0 = today - i * DAY;
      const dow = new Date(d0).getDay();
      if (dow === 0 || dow === 6) continue;
      const inT = d0 + 8 * HOUR + (30 + Math.floor(Math.random() * 50)) * MIN;
      const outT = d0 + 18 * HOUR + Math.floor(Math.random() * 150) * MIN;
      work[dayStr(new Date(d0))] = { in: inT, out: outT };
    }
    DC.save();
    DC.toast('지난 2주 근무 기록을 만들었어요');
  }

  DC.settingsSections.push(() => {
    const cb = el('input', { type: 'checkbox' }); cb.checked = enabled();
    return {
      el: el('div', {},
        el('div', { class: 'field-label', text: '개발 · 진단' }),
        el('label', { class: 'toggle' }, el('span', { text: '개발자 패널 (기기 없이 NFC·자리 감지·스캔 테스트)' }), cb),
        el('div', { class: 'form-row' },
          el('button', { class: 'btn small', type: 'button', text: '하드웨어 진단 페이지 열기', onclick: () => { location.href = 'diag.html'; } }))),
      save: () => {
        localStorage.setItem(KEY, cb.checked ? '1' : '0');
        DC.devMode = cb.checked;
        if (cb.checked) mount(); else unmount();
        DC.nfc && DC.nfc.refresh();
      },
    };
  });

  DC.devMode = enabled();
  if (DC.devMode) mount();
  DC.nfc && DC.nfc.refresh();
  DC.dev = { refresh: render };
})();
