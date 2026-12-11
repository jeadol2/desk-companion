// Microsoft To Do 연동 (MSAL 로그인 + Microsoft Graph). HTTPS 주소에서만 동작.
(() => {
  'use strict';
  const DC = window.DC;
  const { el, dayStr, startOfDay, MIN, DAY } = DC;

  const MSAL_URL = 'https://cdn.jsdelivr.net/npm/@azure/msal-browser@4.30.0/lib/msal-browser.min.js';
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const SCOPES = ['Tasks.ReadWrite', 'User.Read'];
  const SYNC_MS = 2 * MIN;
  const TENANTS = [
    ['consumers', '개인 계정 (outlook.com · hotmail.com)'],
    ['organizations', '회사 · 학교 계정 (Microsoft 365)'],
    ['common', '둘 다'],
  ];

  const MS_DEFAULTS = { clientId: '', tenant: 'consumers', listId: '', listName: '', lists: [], tasks: [], fetchedAt: 0, error: null };
  const M = () => {
    const m = DC.S.ms || (DC.S.ms = {});
    for (const [k, v] of Object.entries(MS_DEFAULTS)) if (m[k] === undefined) m[k] = Array.isArray(v) ? [] : v;
    return m;
  };
  const isHttpOk = () => location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

  let pca = null, account = null;
  let state = 'off'; // off | unsupported | loading | needs-login | ok | error
  let syncing = false;

  // ---------- MSAL ----------
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (window.msal) { resolve(); return; }
      const s = document.createElement('script');
      s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error('Microsoft 로그인 모듈을 불러오지 못했어요'));
      document.head.append(s);
    });
  }

  async function init() {
    const m = M();
    pca = null; account = null;
    if (!m.clientId) { state = 'off'; DC.setTodoStore(null); return; }
    if (!isHttpOk()) { state = 'unsupported'; DC.setTodoStore(null); return; }
    state = 'loading';
    try {
      await loadScript(MSAL_URL);
      pca = new window.msal.PublicClientApplication({
        auth: {
          clientId: m.clientId,
          authority: `https://login.microsoftonline.com/${m.tenant || 'consumers'}`,
          redirectUri: redirectUri(),
          navigateToLoginRequestUrl: false,
        },
        cache: { cacheLocation: 'localStorage' },
      });
      await pca.initialize();
      const res = await pca.handleRedirectPromise();
      if (res && res.account) { account = res.account; DC.toast(`${res.account.username} 계정으로 연결했어요`); }
      account = account || pca.getAllAccounts()[0] || null;
      if (account) pca.setActiveAccount(account);
      state = account ? 'ok' : 'needs-login';
      m.error = null;
    } catch (e) {
      state = 'error'; m.error = e.message || String(e);
    }
    // 한 번이라도 연결한 적 있으면 캐시된 To Do를 계속 보여 줌
    DC.setTodoStore(account || m.listId ? store : null);
    DC.save();
  }

  async function login() {
    if (!pca) await init();
    if (!pca) { DC.toast(M().error || '로그인을 시작할 수 없어요'); return; }
    await pca.loginRedirect({ scopes: SCOPES, prompt: 'select_account' });
  }

  async function logout() {
    try { if (pca) await pca.clearCache(); } catch (e) { /* ignore */ }
    const m = M();
    Object.assign(m, { listId: '', listName: '', lists: [], tasks: [], fetchedAt: 0, error: null });
    account = null; state = m.clientId ? 'needs-login' : 'off';
    DC.save(); DC.setTodoStore(null);
    DC.toast('Microsoft To Do 연결을 해제했어요');
  }

  async function token() {
    if (!pca || !account) throw new Error('로그인이 필요해요');
    try {
      const r = await pca.acquireTokenSilent({ scopes: SCOPES, account });
      return r.accessToken;
    } catch (e) {
      const code = (e && (e.errorCode || e.name)) || '';
      if ((window.msal && e instanceof window.msal.InteractionRequiredAuthError) || /interaction_required|login_required|consent_required|no_tokens_found/i.test(code)) {
        state = 'needs-login'; DC.renderTodos();
        throw new Error('다시 로그인이 필요해요 (설정 → Microsoft To Do)');
      }
      throw e;
    }
  }

  async function graph(path, opts = {}) {
    const tok = await token();
    const r = await fetch(path.startsWith('http') ? path : GRAPH + path, {
      ...opts,
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && j.error && j.error.message) || `HTTP ${r.status}`);
    return j;
  }
  async function getAll(path) {
    let url = path, out = [];
    while (url) {
      const j = await graph(url);
      out = out.concat((j && j.value) || []);
      url = j && j['@odata.nextLink'];
    }
    return out;
  }

  // ---------- mapping ----------
  function parseDue(d) {
    if (!d || !d.dateTime) return null;
    const iso = /Z|[+-]\d\d:?\d\d$/.test(d.dateTime) ? d.dateTime : d.dateTime + (String(d.timeZone).toUpperCase() === 'UTC' ? 'Z' : '');
    const t = Date.parse(iso);
    return Number.isNaN(t) ? null : t;
  }
  function dueInfo(due) {
    if (!due) return {};
    const days = Math.round((startOfDay(new Date(due)) - startOfDay()) / DAY);
    if (days < 0) return { dueLabel: '기한 지남', overdue: true };
    if (days === 0) return { dueLabel: '오늘' };
    if (days === 1) return { dueLabel: '내일' };
    const d = new Date(due);
    return { dueLabel: `${d.getMonth() + 1}/${d.getDate()}` };
  }
  function mapTask(t) {
    const due = parseDue(t.dueDateTime);
    return { id: t.id, text: t.title || '(제목 없음)', done: t.status === 'completed', important: t.importance === 'high', due, ...dueInfo(due) };
  }

  // ---------- sync ----------
  async function loadLists() {
    const m = M();
    const lists = await getAll('/me/todo/lists');
    m.lists = lists.map((l) => ({ id: l.id, name: l.displayName, def: l.wellknownListName === 'defaultList' }));
    if (!m.listId || !m.lists.some((l) => l.id === m.listId)) {
      const l = m.lists.find((x) => x.def) || m.lists[0];
      if (l) { m.listId = l.id; m.listName = l.name; }
    }
    DC.save();
    return m.lists;
  }

  async function fetchOpenTasks(listId) {
    const base = `/me/todo/lists/${listId}/tasks`;
    try {
      return await getAll(`${base}?$filter=${encodeURIComponent("status ne 'completed'")}&$top=100`);
    } catch (e) {
      // 필터를 지원하지 않는 경우 전체를 받아 걸러냄
      return (await getAll(`${base}?$top=100`)).filter((t) => t.status !== 'completed');
    }
  }

  async function sync(verbose = false) {
    const m = M();
    if (syncing || state !== 'ok' || !navigator.onLine) return;
    syncing = true; DC.renderTodos();
    try {
      if (!m.listId) await loadLists();
      if (!m.listId) throw new Error('To Do 목록을 찾지 못했어요');
      // 방금 이 기기에서 바꾼 항목은 서버 반영 전일 수 있으니 로컬 상태 우선
      const prev = new Map(m.tasks.map((t) => [t.id, t]));
      const fresh = (await fetchOpenTasks(m.listId)).map(mapTask).map((t) => {
        const p = prev.get(t.id);
        if (p && p.changedAt && Date.now() - p.changedAt < 90 * 1000) Object.assign(t, { done: p.done, doneAt: p.doneAt, changedAt: p.changedAt });
        return t;
      });
      const today = dayStr();
      const keep = m.tasks.filter((t) => t.pending
        || (t.done && t.doneAt && dayStr(new Date(t.doneAt)) === today && !fresh.some((f) => f.id === t.id)));
      m.tasks = [...fresh, ...keep];
      m.fetchedAt = Date.now(); m.error = null;
      if (verbose) DC.toast(`To Do에서 할 일 ${fresh.length}개를 불러왔어요`);
    } catch (e) {
      m.error = e.message;
      if (verbose) DC.toast(`To Do 동기화 실패: ${e.message}`);
    } finally {
      syncing = false;
      DC.save(); DC.renderTodos();
    }
  }

  // ---------- store (DC.setTodoStore로 장착) ----------
  const fail = (what, e) => DC.toast(`To Do ${what} 실패: ${e.message}`);
  const tasksUrl = (id = '') => `/me/todo/lists/${M().listId}/tasks${id ? '/' + id : ''}`;
  const store = {
    key: 'ms',
    confirmDelete: true,
    list: () => M().tasks,
    label: () => {
      if (state === 'needs-login') return 'To Do · 로그인 필요';
      if (syncing) return 'To Do · 동기화 중';
      if (M().error) return 'To Do · 오류';
      return `To Do${M().listName ? ' · ' + M().listName : ''}`;
    },
    emptyText: '남은 할 일이 없어요. 여기서 추가하면 Microsoft To Do에도 바로 저장돼요.',
    add(text) {
      const m = M();
      if (state !== 'ok') { DC.toast('Microsoft 로그인이 필요해요 (설정)'); return; }
      const tmp = { id: 'tmp_' + DC.uid(), text, done: false, pending: true };
      m.tasks.unshift(tmp); DC.save(); DC.renderTodos();
      graph(tasksUrl(), { method: 'POST', body: JSON.stringify({ title: text }) })
        .then((t) => {
          const real = mapTask(t);
          if (m.tasks.some((x) => x.id === real.id)) m.tasks = m.tasks.filter((x) => x !== tmp);
          else { Object.assign(tmp, real); delete tmp.pending; }
          DC.save(); DC.renderTodos();
        })
        .catch((e) => { m.tasks = m.tasks.filter((x) => x !== tmp); DC.save(); DC.renderTodos(); fail('추가', e); });
    },
    toggle(id) {
      const t = M().tasks.find((x) => x.id === id);
      if (!t) return false;
      if (t.pending || state !== 'ok') { DC.toast(t.pending ? '저장 중이에요. 잠시 후 다시 눌러 주세요' : 'Microsoft 로그인이 필요해요 (설정)'); return t.done; }
      t.done = !t.done; t.doneAt = t.done ? Date.now() : null; t.changedAt = Date.now(); DC.save();
      graph(tasksUrl(id), { method: 'PATCH', body: JSON.stringify({ status: t.done ? 'completed' : 'notStarted' }) })
        .catch((e) => { t.done = !t.done; DC.save(); DC.renderTodos(); fail('변경', e); });
      return t.done;
    },
    remove(id) {
      const m = M();
      const idx = m.tasks.findIndex((x) => x.id === id);
      if (idx < 0) return;
      if (m.tasks[idx].pending || state !== 'ok') { DC.toast('지금은 삭제할 수 없어요'); return; }
      const [t] = m.tasks.splice(idx, 1);
      DC.save(); DC.renderTodos();
      graph(tasksUrl(id), { method: 'DELETE' })
        .catch((e) => { m.tasks.splice(idx, 0, t); DC.save(); DC.renderTodos(); fail('삭제', e); });
    },
  };

  async function moveLocalTodos() {
    const local = DC.S.todos.filter((t) => !t.done);
    if (!local.length) return;
    let ok = 0;
    for (const t of local) {
      try { await graph(tasksUrl(), { method: 'POST', body: JSON.stringify({ title: t.text }) }); t.done = true; ok++; }
      catch (e) { fail('옮기기', e); break; }
    }
    DC.S.todos = DC.S.todos.filter((t) => !t.done);
    DC.save();
    DC.toast(`할 일 ${ok}개를 To Do로 옮겼어요`);
    sync();
  }

  // ---------- settings ----------
  DC.settingsSections.push(() => {
    const m = M();
    const clientId = el('input', { type: 'text', placeholder: '애플리케이션(클라이언트) ID', value: m.clientId });
    const tenant = el('select', {}, ...TENANTS.map(([v, t]) => el('option', { value: v, text: t })));
    tenant.value = m.tenant || 'consumers';
    const uri = redirectUri();
    const parts = [
      el('div', { class: 'field-label', text: 'Microsoft To Do' }),
    ];
    if (!isHttpOk()) {
      parts.push(el('div', { class: 'help', style: 'color:var(--warn)', text: '지금은 파일로 열려 있어서 Microsoft 로그인을 할 수 없어요. 배포된 HTTPS 주소에서 설정해 주세요.' }));
    }
    parts.push(
      el('div', { class: 'form-col' }, clientId, tenant),
      el('div', { class: 'help', style: 'margin-top:8px', text: '앱 등록 시 "단일 페이지 애플리케이션(SPA)" 리디렉션 URI:' }),
      el('div', { class: 'copy-field' }, el('code', { text: uri }),
        el('button', { class: 'btn small', type: 'button', text: '복사', onclick: () => { DC.copyText(uri); DC.toast('복사했어요'); } })),
    );
    let listSel = null;
    if (account) {
      listSel = el('select', {}, ...(m.lists || []).map((l) => el('option', { value: l.id, text: l.name + (l.def ? ' (기본)' : '') })));
      listSel.value = m.listId;
      const localLeft = DC.S.todos.filter((t) => !t.done).length;
      parts.push(
        el('div', { class: 'ms-account' },
          el('div', { class: 'row-main' },
            el('div', { class: 'row-title', text: account.name || account.username }),
            el('div', { class: 'row-sub', text: `${account.username} · ${m.fetchedAt ? `${DC.hm(m.fetchedAt)} 동기화` : '동기화 전'}${m.error ? ` · 오류: ${m.error}` : ''}` })),
          el('button', { class: 'btn small danger', type: 'button', text: '연결 해제', onclick: () => { DC.closeModal(); logout(); } })),
        el('div', { class: 'form-row', style: 'margin-top:8px' }, el('span', { class: 'help', text: '표시할 목록' }), listSel,
          el('button', { class: 'btn small', type: 'button', text: '목록 새로고침', onclick: async () => {
            try { await loadLists(); DC.closeModal(); DC.settingsModal(); } catch (e) { fail('목록', e); }
          } })),
        localLeft ? el('div', { class: 'form-row', style: 'margin-top:8px' },
          el('span', { class: 'help', text: `이 기기에만 있는 할 일 ${localLeft}개` }),
          el('button', { class: 'btn small', type: 'button', text: 'To Do로 옮기기', onclick: () => { DC.closeModal(); moveLocalTodos(); } })) : null,
      );
    } else {
      parts.push(el('div', { class: 'form-row', style: 'margin-top:10px' },
        el('button', { class: 'btn small primary', type: 'button', text: 'Microsoft 로그인', onclick: async () => {
          const id = clientId.value.trim();
          if (!id) { DC.toast('클라이언트 ID를 먼저 입력해 주세요'); return; }
          m.clientId = id; m.tenant = tenant.value; DC.save();
          await init();
          if (state === 'unsupported') { DC.toast('HTTPS 주소에서만 로그인할 수 있어요'); return; }
          login().catch((e) => DC.toast(`로그인 실패: ${e.message}`));
        } }),
        el('span', { class: 'help', text: state === 'needs-login' && m.clientId ? '로그인이 필요해요' : m.error ? `오류: ${m.error}` : '' })));
    }
    return {
      el: el('div', {}, ...parts),
      save: () => {
        const id = clientId.value.trim();
        const changed = id !== m.clientId || tenant.value !== m.tenant;
        m.clientId = id; m.tenant = tenant.value;
        if (changed) { Object.assign(m, { listId: '', listName: '', lists: [], tasks: [] }); init().then(() => sync(true)); return; }
        if (listSel && listSel.value !== m.listId) {
          const l = (m.lists || []).find((x) => x.id === listSel.value);
          m.listId = listSel.value; m.listName = l ? l.name : ''; m.tasks = [];
          DC.renderTodos(); sync(true);
        }
      },
    };
  });

  // ---------- periodic ----------
  DC.onMinute.push(() => { if (state === 'ok' && Date.now() - (M().fetchedAt || 0) >= SYNC_MS) sync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state === 'ok') sync(); });
  window.addEventListener('online', () => { if (state === 'ok') sync(); });

  DC.mstodo = { init, login, logout, sync, loadLists, get state() { return state; }, get account() { return account; } };
  init().then(async () => {
    if (state !== 'ok') return;
    if (!M().lists || !M().lists.length) { try { await loadLists(); } catch (e) { /* sync에서 오류 표시 */ } }
    sync();
  });
})();
