/* Manage: the office's work, for the HOD, the MIS Officer and the Assessment Officer.
 *   Home       what is waiting for them, and the latest changes
 *   Approvals  registers, marksheets and new students in one table
 *   Classes    the classes with their units, trainers and students (classes.js), and the class units: who is behind, who can sit, files
 *   People     students and staff
 *   Setup      backup, Drive, errors, term, loading, unit types, saved registers, history
 * Every list is a table on a computer and rows on a phone. A row opens the page of that one thing (a class unit, a student, a
 * class, a member of staff, something to approve), with its own buttons and its own history; Back returns to the same place.
 * What the lists show is kept on this device: it is drawn at once, then read again from the server ("Updated 2 min ago").
 * Changes go to the server, so they need internet; a few that can be reversed wait on the device until there is some. */
'use strict';

const Admin = (() => {
  const box = () => $('#manage');
  const ROLE_LABEL = { TRAINER: 'Trainer', HOD: 'HOD', MIS: 'MIS Officer', IAO: 'Internal Assessment Officer', EAO: 'External Assessment Officer', GUEST: 'Guest (practical marks)' };
  const boss = () => hasRole('HOD') || hasRole('MIS');
  let loadingPreview = null;
  const classImports = [];

  /* ---------- small pieces ---------- */
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = on ? label : (btn.dataset.label || btn.textContent); };
  const need = (res) => { if (!res.ok) throw Object.assign(new Error(res.error || 'The server refused that'), { res }); return res; };
  const dialog = (html) => { const d = $('#adminDialog'); $('#adminDialogBody').innerHTML = html; if (!d.open) d.showModal(); d.scrollTop = 0; };
  const closeDialog = () => { if ($('#adminDialog').open) $('#adminDialog').close(); };
  /** A window that asks for something: its name, a line under it, and the rest. */
  const win = (title, sub, body) => dialog(`<div class="scan-head"><strong>${esc(title)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div>${sub ? `<p class="muted win-sub">${sub}</p>` : ''}${body}`);
  const svg = (d, c = '') => `<svg class="${c}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const GO = svg('M9 5l7 7-7 7', 'ml-go'), BACK = svg('M15 5l-7 7 7 7'), AGAIN = svg('M20 11a8 8 0 1 0-2.300 6.300M20 5v6h-6');
  const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const words = (q) => { const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean); return (...x) => { const t = x.join(' ').toLowerCase(); return w.every((k) => t.includes(k)); }; };
  const dash = (...x) => x.filter(Boolean).join(' - ');
  const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const facts = (list) => { const l = list.filter(Boolean); return l.length ? `<dl class="m-facts">${l.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''; };
  /** One line of a list that opens something: what it is, what is under it, what is on the right. */
  const line = (attr, title, sub, right = '', before = '') => `<li class="ml-row">${before}<button type="button" ${attr}><span class="ml-t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${right ? `<span class="ml-v">${right}</span>` : ''}${GO}</button></li>`;
  const go = (k, id) => `data-go="${k}" data-id="${esc(id)}"`;
  const opts = (list, now, all) => `<option value="">${all}</option>${list.map((c) => `<option${c === now ? ' selected' : ''}>${esc(c)}</option>`).join('')}`;
  const waitRows = (n = 6) => `<div class="m-wait" aria-busy="true"><span class="sr" role="status">Loading</span>${'<i></i>'.repeat(n)}</div>`;
  const failedBox = (e, what) => `<div class="m-failed"><p class="err-text">${esc(e)}</p><button type="button" class="btn small" data-act="${what}">Try again</button></div>`;
  const wide = matchMedia('(min-width: 760px)');
  /** Every list here: the shared table (tables.js), sorted under `key`. */
  const table = (key, list, cols, o = {}) => Tables.grid(list, cols, { key, ...o });

  /* ---------- what is read from the server, kept on this device ---------- */
  const cache = {};                                   // key -> what the server said last
  const at = {}, errs = {}, asking = new Map();       // when each was read, why it could not be, and what is being read now
  const FRESH = 60e3;                                 // moving between the parts of Manage does not ask again within a minute
  const READ = {
    signoffs: async () => need(await api('signoffs')).signoffs,
    marksheets: async () => need(await api('msList')).marksheets,
    requests: async () => need(await api('requests')).requests,
    overview: async () => { const { term, week, rows } = need(await api('overview')); return { term, week, rows }; },
    phones: async () => need(await api('phones')).phones,
    links: async () => need(await api('poeLinks')).links || [],
    staff: async () => { const r = need(await api('staff')); return { list: r.staff, defaultPin: r.defaultPin || null }; },
    classdata: async () => { const { staff, units } = need(await api('classData')); return { staff, units }; },
    recent: async () => need(await api('history', { quiet: true, limit: 6 })).list,
    backup: async () => need(await api('backupStatus')),
    drive: async () => need(await api('driveStatus')),
    health: async () => { await Health.load(); if (Health.state().error) throw new Error(Health.state().error); return true; },
    units: async () => { await Units.load(); if (Units.state().error) throw new Error(Units.state().error); return true; },
  };
  const ROLES_OF = { signoffs: ['HOD'], marksheets: ['HOD', 'IAO'], requests: ['HOD', 'MIS'], overview: ['HOD'], phones: ['HOD', 'MIS'], links: ['HOD', 'MIS'], staff: ['MIS'], classdata: ['HOD', 'MIS'], recent: ['HOD', 'MIS'], backup: ['HOD', 'MIS'], drive: ['MIS'], health: ['MIS'], units: ['HOD', 'MIS'] };
  const NOT_KEPT = new Set(['health', 'units', 'drive']);   // drawn by their own files, or only of use when fresh
  const may = (key) => ROLES_OF[key].some(hasRole);
  const APPROVE = ['signoffs', 'marksheets', 'requests'];   // the number on the Approvals tab: always read
  const NEEDS = { home: ['overview', 'backup', 'recent'], approvals: [], classes: ['overview'], people: ['phones', 'links', 'staff'], setup: ['backup', 'drive', 'health', 'units'] };
  const needs = (tab = nav.tab) => [...new Set([...APPROVE, ...(NEEDS[tab] || [])])].filter(may);
  let opened = '';   // whose copy is in memory
  async function openCopy() {
    const who = lower(me()?.code);
    if (opened === who) return;
    for (const o of [cache, at, errs]) for (const k of Object.keys(o)) delete o[k];
    opened = who;
    try { const d = await getLocal('manage'); if (d.who === who && d.server === serverUrl()) for (const [k, v] of Object.entries(d.data || {})) { cache[k] = v; at[k] = d.at[k]; } } catch { /* no copy: it is read from the server */ }
  }
  let keeping = 0;
  function keep() {
    clearTimeout(keeping);
    keeping = setTimeout(() => {
      const keys = Object.keys(cache).filter((k) => ROLES_OF[k] && !NOT_KEPT.has(k));
      updateLocal('manage', (d) => { d.who = opened; d.server = serverUrl(); d.data = Object.fromEntries(keys.map((k) => [k, cache[k]])); d.at = Object.fromEntries(keys.map((k) => [k, at[k]])); }).catch(() => {});
    }, 800);
  }
  /** Signed out: nothing of Manage stays on the device or in memory. */
  async function forget() {
    clearTimeout(keeping); opened = ''; Desk.forget(); recs.length = 0; nav.set = '';
    for (const o of [cache, at, errs]) for (const k of Object.keys(o)) delete o[k];
    try { const d = await getLocal('manage'); if (d._rev) await db.remove(d); } catch { /* nothing kept */ }
  }
  /** Reads one thing again (unless it was read a moment ago), then draws what is on the screen. */
  function load(key, force = false) {
    if (!may(key)) return Promise.resolve();
    if (asking.has(key)) return force ? asking.get(key).then(() => load(key, true)) : asking.get(key);
    if (!navigator.onLine) { errs[key] = ''; return Promise.resolve(); }
    if (!force && at[key] && !errs[key] && Date.now() - at[key] < FRESH) return Promise.resolve();
    const who = opened, p = READ[key]().then((v) => { if (who !== opened) return; cache[key] = v; at[key] = Date.now(); delete errs[key]; if (!NOT_KEPT.has(key)) keep(); },
      (e) => { if (who === opened) errs[key] = e.message || 'Could not be read'; }).finally(() => { asking.delete(key); if (who === opened) { redraw(); refreshBadge(); } });
    asking.set(key, p); drawFresh();
    return p;
  }
  const loadPage = (force = false) => Promise.all(needs().map((k) => load(k, force)));
  const agoText = (t) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 24 * 60 ? `${Math.round(m / 60)} h ago` : fmtShort(new Date(t).toISOString()); };
  /** "Updated 2 min ago", "Updating", "Saved copy, 26 Dec, 10:42", or that it could not be updated. Tapping it reads again. */
  function freshHtml() {
    const r = rec(), keys = r ? REC[r.k].keys?.filter(may) || [] : nav.set && !SET_NEEDS[nav.set] ? [] : nav.set ? SET_NEEDS[nav.set].filter(may) : needs().filter((k) => nav.tab !== 'setup' || !APPROVE.includes(k));
    const s = r && saving.id === `${r.k}:${r.id}` ? saving : null;
    if (s?.s === 'saving') return ['Saving…', ''];
    if (s?.s === 'wait') return ['Waiting for internet', 'warn-text'];
    if (s?.s === 'saved') return ['Saved', 'ok-text'];
    const times = [...keys.map((k) => at[k]), ...(r?.at ? [r.at] : [])].filter(Boolean), old = times.length ? Math.min(...times) : 0, going = keys.some((k) => asking.has(k)) || r?.going;
    if (!navigator.onLine) return [old ? `Saved copy, ${fmtTime(new Date(old).toISOString())}` : 'No internet', 'warn-text'];
    if (going) return ['Updating', 'spin'];
    if (keys.some((k) => errs[k]) || r?.bad) return ['Not updated. Try again', 'warn-text'];
    return old ? [`Updated ${agoText(old)}`, ''] : ['', ''];
  }
  function drawFresh() {
    const [text, c] = freshHtml(), key = text + c;
    for (const b of box().querySelectorAll('.m-fresh')) {
      if (b.dataset.was === key) continue;
      b.dataset.was = key; b.hidden = !text; b.className = `m-fresh ${c}`;
      b.setAttribute('aria-label', /^(Updated|Saved copy)/.test(text) ? `${text}. Read again` : text);
      b.innerHTML = `<span>${esc(text)}</span>${/^Sav(ing|ed$)|^Waiting|^No int/.test(text) ? '' : AGAIN}`;
    }
  }
  setInterval(() => { if (state.activeTab === 'manage' && !document.hidden) drawFresh(); }, 20e3);
  const FRESHBTN = '<button type="button" class="m-fresh" data-act="fresh" hidden></button>';

  /* ---------- the parts, and what is open ---------- */
  const TABS = [['home', 'Home'], ['approvals', 'Approvals'], ['classes', 'Classes'], ['people', 'People'], ['setup', 'Setup']];
  const PEOPLE = [['m-phones', 'Students'], ['m-staff', 'Staff']], CLASSES = [['m-classes', 'Classes'], ['m-overview', 'Class units']];
  const tabsNow = () => TABS.filter(([k]) => boss() || ['home', 'approvals', 'classes'].includes(k));
  const nav = { tab: (() => { try { return localStorage.getItem('managePart') || 'home'; } catch { return 'home'; } })(), people: 'm-phones', classes: (() => { try { return localStorage.getItem('manageClasses') || 'm-classes'; } catch { return 'm-classes'; } })(), set: '' };
  const recs = [];                          // the pages opened one from another, newest last: { k, id, tab, y, ... }
  const rec = () => recs[recs.length - 1];
  const SET_NEEDS = { 'm-backup': ['backup'], 'm-drive': ['drive', 'staff'], 'm-errors': ['health'], 'm-health': ['health'], 'm-units': ['units'] };
  const SET_NAME = { 'm-backup': 'Backup', 'm-drive': 'Google Drive', 'm-errors': 'Errors', 'm-health': 'Server figures', 'm-term': 'Term', 'm-loading': 'Trainer loading', 'm-units': 'Unit types', 'm-registers': 'Saved registers', 'm-history': 'History' };
  const setNow = () => (hasRole('MIS') ? Object.keys(SET_NAME) : ['m-backup', 'm-units', 'm-registers', 'm-history']);
  const head = (title, right = FRESHBTN) => `<div class="m-head"><h2>${title}</h2>${right}</div>`;
  const page = (id, title, inner, right) => `<section class="msec" id="${id}" aria-label="${title}" hidden>${head(title, right)}<div class="m-body">${inner}</div></section>`;
  const setPage = (id, inner) => `<section class="msec m-set" id="${id}" aria-label="${SET_NAME[id]}" hidden><div class="m-head"><button type="button" class="m-backto" data-act="back">${BACK}Setup</button>${SET_NEEDS[id] ? FRESHBTN : ''}</div>
    <h2 class="m-name" tabindex="-1">${SET_NAME[id]}</h2><div class="m-body${['m-loading', 'm-backup', 'm-drive'].includes(id) ? ' card' : ''}">${inner}</div></section>`;
  const allowed = () => boss() || hasRole('IAO');

  /** A tab with parts of its own: its name, Add, and the parts. */
  const parts = (tab, title, list, inner) => `<div class="m-subrow" data-for="${tab}" hidden>${head(title, `${FRESHBTN}<button type="button" class="btn primary m-add" data-act="${tab === 'classes' ? 'addClass' : 'addMenu'}" aria-haspopup="dialog">${icon('plus')}Add</button>`)}
    ${list.length > 1 ? `<div class="m-subline"><div class="m-subs" role="group" aria-label="Show">${list.map(([id, l]) => `<button type="button" data-msub="${id}">${l}</button>`).join('')}</div></div>` : ''}</div>${list.map(([id, l]) => `<section class="msec" id="${id}" aria-label="${l}" hidden><div class="m-body">${inner}</div></section>`).join('')}`;
  let frame = '';   // for whom the page was built
  async function render() {
    if (!allowed()) { box().innerHTML = ''; frame = ''; return; }
    await openCopy();
    const who = `${opened}|${['HOD', 'MIS', 'IAO'].filter(hasRole)}|${wide.matches}`;
    if (frame !== who || !$('#m-home')) {
      if (frame.split('|').slice(0, 2).join() !== who.split('|').slice(0, 2).join()) { recs.length = 0; nav.set = ''; }
      frame = who;
      const wait = waitRows();
      if (!tabsNow().some(([k]) => k === nav.tab)) nav.tab = 'home';
      box().innerHTML = `<div id="manageMode" class="view-tabs manage-mode" role="group" aria-label="Show">${tabsNow().map(([k, l]) => `<button type="button" data-mtab="${k}">${l}${k === 'approvals' ? ' <span class="mg-n" hidden></span>' : ''}</button>`).join('')}</div>`
        + page('m-home', 'What needs you', wait) + page('m-approvals', 'Approvals', wait) + (boss() ? parts('classes', 'Classes', CLASSES, wait) + parts('people', 'People', PEOPLE.filter(([id]) => id !== 'm-staff' || hasRole('MIS')), wait) : page('m-overview', 'Class units', wait))
        + (boss() ? ''
          + page('m-setup', 'Setup', wait)
          + setNow().map((id) => setPage(id, { 'm-term': termHtml, 'm-loading': loadingHtml, 'm-units': Units.html, 'm-registers': regsHtml, 'm-history': historyHtml }[id]?.() || wait)).join('') : '')
        + '<section class="msec" id="m-rec" aria-label="Details" hidden></section>';
    }
    show();
    sendWaiting();
    await loadPage();
  }
  const hereId = () => (rec() ? 'm-rec' : nav.set || { home: 'm-home', approvals: 'm-approvals', classes: boss() ? nav.classes : 'm-overview', people: nav.people, setup: 'm-setup' }[nav.tab]);
  /** Shows the part or the page that is open, and draws it. */
  function show() {
    const id = hereId();
    for (const s of box().querySelectorAll(':scope > section.msec')) s.hidden = s.id !== id;
    for (const row of box().querySelectorAll('.m-subrow')) { row.hidden = !!rec() || !!nav.set || nav.tab !== row.dataset.for; for (const b of row.querySelectorAll('[data-msub]')) b.setAttribute('aria-pressed', String(b.dataset.msub === nav[row.dataset.for])); }
    $$('#manageMode [data-mtab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mtab === nav.tab)));
    redraw(); refreshBadge();
  }
  const DRAW = () => ({ 'm-home': drawHome, 'm-approvals': drawApprovals, 'm-overview': drawOverview, 'm-phones': drawPeople, 'm-staff': drawStaff, 'm-classes': drawClasses, 'm-setup': drawSetup, 'm-backup': drawBackup, 'm-drive': drawDrive, 'm-rec': drawRec });
  function redraw() {
    if (!$('#m-home') || !allowed()) return;
    DRAW()[hereId()]?.(); drawFresh(); Desk.came();
  }
  const step = () => history.pushState({ tab: 'manage', in: true }, '');
  /** Opens the page of one thing. The list behind stays as it is, and Back returns to the same row. */
  function open(k, id, tab = '') {
    const last = rec(); if (last) last.y = scrollY; else nav.y = scrollY;
    closeDialog();
    recs.push({ k, id, tab }); saving.id = '';
    step(); show(); scrollTo(0, 0);
    $('#m-rec .m-name')?.focus({ preventScroll: true });
  }
  function back() {
    if (rec()) {
      const was = recs.pop(); show(); scrollTo(0, (rec() || nav).y || 0);
      [...box().querySelectorAll(`section:not([hidden]) [data-go="${was.k}"]`)].find((b) => b.dataset.id === was.id)?.focus({ preventScroll: true });
      return true;
    }
    if (nav.set) { const was = nav.set; nav.set = ''; show(); scrollTo(0, nav.y || 0); $(`#m-setup [data-set="${was}"]`)?.focus({ preventScroll: true }); return true; }
    return false;
  }
  const goBack = () => { if (history.state?.in) history.back(); else back(); };
  function openSet(id) { nav.y = scrollY; nav.tab = 'setup'; recs.length = 0; nav.set = id; step(); show(); scrollTo(0, 0); if (id === 'm-history' && !hs.list) loadHistory(); loadPage(); $(`#${id} .m-name`)?.focus({ preventScroll: true }); }
  function goTab(tab, part = '') {
    closeDialog(); recs.length = 0; nav.set = ''; nav.tab = tab; if (part) nav[tab] = part;
    try { localStorage.setItem('managePart', tab); localStorage.setItem('manageClasses', nav.classes); } catch { /* private mode */ }
    show(); scrollTo(0, 0); loadPage();
  }
  wide.addEventListener('change', () => { if (state.activeTab === 'manage') render(); else frame = ''; });
  addEventListener('online', () => { if (state.activeTab === 'manage') { sendWaiting(); loadPage(true); } }); addEventListener('offline', () => { if (state.activeTab === 'manage') redraw(); });

  const bodyOf = (id) => $(`#${id} .m-body`);
  /** Written only when it is different, so a quiet refresh does not move anything; the keyboard stays on the same thing. */
  function put(el, html) {
    if (!el || el._html === html) return;
    const a = document.activeElement, had = el.contains(a) && a !== el, path = !had ? '' : a.id ? '#' + CSS.escape(a.id) : a.classList.contains('m-name') ? '.m-name' : Object.entries(a.dataset).filter(([, v]) => v.length < 200).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${CSS.escape(v)}"]`).join('') + (a.classList.contains('pk-box') ? `[value="${CSS.escape(a.value)}"]` : '');
    el._html = html; el.innerHTML = html;
    if (path) el.querySelector(path)?.focus({ preventScroll: true });
  }
  const fill = (id, html) => put(bodyOf(id), html);
  const replaceBody = (el, html) => { const b = el.querySelector('.m-body'); b._html = html; b.innerHTML = html; };
  /** Nothing to show yet: it is being read, or could not be. True when that is so. */
  function notYet(id, keys) {
    const miss = keys.filter((k) => may(k) && !cache[k]); if (!miss.length) return false;
    const bad = miss.find((k) => errs[k]);
    fill(id, bad ? failedBox(errs[bad], 'fresh') : navigator.onLine ? waitRows() : '<p class="muted">Nothing is kept on this device yet. It shows here once there is internet.</p>');
    return true;
  }

  /* ---------- saving a change: saving, saved, not saved, or waiting for internet ---------- */
  const saving = { id: '', s: '' };
  const waitKey = () => `manageWaiting:${lower(me()?.code)}`;
  const waiting = () => { try { return JSON.parse(localStorage.getItem(waitKey()) || '[]'); } catch { return []; } };
  const setWaiting = (list) => { try { if (list.length) localStorage.setItem(waitKey(), JSON.stringify(list)); else localStorage.removeItem(waitKey()); } catch { /* private mode */ } };
  /** o: { on: 'student:ADM' (the page it is made on), action, body, said, undo: the body that puts it back, name, can: it may wait for internet, merge: a later one on the same thing is sent together
   *  with it, after(res), refused(e): true when it showed the answer itself } */
  async function change(o) {
    const mark = (s, error = '') => { Object.assign(saving, { id: o.on, s, error, again: () => change(o) }); drawFresh(); drawSaving(); };
    if (!navigator.onLine) {
      if (!o.can) { mark('fail', 'This needs internet.'); return false; }
      const same = (w) => w.action === o.action && w.key === o.key, had = o.merge && waiting().find(same);
      setWaiting([...waiting().filter((w) => !same(w)), { action: o.action, body: { ...(had && !o.body.remove ? had.body : {}), ...o.body }, key: o.key, name: o.name, said: o.said }]);
      mark('wait'); toast('It is sent when there is internet', 'ok'); o.local?.(); redraw(); return true;
    }
    mark('saving');
    try {
      const res = need(await api(o.action, o.body));
      mark('saved'); setTimeout(() => { if (saving.s === 'saved') { saving.s = ''; drawFresh(); } }, 4000);
      o.local?.(); await o.after?.(res);
      if (o.said) toast(o.said, 'ok', o.undo ? { label: 'Undo', run: () => change({ ...o, body: o.undo, said: 'Put back as it was', undo: null, refused: null, local: o.unlocal }) } : null);
      return true;
    } catch (e) { if (o.refused?.(e)) { saving.s = ''; drawFresh(); drawSaving(); } else mark('fail', e.message); redraw(); return false; }
  }
  function drawSaving() {
    const el = $('#recSave'), r = rec(); if (!el || !r) return;
    const bad = saving.s === 'fail' && saving.id === `${r.k}:${r.id}`;
    el.innerHTML = bad ? `<div class="m-failed"><p class="err-text"><b>Not saved.</b> ${esc(saving.error)}</p><button type="button" class="btn small" data-act="saveAgain">Try again</button></div>` : '';
  }
  let sendingWaiting = false;
  async function sendWaiting() {
    if (sendingWaiting || !navigator.onLine || !waiting().some((w) => !w.error)) return;
    sendingWaiting = true; let done = 0;
    try {
      for (const w of waiting().filter((x) => !x.error)) {
        let left = null;
        try { need(await api(w.action, w.body)); done++; } catch (e) { if (!navigator.onLine) break; left = { ...w, error: e.message }; }
        setWaiting(waiting().flatMap((x) => (x.action === w.action && x.key === w.key && !x.error ? (left ? [left] : []) : [x])));
      }
    } finally { sendingWaiting = false; }
    if (done) { toast(`${plural(done, 'change')} saved`, 'ok'); pullRoster({ silent: true }); load('staff', true); stale('grp'); if (saving.s === 'wait') saving.s = ''; }
    redraw();
  }
  const waitingWin = () => win('Changes not sent yet', '', `${table('', waiting(), [{ h: 'Name', t: (w) => w.name }, { h: 'Change', v: (w) => esc(w.said), x: (w) => (w.error ? `<span class="err-text">${esc(w.error)}</span>` : '') }])}
    <div class="win-acts"><button type="button" class="btn primary" data-act="waitSend">Try again</button><button type="button" class="btn danger-text" data-act="waitDrop">Leave them out</button></div>`);

  /* ---------- Home: what is waiting, and the latest changes ---------- */
  function drawHome() {
    const w = waiting(), bad = w.filter((x) => x.error).length, rows = [];
    const row = (c, title, attr, sub = '') => rows.push(line(attr, title, sub, '', `<i class="sys-dot fx-${c}"></i>`));
    const keys = [...APPROVE, 'overview'].filter(may), ready = keys.filter((k) => cache[k]);
    if (!ready.length && notYet('m-home', keys)) return;
    if (w.length) row(bad ? 'r' : 'a', bad ? `${plural(bad, 'change')} could not be saved` : `${plural(w.length, 'change')} waiting for internet`, 'data-act="waiting"');
    const ap = apAll().filter((x) => x.st === 'wait'), n = (k) => ap.filter((x) => x.k === k).length;
    if (n('reg')) row('a', `${plural(n('reg'), 'register')} to approve`, 'data-home="reg"');
    if (n('ms')) row('a', `${plural(n('ms'), 'marksheet')} to ${hasRole('HOD') ? 'approve' : 'receive'}`, 'data-home="ms"');
    if (n('req')) row('a', `${plural(n('req'), 'new student')} to approve`, 'data-home="req"');
    const behind = hasRole('HOD') && cache.overview?.term ? cache.overview.rows.filter(isBehind).length : 0;
    if (behind) row('a', `${plural(behind, 'class unit')} behind on marking`, 'data-home="behind"');
    const b = boss() && sysLines().find((x) => x.id === 'm-backup' && (x.c === 'r' || x.c === 'a') && x.small !== UNREAD);
    if (b) row(b.c, 'Backup needs a look', 'data-set="m-backup"', b.small);
    if (hasRole('MIS') && !state.meta.term && state.classes.length + state.units.length === 0 && at.requests) row('a', 'Set up the term, then the trainer loading', 'data-set="m-term"');
    const miss = keys.filter((k) => errs[k] && !cache[k]);
    const recent = boss() ? `<h3 class="h-sub">Latest changes</h3>${cache.recent ? (cache.recent.length ? `${historyList(cache.recent)}<button type="button" class="m-more" data-set="m-history">See all changes</button>` : '<p class="muted">No changes yet.</p>') : errs.recent ? `<p class="muted">Could not be read.</p>` : waitRows(3)}` : '';
    fill('m-home', `${miss.length ? failedBox(`Not everything could be read. ${errs[miss[0]]}`, 'fresh') : ''}${rows.length ? `<ul class="mlist m-panel">${rows.join('')}</ul>` : miss.length || ready.length < keys.length ? waitRows(3) : `<div class="m-panel m-good">${svg('M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M8 12.200l2.800 2.800L16 9.500')}<b>You are up to date</b></div>`}${recent}`);
  }

  /* ---------- history: what was changed, by whom ---------- */
  const studentName = (adm) => state.trainees.find((t) => lower(t.admNo) === lower(adm))?.name || adm;
  const staffName = (code) => (cache.staff?.list || []).find((s) => lower(s.code) === lower(code))?.name || state.units.find((u) => lower(u.trainerCode) === lower(code))?.trainerName || code;
  const unitName = (cls, code) => state.units.find((u) => u.code === code && u.classCode === cls)?.name || state.units.find((u) => u.code === code)?.name || code;
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /** One entry of the log in plain words. `own`: on that thing's own page, so its name is left out. */
  function told(h, own) {
    const d = String(h.details || '').replace(/\s*→\s*/g, ' to ').replace(/\(s\)|\(es\)/g, 's'), a = h.action, about = (what, who) => (own ? upper(what) : `${upper(what)}: ${who}`);
    let m;
    if ((a === 'sign-off' || a === 'marksheet') && (m = /^(?:.*\|)?([^|]+)\|([^|]+) (submitted|approved|returned)$/.exec(h.details))) return about(`${a === 'marksheet' ? 'marksheet' : 'term register'} ${m[3] === 'submitted' ? 'sent' : m[3]}`, `${unitName(m[1], m[2])}, ${m[1]}`);
    if (a === 'marksheet received') { const ids = d.split(', '); return own ? 'Marksheet received' : ids.length > 1 ? `${ids.length} marksheets received` : `Marksheet received: ${ids[0].split('|').reverse().join(', ')}`; }
    if (a === 'student' && (m = /^(\S+) (.*)$/.exec(d))) return about(m[2].replace(/\bactive\b/, 'restored').replace(/^moved /, 'moved from '), studentName(m[1]));
    if (a === 'student request' && (m = /^(\S+) in (.*): (\w+)(?: into (\S+))?$/.exec(d))) return about(m[3] === 'merged' ? `same student as ${studentName(m[4])}` : `new student ${m[3]}`, `${studentName(m[1])}, ${m[2]}`);
    if (a === 'reset phone') return about('phone reset', d.replace(/^\S+\s*/, '') || d);
    if (a === 'class rep' && (m = /^(\S+) (is.*)$/.exec(d))) return own ? upper(m[2].replace(/^is /, '')) : `${studentName(m[1])} ${m[2]}`;
    if (a === 'POE host link') return `POE helper: ${d}`;
    if (a === 'POE host link removed') return about('POE helper removed', studentName(d));
    if (a === 'class added' && (m = /^(.*?): (.*)$/.exec(d))) return own ? `Class added, ${m[2]}` : `New class ${m[1]}: ${m[2]}`;
    if ((a === 'units added' || a === 'students added') && (m = /^(.*?): (.*)$/.exec(d))) return a === 'students added' ? (own ? upper(m[2]) : `${m[1]}: ${m[2]}`) : about(`units added, ${m[2]}`, m[1]);
    if (a === 'trainer changed' && (m = /^(.*) (\S+): (.*)$/.exec(d))) return about(`trainer changed from ${m[3]}`, `${unitName(m[1], m[2])}, ${m[1]}`);
    if (a === 'class unit' && (m = /^(.*) (\S+): (.*)$/.exec(d))) return about(m[3], `${unitName(m[1], m[2])}, ${m[1]}`);
    if (a === 'unit removed' && (m = /^(.*) (\S+)$/.exec(d))) return about('unit removed from the class', `${unitName(m[1], m[2])}, ${m[1]}`);
    if (a === 'staff' && (m = /^(\S+)\s*(.*)$/.exec(d))) return about((m[2] || 'account changed').replace(/roles ([A-Z]+(?:, [A-Z]+)*)/, (x, r) => `roles ${r.split(', ').map((k) => ROLE_LABEL[k] || k).join(', ')}`).replace(/\s*PIN reset/, (x, i) => (i ? ', PIN issued' : 'PIN issued')), staffName(m[1]));
    if (a === 'staff deleted' || a === 'student deleted') return `${upper(a)}: ${d.replace(/^\S+\s+/, '')}`;
    if (a === 'marks' && (m = /^(.*) (\S+): (.*)$/.exec(d))) return own ? `Marks saved for ${m[3]}` : `Marks saved: ${unitName(m[1], m[2])}, ${m[1]}, ${m[3]}`;
    if (a === 'registers deleted') return `Registers deleted, ${d}`;
    if (a === 'unlock' || a === 'relock') return about(a === 'unlock' ? `register unlocked for ${/for (.*)$/.exec(d)?.[1] || 'a while'}` : 'register locked again', d.replace(/ for .*$/, '').replace(/^\S+ /, ''));
    if (/^tools (approved|returned)$/.test(a) && (m = /^(\S+) ([^:]*)(.*)$/.exec(d))) return about(a, `${m[2]}, ${staffName(m[1])}${m[3]}`);
    if (a === 'evidence' && (m = /^(\S+) (.*) (\w+)$/.exec(d))) return `POE ${m[3]}: ${studentName(m[1])}, ${m[2]}`;
    if (a === 'backup') return d === 'back up now' ? 'Backup asked for' : `Backup times changed: ${d.replace(/^repeat /, '')}`;
    const WORD = { 'upload loading': 'Trainer loading uploaded', 'save term': 'Term saved', 'close term': 'Term closed', units: 'Unit types set', 'archive class': 'Class archived', 'restore class': 'Class brought back', 'delete class': 'Class deleted', 'class export': 'Class copied to a file', 'registration codes': 'Registration codes saved' };
    return `${WORD[a] || upper(a)}${d ? `: ${d}` : ''}`;
  }
  const historyList = (list, own) => table('', list, [{ h: 'Change', c: 'mt-txt', v: (h) => esc(told(h, own)) }, { h: 'By', p: 0, v: (h) => esc(h.by) }, { h: 'When', c: 'nw', v: (h) => esc(fmtTime(h.at)) }], { sub: (h) => h.by });
  const hs = { q: '', kind: '', list: null, more: false, next: 0, err: '', seq: 0 };
  const HS_KIND = [['approvals', 'Approvals'], ['students', 'Students'], ['staff', 'Staff'], ['classes', 'Classes and term'], ['setup', 'Backup and settings']];
  const historyHtml = () => `<div class="list-tools hs-tools"><input type="search" id="hsSearch" placeholder="Find a name, class or change" aria-label="Find a name, class or change" value="${esc(hs.q)}">
    <select id="hsKind" aria-label="Kind of change"><option value="">Everything</option>${HS_KIND.map(([k, l]) => `<option value="${k}"${k === hs.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></div><div id="hsList">${waitRows()}</div>`;
  async function loadHistory(more = false) {
    const seq = ++hs.seq; hs.err = ''; if (!more) hs.next = 0;
    if (!more) drawHistory(true);
    try {
      const r = need(await api('history', { q: hs.q, kind: hs.kind, ...(more ? { before: hs.next } : {}) }));
      if (seq !== hs.seq) return;
      hs.list = more ? [...hs.list, ...r.list] : r.list; hs.more = r.more; hs.next = r.next;
    } catch (e) { if (seq !== hs.seq) return; hs.err = e.message; }
    drawHistory();
  }
  function drawHistory(going = false) {
    const el = $('#hsList'); if (!el) return;
    el.innerHTML = hs.err ? failedBox(hs.err, 'histAgain') : going && !hs.list ? waitRows() : !hs.list?.length ? `<p class="muted">${hs.q || hs.kind ? 'Nothing matches.' : 'No changes yet.'}</p>`
      : `<div${going ? ' class="m-dim"' : ''}>${historyList(hs.list)}</div>${hs.more ? '<button type="button" class="btn m-later" data-act="histMore">Show earlier changes</button>' : ''}`;
  }
  /** The History tab of one page. */
  function recHistory(r, about, ids) {
    const h = r.hist;
    if (!h && navigator.onLine) { r.hist = { going: true }; api('history', { about, ids }).then(need).then((x) => { r.hist = x; }, (e) => { r.hist = { err: e.message }; }).finally(() => { if (rec() === r) drawRec(); }); }
    return !h ? (navigator.onLine ? waitRows(4) : '<p class="muted">History needs internet.</p>') : h.going ? waitRows(4) : h.err ? failedBox(h.err, 'recHist') : h.list.length ? `${historyList(h.list, about !== 'class')}${h.more ? '<p class="muted small">Earlier changes are under Setup, History.</p>' : ''}` : '<p class="muted">No changes recorded.</p>';
  }

  /* ---------- the page of one thing ---------- */
  /** Each kind: { keys (what it is made from), draw(r) -> { title, sub, acts, tabs: [[key, label]], body, far } or null when it is gone } */
  const REC = {};
  function drawRec() {
    const r = rec(), el = $('#m-rec'); if (!r || !el) return;
    const v = REC[r.k].draw(r);
    const top = `<div class="m-head"><button type="button" class="m-backto" data-act="back">${BACK}Back</button>${FRESHBTN}</div>`;
    const html = !v ? `${top}<p class="muted">This is no longer here.</p>` : `${top}<h2 class="m-name" tabindex="-1">${esc(v.title)}</h2>${v.sub ? `<p class="m-sub muted">${v.sub}</p>` : ''}<div id="recSave"></div>
      ${v.acts ? `<div class="win-acts">${v.acts}</div>` : ''}${v.tabs?.length > 1 ? `<div class="m-subs m-rectabs" role="group" aria-label="Show">${v.tabs.map(([k, l]) => `<button type="button" data-rectab="${k}" aria-pressed="${k === v.tab}">${l}</button>`).join('')}</div>` : ''}
      <div id="recBody">${v.body}</div>${v.far ? `<div class="m-far">${v.far}</div>` : ''}`;
    if (el._html === html && el.childElementCount) { v.same?.(); return drawSaving(); }
    const typed = Object.fromEntries([...el.querySelectorAll('textarea, #grpSearch')].map((t) => [t.id, t.value]));   // what is being typed stays
    put(el, html);
    for (const [k, t] of Object.entries(typed)) if (t && $('#' + k)) $('#' + k).value = t;
    v.drawn?.(); drawFresh(); drawSaving();
  }
  /** Reads what only this page shows, once; then draws it again. Read again, the old answer stays until the new one is here. */
  function recRead(r, key, call) {
    const had = r[key]; if ((had && !had.stale) || !navigator.onLine) return had;
    const old = had?.data;
    r[key] = old ? { data: old } : { going: true }; r.going = true; r.bad = false;
    call().then((data) => { r[key] = { data }; r.at = Date.now(); }, (e) => { r[key] = old ? { data: old } : { err: e.message || 'Could not be read' }; r.bad = !!old; }).finally(() => { r.going = false; if (rec() === r) { drawRec(); drawFresh(); } });
    return r[key];
  }
  const stale = (key) => { for (const x of recs) if (x[key]) { if (x[key].data) x[key].stale = true; else delete x[key]; } };
  const recPart = (x, draw, rows = 6) => (!x ? '<p class="muted">This part needs internet.</p>' : x.going ? waitRows(rows) : x.err ? failedBox(x.err, 'recAgain') : draw(x.data));
  /** Reads the open page again. */
  async function recAgain() {
    const r = rec(); if (!r) return;
    for (const k of ['rep', 'stu', 'grp', 'ms']) stale(k);
    delete r.hist;
    if (r.k === 'unit' && r.tab === 'sit') Candidates.open(...r.id.split('|'));
    drawRec();
    await Promise.all((REC[r.k].keys || []).map((k) => load(k, true)));
  }

  /* ---------- choosing several rows (picks.js) ---------- */
  /** An action the server takes one row at a time. */
  const each = (fn) => async ([id]) => { need(await fn(id)); return { done: [id], failed: [] }; };
  const failedOf = (r) => (r.failed || []).map((f) => ({ id: f.id, error: f.error }));
  const them = (rows, one, many) => (rows.length === 1 ? one : many);
  const notMe = (s) => lower(s.code) !== lower(me()?.code || '');
  const swap = (key, m) => { const l = cache[key], k = l ? l.findIndex((x) => x.id === m.id) : -1; if (k >= 0) l[k] = m; keep(); };
  /** The filters of a list are written once; what is chosen in them is put back after. */
  const tools = (id, html, vals) => { fill(id, html); for (const [k, v] of Object.entries(vals)) { const e = $('#' + k); if (e && e.value !== v) e.value = v; } };
  const status = (id, list, now) => { const e = $('#' + id), html = `<option value="">All</option>${list.map(([k, l, c, n]) => `<option value="${k}" data-c="${c}" data-n="${n}">${l}</option>`).join('')}`; if (!e) return; if (e._html !== html) { e._html = html; e.innerHTML = html; } if (e.value !== now) e.value = now; };

  /* ---------- Approvals: registers, marksheets and new students in one list ---------- */
  const KIND = { reg: 'Term register', ms: 'Marksheet', req: 'New student' };
  const ap = { q: '', cls: '', unit: '', who: '', k: '', st: '' };
  const myStep = () => (hasRole('HOD') ? 'received' : 'submitted');
  const canMove = (r) => hasRole('MIS') || (hasRole('HOD') && isStreamMove(r.admNo, r.classCode, r.existing?.classCode));
  /** Every item, with st: 'wait' (for this person), 'other' (with someone else), 'done' or 'back', and what that is called. */
  function apAll() {
    const out = [];
    if (hasRole('HOD')) for (const s of cache.signoffs || []) out.push({ id: `reg:${s.id}`, k: 'reg', x: s, name: s.unitName || s.unitCode, cls: s.classCode, unit: s.unitCode, who: s.trainerName || '', at: s.submittedAt,
      ...{ submitted: { st: 'wait', said: 'To approve' }, approved: { st: 'done', said: 'Approved' } }[s.status] || { st: 'back', said: 'Returned' } });
    if (may('marksheets')) for (const m of cache.marksheets || []) out.push({ id: `ms:${m.id}`, k: 'ms', x: m, name: m.unitName || m.unitCode, cls: m.classCode, unit: m.unitCode, who: m.preparedName || '', at: m.preparedAt,
      ...(m.status === myStep() ? { st: 'wait', said: hasRole('HOD') ? 'To approve' : 'To receive' } : { submitted: { st: 'other', said: 'To be received' }, received: { st: 'other', said: 'With the HOD' }, approved: { st: 'done', said: 'Approved' } }[m.status] || { st: 'back', said: 'Returned' }) });
    if (may('requests')) for (const r of cache.requests || []) out.push({ id: `req:${r.id}`, k: 'req', x: r, name: r.name, cls: r.classCode, unit: '', who: r.requestedBy || '', at: r.requestedAt,
      ...(r.status === 'pending' ? (canMove(r) ? { st: 'wait', said: 'To approve' } : { st: 'other', said: 'With the MIS Officer' }) : r.status === 'rejected' ? { st: 'back', said: 'Rejected' } : { st: 'done', said: r.status === 'merged' ? 'Same student' : 'Approved' }) });
    return out;
  }
  const apFound = (k = ap.k) => {
    if (Picks.only('ap') && k !== '') return apAll().filter((x) => Picks.has('ap', x.id));
    const hit = words(ap.q), st = ap.st || 'wait';
    return apAll().filter((x) => x.st === st && (!ap.cls || x.cls === ap.cls) && (!ap.unit || x.unit === ap.unit) && (!ap.who || x.who === ap.who) && (!k || x.k === k) && hit(x.name, x.cls, x.unit, x.who, x.x.admNo || ''));
  };
  function drawApprovals() {
    const keys = APPROVE.filter(may); if (keys.every((k) => !cache[k]) && notYet('m-approvals', keys)) return;
    const every = apAll(), kinds = [['reg', 'Registers', 'a'], ['ms', 'Marksheets', 'n'], ['req', 'New students', 'b']].filter(([k]) => may({ reg: 'signoffs', ms: 'marksheets', req: 'requests' }[k]));
    const bad = keys.filter((k) => errs[k] && !cache[k]);
    tools('m-approvals', `${bad.length ? failedBox(`Not everything could be read. ${errs[bad[0]]}`, 'fresh') : ''}<div class="list-tools ap-tools"><input type="search" id="apSearch" placeholder="Find a class, unit or name" aria-label="Find a class, unit or name">
      <select id="apShow" aria-label="Show"><option value="">Waiting for you</option><option value="other">With someone else</option><option value="done">Approved</option><option value="back">Returned or rejected</option></select>
      <select id="apClass" aria-label="Class">${opts(uniq(every.map((x) => x.cls)), '', 'All classes')}</select><select id="apUnit" aria-label="Unit">${opts(uniq(every.map((x) => x.unit)), '', 'All units')}</select>
      <select id="apWho" aria-label="Sent by">${opts(uniq(every.map((x) => x.who)), '', 'Anyone')}</select>${kinds.length > 1 ? '<select id="apKind" aria-label="Kind"></select>' : ''}</div><div id="apList"></div>`, { apSearch: ap.q, apShow: ap.st, apClass: ap.cls, apUnit: ap.unit, apWho: ap.who });
    const any = apFound('');
    status('apKind', kinds.map(([k, l, c]) => [k, l, c, any.filter((x) => x.k === k).length]), ap.k);
    const list = Tables.sort('approvals', apFound(Picks.only('ap') ? 'picked' : ap.k), { name: (x) => x.name, k: (x) => KIND[x.k], cls: (x) => x.cls, who: (x) => x.who, at: (x) => x.at }, '-at');
    const cols = [{ k: 'name', h: 'Name', t: (x) => x.name }, { k: 'k', h: 'Kind', p: 0, v: (x) => KIND[x.k] }, { k: 'cls', h: 'Class', p: 0, v: (x) => esc(x.cls) }, { k: 'who', h: 'From', p: 0, v: (x) => esc(x.who) }, { k: 'at', h: 'Sent', p: ap.st ? 0 : 1, c: 'nw', v: (x) => esc(fmtShort(x.at)) }, ...(ap.st ? [{ h: 'Now', v: (x) => esc(x.said) }] : [])];
    put($('#apList'), list.length ? table('approvals', Tables.slice('approvals', list), cols, { open: (x) => go('ap', x.id), sub: (x) => dash(KIND[x.k], x.cls, x.who), tick: (x) => (x.st === 'wait' ? Picks.box('ap', x.id, `${x.name}, ${x.cls}`) : '') }) + Tables.bar('approvals', list)
      : `<p class="muted">${ap.q || ap.cls || ap.unit || ap.who || ap.k ? 'Nothing matches.' : ap.st ? 'Nothing here.' : 'Nothing is waiting for you.'}</p>`);
    Picks.sync();
  }
  Tables.on('approvals', () => drawApprovals());
  const apRows = (list) => list.filter((x) => x.st === 'wait').map((x) => ({ id: x.id, name: `${x.name} - ${x.cls}`, sub: `${KIND[x.k]}${x.who ? ` - ${x.who}` : ''}`, k: x.k, moves: !!x.x.existing }));
  const bare = (ids, k) => ids.filter((id) => id.startsWith(k + ':')).map((id) => id.slice(k.length + 1));
  async function afterApprove() { pullRoster({ silent: true }); refreshBadge(); load('requests', true); load('overview', true); load('recent', true); }
  Picks.on('ap', { root: '#apList', noun: 'item', all: () => apRows(apAll()), match: () => apRows(apFound(Picks.only('ap') ? 'picked' : ap.k)), draw: drawApprovals, ready: () => APPROVE.filter(may).every((k) => cache[k]),
    acts: () => {
      const papers = apAll().some((x) => x.k !== 'req' && Picks.has('ap', x.id)), hod = hasRole('HOD');
      return [...(boss() ? [{ k: 'approve', label: 'Approve', ing: 'Approving', ed: 'approved', main: true, pin: papers, size: 10, from: (r) => r.k === 'req' || hod, after: afterApprove,
        call: async (ids, { pin }) => {
          const out = { done: [], failed: [] }, reg = bare(ids, 'reg'), ms = bare(ids, 'ms');
          const took = (k, done, r) => { out.done.push(...done.map((d) => { swap(k === 'reg' ? 'signoffs' : 'marksheets', d); return `${k}:${d.id}`; })); out.failed.push(...failedOf(r).map((f) => ({ ...f, id: `${k}:${f.id}` }))); };
          if (reg.length) { const r = Picks.need(await api('decideSignoffs', { ids: reg, pin })); took('reg', r.signoffs, r); }
          if (ms.length) { const r = Picks.need(await api('msDecide', { ids: ms, decision: 'approved', pin })); took('ms', r.marksheets, r); }
          for (const id of bare(ids, 'req')) { try { need(await api('decideRequest', { id, decision: 'approve' })); out.done.push(`req:${id}`); } catch (e) { out.failed.push({ id: `req:${id}`, error: e.message }); } }
          return out;
        },
        say: (rows) => [rows.some((r) => r.k === 'reg') && `Registers get the comment "${OK_SAID.register}"`, rows.some((r) => r.k === 'ms') && `Marksheets get the comment "${OK_SAID.marksheet}"`,
          rows.some((r) => r.k === 'req') && `New students go on the class list; marks already taken for them stay.${rows.some((r) => r.moves) ? ' Anyone already on another class list moves to this one.' : ''}`].filter(Boolean).join(' ') }] : []),
      ...(!hod && hasRole('IAO') ? [{ k: 'receive', label: 'Mark as received', title: (c) => `Mark ${c} as received`, ing: 'Receiving', ed: 'received', main: true, size: 25, from: (r) => r.k === 'ms', after: afterApprove,
        call: async (ids) => { const r = need(await api('msReceive', { ids: bare(ids, 'ms') })); r.marksheets.forEach((m) => swap('marksheets', m)); const ok = r.marksheets.filter((m) => m.status === 'received').map((m) => `ms:${m.id}`); return { done: ok, failed: ids.filter((id) => !ok.includes(id)).map((id) => ({ id, error: 'It is no longer waiting to be received' })) }; },
        say: () => 'They go to the HOD for approval.' }] : []),
      { k: 'reject', label: 'Reject', ing: 'Rejecting', ed: 'rejected', bad: true, from: (r) => r.k === 'req', after: afterApprove, call: each((id) => api('decideRequest', { id: id.slice(4), decision: 'reject' })), say: () => 'They are left out of the registers and reports.' }];
    } });

  /** The marks of one register: the full sheet on a computer, a strip for each student on a phone. */
  const registerHtml = (r) => (!r.list.length ? '<p class="muted">No students in this class.</p>' : wide.matches ? `<div class="m-panel sheet-wrap" tabindex="0" role="region" aria-label="Attendance">${TermReport.sheetTable(r, esc)}</div>`
    : `<ul class="m-panel rlist">${r.list.map((x) => `<li class="rrow${x.below ? ' below' : ''}"><div class="rinfo"><b>${esc(x.name)}</b><span class="tadm">${esc(x.admNo)}</span>${TermReport.strip(x, TermReport.columns(r))}</div><div class="rpct"><b>${x.pct === null ? '–' : `${x.pct}%`}</b><span>${x.actual}/${x.possible} h</span></div></li>`).join('')}</ul>`);
  const comment = (what) => `<label class="m-say">Comment<textarea id="apSay" rows="2" placeholder="Left empty: ${esc(OK_SAID[what])}"></textarea></label>`;
  REC.ap = { keys: APPROVE, draw(r) {
    const it = apAll().find((x) => x.id === r.id), x = it?.x;
    if (!it) return APPROVE.filter(may).some((k) => !cache[k]) ? { title: 'Loading', body: waitRows() } : null;
    const act = (k, label, c = '') => `<button type="button" class="btn ${c}" data-ap="${k}">${label}</button>`, state_ = it.st === 'wait' ? null : ['Now', it.st === 'back' ? `<span class="warn-text">${it.said}</span>` : it.said];
    if (it.k === 'req') {
      return { title: x.name, sub: esc(dash('New student', x.classCode, x.admNo)), acts: it.st === 'wait' ? act('approve', x.existing ? 'Move here' : 'Approve', 'primary') + (hasRole('MIS') ? act('merge', 'Same student as...') : '') + act('reject', 'Reject') : '',
        body: facts([state_, ['Added by', esc(x.requestedBy)], x.requestedAt && ['On', esc(fmtShort(x.requestedAt))], x.reason && ['Reason', esc(x.reason)], x.existing && ['Already on a list', `<span class="warn-text">${esc(x.existing.classCode)}, as ${esc(x.existing.name)}${x.existing.active ? '' : ' (withdrawn)'}</span>`],
          x.mergedInto && ['Same student as', esc(studentName(x.mergedInto))], x.note && ['Note', esc(x.note)]]) };
    }
    const sub = esc(dash(KIND[it.k], it.cls, it.who)), report = `<button type="button" class="btn" data-open="${esc(`${it.cls}|${it.unit}`)}">Open the report</button>`;
    if (it.k === 'reg') {
      const rep = recRead(r, 'rep', () => reportFor(it.cls, it.unit)), d = rep?.data?.r, held = d?.lessonsHeld;
      return { title: it.name, sub, acts: (it.st === 'wait' ? act('approve', 'Approve', 'primary') + act('return', 'Return') : '') + (it.st === 'done' ? act('return', 'Return') : '') + report,
        body: facts([state_, ['Sent', esc(fmtShort(x.submittedAt))], d && ['Lessons', held], d && ['Average attendance', `${d.avg}%`], x.lecturerComment && ["Trainer's comment", esc(x.lecturerComment)], x.hodComment && ["HOD's comment", esc(x.hodComment)], x.decidedAt && [it.st === 'done' ? 'Approved' : 'Returned', esc(dash(fmtShort(x.decidedAt), x.hodName))]])
          + (it.st === 'other' ? '' : comment('register')) + recPart(rep, (v) => registerHtml(v.r)) };
    }
    const ms = recRead(r, 'ms', () => Marks.dataFor(it.cls, it.unit)), toGet = x.status === 'submitted', mine = hasRole('HOD') && x.status === 'received';
    return { title: it.name, sub, acts: (toGet ? act('receive', 'Mark as received', 'primary') : '') + (mine ? act('approve', 'Approve', 'primary') + act('return', 'Return') : '') + `<button type="button" class="btn" data-msopen="${esc(`${it.cls}|${it.unit}`)}">Open the marks</button>`,
      body: facts([state_, ['Prepared', esc(dash(x.preparedName, fmtShort(x.preparedAt)))], x.receivedName && ['Received', esc(dash(x.receivedName, fmtShort(x.receivedAt)))], x.approvedName && ['Approved', esc(dash(x.approvedName, fmtShort(x.approvedAt)))], x.comment && ['Comment', esc(x.comment)]])
        + (mine ? comment('marksheet') : '') + recPart(ms, (v) => `<div class="m-panel ms-review">${Marks.printHtml(v)}</div>`) };
  } };
  /** Approve, return, receive, reject or merge the one that is open, then back to the list. */
  async function apAct(k, btn) {
    const it = apAll().find((x) => x.id === rec()?.id); if (!it) return;
    const x = it.x, say = $('#apSay')?.value.trim() || '';
    if (k === 'merge') return mergeWin(x);
    if (k === 'return' && !say) { toast('Write what needs fixing, then return it', 'err'); $('#apSay')?.focus(); return; }
    if (k === 'reject' && !confirm(`Reject ${x.name}? They will be left out of ${x.classCode}'s registers and reports.`)) return;
    if (!navigator.onLine) { toast('This needs internet', 'err'); return; }
    const here = rec(); btn.disabled = true;
    try {
      let res, said;
      if (it.k === 'req') { res = await api('decideRequest', { id: x.id, decision: k }); said = k === 'approve' ? `${x.name} added to ${x.classCode}` : `${x.name} rejected`; }
      else if (it.k === 'reg') { const b = { id: x.id, decision: k === 'approve' ? 'approved' : 'returned', comment: say }; res = k === 'approve' ? await withPin('Approve this register', (pin) => api('decideSignoff', { ...b, pin })) : await api('decideSignoff', b); said = k === 'approve' ? 'Register approved' : 'Returned to the trainer'; }
      else if (k === 'receive') { res = await api('msReceive', { id: x.id }); said = 'Marked as received'; }
      else { const b = { id: x.id, decision: k === 'approve' ? 'approved' : 'returned', comment: say }; res = k === 'approve' ? await withPin('Approve this marksheet', (pin) => api('msDecide', { ...b, pin })) : await api('msDecide', b); said = k === 'approve' ? 'Marksheet approved' : 'Returned to the trainer'; }
      if (!res) { btn.disabled = false; return; }
      need(res);
      if (it.k === 'reg') swap('signoffs', res.signoff); else if (it.k === 'ms') { const m = res.marksheet || res.marksheets?.[0]; if (m) swap('marksheets', m); }
      else swap('requests', { ...x, status: k === 'approve' ? 'approved' : 'rejected' });
      toast(said, 'ok'); afterApprove();
      if (rec() === here) goBack();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  }
  function mergeWin(r) {
    const others = state.trainees.filter((t) => t.classCode === r.classCode && t.active !== false);
    win('Same student as...', `Use this when ${esc(r.name)} (${esc(r.admNo)}) was a typing mistake or was added twice. Their marks move to the student you choose.`, `<label>Student on the ${esc(r.classCode)} list<select id="mergeInto">${others.map((t) => `<option value="${esc(t.admNo)}">${esc(t.name)} - ${esc(t.admNo)}</option>`).join('')}</select></label>
      <button type="button" class="btn danger solid big" id="mergeGo" data-id="${esc(r.id)}"${others.length ? '' : ' disabled'}>Merge</button>`);
  }

  /* ---------- Classes: every class unit; the HOD sees who is behind first ---------- */
  let ovTerm = '', ovPast = null;   // an earlier term, and its figures (not kept)
  const ov = { q: '', cls: '', who: '', show: '' };
  const isBehind = (r) => r.lessons < r.due - 1;
  const ovPlain = () => !hasRole('HOD');
  const ovNow = () => (ovPlain() ? { term: state.meta.term } : ovTerm ? ovPast : cache.overview);
  const ovAll = () => (ovPlain() ? [...new Map(state.units.map((u) => [`${u.classCode}|${u.code}`, { classCode: u.classCode, unitCode: u.code, unitName: u.name, trainerName: u.trainerName || '' }])).values()] : ovNow()?.rows || []);
  const ovKey = (r) => `${r.classCode}|${r.unitCode}`;
  const ovRows = (show = ov.show) => {
    if (Picks.only('cu') && show !== '') return ovAll().filter((r) => Picks.has('cu', ovKey(r)));
    const hit = words(ov.q);
    return ovAll().filter((r) => (!ov.who || r.trainerName === ov.who) && (!ov.cls || r.classCode === ov.cls) && (ovPlain() || !show || (show === 'behind') === isBehind(r)) && hit(r.classCode, r.unitCode, r.unitName, r.trainerName));
  };
  /* The filters a person uses often, kept on this device under one button each. */
  const viewsKey = () => `manageViews:${lower(me()?.code)}`;
  const views = () => { try { return JSON.parse(localStorage.getItem(viewsKey()) || '[]'); } catch { return []; } };
  const setViews = (l) => { try { localStorage.setItem(viewsKey(), JSON.stringify(l)); } catch { /* private mode */ } };
  const viewOf = (v) => JSON.stringify([v.q.trim().toLowerCase(), v.cls, v.who, v.show]), NOVIEW = { q: '', cls: '', who: '', show: '' };
  const viewName = (v) => [v.cls, v.who, v.q.trim(), { behind: 'Behind', ok: 'Up to date' }[v.show]].filter(Boolean).join(', ');
  function viewsHtml() {
    const now = viewOf(ov), list = views(), on = list.some((v) => viewOf(v) === now);
    if (!list.length && now === viewOf(NOVIEW)) return '';
    return `<div class="m-views" role="group" aria-label="Saved views"><button type="button" data-view="" aria-pressed="${now === viewOf(NOVIEW)}">All</button>${list.map((v, i) => `<button type="button" data-view="${i}" aria-pressed="${viewOf(v) === now}">${esc(viewName(v))}</button>`).join('')}
      ${on ? '<button type="button" class="m-more" data-act="viewDrop">Remove this view</button>' : now !== viewOf(NOVIEW) ? '<button type="button" class="m-more" data-act="viewSave">Save this view</button>' : ''}</div>`;
  }
  function drawOverview() {
    if (!ovPlain() && (ovTerm ? !ovPast : notYet('m-overview', ['overview']))) { if (ovTerm) fill('m-overview', waitRows()); return; }
    const o = ovNow();
    if (!o?.term) { fill('m-overview', `<p class="muted">${hasRole('MIS') ? 'Set up the term first, under Setup.' : 'The MIS Officer has not set up the term yet.'}</p>`); return; }
    if (!ovAll().length && !ovTerm) { fill('m-overview', '<p class="muted">Class units show here once the trainer loading is uploaded.</p>'); return; }
    const past = ovPlain() ? [] : (state.meta.terms || []).filter((x) => x.id !== state.meta.term?.id), all = ovAll();
    tools('m-overview', `<div id="ovViews"></div><div class="list-tools ov-tools"><input type="search" id="ovSearch" placeholder="Find a class, unit or trainer" aria-label="Find a class, unit or trainer">
        <select id="ovClass" aria-label="Class">${opts(uniq(all.map((r) => r.classCode)), '', 'All classes')}</select><select id="ovWho" aria-label="Trainer">${opts(uniq(all.map((r) => r.trainerName)), '', 'All trainers')}</select>
        ${past.length ? `<select id="ovTerm" aria-label="Earlier term"><option value="">This term</option>${past.map((x) => `<option value="${esc(x.id)}">${esc(x.duration || x.name)}</option>`).join('')}</select>` : ''}
        ${ovPlain() ? '' : '<select id="ovStatus" aria-label="Registers"></select>'}</div><div id="ovList"></div>`, { ovSearch: ov.q, ovClass: ov.cls, ovWho: ov.who, ovTerm });
    drawOvList();
  }
  function drawOvList() {
    const el = $('#ovList'); if (!el) return;
    const plain = ovPlain(), any = ovRows(''), behind = plain ? 0 : any.filter(isBehind).length, boxes = boss() && !ovTerm;
    put($('#ovViews'), viewsHtml());
    if (!plain) status('ovStatus', [['behind', 'Behind', 'a', behind], ['ok', 'Up to date', 'g', any.length - behind]], ov.show);
    const list = Tables.sort('overview', ovRows(Picks.only('cu') ? 'picked' : ov.show).sort((a, b) => a.classCode.localeCompare(b.classCode) || String(a.unitName).localeCompare(String(b.unitName))),
      { behind: (r) => (isBehind(r) ? r.due - r.lessons : 0), cls: (r) => r.classCode, unit: (r) => r.unitName, code: (r) => r.unitCode, trainer: (r) => r.trainerName, last: (r) => r.last || '0', pct: (r) => r.pct }, plain ? 'cls' : '-behind');
    const marked = (r) => `<span${isBehind(r) ? ' class="warn-text"' : ''}>${r.lessons} of ${r.due}</span>`;
    const cols = [{ k: 'unit', h: 'Unit', t: (r) => r.unitName || r.unitCode }, { k: 'cls', h: 'Class', p: plain ? 1 : 0, v: (r) => esc(r.classCode) }, { k: 'trainer', h: 'Trainer', p: 0, v: (r) => esc(r.trainerName || 'No trainer') },
      ...(plain ? [{ k: 'code', h: 'Code', p: 0, v: (r) => esc(r.unitCode) }] : [{ k: 'last', h: 'Last marked', p: 0, v: (r) => (r.last ? esc(fmtShort(r.last)) : 'Not yet') }, { k: 'pct', h: 'Attendance', p: 0, n: 1, v: (r) => (r.pct === null ? '–' : `${r.pct}%`) }, { k: 'behind', h: 'Marked', n: 1, v: marked, s: (r) => (isBehind(r) ? `${r.due - r.lessons} behind` : '') }])];
    put(el, list.length ? table('overview', Tables.slice('overview', list), cols, { open: (r) => go('unit', ovKey(r)), sub: (r) => dash(!plain && r.classCode, r.trainerName || 'no trainer'), tick: boxes ? (r) => Picks.box('cu', ovKey(r), `${r.unitName}, ${r.classCode}`) : null }) + Tables.bar('overview', list)
      : `<p class="muted">${ov.show === 'behind' && !ov.q && !ov.cls && !ov.who ? 'Nobody is behind.' : 'Nothing matches.'}</p>`);
    Picks.sync();
  }
  Tables.on('overview', drawOvList);
  // Files are made from this term's registers and marks, so an earlier term's list has no tick boxes.
  const ovPick = (list) => (ovTerm || !boss() ? [] : list.map((r) => ({ id: ovKey(r), name: `${r.unitName || r.unitCode} - ${r.classCode}` })));
  Picks.on('cu', { root: '#ovList', noun: 'class unit', all: () => ovPick(ovAll()), match: () => ovPick(ovRows(Picks.only('cu') ? 'picked' : ov.show)), draw: drawOvList, ready: () => !!ovNow()?.term,
    acts: () => [{ k: 'make', label: 'Make files', main: true, open: (rows) => Bulk.ask(rows.map((r) => r.id)) }] });
  async function pastTerm(id) {
    ovTerm = id; ovPast = null; Picks.clear('cu'); Tables.reset('overview'); drawOverview(); if (!id) return;
    try { const r = need(await api('overview', { termId: id })); if (ovTerm === id) { ovPast = r; drawOverview(); } } catch (e) { if (ovTerm === id) { ovTerm = ''; toast(e.message, 'err'); drawOverview(); } }
  }
  const SIGNED = { submitted: 'With the HOD', approved: 'Approved', returned: 'Returned' };
  const pctOf = (x) => (Number.isFinite(x.pct) ? Math.round(x.pct) : null), low = () => Number(state.settings.threshold || 75);
  const meter = (p) => (p === null || p === undefined ? '–' : `<span class="m-meter${p < low() ? ' low' : ''}"><i><b style="width:${Math.min(100, p)}%"></b></i>${p}%</span>`);
  REC.unit = { keys: ['overview'], draw(r) {
    const row = ovAll().find((x) => ovKey(x) === r.id), [cls, unit] = r.id.split('|');
    if (!row) return !ovPlain() && !ovNow() ? { title: unitName(cls, unit), sub: esc(cls), body: waitRows() } : null;
    const tabs = ovTerm ? [] : [...(boss() ? [['at', 'Attendance']] : []), ...(window.Candidates?.allowed() ? [['sit', 'Who can sit']] : []), ...(boss() ? [['hist', 'History']] : [])], tab = tabs.some(([k]) => k === r.tab) ? r.tab : tabs[0]?.[0] || 'at';
    r.tab = tab;
    let body = '';
    if (tab === 'sit') { if (Candidates.at() !== r.id) queueMicrotask(() => { if (rec() === r) Candidates.open(cls, unit); }); body = `<div id="cdHost">${Candidates.at() === r.id ? Candidates.page() : waitRows()}</div>`; }
    else if (tab === 'hist') body = recHistory(r, 'unit', [r.id, `${cls} ${unit}`]);
    else {
      body = ovPlain() ? '' : facts([['Lessons marked', `<span${isBehind(row) ? ' class="warn-text"' : ''}>${row.lessons} of ${row.due}</span>`], ['Last marked', row.last ? esc(fmtShort(row.last)) : 'Not yet'], ['Attendance', row.pct === null ? 'None yet' : `${row.pct}%`], ['Term register', row.signoff ? esc(SIGNED[row.signoff] || row.signoff) : 'Not sent']]);
      if (!ovTerm && !state.reportTerm) body += recPart(recRead(r, 'rep', () => reportFor(cls, unit)), ({ r: rep }) => {
        const list = rep.list.map((x) => ({ ...x, p: pctOf(x) })).sort((a, b) => (a.p ?? 101) - (b.p ?? 101) || a.name.localeCompare(b.name));
        return list.length ? table('', list, [{ h: 'Student', t: (x) => x.name }, { h: 'Admission no.', p: 0, v: (x) => esc(x.admNo) }, { h: 'Attendance', n: 1, v: (x) => meter(x.p) }], { open: (x) => go('stu', x.admNo), sub: (x) => x.admNo }) : '<p class="muted">No students in this class yet.</p>';
      });
    }
    return { title: row.unitName || row.unitCode, sub: esc(dash(cls, unit, row.trainerName || 'no trainer')), tabs, tab, body,
      acts: ovTerm || !boss() ? '' : `${state.units.some((u) => u.classCode === cls && u.code === unit) ? `<button type="button" class="btn" data-cl="unit" data-i="${esc(r.id)}">Trainer and lessons</button>` : ''}<button type="button" class="btn" data-open="${esc(r.id)}">Open the report</button>${window.Bulk?.allowed() ? `<button type="button" class="btn" data-ovfiles="${esc(r.id)}">Make files</button>` : ''}` };
  } };
  function openReport(key) { const [cls, unit] = key.split('|'); closeDialog(); window.openReport(cls, unit); }

  /* ---------- People: students ----------
   * Each student checks in from one registered phone (one browser on it). Reset frees them to set up another:
   * a new or lost phone, a reset phone, cleared browser data, or a different browser. */
  const people = { q: '', cls: '', help: '', show: '' };
  const FINDALL = () => (hasRole('MIS') ? 'Find a student, staff member or class' : 'Find a student');
  /** Everyone on a class list, with their phone and their POE helper; also a phone whose student has left the lists. */
  function pupils() {
    const phone = new Map((cache.phones || []).map((p) => [lower(p.admNo), p])), help = new Map((cache.links || []).map((l) => [lower(l.beneficiaryAdm), l])), on = new Set();
    const list = state.trainees.filter((t) => t.active !== false).map((t) => { const k = lower(t.admNo); on.add(k); return { admNo: t.admNo, name: t.name, classCode: t.classCode, regCode: t.regCode, phone: phone.get(k), help: help.get(k) }; });
    for (const p of cache.phones || []) if (!on.has(lower(p.admNo))) list.push({ admNo: p.admNo, name: p.name, classCode: p.classCode, phone: p, left: true });
    return list;
  }
  const pupilList = (show = people.show, all = pupils()) => {
    if (Picks.only('phone') && show !== '') return all.filter((s) => Picks.has('phone', s.admNo));
    const hit = words(people.q);
    return all.filter((s) => (!people.cls || s.classCode === people.cls) && (!people.help || s.help) && (!show || (show === 'none') === !s.phone) && hit(s.name, s.admNo, s.classCode));
  };
  function drawPeople() {
    if (!$('#m-phones') || notYet('m-phones', ['phones'])) return;
    tools('m-phones', `<p class="muted help">A student checks in only from the phone (and browser) they set up. If they change phones, clear the browser's data, or need a different browser, open the student and reset their phone; the next one they set up becomes theirs. Their check-ins and evidence stay.</p>
      <p class="muted help">A helper is a classmate (in the same class, or another stream of it) who scans and sends the POE of a student with no phone. The work is still filed as the student's own. Check-in and marks still need the student's own phone.</p>
      <div class="list-tools stu-tools"><input type="search" id="phoneSearch" placeholder="${FINDALL()}" aria-label="${FINDALL()}"><select id="phoneClass" aria-label="Class">${opts(uniq(pupils().map((s) => s.classCode)), '', 'All classes')}</select>
        <select id="phoneHelp" aria-label="POE helper"><option value="">Everyone</option><option value="1">Has a helper</option></select><select id="phoneStatus" aria-label="Phone"></select></div>
      <div id="stuAlso"></div><div id="phoneList"></div>`, { phoneSearch: people.q, phoneClass: people.cls, phoneHelp: people.help });
    drawPhones();
  }
  function drawPhones() {
    const box = $('#phoneList'); if (!box || !cache.phones) return;
    const every = pupils(), any = pupilList('', every), none = any.filter((s) => !s.phone).length, only = Picks.only('phone');
    status('phoneStatus', [['none', 'No phone', 'a', none], ['set', 'Phone set up', 'g', any.length - none]], people.show);
    put($('#stuAlso'), only ? '' : also(people.q, 'stu'));
    const list = Tables.sort('phones', pupilList(only ? 'picked' : people.show, every), { name: (p) => p.name, adm: (p) => p.admNo, cls: (p) => p.classCode, seen: (p) => p.phone?.lastSeen }, 'name');
    const none_ = '<span class="warn-text">No phone</span>', cols = [{ k: 'name', h: 'Name', t: (s) => s.name }, { k: 'adm', h: 'Admission no.', p: 0, v: (s) => esc(s.admNo) }, { k: 'cls', h: 'Class', p: 0, v: (s) => esc(s.left ? `${s.classCode} (left)` : s.classCode) },
      { k: 'seen', h: 'Phone', v: (s) => (s.phone ? `Used ${esc(fmtShort(s.phone.lastSeen))}` : s.help ? 'Has a helper' : none_) }];
    put(box, list.length ? table('phones', Tables.slice('phones', list), cols, { open: (s) => go('stu', s.admNo), sub: (s) => dash(s.classCode, s.admNo, s.left && 'not on a list'), tick: (s) => (s.phone && (people.show === 'set' || only || Picks.size('phone')) ? Picks.box('phone', s.admNo, s.name) : '') }) + Tables.bar('phones', list)
      : every.length ? '<p class="muted">No student matches.</p>' : `<div class="m-none"><p class="muted">No students yet.</p>${hasRole('MIS') ? '<button type="button" class="btn" data-act="addMenu">Add</button>' : ''}</div>`);
    Picks.sync();
  }
  Tables.on('phones', drawPhones);
  const phoneRow = (p) => ({ id: p.admNo, name: p.name, sub: `${p.admNo} - ${p.classCode}` });
  Picks.on('phone', { root: '#phoneList', noun: 'phone', all: () => (cache.phones || []).map(phoneRow), match: () => pupilList(Picks.only('phone') ? 'picked' : people.show).filter((s) => s.phone).map(phoneRow), draw: drawPhones, ready: () => !!cache.phones,
    acts: () => [{ k: 'reset', label: 'Reset', ing: 'Resetting', ed: 'reset', bad: true, call: each((id) => api('resetPhone', { admNo: id })), after: () => load('phones', true),
      say: (rows) => `${them(rows, 'This phone stops', 'These phones stop')} checking in. The next phone or browser each student sets up becomes theirs. Their check-ins and evidence stay.` }] });
  /** Searching one list also finds people and classes that are on another (MIS Officer). */
  function also(q, here) {
    if (!q.trim() || !hasRole('MIS')) return '';
    const hit = words(q), out = [], some = (id, title, rows, attr, name, small) => { if (rows.length) out.push(`${table('', rows.slice(0, 3), [{ h: title, t: name, x: (r) => esc(small(r)) }], { open: attr })}${rows.length > 3 ? `<button type="button" class="m-more" data-mgo="${id}" data-q="${esc(q)}">Show all ${rows.length}</button>` : ''}`); };
    if (here !== 'sta') some('m-staff', 'Staff', (cache.staff?.list || []).filter((s) => hit(s.name, s.code)), (s) => go('sta', s.code), (s) => s.name, staffSub);
    if (here !== 'cls') some('m-classes', 'Classes', Desk.groups().filter((x) => hit(x.g, ...x.codes)), (x) => go('cls', x.g), (x) => x.g, (x) => plural(x.n, 'student'));
    if (here !== 'stu' && cache.phones) some('m-phones', 'Students', pupils().filter((s) => hit(s.name, s.admNo, s.classCode)), (s) => go('stu', s.admNo), (s) => s.name, (s) => `${s.classCode} - ${s.admNo}`);
    return out.length ? `<div class="m-also" aria-label="Also found">${out.join('')}</div>` : '';
  }

  /* ---------- the page of one student ---------- */
  const groupOf = (cls) => [...classGroups()].find(([, codes]) => codes.includes(cls))?.[0] || '';
  const MARKNAME = (k, type) => itemName(k.toUpperCase().replace(/(\D)(\d)$/, '$1 $2'), type);
  const POE_SAID = { approved: 'approved', submitted: 'to check', returned: 'returned' };
  function whoIs(r) {
    const t = pupils().find((x) => lower(x.admNo) === lower(r.id)); if (t) return t;
    const left = r.stu?.data?.student || state.trainees.find((x) => lower(x.admNo) === lower(r.id)) || recs.map((x) => x.grp?.data?.find((s) => lower(s.admNo) === lower(r.id))).find(Boolean);
    if (!left) return null;
    const st = left.status || (left.active === false ? 'withdrawn' : 'active'), key = lower(r.id);
    return { ...left, off: st === 'active' ? '' : st, phone: (cache.phones || []).find((p) => lower(p.admNo) === key), help: (cache.links || []).find((l) => lower(l.beneficiaryAdm) === key) };
  }
  const goneSaid = (st) => (st === 'inactive' ? "not on this term's list yet" : st);
  REC.stu = { keys: ['phones', 'links'], draw(r) {
    const s = whoIs(r), stu = s?.left ? null : recRead(r, 'stu', async () => need(await api('studentRecord', { admNo: r.id }))), d = stu?.data, mis = hasRole('MIS');
    if (!s) return stu?.going ? { title: r.id, body: waitRows() } : stu?.err ? { title: r.id, body: failedBox(stu.err, 'recAgain') } : null;
    const tabs = [['o', 'Overview'], ['hist', 'History']], tab = r.tab === 'hist' ? 'hist' : 'o', g = groupOf(s.classCode), on = !s.off && !s.left;
    const acts = `${s.phone ? `<button type="button" class="btn" data-resetphone="${esc(s.admNo)}">Reset phone</button>` : ''}
      ${s.help ? `<button type="button" class="btn" data-plremove="${esc(s.admNo)}" data-who="${esc(s.name)}">Remove helper</button>` : !on ? '' : `<button type="button" class="btn" data-pladd="${esc(s.classCode)}|${esc(s.admNo)}">Set a helper</button>`}
      ${mis && on ? '<button type="button" class="btn" data-stu="move">Move class</button><button type="button" class="btn" data-stu="withdrawn">Withdraw</button>' : mis && s.off ? '<button type="button" class="btn primary" data-stu="active">Restore</button>' : ''}`.trim();
    const body = tab === 'hist' ? recHistory(r, 'student', [s.admNo]) : `${s.left ? '' : recPart(stu, (v) => unitsOf(v.units), 4)}
      ${facts([['Phone', s.phone ? `Last used ${esc(fmtShort(s.phone.lastSeen))}` : '<span class="warn-text">None</span>'], s.phone && ['Set up', esc(fmtShort(s.phone.registeredAt))], ['POE helper', errs.links && !cache.links ? '<span class="warn-text">Could not be read</span>' : s.help ? esc(s.help.hostName) : 'None'], s.help?.email && ['POE also goes to', esc(s.help.email)],
        g && ['Class', `<button type="button" class="m-more" ${go('cls', g)}>${esc(g)}</button>`], !s.left && ['Registration code', s.regCode ? esc(s.regCode) : '<span class="muted">None yet</span>'], d && ['College email', d.student.connected ? 'Connected' : '<span class="warn-text">Not connected</span>'],
        d?.student.terms.length && ['Terms', esc(d.student.terms.map((t) => `${t.term}${t.classCode !== s.classCode ? ` (${t.classCode})` : ''}`).join(', '))]])}
      ${d && on ? `<label class="check m-rep"><input type="checkbox" id="stuRep"${d.student.rep ? ' checked' : ''}> Class rep</label>` : ''}`;
    return { title: s.name, sub: `${esc(dash(s.classCode, s.admNo))}${s.off ? ` - <span class="warn-text">${esc(goneSaid(s.off))}</span>` : s.left ? ' - not on a list' : ''}`, acts, tabs: s.left ? [] : tabs, tab, body,
      far: mis && !s.left && tab === 'o' ? `<button type="button" class="btn danger-text" data-stu="delete">Delete this student</button>` : '' };
  } };
  /** Each unit of the student's class this term: attendance, marks and POE on one line. */
  function unitsOf(units) {
    if (!units.length) return '<p class="muted">Units show here once the trainer loading is uploaded.</p>';
    const poe = (u) => { const n = {}; for (const st of Object.values(u.poe)) n[st] = (n[st] || 0) + 1; return ['approved', 'submitted', 'returned'].filter((k) => n[k]).map((k) => `${n[k]} ${POE_SAID[k]}`).join(', ') || '–'; };
    const cols = [...new Set(units.flatMap((u) => Object.keys(u.marks)))], used = cols.filter((c) => units.some((u) => u.marks[c] !== null && u.marks[c] !== undefined));
    const said = (u) => dash(used.filter((c) => c in u.marks).map((c) => `${MARKNAME(c, u.type)} ${u.marks[c] ?? '–'}`).join(', '), poe(u) !== '–' && `POE ${poe(u)}`) || 'No marks or POE yet';
    return `<div class="m-units">${table('', units, [{ h: 'Unit', t: (u) => u.unitName }, { h: 'Attendance', n: 1, v: (u) => meter(u.att) }, ...used.map((c) => ({ p: 0, h: c.toUpperCase().replace(/(\D)(\d)$/, '$1 $2'), n: 1, v: (u) => u.marks[c] ?? '–' })), { h: 'POE', p: 0, v: (u) => poe(u) }], { open: (u) => go('unit', `${u.classCode}|${u.unitCode}`), sub: said })}</div>`;
  }
  /** A change to a student: seen here at once, sent now or when there is internet. */
  function changeStudent(s, patch, back, said) {
    const set = (p) => () => { const t = state.trainees.find((x) => x.admNo === s.admNo); if (t) { if (p.classCode) t.classCode = p.classCode; if (p.status) { t.active = p.status === 'active'; t.status = p.status; } } for (const r of recs) if (r.stu?.data && r.id === s.admNo) Object.assign(r.stu.data.student, p); };
    return change({ on: `stu:${s.admNo}`, action: 'updateStudent', body: { admNo: s.admNo, ...patch }, key: `${s.admNo}:${Object.keys(patch)[0]}`, name: s.name, said, can: true, undo: back && { admNo: s.admNo, ...back }, local: set(patch), unlocal: back && set(back),
      after: async () => { stale('grp'); stale('stu'); for (const r of recs) delete r.hist; await pullRoster({ silent: true }); redraw(); load('recent', true); } });
  }
  function moveWin(s) {
    const g = groupOf(s.classCode), mine = (classGroups().get(g) || []).filter((c) => c !== s.classCode), rest = uniq(state.classes.map((c) => c.code)).filter((c) => c !== s.classCode && !mine.includes(c) && !/[,/]/.test(c)), o = (l) => l.map((c) => `<option>${esc(c)}</option>`).join('');
    win(`Move ${s.name}`, `Now in ${esc(s.classCode)}. Attendance, marks and POE go with them.`, `<label>Move to<select id="moveTo">${mine.length ? `<optgroup label="Same class">${o(mine)}</optgroup><optgroup label="Other classes">${o(rest)}</optgroup>` : o(rest)}</select></label><div class="win-acts"><button type="button" class="btn primary" data-stu="moveGo">Move</button></div>`);
  }
  async function stuAct(k) {
    const s = whoIs(rec() || {}); if (!s) return;
    if (k === 'move') return moveWin(s);
    if (k === 'moveGo') { const to = $('#moveTo').value, from = s.classCode; closeDialog(); if (to) changeStudent(s, { classCode: to, from }, { classCode: from, from: to }, `${s.name} moved to ${to}`); return; }
    if (k === 'withdrawn') return changeStudent(s, { status: 'withdrawn' }, { status: 'active' }, `${s.name} withdrawn. Their attendance and marks are kept.`);
    if (k === 'active') return changeStudent(s, { status: 'active' }, s.off === 'withdrawn' ? { status: 'withdrawn' } : null, `${s.name} is back on the class list`);
    if (!confirm(`Delete ${s.name} (${s.admNo}) from the class lists? Use this for someone added by mistake; Withdraw keeps their record. Their registered phone is freed.`)) return;
    if (await change({ on: `stu:${s.admNo}`, action: 'deleteStudent', body: { admNo: s.admNo }, said: `${s.name} deleted`, after: () => { stale('grp'); state.trainees = state.trainees.filter((t) => t.admNo !== s.admNo); pullRoster({ silent: true }); load('phones', true); } })) goBack();
  }
  async function resetPhone(btn) {
    const adm = btn.dataset.resetphone, p = (cache.phones || []).find((x) => x.admNo === adm), who = p ? `${p.name} (${p.admNo})` : adm;
    if (!confirm(`Reset the phone for ${who}?\n\nTheir current phone stops checking in. The next phone or browser they set up becomes theirs. Their check-ins and evidence stay.`)) return;
    change({ on: `stu:${adm}`, action: 'resetPhone', body: { admNo: adm }, said: `${p ? p.name : adm} can now set up a new phone`, after: () => { cache.phones = cache.phones.filter((x) => x.admNo !== adm); keep(); delete rec()?.hist; redraw(); } });
  }

  /* ---------- People: staff ---------- */
  const staffAll = () => cache.staff?.list || [], firstPin = () => cache.staff?.defaultPin || null;
  const staffSub = (s) => dash(s.code, rolesSaid(s), s.endsOn && s.endsOn >= todayISO() && `until ${fmtShort(s.endsOn)}`);
  const rolesSaid = (s) => s.roles.map((r) => ROLE_LABEL[r] || r).join(', ') || 'No role yet';
  const staffKind = (s) => (!s.active ? 'off' : s.endsOn && s.endsOn < todayISO() ? 'ended' : s.hasPin ? 'ok' : 'nopin');
  const SKIND = { nopin: 'No PIN yet', ended: 'Ended', ok: 'Can sign in', off: 'Switched off' };
  let staffShow = '', staffQ = '';
  const staffFound = (show = staffShow) => { if (Picks.only('staff') && show !== '') return staffAll().filter((s) => Picks.has('staff', s.code)); const hit = words(staffQ); return staffAll().filter((s) => (!show || staffKind(s) === show) && hit(s.name, s.code)); };
  function drawStaff() {
    if (!$('#m-staff') || notYet('m-staff', ['staff'])) return;
    tools('m-staff', `<p class="muted help">Anyone without a PIN of their own signs in with the first-time PIN, then chooses their own.</p>
      <div class="list-tools sta-tools"><input type="search" id="staffSearch" placeholder="${FINDALL()}" aria-label="${FINDALL()}"><select id="staffStatus" aria-label="Sign-in"></select></div><div id="staAlso"></div><div id="staffList"></div>`, { staffSearch: staffQ });
    const def = firstPin(), any = staffFound(''), RANK = ['MIS', 'HOD', 'IAO', 'EAO', 'TRAINER'], rank = (s) => { const k = RANK.findIndex((r) => s.roles.includes(r)); return k < 0 ? 9 : k; };
    // Without a first-time PIN, staff who have none of their own cannot sign in at all.
    status('staffStatus', [['nopin', def ? 'a' : 'r'], ['ended', 'a'], ['ok', 'g'], ['off', 'n']].map(([k, c]) => [k, SKIND[k], c, any.filter((s) => staffKind(s) === k).length]), staffShow);
    put($('#staAlso'), Picks.only('staff') ? '' : also(staffQ, 'sta'));
    const list = Tables.sort('staff', staffFound(Picks.only('staff') ? 'picked' : staffShow), { name: (s) => `${s.active ? 0 : 1}${s.name}`, code: (s) => s.code, role: (s) => `${s.active ? 0 : 1}${rank(s)}${s.name}`, pin: (s) => ({ nopin: 0, ended: 1, ok: 2, off: 3 }[staffKind(s)]) }, 'name');
    const now = (s) => { const k = staffKind(s); return `<span class="${k === 'ok' ? '' : k === 'off' ? 'muted' : k === 'nopin' && !def ? 'err-text' : 'warn-text'}">${SKIND[k]}</span>`; };
    put($('#staffList'), list.length ? table('staff', Tables.slice('staff', list), [{ k: 'name', h: 'Name', t: (s) => s.name }, { k: 'code', h: 'Staff code', p: 0, v: (s) => esc(s.code) }, { k: 'role', h: 'Role', p: 0, v: (s) => esc(dash(rolesSaid(s), s.endsOn && s.endsOn >= todayISO() && `until ${fmtShort(s.endsOn)}`)) }, { k: 'pin', h: 'Sign-in', v: now }],
      { open: (s) => go('sta', s.code), sub: staffSub, tick: (s) => (notMe(s) ? Picks.box('staff', s.code, s.name) : '') }) + Tables.bar('staff', list) : '<p class="muted">No staff member matches.</p>');
    Picks.sync();
  }
  Tables.on('staff', drawStaff);
  const staffRow = (s) => ({ id: s.code, name: s.name, sub: s.code, active: s.active });
  Picks.on('staff', { root: '#staffList', noun: 'staff member', all: () => staffAll().filter(notMe).map(staffRow), match: () => staffFound(Picks.only('staff') ? 'picked' : staffShow).filter(notMe).map(staffRow), draw: drawStaff, ready: () => !!cache.staff,
    acts: () => {
      const set = (active) => (id) => api('updateStaff', { code: id, active }), after = () => load('staff', true);
      const back = (rows, active) => async () => { for (const r of rows) need(await set(active)(r.id)); };
      return [
        { k: 'off', label: 'Switch off', ing: 'Switching off', ed: 'switched off', from: (r) => r.active, call: each(set(false)), after, undo: (rows) => back(rows, true),
          say: () => 'They are signed out everywhere and cannot sign in until they are switched on again.' },
        { k: 'on', label: 'Switch on', ing: 'Switching on', ed: 'switched on', from: (r) => !r.active, call: each(set(true)), after, undo: (rows) => back(rows, false), say: () => 'They can sign in again.' },
        { k: 'delete', label: 'Delete', ing: 'Deleting', ed: 'deleted', bad: true, call: each((id) => api('deleteStaff', { code: id })), after,
          say: () => 'They can no longer sign in. Their registers and marks stay under their name.' }];
    } });
  REC.sta = { keys: ['staff'], draw(r) {
    const s = staffAll().find((x) => x.code === r.id); if (!s) return cache.staff ? null : { title: r.id, body: waitRows() };
    const def = firstPin(), k = staffKind(s), tab = r.tab === 'hist' ? 'hist' : 'o', ends = ['EAO', 'TRAINER', 'GUEST'].some((x) => s.roles.includes(x));
    return { title: s.name, sub: `${esc(s.code)}${k === 'ok' ? '' : ` - ${{ off: 'switched off', ended: 'account ended', nopin: def ? 'signs in with the first-time PIN' : '<span class="err-text">cannot sign in: no PIN yet</span>' }[k]}`}`,
      acts: `<button type="button" class="btn" data-sta="pin">${s.hasPin ? 'Reset PIN' : def ? 'Issue own PIN' : 'Issue PIN'}</button>${notMe(s) ? `<button type="button" class="btn" data-sta="${s.active ? 'off' : 'on'}">${s.active ? 'Switch off' : 'Switch on'}</button>` : ''}`,
      tabs: [['o', 'Account'], ['hist', 'History']], tab,
      body: tab === 'hist' ? recHistory(r, 'staff', [s.code]) : `<fieldset class="m-roles"><legend>Roles</legend>${Object.keys(ROLE_LABEL).map((x) => `<label class="rolechip"><input type="checkbox" value="${x}"${s.roles.includes(x) ? ' checked' : ''}>${ROLE_LABEL[x]}</label>`).join('')}</fieldset>${ends ? `<label class="m-ends">Account ends<input type="date" id="staEnds" value="${esc(s.endsOn || '')}"></label>` : ''}`,
      far: notMe(s) && tab === 'o' ? '<button type="button" class="btn danger-text" data-sta="delete">Delete this account</button>' : '' };
  } };
  function changeStaff(s, patch, back, said, can = false) {
    const set = (p) => () => { if (!('roles' in p) && !('active' in p) && !('endsOn' in p)) return; const x = staffAll().find((y) => y.code === s.code); if (x) Object.assign(x, p); keep(); };
    return change({ on: `sta:${s.code}`, action: 'updateStaff', body: { code: s.code, ...patch }, key: `${s.code}:${Object.keys(patch)[0]}`, name: s.name, said, can, undo: back && { code: s.code, ...back }, local: set(patch), unlocal: back && set(back),
      after: async (res) => { for (const r of recs) delete r.hist; if (res.pin) showPin(res.staff.name, res.staff.code, res.pin); redraw(); await load('staff', true); } });
  }
  async function staAct(k) {
    const s = staffAll().find((x) => x.code === rec()?.id); if (!s) return;
    if (k === 'off' || k === 'on') return changeStaff(s, { active: k === 'on' }, { active: k !== 'on' }, k === 'on' ? 'Switched on' : 'Switched off. They are signed out everywhere.', true);
    if (k === 'delete') {
      if (!confirm(`Delete ${s.name} (${s.code})? They can no longer sign in. Their registers and marks stay under their name.`)) return;
      if (await change({ on: `sta:${s.code}`, action: 'deleteStaff', body: { code: s.code }, said: 'Staff member deleted', after: () => { cache.staff.list = staffAll().filter((x) => x.code !== s.code); load('staff', true); } })) goBack();
      return;
    }
    // Only the MIS Officer resets PINs. With a first-time PIN set, a reset can send them back to it.
    if (firstPin()) win(`PIN for ${s.name}`, s.hasPin ? 'Their old PIN stops working.' : '', `<ul class="mlist m-menu">${s.hasPin ? `<li class="ml-row"><button type="button" data-sta="pinFirst"><span class="ml-t"><b>Back to the first-time PIN</b><small>They choose a new PIN when they next sign in</small></span>${GO}</button></li>` : ''}
      <li class="ml-row"><button type="button" data-sta="pinNew"><span class="ml-t"><b>Issue a PIN of their own</b><small>Shown once, for you to give them privately</small></span>${GO}</button></li></ul>`);
    else if (confirm(`Issue a one-off PIN for ${s.name}? Their old PIN stops working.`)) changeStaff(s, { resetPin: true }, null, '');
  }
  /** Everything that adds something to People, in one place. */
  function addMenu() {
    const go = (attr, i, title, small) => `<li class="ml-row"><button type="button" ${attr}>${icon(i)}<span class="ml-t"><b>${title}</b><small>${small}</small></span>${GO}</button></li>`;
    win('Add', '', `<ul class="mlist m-menu">${go('data-cl="which" data-i="stud"', 'add', 'Students', 'To a class: one, a list or a file')}${hasRole('MIS') ? go('data-act="addStaff"', 'me', 'Staff member', 'Creates the account and a PIN') + go('data-act="firstPin"', 'edit', 'First-time PIN', firstPin() ? 'Set' : 'Not set') : ''}${go('data-pladd=""', 'poe', 'POE helper', 'For a student with no phone')}</ul>`);
  }
  const addStaffWin = () => win('Add a staff member', '', `<form id="addStaff" class="grid2">
          <label>Staff code<input id="nsCode" required autocapitalize="characters" placeholder="ICT070"></label><label>Name<input id="nsName" required placeholder="ICT OTIENO .J"></label>
          <label>Role<select id="nsRole"><option value="TRAINER">Trainer</option><option value="IAO">Internal Assessment Officer</option><option value="EAO">External Assessment Officer (a visitor)</option><option value="GUEST">Guest - enters practical marks only</option></select></label>
          <label id="nsEndsBox">Account ends - needed for an External officer or a Guest, optional for a Trainer<input type="date" id="nsEnds"></label>
          <button class="btn primary">Add and issue PIN</button></form>`);
  function firstPinWin() {
    const def = firstPin();
    win('First-time PIN', 'Staff with no PIN of their own sign in with this, then choose their own.', `<p>${def ? `Set${def.at ? ' ' + esc(fmtShort(def.at)) : ''}${def.by ? ' by ' + esc(def.by) : ''}.` : 'Not set. Staff without a PIN cannot sign in until you issue them one.'}</p>
      <form id="defaultPinForm"><label>${def ? 'New PIN' : 'PIN'}<input id="defaultPin" inputmode="numeric" maxlength="8" placeholder="4 to 8 digits" autocomplete="off"></label>
        <div class="win-acts"><button class="btn primary">${def ? 'Change' : 'Set the PIN'}</button>${def ? '<button type="button" class="btn" data-act="clearDefaultPin">Remove</button>' : ''}</div></form>`);
  }
  function showPin(name, code, pin) {
    dialog(`<div class="scan-head"><strong>PIN for ${esc(name)}</strong><button type="button" class="btn small ghost" data-close>Done</button></div>
      <p class="pin-big">${esc(pin)}</p><p>Staff code <b>${esc(code)}</b>. Give this PIN to them privately; they choose their own PIN the first time they sign in. It is shown only once.</p>`);
  }
  async function addStaff() {
    const role = $('#nsRole').value, btn = $('#addStaff .primary'); busy(btn, true, 'Adding…');
    try { const res = need(await api('updateStaff', { code: $('#nsCode').value.trim(), name: $('#nsName').value.trim(), roles: [role], resetPin: true, ...(['EAO', 'TRAINER', 'GUEST'].includes(role) ? { endsOn: $('#nsEnds').value } : {}) })); showPin(res.staff.name, res.staff.code, res.pin); load('staff', true); load('recent', true); }
    catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  /* ---------- Classes ---------- */
  const classGroups = () => new Map(Desk.groups().map((x) => [x.g, x.codes]));
  /** The page is written once; what was typed in an upload being checked stays while the lists below it change. */
  function drawClasses() {
    if (!$('#m-classes')) return;
    fill('m-classes', `<div id="classImports"></div><div id="clsDraft"></div><div class="list-tools cls-tools"><input type="search" id="clsSearch" placeholder="Find a class" aria-label="Find a class"><select id="clsStatus" aria-label="Trainers"></select></div><div id="clsAlso"></div><div id="clsList"></div><div id="clsMore"></div>`);
    if ($('#clsSearch').value !== Desk.ls.q) $('#clsSearch').value = Desk.ls.q;
    if (classImports.length && !$('#classImports').childElementCount) drawImports();
    Desk.drawList();
    const arch = hasRole('MIS') ? archivedGroups() : [];
    put($('#clsMore'), arch.length ? `<ul class="mlist m-panel">${line(go('arch', 'all'), 'Archived classes', '', String(arch.length))}</ul>` : '');
  }
  REC.arch = { keys: [], draw: () => {
    const l = archivedGroups();
    return { title: 'Archived classes', body: l.length ? table('', l, [{ h: 'Class', t: (g) => g.label }, { h: 'Students', n: 1, v: (g) => g.students }, { h: 'Archived', c: 'nw', v: (g) => esc(fmtShort(g.at)) }, { h: 'By', p: 0, v: (g) => esc(g.by || '') }], { open: (g) => `data-arch="${esc(g.label)}"` })
      : '<p class="muted">No archived classes.</p>' };
  } };
  function archWin(g) {
    if (g) win(g.label, '', `${facts([['Students', g.students], ['Archived', esc(fmtShort(g.at))], g.by && ['By', esc(g.by)]])}<div class="win-acts"><button type="button" class="btn primary" data-restore="${esc(g.label)}">Bring back</button><button type="button" class="btn danger-text" data-delete="${esc(g.label)}">Delete class</button></div>`);
  }
  const drawImports = () => { const el = $('#classImports'); if (el) el.innerHTML = classImports.map(importCard).join(''); };
  const grp = { q: '', conn: '' };
  const grpNow = () => (rec()?.k === 'cls' ? rec().grp?.data : null) || null;
  const grpHit = (s) => { if (Picks.only('stu')) return Picks.has('stu', s.admNo); return (!grp.conn || (grp.conn === 'yes') === !!s.connected) && words(grp.q)(s.name, s.admNo); };
  function grpHtml(list) {
    const shown = list.filter(grpHit), streams = new Set(list.map((s) => s.classCode)).size > 1, mis = hasRole('MIS'), gone = (s) => (s.status !== 'active' ? goneSaid(s.status) : ''), mail = (s) => (s.connected ? 'Connected' : '<span class="warn-text">Not connected</span>');
    return `${shown.length ? table('', shown, [{ h: 'Name', t: (s) => s.name }, { h: 'Admission no.', p: 0, v: (s) => esc(dash(s.admNo, gone(s))) }, ...(streams ? [{ h: 'Stream', p: 0, v: (s) => esc(s.classCode) }] : []), { h: 'College email', v: mail }],
      { open: (s) => go('stu', s.admNo), sub: (s) => dash(streams && s.classCode, s.admNo, s.rep && 'class rep', gone(s)), tick: mis ? (s) => Picks.box('stu', s.admNo, s.name) : null }) : `<p class="muted">${list.length ? 'No student matches.' : 'No students yet.'}</p>`}`;
  }
  /** For the search box on a class's page: how many students are shown. */
  function grpCount() { return (grpNow() || []).filter(grpHit).length;
  }
  const drawGrp = () => { const l = grpNow(); if (l && $('#grpList')) put($('#grpList'), grpHtml(l)); Picks.sync(); };
  /** The students of a class, all its streams together (a class with no MIS name is asked for by its own code). */
  const pupilsOf = async (id) => need(await api('students', state.classes.some((c) => c.misClass === id) ? { misClass: id } : { classCode: id })).students.sort((a, b) => a.name.localeCompare(b.name));
  REC.cls = { keys: [], draw(r) {
    const codes = classGroups().get(r.id), mis = hasRole('MIS'); if (!codes) return state.classes.length ? null : { title: r.id, body: waitRows() };
    const tab = r.tab === 'hist' ? 'hist' : 'o', x = recRead(r, 'grp', () => pupilsOf(r.id)), list = x?.data, n = list?.filter((s) => s.status === 'active').length;
    const conn = list ? list.filter((s) => s.connected).length : 0;
    const body = tab === 'hist' ? recHistory(r, 'class', [r.id, ...codes])
      : `<div class="cl-cols"><section>${Desk.unitsHead(r.id)}${Desk.unitsHtml(codes)}</section><section>${Desk.studHead(r.id, n)}${recPart(x, (l) => `${l.length ? '<div class="grp-tools"><input type="search" id="grpSearch" placeholder="Find a student" aria-label="Find a student"><select id="grpConn" aria-label="College email"></select></div>' : ''}<div id="grpList"></div>`)}</section></div>`;
    return { title: r.id, sub: esc(codes.length > 1 ? codes.map((c) => c.split(' ').pop()).join(', ') : codes[0] !== r.id ? codes[0] : ''),
      tabs: [['o', 'Units and students'], ['hist', 'History']], tab, body,
      far: mis && tab === 'o' ? `<div class="win-acts"><label class="btn file-btn">Upload its list from the MIS<input type="file" id="classFiles" accept=".pdf,.xlsx,.xlsm,.csv" multiple></label><button type="button" class="btn" data-archive="${esc(r.id)}">Archive this class</button></div><p class="muted small">Archiving takes it off the day-to-day screens. Nothing is deleted, and it can be brought back.</p>` : '',
      drawn: () => { const q = $('#grpSearch'); if (q && q.value !== grp.q) q.value = grp.q; if (list?.length) status('grpConn', [['no', 'Email not connected', 'a', list.length - conn], ['yes', 'Connected', 'g', conn]], grp.conn); drawGrp(); } };
  } };
  const stuRow = (s) => ({ id: s.admNo, name: s.name, sub: `${s.admNo}${s.status !== 'active' ? ` - ${goneSaid(s.status)}` : ''}`, status: s.status, cls: s.classCode });
  Picks.on('stu', { root: '#grpList', noun: 'student', all: () => (hasRole('MIS') ? grpNow() || [] : []).map(stuRow), draw: drawGrp, match: () => (grpNow() || []).filter(grpHit).map(stuRow), ready: () => !!grpNow(),
    acts: () => {
      const set = (status_) => (id) => api('updateStudent', { admNo: id, status: status_ }), streams = classGroups().get(rec()?.id) || [];
      const after = async () => { pullRoster({ silent: true }); const r = rec(), l = r?.k === 'cls' && await pupilsOf(r.id).catch(() => null); if (l) { r.grp = { data: l }; delete r.hist; if (rec() === r) drawRec(); } };
      const back = (rows, f) => async () => { for (const r of rows) need(await f(r)); };
      return [
        ...(streams.length > 1 ? [{ k: 'move', label: 'Move', ing: 'Moving', ed: 'moved', from: (r) => r.status === 'active', asks: 'To which stream?', choice: () => streams.map((c) => [c, c]), call: async ([id], { choice }) => { need(await api('updateStudent', { admNo: id, classCode: choice })); return { done: [id], failed: [] }; }, after,
          undo: (rows) => back(rows, (r) => api('updateStudent', { admNo: r.id, classCode: r.cls })), say: () => 'Their attendance and marks go with them.' }] : []),
        { k: 'withdraw', label: 'Withdraw', ing: 'Withdrawing', ed: 'withdrawn', from: (r) => r.status === 'active', call: each(set('withdrawn')), after, undo: (rows) => back(rows, (r) => set('active')(r.id)),
          say: () => 'They leave the class list and the registers. Their attendance and marks are kept, and Restore brings them back.' },
        { k: 'restore', label: 'Restore', ing: 'Restoring', ed: 'restored', from: (r) => r.status !== 'active', call: each(set('active')), after,
          undo: (rows) => (rows.every((r) => r.status === 'withdrawn') ? back(rows, (r) => set('withdrawn')(r.id)) : null), say: () => 'They go back on the class list and the registers.' },
        { k: 'delete', label: 'Delete', ing: 'Deleting', ed: 'deleted', bad: true, call: each((id) => api('deleteStudent', { admNo: id })), after,
          say: () => 'They go from the class lists for good. This is for people added by mistake: Withdraw keeps their record.' }];
    } });
  /** Archived classes, by MIS class name (all of its streams together). */
  function archivedGroups() {
    const groups = new Map();
    for (const c of state.meta.archived || []) {
      const g = c.misClass || c.code;
      if (!groups.has(g)) groups.set(g, { label: g, codes: [], students: 0, at: c.archivedAt, by: c.archivedBy });
      const x = groups.get(g); x.codes.push(c.code); x.students += c.students || 0;
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  async function archive(codes, on, label) {
    try {
      need(await api('archiveClasses', { codes, archive: on }));
      stale('grp'); toast(on ? `${label} archived` : `${label} is back`, 'ok');
      closeDialog();
      await pullRoster({ silent: true });
      if (on && rec()?.k === 'cls') goBack(); else redraw();
      load('recent', true);
    } catch (e) { toast(e.message, 'err'); }
  }
  function askDelete(g) {
    dialog(`<div class="scan-head"><strong>Delete ${esc(g.label)} for good</strong><button type="button" class="btn small ghost" data-close>Cancel</button></div>
      <p>This removes ${esc(g.label)} from the database: its ${plural(g.students, 'student')}, loading in every term, registers, QR check-ins, marks, sign-offs and evidence records.</p>
      <p><b>The Google Drive copies stay</b> (attendance sheets, marksheets and the students' evidence files). A file with everything being deleted is saved to this device first.</p>
      <label>Type <b>${esc(g.label)}</b> to confirm<input id="delConfirm" autocomplete="off" data-match="${esc(g.label)}"></label>
      <button type="button" class="btn danger solid" data-delete-go="${esc(g.label)}" data-matched disabled>Save a copy and delete</button>`);
  }
  async function deleteGroup(label) {
    const g = archivedGroups().find((x) => x.label === label); if (!g) return;
    const typed = $('#delConfirm').value.trim();
    if (typed.toLowerCase() !== label.toLowerCase()) { toast('Type the class name exactly to confirm', 'err'); return; }
    const btn = $('[data-delete-go]'); btn.disabled = true; btn.textContent = 'Saving a copy…';
    try {
      const copy = need(await api('classExport', { codes: g.codes }));
      download(`Class-${fileSafe(label)}_${todayISO()}.json`, JSON.stringify(copy), 'application/json');
      btn.textContent = 'Deleting…';
      need(await api('deleteClasses', { codes: g.codes, confirm: typed, label }));
      toast(`${label} deleted. The copy is in this device's downloads.`, 'ok');
      closeDialog();
      await pullRoster({ silent: true });
      redraw();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Save a copy and delete'; }
  }

  /* ---------- uploads: a class list, the registration codes; each is checked before anything is saved ---------- */
  /** What each part of a check holds: its name, who is in it, and what the window says of each. */
  const IM = { added: ['New', 'Class', (x) => x.classCode], confirmed: ['Added by trainers, now confirmed'], back: ['Back for this term'], moved: ['From another class', 'Move', (x) => `${x.from} to ${x.to}`],
    renamed: ['Spelt another way', 'In the file', (x) => x.name], missing: ['Not in this file', 'Class', (x) => x.classCode] };
  function importWin(i, k) {
    const imp = classImports[i], list = imp.diff[k], [title, h, v] = IM[k];
    win(title, k === 'missing' ? 'Tick anyone who has left.' : '', `<div data-imp="${i}">${table('', list, [{ h: 'Student', t: (x) => x.old || x.name, x: (x) => esc(x.admNo || '') }, ...(h ? [{ h, v: (x) => esc(v(x)) }] : [])],
      { row: () => 'data-pktap', tick: (x) => (k === 'missing' ? `<label class="pk-hit"><input type="checkbox" class="pk-box wd" value="${esc(x.admNo)}" aria-label="${esc(x.name)} has left"${imp.withdraw.includes(x.admNo) ? ' checked' : ''}></label>` : '') })}
      ${k === 'renamed' ? `<label class="check"><input type="checkbox" class="useNew"${imp.useNewNames ? ' checked' : ''}> Use the spelling in this file</label>` : ''}</div><button type="button" class="btn primary wide-btn" data-close>Done</button>`);
  }
  const canStream = () => state.classes.filter((c) => state.units.some((u) => u.classCode === c.code) || c.misClass).map((c) => c.code).sort();
  function streamsWin(i) {
    const imp = classImports[i];
    win('Other classes', 'Tick the ones this list belongs to.', `<div data-imp="${i}">${table('', canStream().filter((c) => !imp.streams.includes(c)), [{ h: 'Class', t: (c) => c }], { row: () => 'data-pktap', tick: (c) => `<label class="pk-hit"><input type="checkbox" class="pk-box st" value="${esc(c)}" aria-label="${esc(c)}"></label>` })}</div>
      <button type="button" class="btn primary wide-btn" data-close>Done</button>`);
  }
  function importCard(imp, i) {
    const loaded = canStream(), d = imp.diff, more = loaded.filter((c) => !imp.streams.includes(c)).length;
    const streamsBox = `<fieldset class="streams"><legend>${imp.streams.length > 1 ? 'Streams the students are shared between' : 'Class in the loading'}</legend>
      ${loaded.length ? `${imp.streams.map((c) => `<label class="check"><input type="checkbox" value="${esc(c)}" checked>${esc(c)}</label>`).join('')}${more ? `<button type="button" class="btn small" data-imstreams>${imp.streams.length ? 'Other classes' : 'Choose the classes'}</button>` : ''}`
        : '<p class="muted small">Upload the loading first so the class can be linked to its streams.</p>'}</fieldset>`;
    let diff = '';
    if (d) {
      const split = Object.entries(d.byStream).map(([s, n]) => `${esc(s.split(' ').pop())} ${n}`).join(', '), rows = Object.keys(IM).filter((k) => d[k]?.length);
      const said = { renamed: imp.useNewNames ? 'The spelling in this file is used' : '', missing: imp.withdraw.length ? `${imp.withdraw.length} marked as left` : '' };
      diff = `<h3 class="h-sub">What will change</h3>${rows.length ? table('', rows, [{ h: 'Students', v: (k) => IM[k][0], x: (k) => said[k] || '' }, { h: 'Number', n: 1, v: (k) => d[k].length }], { open: (k) => `data-im="${k}"` }) : '<p>Nothing.</p>'}
        <p class="muted small">${plural(d.unchanged, 'student')} ${d.unchanged === 1 ? 'stays' : 'stay'} as they are.${Object.keys(d.byStream).length > 1 ? ` After saving: ${split}.` : ''}</p>
        ${placementHtml(imp)}`;
    }
    return `<div class="card import" data-i="${i}">
      <div class="import-head"><b>${esc(imp.misClass || 'Class list')}</b><button type="button" class="btn small ghost" data-remove>Remove</button></div>
      ${facts([['File', esc(imp.fileName)], ['Students in the file', imp.students.length], imp.duration && ['Duration', esc(imp.duration)]])}
      <label>Class code (MIS)<input class="misCode" value="${esc(imp.misClass)}"></label>
      ${streamsBox}${diff}
      <div class="row-actions">${d ? `<button type="button" class="btn primary" data-apply>Save class list</button>` : ''}<button type="button" class="btn${d ? '' : ' primary'}" data-preview>${d ? 'Check again' : 'Check changes'}</button></div>
    </div>`;
  }
  /** Short names for the streams: what differs between them ("A", "B", "C"). */
  function streamLabels(streams) {
    if (streams.length < 2) return Object.fromEntries(streams.map((s) => [s, s.split(' ').pop()]));
    let pre = streams[0];
    for (const x of streams) while (!x.startsWith(pre)) pre = pre.slice(0, -1);
    return Object.fromEntries(streams.map((x) => [x, x.slice(pre.length).replace(/^[-\s]+/, '') || x.split(' ').pop()]));
  }
  /** Every student in the file with the stream they will be in; tap a stream to move someone. */
  function placementHtml(imp) {
    const d = imp.diff;
    if (!d || !d.plan || imp.streams.length < 2) return '';
    const lab = streamLabels(imp.streams);
    const count = (st) => d.plan.filter((p) => p.to === st).length;
    return `<div class="placement">
      <div class="pl-head"><b>Streams</b>${imp.streams.map((st) => `<span class="pill" data-count="${esc(st)}">${esc(lab[st])}: ${count(st)}</span>`).join('')}
        <button type="button" class="btn small ghost" data-resplit>Split the list evenly again</button></div>
      <p class="muted small">Students already in a stream stay there; new students are shared out. Tap a letter to move a student, then save.</p>
      <input type="search" class="plSearch" placeholder="Search name or admission number" aria-label="Search students">
      <div class="pl-list">${table('', d.plan.map((p, k) => ({ ...p, k })), [{ h: 'Student', t: (p) => p.name, x: (p) => `${esc(p.admNo)}${p.isNew ? ' - new' : p.from && !imp.streams.includes(p.from) ? ` - now in ${esc(p.from)}` : ''}` },
        { h: 'Stream', v: (p) => `<span class="seg">${imp.streams.map((st) => `<button type="button" data-to="${esc(st)}" aria-pressed="${p.to === st}" title="${esc(st)}">${esc(lab[st])}</button>`).join('')}</span>` }], { row: (p) => `data-k="${p.k}" data-q="${esc((p.name + ' ' + p.admNo).toLowerCase())}"` })}</div></div>`;
  }
  function refreshCounts(card, imp) {
    for (const st of imp.streams) {
      const el = card.querySelector(`[data-count="${CSS.escape(st)}"]`);
      if (el) el.textContent = `${streamLabels(imp.streams)[st]}: ${imp.diff.plan.filter((p) => p.to === st).length}`;
    }
  }
  function readImportCard(card) {
    const imp = classImports[Number(card.dataset.i)];
    imp.misClass = card.querySelector('.misCode').value.trim();
    imp.streams = [...card.querySelectorAll('.streams input:checked')].map((x) => x.value);
    return imp;
  }
  /** `group`: opened from that class's page, so a file that does not say its class is taken as this one's. */
  async function addClassFiles(files, group = '') {
    for (const f of files) {
      try {
        const r = await Imports.classList(f);
        if (!r.misClass && group) r.misClass = group;
        const codes = state.classes.map((c) => c.code);
        const linked = state.classes.filter((c) => c.misClass && c.misClass === r.misClass).map((c) => c.code);
        classImports.push({ ...r, streams: linked.length ? linked : Imports.suggestStreams(r.misClass, codes), withdraw: [], useNewNames: false, diff: null });
      } catch (e) { toast(`${f.name}: ${e.message}`, 'err'); }
    }
    drawImports();
  }
  async function runImport(card, apply) {
    const imp = readImportCard(card);
    if (!imp.misClass) { toast('Enter the class code', 'err'); return; }
    const loadedClasses = state.classes.some((c) => state.units.some((u) => u.classCode === c.code));
    if (!imp.streams.length && loadedClasses) { toast('Tick the class or stream from the loading that this list belongs to; trainers mark by those names', 'err'); return; }
    if (!imp.streams.length && !confirm(`No streams ticked. Add all ${imp.students.length} students to a class called ${imp.misClass}?`)) return;
    const btn = card.querySelector(apply ? '[data-apply]' : '[data-preview]');
    busy(btn, true, apply ? 'Saving…' : 'Checking…');
    try {
      const assign = imp.diff && imp.diff.plan ? Object.fromEntries(imp.diff.plan.map((p) => [p.admNo, p.to])) : undefined;
      const res = need(await api('importClassList', { misClass: imp.misClass, streams: imp.streams, students: imp.students, dryRun: !apply, withdraw: imp.withdraw, useNewNames: imp.useNewNames, assign }));
      if (apply) {
        const split = imp.streams.length > 1 ? ' - ' + Object.entries(res.byStream).map(([st, n]) => `${streamLabels(imp.streams)[st]} ${n}`).join(', ') : '';
        toast(`${imp.misClass}: ${res.added.length} added${res.back?.length ? `, ${res.back.length} back for this term` : ''}${res.moved.length ? `, ${res.moved.length} moved` : ''}${imp.withdraw.length ? `, ${imp.withdraw.length} withdrawn` : ''}${split}`, 'ok');
        classImports.splice(Number(card.dataset.i), 1);
        await pullRoster({ silent: true });
        drawImports(); stale('grp'); if (hereId() === 'm-classes') drawClasses();
        load('requests', true); load('recent', true);
      } else {
        imp.diff = res;
        card.outerHTML = importCard(imp, Number(card.dataset.i));
      }
    } catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  /* ---------- MIS: CDACC registration codes ---------- */
  const REG = /^[A-Z0-9]{4,12}(\/[A-Z0-9]{1,8}){4}$/i;   // 0320134P/CSC/6/2025/130
  async function readRegCodes(files) {
    win('Registration codes', '', waitRows(3));
    try {
      const pairs = new Map();
      for (const f of files) {
        let rows = [];
        if (/\.csv$/i.test(f.name)) rows = (await f.text()).split(/\r?\n/).map((l) => l.split(/[,;\t]/).map((x) => x.replace(/^"|"$/g, '').trim()));
        else { const wb = await Xlsx.open(await f.arrayBuffer()); for (const n of wb.names) rows.push(...(await wb.rows(n)).filter(Boolean)); }
        for (const r of rows) {
          const cells = (r || []).map((x) => String(x ?? '').trim());
          const adm = cells.find((x) => Imports.isAdm(x) && !REG.test(x)), reg = cells.find((x) => REG.test(x));
          if (adm && reg) pairs.set(adm.toUpperCase(), reg.toUpperCase());
        }
      }
      if (!pairs.size) throw new Error('No rows with both an admission number and a registration code (like 0320134P/CSC/6/2025/130) were found');
      const by = new Map(state.trainees.map((t) => [lower(t.admNo), t])), rows = [...pairs].map(([admNo, regCode]) => ({ admNo, regCode, t: by.get(lower(admNo)) }));
      const fresh = rows.filter((r) => r.t && !r.t.regCode), other = rows.filter((r) => r.t?.regCode && lower(r.t.regCode) !== lower(r.regCode)), same = rows.filter((r) => r.t && lower(r.t.regCode) === lower(r.regCode)), none = rows.filter((r) => !r.t);
      regWaiting = [...fresh, ...other, ...none].map(({ admNo, regCode }) => ({ admNo, regCode }));
      regFound = { n: rows.length, fresh, other, none, same };
      regWin();
    } catch (e) { win('Registration codes', '', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  let regWaiting = [], regFound = null;
  const REGS = { fresh: 'New', other: 'Different from the code kept now', none: 'Not on any class list', same: 'The same as now' };
  /** What the file holds; and the students of one part of it. */
  function regWin(k = '') {
    const f = regFound;
    if (k) return win(REGS[k], '', `${table('', f[k], [{ h: 'Student', t: (r) => r.t?.name || r.admNo, x: (r) => (r.t ? esc(r.admNo) : '') }, { h: 'Code', v: (r) => esc(r.regCode), x: (r) => (k === 'other' ? `Now ${esc(r.t.regCode)}` : '') }])}<button type="button" class="btn wide-btn" data-regs="">Back</button>`);
    win('Check the registration codes', `${plural(f.n, 'code')} read`, `${table('', Object.keys(REGS).filter((x) => f[x].length), [{ h: 'Codes', v: (x) => REGS[x] }, { h: 'Number', n: 1, v: (x) => f[x].length }], { open: (x) => `data-regs="${x}"` })}
      <div class="win-acts"><button type="button" class="btn primary" data-act="regSave"${regWaiting.length ? '' : ' disabled'}>${regWaiting.length ? 'Save the codes' : 'Nothing to save'}</button></div>`);
  }
  async function saveRegCodes(btn) {
    busy(btn, true, 'Saving…');
    try {
      const res = need(await api('importRegCodes', { rows: regWaiting }));
      closeDialog(); toast(`${plural(res.updated, 'registration code')} saved${res.unknown.length ? `. ${plural(res.unknown.length, 'admission number')} not on any class list` : ''}`, 'ok');
      pullRoster({ silent: true }); load('recent', true);
    } catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  /* ---------- POE submission helpers: a classmate submits POE for a device-less student (POE only) ---------- */
  // A device-less student keeps their own identity everywhere; here we only say which classmate sends their POE, and to
  // which college email it is also delivered. Everything else (check-in, marks) still needs the student's own phone.
  const pl = { cls: '', ben: '', classes: [], students: [], classmates: [] };
  async function plClasses() {
    if (pl.classes.length) return;
    try { pl.classes = need(await api('poeClass', {})).classes || []; if ($('#plForm') && !pl.cls) drawPoeForm(); } catch (e) { toast(e.message, 'err'); }
  }
  const plOpts = (list, sel, blank) => `<option value="">${esc(blank)}</option>${list.map((s) => `<option value="${esc(s.admNo)}"${s.admNo === sel ? ' selected' : ''}>${esc(s.name)} (${esc(s.admNo)})</option>`).join('')}`;
  // The host list spans every stream of the class; show the stream when it differs from the chosen one.
  const plHostOpts = (list, blank) => `<option value="">${esc(blank)}</option>${list.map((s) => `<option value="${esc(s.admNo)}">${esc(s.name)} (${esc(s.admNo)})${s.stream && s.stream !== pl.cls ? ' - ' + esc(s.stream) : ''}</option>`).join('')}`;
  const plSub = 'A classmate scans and sends POE for a student who has no phone.';
  function drawPoeForm() {
    win('POE helper', plSub, `<form id="plForm" class="pl-form">
        <label>Class<select id="plClass"><option value="">Choose a class…</option>${pl.classes.map((c) => `<option value="${esc(c)}"${c === pl.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label>Student who needs help<select id="plBen" ${pl.cls ? '' : 'disabled'}>${plOpts(pl.students, pl.ben, pl.cls ? 'Choose the student…' : 'Choose a class first')}</select></label>
        <label>Classmate who will send for them<select id="plHost" ${pl.cls ? '' : 'disabled'}>${plHostOpts(pl.classmates, pl.cls ? 'Choose the classmate (any stream)…' : 'Choose a class first')}</select></label>
        <label>Student's college Google email <span class="muted">(optional)</span><input type="email" id="plEmail" placeholder="name@rvnp.ac.ke" autocomplete="off"></label>
        <p class="muted small">With an email, the POE is shared with the student and copied into their own Drive.</p>
        <button type="submit" class="btn primary" ${pl.cls ? '' : 'disabled'}>Save the helper</button>
      </form>`);
  }
  async function plClassChange(cls, ben = '') {
    pl.cls = cls; pl.ben = ben; pl.students = []; pl.classmates = [];
    if (cls) { try { const r = need(await api('poeClass', { classCode: cls })); pl.students = r.students || []; pl.classmates = r.classmates || r.students || []; } catch (e) { toast(e.message, 'err'); } }
    drawPoeForm();
  }
  async function plSave(form) {
    const beneficiaryAdm = $('#plBen')?.value || '', hostAdm = $('#plHost')?.value || '', email = ($('#plEmail')?.value || '').trim();
    if (!beneficiaryAdm || !hostAdm) { toast('Choose the student and the classmate', 'err'); return; }
    if (beneficiaryAdm === hostAdm) { toast('The student and the classmate must be different people', 'err'); return; }
    const btn = form.querySelector('button[type=submit]'); busy(btn, true, 'Linking…');
    try {
      need(await api('poeLinkSave', { beneficiaryAdm, hostAdm, email }));
      closeDialog(); toast('Saved. The classmate can now send this student\'s POE.', 'ok');
      for (const r of recs) delete r.hist;
      await load('links', true);
    } catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }
  async function plRemove(btn) {
    if (!confirm(`Stop ${btn.dataset.who || 'this student'} being submitted for by a classmate? Past POE stays as theirs.`)) return;
    busy(btn, true, 'Removing…');
    try { need(await api('poeLinkRemove', { beneficiaryAdm: btn.dataset.plremove })); for (const r of recs) delete r.hist; await load('links', true); toast('Helper removed', 'ok'); }
    catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }
  /* ---------- Setup: saved registers of a class, to delete those marked by mistake (several at once) ---------- */
  const rg = { cls: '', unit: '', list: null, q: '' };
  function regsHtml() {
    const classes = [...new Set([...state.classes.map((c) => c.code), ...state.units.map((u) => u.classCode)])].sort();
    const units = state.units.filter((u) => u.classCode === rg.cls).sort((a, b) => a.code.localeCompare(b.code));
    return `<p class="muted small help">Tick registers marked by mistake and delete them.</p>
      <p class="muted small help">Use it for a wrong slot, a register marked twice or the wrong class. They go from the reports, the term register, Google Drive and the trainer's devices. A term register the HOD approved has to be returned first.</p>
      <div class="list-tools"><select id="rgClass" aria-label="Class"><option value="">Choose a class</option>${classes.map((c) => `<option${c === rg.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <select id="rgUnit" aria-label="Unit"><option value="">All units</option>${units.map((u) => `<option value="${esc(u.code)}"${u.code === rg.unit ? ' selected' : ''}>${esc(u.code)} - ${esc(u.name)}</option>`).join('')}</select></div>
      <div id="rgList">${rg.list ? regsList() : rg.cls ? '' : '<p class="muted">Choose a class to see its registers.</p>'}</div>`;
  }
  const RG_DAY = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const regLesson = (r) => (r.kind === 'lesson' || /Attendance$/.test(r.period) ? r.period : `${r.kind === 'cat' ? 'CAT' : 'Extra'} - ${r.period}`);
  const regName = (r) => `${r.unitCode} - ${RG_DAY(r.date)} - ${regLesson(r)}`;
  const regUnit = (r) => unitName(rg.cls, r.unitCode);
  const regFind = () => { const hit = words(rg.q); return (rg.list || []).filter((r) => hit(regUnit(r), r.unitCode, r.trainerName, RG_DAY(r.date), regLesson(r))); };
  const regsList = () => (rg.list.length ? `<div class="list-tools rg-tools"><input type="search" id="rgSearch" placeholder="Find a unit, trainer or date" aria-label="Find a unit, trainer or date" value="${esc(rg.q)}"></div><div id="rgRows">${regsRows()}</div>` : '<p class="muted">No registers for this class this term.</p>');
  function regsRows() {
    const list = Picks.only('reg') ? rg.list.filter((r) => Picks.has('reg', r.id)) : regFind();
    if (!list.length) { Tables.count('regsDel', 0); return '<p class="muted">No register matches.</p>'; }
    const sorted = Tables.sort('regsDel', list, { date: (r) => `${r.date} ${r.period}`, unit: regUnit, who: (r) => r.trainerName, n: (r) => (r.total ? r.present / r.total : 0) }, '-date');
    const said = (r) => (r.signoff === 'approved' ? 'Approved' : r.signoff === 'submitted' ? 'With the HOD' : '');
    return table('regsDel', Tables.slice('regsDel', sorted), [{ k: 'date', h: 'Date', c: 'nw', t: (r) => RG_DAY(r.date) }, { h: 'Lesson', p: 0, v: (r) => esc(regLesson(r)) }, { k: 'unit', h: 'Unit', v: (r) => esc(regUnit(r)), s: (r) => esc(dash(r.trainerName, regLesson(r))) }, { k: 'who', h: 'Trainer', p: 0, v: (r) => esc(r.trainerName) },
      { k: 'n', h: 'Present', n: 1, v: (r) => `${r.present} of ${r.total}`, x: said }], { row: () => 'data-pktap', tick: (r) => (r.signoff === 'approved' ? '' : Picks.box('reg', r.id, regName(r))) }) + Tables.bar('regsDel', sorted);
  }
  const drawRegs = () => { const el = $('#rgRows'); if (el) { el.innerHTML = regsRows(); Picks.sync(); } };
  const newRegs = () => { const el = $('#rgList'); if (el) { el.innerHTML = regsList(); Picks.sync(); } };
  async function loadRegs() {
    rg.list = null;
    const el = $('#rgList'); if (!rg.cls || !el) { if (el) el.innerHTML = '<p class="muted">Choose a class to see its registers.</p>'; return; }
    el.innerHTML = '<p class="muted">Loading…</p>';
    try { rg.list = need(await api('sessionList', { classCode: rg.cls, unitCode: rg.unit })).sessions; rg.q = ''; Tables.reset('regsDel'); newRegs(); }
    catch (e) { el.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }
  const regRows = (list = rg.list || []) => list.filter((r) => r.signoff !== 'approved').map((r) => ({ id: r.id, name: regName(r), sub: `${rg.cls} - ${r.trainerName}` }));
  Picks.on('reg', { root: '#rgList', noun: 'register', all: () => regRows(), match: () => regRows(Picks.only('reg') ? rg.list.filter((r) => Picks.has('reg', r.id)) : regFind()), draw: drawRegs, ready: () => !!rg.list,
    acts: () => [{ k: 'delete', label: 'Delete', ing: 'Deleting', ed: 'deleted', bad: true, size: 25, after: () => loadRegs(),
      call: async (ids) => { const r = need(await api('deleteSessions', { ids })); return { done: r.deleted, failed: failedOf(r) }; },
      say: (rows) => `${them(rows, 'Its', 'Their')} marks go from the reports, the term register, Google Drive and the trainer's devices. This cannot be undone.` }] });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'rgClass') { rg.cls = t.value; rg.unit = ''; Picks.clear('reg'); const s = $('#m-registers'); if (s) replaceBody(s, regsHtml()); loadRegs(); }
    else if (t.id === 'rgUnit') { rg.unit = t.value; Picks.clear('reg'); loadRegs(); }
  });
  // Opened before the class lists arrived: the class box fills in when it is tapped.
  document.addEventListener('focusin', (e) => {
    if (e.target.id === 'rgClass' && e.target.options.length <= 1 && state.classes.length) { const s = $('#m-registers'); if (s) replaceBody(s, regsHtml()); }
  });
  Tables.on('regsDel', drawRegs);

  /* ---------- MIS: term ---------- */
  function termHtml() {
    const t = state.meta.term, weeks = state.meta.weeks || [];
    if (!t) return '<div class="m-none"><p class="muted">No term is set up. Trainers can mark, but registers are not tied to weeks.</p><button type="button" class="btn primary" data-term="new">Set up the term</button></div>';
    const rows = [], today = todayISO();
    for (let d = weeks[0], n = 0; d && n < weeks.length && rows.length < 60; d = addDays(d, 7)) rows.push({ d, n: weeks[n] === d ? ++n : 0 });
    const now = (r) => r.d <= today && today <= addDays(r.d, 6);
    return `<div class="win-acts tm-top"><b>${esc(t.name)}</b><button type="button" class="btn" data-term="edit">Change term</button></div>
      ${facts([['Printed on registers', esc(t.duration || t.name)], ['Assessment series', t.series ? esc(t.series) : '<span class="muted">Not set</span>'], ['Hours for each lesson', t.lessonHours ?? '<span class="muted">Not set</span>']])}
      <h3 class="h-sub">Weeks</h3>${table('', rows, [{ h: 'Week', v: (r) => r.n || 'Break' }, { h: 'Monday', c: 'nw', v: (r) => esc(fmtShort(r.d)) }, { h: 'Friday', c: 'nw', v: (r) => esc(fmtShort(addDays(r.d, 4))) }, { h: '', v: (r) => (now(r) ? Tables.dot('g', 'This week') : r.n ? '' : '<span class="muted">No lessons</span>') }], { cls: (r) => (now(r) ? 'mt-now' : ''), label: 'Weeks of the term' })}
      <div class="m-far"><button type="button" class="btn" data-term="new">Start a new term</button></div>`;
  }
  const tw = { name: '', start: '', dur: '', series: '', hours: '', breaks: [] };   // what is typed in the window
  const termFields = (t, more) => `<label>Term name<input id="tName" required autocomplete="off" placeholder="Term 3 2026" value="${esc(t.name)}"></label>
      <div class="grid2"><label>First teaching day<input id="tStart" type="date" required value="${esc(t.start)}"></label><label>Printed on registers<input id="tDur" autocomplete="off" placeholder="Sep - Dec 2026" value="${esc(t.dur)}"></label>
      <label>Assessment series<input id="tSeries" autocomplete="off" placeholder="Nov/Dec 2026" value="${esc(t.series)}"></label>${more ? `<label>Hours for each lesson<input id="tHours" type="number" min="0.5" max="8" step="0.25" value="${esc(t.hours)}"></label>` : ''}</div>
      ${more ? `<label>Break weeks<span id="tBreaks" class="breaks">${[...t.breaks, ''].map((b) => `<input type="date" aria-label="Any day in a break week" value="${esc(b)}">`).join('')}</span></label>` : ''}<p class="err-text small" role="alert" id="tErr"></p>`;
  function termAct(k) {
    const t = state.meta.term;
    if (k === 'edit') { win('Change term', '', `<form id="termForm">${termFields({ name: t.name, start: t.startDate, dur: t.duration || '', series: t.series || '', hours: t.lessonHours ?? '', breaks: t.breaks || [] }, true)}<button class="btn primary wide-btn">Save</button></form>`); return; }
    if (k === 'new') Object.assign(tw, { name: '', start: '', dur: '', series: '', hours: t?.lessonHours ?? '', breaks: [] });
    if (k === 'new' || k === 'back') { win(t ? 'Start a new term' : 'Set up the term', '', `<form id="termNew">${termFields(tw, !t)}<button class="btn primary wide-btn">${t ? 'Next' : 'Save'}</button></form>`); return; }
    const n = state.trainees.filter((x) => x.active !== false).length;   // 'sure': what will happen, and the name typed to go on
    win(`Start ${tw.name}`, '', `${table('', [[`${esc(t.name)} ends`, 'Now'], ['Students inactive until their new class list is uploaded', n], ['Marks, registers and evidence', 'Kept']], [{ h: 'What happens', v: (x) => x[0] }, { h: '', n: 1, v: (x) => x[1] }])}
      <form id="termSure"><label>Type ${esc(tw.name)} to confirm<input id="tSure" autocomplete="off" data-match="${esc(tw.name)}"></label>
      <div class="win-acts"><button class="btn primary" data-matched disabled>Start the term</button><button type="button" class="btn" data-term="back">Back</button></div></form>`);
  }
  const typedTerm = () => ({ name: $('#tName').value.trim(), start: $('#tStart').value, dur: $('#tDur').value.trim(), series: $('#tSeries').value.trim(), ...($('#tHours') ? { hours: $('#tHours').value, breaks: $$('#tBreaks input').map((i) => i.value).filter(Boolean) } : {}) });
  /** A new term's own code: "Term 3 2026" is 2026-T3; any other name goes by its first day. */
  const termCode = (x) => { const m = /(\d)\D+(\d{4})/.exec(x.name); return m ? `${m[2]}-T${m[1]}` : `T${x.start}`; };
  /** The new term's window: a name that is there already would change that old term, so it is refused. */
  function termNext(e) {
    Object.assign(tw, typedTerm());
    const id = termCode(tw), all = [state.meta.term, ...(state.meta.terms || [])].filter(Boolean);
    if (all.some((x) => lower(x.name) === lower(tw.name) || x.id === id)) { $('#tErr').textContent = `${tw.name} is there already. Type the name of the new term.`; $('#tName').focus(); return; }
    if (state.meta.term) termAct('sure'); else saveTerm(e, id, tw);
  }
  async function saveTerm(e, termId, x) {
    const btn = e.target.querySelector('button.primary');
    busy(btn, true, 'Saving…');
    try {
      const res = need(await api('saveTerm', { name: x.name, termId, duration: x.dur, startDate: x.start, breaks: x.breaks, lessonHours: Number(x.hours) || null, series: x.series }));
      const last = res.weeks.length;
      closeDialog();
      if (res.ended) toast(`${res.ended} ended: ${plural(res.inactive, 'student')} inactive until the new class lists are uploaded`, 'ok');
      toast(`${res.term.name} saved: week 1 starts ${fmtShort(res.weeks[0])}, week ${last} starts ${fmtShort(res.weeks[last - 1])}`, 'ok');
      await pullRoster({ silent: true });
      $('#m-term') && replaceBody($('#m-term'), termHtml());
    } catch (err) { toast(err.message, 'err'); busy(btn, false); }
  }
  /* ---------- MIS: loading ---------- */
  function loadingHtml() {
    const units = state.units.filter((u) => u.trainerCode);
    const carry = units.filter((u) => u.continuing).length;
    return `<p class="muted">${units.length ? `${units.length} class units loaded for ${esc(state.meta.term?.name || 'this term')}${carry ? `: ${units.length - carry} new, ${carry} carrying on from an earlier term` : ''}.` : 'No loading uploaded for this term yet.'}</p>
      <p class="muted small help">Upload the department loading workbook; the app reads its <b>Subject Loading</b>, <b>List of Trainers</b> and <b>List of Subject</b> tabs only.</p>
      <label class="btn file-btn"><svg class="i" aria-hidden="true"><use href="#i-upload"/></svg>Choose loading workbook<input type="file" id="loadingFile" accept=".xlsx,.xlsm"></label>
      <div id="loadingPreview"></div>`;
  }
  async function readLoading(file) {
    const out = $('#loadingPreview');
    out.innerHTML = '<p class="muted">Reading the workbook…</p>';
    try {
      const L = loadingPreview = await Imports.loading(file);
      // A class's department is the first word of its code (ICT, BCE, HT…). The workbook's own department is the
      // one most rows belong to; classes of other departments (shared units an ICT trainer teaches) load only if ticked.
      const count = new Map();
      for (const r of L.rows) count.set(deptOf(r.classCode), (count.get(deptOf(r.classCode)) || 0) + 1);
      L.home = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const others = [...count.keys()].filter((d) => d !== L.home).sort();
      const t = state.meta.term;
      const termNote = L.meta.term && t && !new RegExp(`\\b${L.meta.term}\\b`).test(t.name) ? `<p class="warn-text">This workbook says Term ${esc(L.meta.term)} ${esc(L.meta.year)}, but the active term is ${esc(t.name)}.</p>` : '';
      out.innerHTML = `<div class="preview">
        <p><b>${esc(L.fileName)}</b>${L.meta.department ? ` - ${esc(L.meta.department)} department` : ''}${L.meta.term ? ` - Term ${esc(L.meta.term)} ${esc(L.meta.year)}` : ''}</p>
        ${termNote}
        ${others.length ? `<fieldset class="catweeks" id="loadingDepts"><legend>This workbook also has classes from other departments. Tick the ones to load as well (${esc(L.home)} classes always load):</legend>
          ${others.map((d) => { const n = new Set(L.rows.filter((r) => deptOf(r.classCode) === d).map((r) => r.classCode)).size;
            return `<label class="kchip"><input type="checkbox" value="${esc(d)}"><span>${esc(d)} - ${n} class${n === 1 ? '' : 'es'}</span></label>`; }).join('')}</fieldset>` : ''}
        <div id="loadingSummary"></div>
        ${t ? '' : '<p class="warn-text">Set up the term first.</p>'}</div>`;
      drawLoadingSummary();
    } catch (e) { out.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }
  const deptOf = (code) => String(code || '').trim().split(/\s+/)[0].toUpperCase();
  /** The rows that will be uploaded: the workbook's own department plus any other departments ticked. */
  function loadingRows() {
    const L = loadingPreview, ticked = new Set($$('#loadingDepts input:checked').map((i) => i.value));
    return L.rows.filter((r) => deptOf(r.classCode) === L.home || ticked.has(deptOf(r.classCode)));
  }
  function drawLoadingSummary() {
    const L = loadingPreview, rows = loadingRows(), box = $('#loadingSummary');
    if (!L || !box) return;
    const classes = new Set(rows.map((r) => r.classCode)), trainers = new Set(rows.map((r) => r.trainerCode)), left = L.rows.length - rows.length;
    const j = rows.filter((r) => r.classCode.includes(',')), s = new Set(rows.filter((r) => r.classCode.includes('/') && !r.classCode.includes(',')).map((r) => r.classCode));
    box.innerHTML = `<p>${plural(rows.length, 'class unit')}, ${plural(classes.size, 'class', 'classes')}, ${plural(trainers.size, 'trainer')}${left ? ` <span class="muted">(${left} of other departments left out)</span>` : ''}</p>
      ${j.length || s.size ? `<p class="muted small">${j.length ? `${j.length} unit${j.length === 1 ? ' is' : 's are'} taught to classes together (a comma, e.g. <i>${esc(j[0].classCode)}</i>): each class gets the unit and its trainer marks them as one lesson. ` : ''}${s.size ? `${s.size} class${s.size === 1 ? '' : 'es'} with a slash (e.g. <i>${esc([...s][0])}</i>) ${s.size === 1 ? 'is' : 'are'} one class for every unit.` : ''}</p>` : ''}<div id="loadingChange"></div>`;
    compareLoading();
  }
  let comparing = 0;
  /** What this workbook would change, asked of the server. */
  async function compareLoading() {
    const seq = ++comparing; Desk.clear(); if (!state.meta.term) return;
    put($('#loadingChange'), navigator.onLine ? waitRows(4) : '<p class="muted">This needs internet.</p>');
    try { await Desk.compare(loadingRows(), loadingPreview.trainers); if (seq === comparing) drawLoading(); } catch (e) { if (seq === comparing) put($('#loadingChange'), failedBox(e.message, 'compareAgain')); }
  }
  const drawLoading = () => put($('#loadingChange'), Desk.compareHtml());
  async function uploadLoading(btn) {
    if (!loadingPreview) return;
    busy(btn, true, 'Saving…');
    try {
      const res = need(await api('uploadLoading', { rows: loadingRows(), trainers: loadingPreview.trainers, ...Desk.loadingBody() }));
      const archived = res.archivedClasses?.length || 0;
toast(`Loading saved: ${plural(res.saved, 'change')}${res.newStaff ? `. ${plural(res.newStaff, 'new trainer')}: issue their PINs under People, Staff` : ''}${archived ? `. ${plural(archived, 'class', 'classes')} archived` : ''}`, 'ok');
      loadingPreview = null; Desk.clear();
      await pullRoster({ silent: true });
      replaceBody($('#m-loading'), loadingHtml());
      const after = $('#m-loading .m-body');
      if (archived) after.insertAdjacentHTML('beforeend', table('', res.archivedClasses, [{ h: 'Archived: no units left', t: (c) => c }]));
      after._html = '';
      redraw(); load('staff', true); load('classdata', true); load('overview', true); load('recent', true);
    } catch (e) { toast(e.message, 'err'); if (e.res?.conflict) compareLoading(); else busy(btn, false); }
  }
  /* ---------- HOD and MIS: backup of approved evidence into the backup account's Drive ---------- */
  const gb = (n) => (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1) + ' GB';
  const REPEAT = { off: 'Off', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
  function drawBackup() {
    if (notYet('m-backup', ['backup'])) return;
    const b = cache.backup;
    const r = b.report || {}, who = r.email || b.archiveEmail || 'the backup account', pct = r.limit ? Math.round((r.used / r.limit) * 100) : 0;
    const advice = `Ask IT to give <b>${esc(who)}</b> more Google Drive space, or back up to another college account (Technical Documentation, 4.3).`;
    const banner = b.level === 'full' ? `<div class="backup-alert full"><b>The backup account's Drive is ${pct}% full, so backups have stopped.</b> ${advice}</div>`
      : b.level === 'warn' ? `<div class="backup-alert"><b>The backup account's Drive is ${pct}% full.</b> Backups stop at ${Math.round(b.stopAt * 100)}%. ${advice}</div>` : '';
    // Until the Drive bridge reports the account's storage, there is no figure to show (not 0%).
    const gauge = r.limit && Number.isFinite(Number(r.used)) && r.used !== undefined ? `<div class="gauge ${b.level}" role="img" aria-label="${pct}% used"><span style="width:${Math.min(100, pct)}%"></span></div>
      <p class="small">${esc(who)}: <b>${gb(r.used)}</b> of ${gb(r.limit)} used (${pct}%)${r.checkedAt ? ` <span class="muted">- checked ${esc(fmtTime(r.checkedAt))}</span>` : ''}</p>`
      : '<p class="muted small">The Drive bridge has not reported the backup account\'s storage yet. It does on its next hourly run.</p>';
    const bad = (n) => (n ? ` - <span class="err-text">${n} could not be copied</span>` : ''), t = r.trainers || {};
    const last = r.running ? `Backing up now - ${r.copied || 0} so far` : r.finishedAt ? `${esc(fmtTime(r.finishedAt))} - ${r.copied || 0} copied${r.changed ? ` - ${r.changed} changed after sending` : ''}${bad(r.failed)}` : r.paused ? '<span class="err-text">Stopped: the Drive is nearly full</span>' : 'No backup yet';
    // Trainers' folders (their sheets and anything they keep there) and the Reports folder, copied at the same times.
    const tlast = t.running ? `Copying now - ${t.copied || 0} so far` : t.finishedAt ? `${esc(fmtTime(t.finishedAt))} - ${t.copied || 0} new or changed${bad(t.failed)}` : t.paused ? '<span class="err-text">Stopped: the Drive is nearly full</span>' : 'With the next backup';
    const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === Number(b.plan.hour) ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
    fill('m-backup', `${banner}
      <p class="muted help">Approved POE documents that students keep in their own Drive are copied into <b>The ARK - Archive</b> in ${esc(who)}'s Drive, so the college keeps them after a student leaves. If you change the backup account, copies already made stay where they are.</p>
      <p class="muted help">Each trainer's Drive folder (attendance and marks sheets, and anything they keep there) and the Reports folder are copied there too. A file is copied again only after it changes.</p>
      ${gauge}
      ${r.wrongAccount ? `<p class="err-text small">The Drive bridge runs as ${esc(r.email)}, but students share their files with ${esc(r.wrongAccount)}. Make them the same account (Setup, Google Drive, Backup account).</p>` : ''}
      ${r.lastError && !r.wrongAccount ? `<p class="err-text small">${esc(r.lastError)}</p>` : ''}
      ${facts([['Last backup', last], ['Waiting', b.waiting ? plural(b.waiting, 'approved document') : 'Nothing'], ["Trainers' files", tlast]])}
      <div class="win-acts"><button type="button" class="btn primary" data-act="backupNow"${b.level === 'full' ? ' disabled' : ''}>Back up now</button><button type="button" class="btn" data-act="trainerBackupNow"${t.running ? ' disabled' : ''}>Back up trainers' files</button></div>
      ${t.errors?.length ? table('', t.errors, [{ h: "Problem with trainers' files", c: 'mt-txt', v: (e) => esc(e) }]) : ''}
      ${b.gaveUp.length ? `<div class="cl-head"><h3 class="h-sub">Could not be copied <span class="muted">${b.gaveUp.length}</span></h3><button type="button" class="btn small" data-act="backupRetry">Try again</button></div>
        <p class="muted small help">Usually the student deleted the file or stopped sharing it.</p>${table('', b.gaveUp, [{ h: 'Student', t: (g) => g.name }, { h: 'Document', p: 0, v: (g) => esc(g.what) }, { h: 'Problem', v: (g) => esc(g.error) }], { sub: (g) => dash(g.admNo, g.what) })}` : ''}
      <form id="backupForm" class="inline-form">
        <label class="grow">Repeat<select id="backupRepeat">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}"${k === b.plan.repeat ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="grow">At<select id="backupHour">${hours}</select></label>
        <button class="btn">Save</button>
      </form>
`);
  }
  async function backupAction(patch, btn, msg) {
    busy(btn, true, 'Saving…');
    try {
      if (patch.trainerBackupNow) {
        need(await api('trainerBackupNow', {}));
      } else {
        cache.backup = need(await api('setBackup', patch)); at.backup = Date.now(); keep();
      }
      toast(msg, 'ok');
    } catch (e) { toast(e.message, 'err'); }
    finally { busy(btn, false); drawBackup(); refreshBadge(); }
  }
  /* ---------- MIS: the Google Drive bridge (attendance sheets per trainer, POE files) ---------- */
  function drawDrive() {
    if (notYet('m-drive', ['drive'])) return;
      const d = cache.drive, { secret, report: r, archiveEmail, quotaGb } = d;
      // Students connect their college Google account before the app lets them do anything (MIS can switch this off).
      const st2 = d.students || { total: 0, connected: 0 };
      const gateBox = d.googleReady ? `<div class="gate-setting"><label class="check"><input type="checkbox" id="requireGoogle"${d.requireGoogle ? ' checked' : ''}> Students must connect their college Google account before using the app</label>
        <p class="muted small">${st2.connected} of ${st2.total} students connected${d.requireGoogle && st2.connected < st2.total ? ' - the others see only the Connect Google step until they do it (once, with internet)' : ''}. QR check-ins already saved on phones are still accepted.</p></div>` : '';
      // The backup account sees every document students save in their own Drive, and holds the backup copies.
      // Its space is typed in: with the college's pooled storage, Google reports only the whole college's limit.
      const archiveBox = typeof Google !== 'undefined' && Google.on() ? `<p class="muted small help">The backup account sees every POE document students save in their own Drive, and keeps the backup copies.</p>
        <form class="inline-form" id="archiveEmailForm"><label class="grow">Backup account<input type="email" id="archiveEmail" value="${esc(archiveEmail || '')}" placeholder="ictpoe@rvnp.ac.ke"></label>
        <label class="narrow">Space (GB)<input type="number" id="archiveQuota" min="1" max="100000" step="1" value="${esc(quotaGb || 50)}"></label><button class="btn">Save</button></form>` : '';
      if (!r) {
        fill('m-drive', `<p class="muted">Not connected yet. Each trainer's attendance sheet and the students' POE files go to the college Google Drive through a small Apps Script in the school account. The README has the steps (about 10 minutes, once).</p>
          ${secret ? '' : '<p class="warn-text small">The database does not have the BRIDGE_SECRET setting yet (Cloudflare - the Worker - Settings - Variables).</p>'}${gateBox}${archiveBox}`);
        return;
      }
      const folders = (sel) => `<option value="">Choose their folder…</option>${(r.folders || []).sort((a, b) => a.name.localeCompare(b.name)).map((f) => `<option value="${esc(f.id)}"${f.id === sel ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}`;
      const staff = new Map(staffAll().map((x) => [lower(x.code), x]));
      // Students upload to this address. The school-only form (/a/macros/<domain>/) asks students to sign in, so uploads fail.
      const schoolOnly = /\/a\/macros\//.test(r.url || '');
      const noFolders = !(r.folders || []).length;
      fill('m-drive', `<p class="muted">Connected - last update ${esc(fmtShort(r.at))}</p>
        ${schoolOnly ? `<p class="err-text small">The bridge address is the school-only form, so students who are not signed in to the school account cannot send evidence. In Apps Script, deploy a new version of the web app with <b>Who has access: Anyone</b>, then run sync() once.</p>` : ''}
        ${noFolders ? '<p class="warn-text small">The Trainers folder in Drive has no folders inside it yet. Create one folder per trainer inside it, or paste each trainer\'s folder link below.</p>' : ''}
        ${(r.unmatched || []).length ? `<p><b>${r.unmatched.length} trainer${r.unmatched.length === 1 ? '' : 's'} without a folder.</b> A folder is made for each trainer in the loading the next time the Drive updates; you can also choose one yourself or paste its link.</p>
        ${table('', r.unmatched, [{ h: 'Trainer', t: (u) => u.name, x: (u) => esc(u.code) }, { h: 'Folder', v: (u) => `<span class="drive-pick">${(r.folders || []).length ? `<select data-drivefolder aria-label="Drive folder for ${esc(u.name)}">${folders(staff.get(lower(u.code))?.driveFolder || '')}</select>` : ''}
          <input type="text" data-drivelink placeholder="or paste folder link" aria-label="Folder link for ${esc(u.name)}"></span>` }], { row: (u) => `data-code="${esc(u.code)}"` })}` : ''}
        ${gateBox}${archiveBox}`);
  }

  async function setDriveFolder(input) {
    const code = input.closest('tr').dataset.code;
    const value = input.dataset.drivelink !== undefined ? input.value.trim() : input.value;
    if (!value) return;
    if (input.dataset.drivelink !== undefined && !/[-\w]{20,}/.test(value)) { toast('That does not look like a Drive folder link', 'err'); return; }
    input.disabled = true;
    try { need(await api('updateStaff', { code, driveFolder: value })); toast('Saved. Their sheet is made on the next Drive update (about 10 minutes)', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
    finally { input.disabled = false; }
  }

  document.addEventListener('change', async (e) => {
    if (e.target.id !== 'requireGoogle') return;
    const on = e.target.checked;
    if (!on && !confirm('Let students use the app without connecting Google?')) { e.target.checked = true; return; }
    e.target.disabled = true;
    try { need(await api('setRequireGoogle', { on })); toast(on ? 'Students must connect Google first' : 'Students can use the app without Google', 'ok'); await load('drive', true); }
    catch (err) { toast(err.message, 'err'); e.target.checked = !on; e.target.disabled = false; }
  });
  /* ---------- Setup: how the backup, Drive, errors and server are doing ---------- */
  const UNREAD = 'Could not be read';
  function sysLines() {
    const out = [], b = cache.backup, d = cache.drive, wait = ['', navigator.onLine ? 'Checking…' : 'Needs internet', ''];
    const add = (id, title, [c, small, right]) => out.push({ id, title, c, small, right });
    if ($('#m-backup')) {
      const r = b?.report || {}, pct = r.limit ? Math.round((r.used / r.limit) * 100) : 0;
      add('m-backup', 'Backup', errs.backup ? ['a', UNREAD, ''] : !b ? wait
        : b.level === 'full' ? ['r', `Stopped: the Drive is ${pct}% full`, ''] : r.wrongAccount ? ['r', 'The Drive bridge runs in another account', ''] : r.lastError ? ['r', 'The last backup had a problem', '']
          : b.level === 'warn' ? ['a', `The Drive is ${pct}% full`, REPEAT[b.plan.repeat]] : b.gaveUp.length ? ['a', `${b.gaveUp.length} could not be copied`, REPEAT[b.plan.repeat]]
            : ['g', r.running ? 'Backing up now' : r.finishedAt ? `Last ${fmtTime(r.finishedAt)}` : 'No backup yet', REPEAT[b.plan.repeat]]);
    }
    const h = window.Health?.allowed() ? Health.state() : null;
    if ($('#m-drive')) {
      const r = d?.report, bad = h?.problems.filter((p) => p[2] === 'drive') || [], lost = r?.unmatched?.length || 0;
      add('m-drive', 'Google Drive', errs.drive ? ['a', UNREAD, ''] : !d ? wait : !r ? ['a', 'Not connected yet', ''] : bad.length ? [bad.some((p) => p[0] === 'full') ? 'r' : 'a', bad[0][1], '']
        : /\/a\/macros\//.test(r.url || '') ? ['r', 'Students cannot send evidence', ''] : lost ? ['a', `${plural(lost, 'trainer')} without a folder`, 'Connected'] : ['g', d.students?.total ? `${d.students.connected} of ${d.students.total} students connected` : '', 'Connected']);
    }
    if (h) {
      const of = (k) => h.problems.filter((p) => p[2] === k), e = of('errors'), s = of('server');
      add('m-errors', 'Errors', h.error ? ['a', UNREAD, ''] : !h.ready ? wait : e.length ? ['a', e[0][1], ''] : ['g', '', h.errors ? 'None today' : 'None']);
      add('m-health', 'Server figures', h.error ? ['a', UNREAD, ''] : !h.ready ? wait : s.length ? [s[0][0] === 'full' ? 'r' : 'a', s.length > 1 ? `${s[0][1]}, and ${s.length - 1} more` : s[0][1], ''] : ['g', 'Limits, speed and versions', '']);
    }
    return out;
  }
  /* ---------- Setup: one line for each part, with how it is doing; each opens its own page ---------- */
  function drawSetup() {
    const n = (l) => l.length, t = state.meta.term, u = Units.state(), units = state.units.filter((x) => x.trainerCode), week = cache.overview?.week, add = (id, c, small) => ({ id, title: SET_NAME[id], c, small });
    const have = new Set(setNow()), list = [...sysLines(),
      add('m-term', t ? 'g' : 'a', t ? `${t.duration || t.name}${week ? `, week ${week} of 12` : ''}` : 'Not set up yet'), add('m-loading', n(units) ? 'g' : 'a', n(units) ? plural(n(units), 'class unit') : 'Nothing uploaded for this term'),
      add('m-units', u.error ? 'a' : !u.ready ? '' : u.unset ? 'a' : 'g', u.error ? UNREAD : !u.ready ? (navigator.onLine ? 'Checking…' : '') : u.unset ? `${u.unset} not set` : 'All set'),
      add('m-registers', '', 'Find and delete a register marked by mistake'), add('m-history', '', 'Who changed what, and when')].filter((x) => have.has(x.id));
    fill('m-setup', `<ul class="mlist m-panel sys-list">${list.map((x) => line(`data-set="${x.id}"`, x.title, dash(x.small, x.right), '', `<i class="sys-dot fx-${x.c || 'n'}"></i>`)).join('')}</ul>`);
  }

  /* ---------- badge on the Manage tab ---------- */
  /** Is this request a move from one stream of a class to another? */
  function isStreamMove(adm, classCode, from) {
    const now = from || state.trainees.find((t) => lower(t.admNo) === lower(adm))?.classCode;
    return !!now && now !== classCode && !!streamGroup(classCode)?.codes.includes(now);
  }
  function refreshBadge() {
    const dot = $('#manageCount'); if (!dot) return;
    // Before Manage is opened the class lists already say which new students are waiting.
    const w = apAll().filter((x) => x.st === 'wait').length + (cache.requests ? 0 : (state.meta.pending || []).filter((p) => hasRole('MIS') || (hasRole('HOD') && isStreamMove(p.admNo, p.classCode))).length);
    const n = w + (boss() && cache.backup && cache.backup.level !== 'ok' ? 1 : 0);   // the backup account's Drive is filling up
    dot.hidden = !n; dot.textContent = n > 9 ? '9+' : String(n);
    const tab = $('#manageMode .mg-n'); if (tab) { tab.hidden = !w; tab.textContent = w > 99 ? '99+' : String(w); }
  }

  const Desk = ClassDesk({ win, closeDialog, table, facts, line, put, icon, svg, words, dash, uniq, recs, rec, change, cache, load, open, stale, need, busy, keep, wide, status, also, go, redraw, drawLoading, REC,
    replace: (k, id) => { recs.push({ k, id, tab: '' }); show(); scrollTo(0, 0); $('#m-rec .m-name')?.focus({ preventScroll: true }); } });
  /* ---------- events (delegated: the pages are drawn again often) ---------- */
  const ACT = {
    compareAgain: compareLoading,
    fresh: () => { if (rec()) return recAgain(); const r = nav.set && SET_NEEDS[nav.set]; if (ovTerm && nav.tab === 'classes') pastTerm(ovTerm); return r ? Promise.all(r.filter(may).map((k) => load(k, true))) : loadPage(true); },
    back: goBack, recAgain: () => { const r = rec(); for (const k of ['rep', 'stu', 'grp', 'ms']) if (r?.[k]?.err) delete r[k]; drawRec(); }, recHist: () => { delete rec()?.hist; drawRec(); },
    histMore: (b) => { busy(b, true, 'Loading…'); loadHistory(true); }, histAgain: () => { hs.list = null; loadHistory(); },
    saveAgain: () => saving.again?.(), waiting: waitingWin, waitSend: () => { closeDialog(); setWaiting(waiting().map(({ error, ...w }) => w)); sendWaiting(); }, waitDrop: () => { if (confirm('Leave these changes out? They will not be saved.')) { setWaiting([]); closeDialog(); pullRoster({ silent: true }); load('staff', true); redraw(); } },
    viewSave: () => { setViews([...views(), { q: ov.q.trim(), cls: ov.cls, who: ov.who, show: ov.show }]); drawOvList(); toast('View saved on this device', 'ok'); }, viewDrop: () => { setViews(views().filter((v) => viewOf(v) !== viewOf(ov))); Object.assign(ov, NOVIEW); Tables.reset('overview'); drawOverview(); },
    addMenu, addClass: () => Desk.addMenu(), addStaff: addStaffWin, firstPin: firstPinWin, regSave: saveRegCodes,
    backupNow: (b) => backupAction({ now: true }, b, 'Backup asked for: it starts within a few minutes'), trainerBackupNow: (b) => backupAction({ trainerBackupNow: true }, b, 'Backup of trainers\' files asked for: it starts within a few minutes'),
    backupRetry: (b) => backupAction({ retry: true, now: true }, b, 'They will be tried again in the next backup'),
    clearDefaultPin: () => { if (confirm('Remove the first-time PIN? Staff without their own PIN will not be able to sign in.')) api('setDefaultPin', { pin: '' }).then((r) => { need(r); closeDialog(); toast('First-time PIN removed', 'ok'); load('staff', true); }).catch((err) => toast(err.message, 'err')); },
  };
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('#adminDialog [data-close]')) { closeDialog(); return; }
    if (!t.closest('#manage, #adminDialog')) return;
    const near = (a) => t.closest(`[data-${a}]`), val = (a) => near(a)?.dataset[a.replace(/-(\w)/g, (x, c) => c.toUpperCase())];
    if (near('mtab')) { goTab(val('mtab')); return; }
    if (near('msub')) { goTab(nav.tab, val('msub')); return; }
    if (near('act') && ACT[val('act')]) { ACT[val('act')](near('act')); return; }
    if (near('home')) {
      const k = val('home');
      if (k === 'behind') { Object.assign(ov, NOVIEW, { show: 'behind' }); Tables.reset('overview'); goTab('classes', 'm-overview'); } else { Object.assign(ap, { q: '', cls: '', unit: '', who: '', st: '', k }); Tables.reset('approvals'); goTab('approvals'); }
      step(); return;
    }
    if (near('set')) { openSet(val('set')); return; }
    if (near('rectab')) { rec().tab = val('rectab'); drawRec(); return; }
    if (near('view')) { const i = val('view'); Object.assign(ov, i === '' ? NOVIEW : views()[i]); Tables.reset('overview'); drawOverview(); return; }
    if (near('ap')) { apAct(val('ap'), near('ap')); return; }
    if (near('stu')) { stuAct(val('stu')); return; }
    if (near('sta')) {
      const k = val('sta'), s = staffAll().find((x) => x.code === rec()?.id);
      if (k === 'pinFirst') { closeDialog(); changeStaff(s, { resetPin: true, toDefault: true }, null, `${s.name} can now sign in with the first-time PIN`); } else if (k === 'pinNew') { closeDialog(); changeStaff(s, { resetPin: true }, null, ''); } else staAct(k);
      return;
    }
    if (near('mgo')) {
      const id = val('mgo'), q = near('mgo').dataset.q;
      if (id === 'm-staff') { staffQ = q; staffShow = ''; Tables.reset('staff'); } else if (id === 'm-classes') { Object.assign(Desk.ls, { q, show: '' }); Tables.reset('classes'); } else { Object.assign(people, { q, show: '', cls: '', help: '' }); Tables.reset('phones'); }
      goTab(id === 'm-classes' ? 'classes' : 'people', id); return;
    }
    if (near('archive')) { const g = val('archive'), codes = classGroups().get(g) || []; if (codes.length && confirm(`Archive ${g}? It can be brought back later.`)) archive(codes, true, g); return; }
    if (near('arch')) { archWin(archivedGroups().find((x) => x.label === val('arch'))); return; }
    if (near('regs')) { regWin(val('regs')); return; }
    if (near('term')) { termAct(val('term')); return; }
    if (near('restore')) { const g = archivedGroups().find((x) => x.label === val('restore')); if (g) archive(g.codes, false, g.label); return; }
    if (near('delete')) { const g = archivedGroups().find((x) => x.label === val('delete')); if (g) askDelete(g); return; }
    if (near('delete-go')) { deleteGroup(val('delete-go')); return; }
    if (near('ovfiles')) { Bulk.ask([val('ovfiles')]); return; }
    if (near('pladd')) { const [c, a] = val('pladd').split('|'); Object.assign(pl, { cls: '', ben: '', students: [], classmates: [] }); drawPoeForm(); plClasses(); if (c) plClassChange(c, a); return; }
    if (near('plremove')) { plRemove(near('plremove')); return; }
    if (near('resetphone')) { resetPhone(near('resetphone')); return; }
    if (near('open')) { openReport(val('open')); return; }
    if (near('msopen')) { closeDialog(); openMarks(...val('msopen').split('|')); return; }
    if (t.closest('#mergeGo')) {
      const b = t.closest('#mergeGo'), id = b.dataset.id; busy(b, true, 'Merging…');
      api('decideRequest', { id, decision: 'merge', mergeInto: $('#mergeInto').value }).then(need)
        .then(() => { const r = (cache.requests || []).find((x) => x.id === id); if (r) swap('requests', { ...r, status: 'merged', mergedInto: $('#mergeInto').value }); closeDialog(); toast('Merged. Their marks now count for that student.', 'ok'); afterApprove(); if (rec()?.k === 'ap') goBack(); })
        .catch((err) => { toast(err.message, 'err'); busy(b, false); });
      return;
    }
    if (t.closest('#uploadLoading')) { uploadLoading(t.closest('#uploadLoading')); return; }
    const card = t.closest('.import');
    if (card) {
      const imp = classImports[Number(card.dataset.i)], seg = t.closest('.placement [data-to]');
      if (t.closest('[data-im]')) { readImportCard(card); importWin(Number(card.dataset.i), t.closest('[data-im]').dataset.im); }
      else if (t.closest('[data-imstreams]')) { readImportCard(card); streamsWin(Number(card.dataset.i)); }
      else if (t.closest('[data-preview]')) runImport(card, false);
      else if (t.closest('[data-apply]')) runImport(card, true);
      else if (seg) { const li = seg.closest('tr'); imp.diff.plan[Number(li.dataset.k)].to = seg.dataset.to; li.querySelectorAll('[data-to]').forEach((x) => x.setAttribute('aria-pressed', String(x === seg))); refreshCounts(card, imp); }
      else if (t.closest('[data-resplit]')) {
        const n = imp.streams.length, total = imp.diff.plan.length;
        imp.diff.plan.forEach((p, k) => { p.to = imp.streams[Math.floor((k * n) / total)]; }); // equal parts in list order
        readImportCard(card); card.outerHTML = importCard(imp, Number(card.dataset.i));
        toast('Split in list order. Move anyone who belongs elsewhere, then save.');
      } else if (t.closest('[data-remove]')) { classImports.splice(Number(card.dataset.i), 1); drawImports(); }
      return;
    }
    const open_ = near('go');
    if (open_) { if (open_.dataset.go === 'cls') { Picks.clear('stu'); Object.assign(grp, { q: '', conn: '' }); } open(open_.dataset.go, open_.dataset.id); }
  });
  /** The filters of each list: which control sets what, and what is drawn again. */
  const FILTER = {
    apShow: [ap, 'st', 'approvals', () => drawApprovals()], apClass: [ap, 'cls', 'approvals', () => drawApprovals()], apUnit: [ap, 'unit', 'approvals', () => drawApprovals()], apWho: [ap, 'who', 'approvals', () => drawApprovals()], apKind: [ap, 'k', 'approvals', () => drawApprovals()], apSearch: [ap, 'q', 'approvals', () => drawApprovals()],
    ovClass: [ov, 'cls', 'overview', drawOvList], ovWho: [ov, 'who', 'overview', drawOvList], ovStatus: [ov, 'show', 'overview', drawOvList], ovSearch: [ov, 'q', 'overview', drawOvList],
    phoneClass: [people, 'cls', 'phones', drawPhones], phoneHelp: [people, 'help', 'phones', drawPhones], phoneStatus: [people, 'show', 'phones', drawPhones], phoneSearch: [people, 'q', 'phones', drawPhones],
  };
  const filter = (t) => { const f = FILTER[t.id]; if (!f) return false; f[0][f[1]] = t.value; Tables.reset(f[2]); f[3](); return true; };
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.type !== 'search' && filter(t)) return;
    if (t.id === 'loadingFile' && t.files[0]) { readLoading(t.files[0]); t.value = ''; }
    if (t.closest('#loadingDepts')) drawLoadingSummary();
    if (t.id === 'ovTerm') pastTerm(t.value);
    if (t.id === 'staffStatus') { staffShow = t.value; Tables.reset('staff'); drawStaff(); }
    if (t.id === 'grpConn') { grp.conn = t.value; drawGrp(); }
    if (t.id === 'hsKind') { hs.kind = t.value; hs.list = null; loadHistory(); }
    if (t.id === 'classFiles' && t.files.length) { const f = [...t.files], g = rec()?.k === 'cls' ? rec().id : ''; goTab('classes', 'm-classes'); addClassFiles(f, g); }
    if (t.id === 'regFiles' && t.files.length) readRegCodes([...t.files]);
    if (t.matches('#tBreaks input') && t.value && t === $$('#tBreaks input').at(-1)) t.insertAdjacentHTML('afterend', '<input type="date">');
    if (t.matches('.import .streams input, .import .misCode')) { const card = t.closest('.import'); const imp = readImportCard(card); imp.diff = null; card.outerHTML = importCard(imp, Number(card.dataset.i)); }
    if (t.matches('#adminDialog [data-imp] input')) {   // the windows of a class list being checked
      const i = Number(t.closest('[data-imp]').dataset.imp), imp = classImports[i], card = $(`#classImports .import[data-i="${i}"]`);
      const all = (c) => $$(`#adminDialog .${c}:checked`).map((x) => x.value);
      if (t.matches('.wd')) imp.withdraw = all('wd'); else if (t.matches('.useNew')) imp.useNewNames = t.checked;
      else { imp.streams = t.checked ? [...imp.streams, t.value] : imp.streams.filter((c) => c !== t.value); imp.diff = null; }
      card.outerHTML = importCard(imp, i);
    }
    if (t.matches('[data-drivefolder]')) setDriveFolder(t);
    if (t.matches('[data-drivelink]') && t.value.trim()) setDriveFolder(t);
    if (t.id === 'stuRep') {
      const r = rec(), s = whoIs(r), on = t.checked, set = (v) => () => { if (r.stu?.data) r.stu.data.student.rep = v; drawRec(); };
      change({ on: `stu:${s.admNo}`, action: 'setRep', body: { admNo: s.admNo, rep: on }, key: s.admNo, name: s.name, can: true, said: on ? `${s.name} is a class rep` : `${s.name} is no longer a class rep`, undo: { admNo: s.admNo, rep: !on }, local: set(on), unlocal: set(!on), after: () => { delete r.hist; stale('grp'); } }).then((ok) => { if (!ok) t.checked = !on; });
    }
    if (t.matches('#m-rec .rolechip input')) {
      const s = staffAll().find((x) => x.code === rec().id), all = [...$$('#m-rec .rolechip input')];
      // External (a visitor) and Guest each stand alone: ticking one clears the other roles, and any other role clears them.
      const alone = ['EAO', 'GUEST'];
      if (t.checked) for (const c of all) if (c !== t && (alone.includes(t.value) || alone.includes(c.value))) c.checked = false;
      if (t.value === 'GUEST' && t.checked && !s.endsOn) {   // the server takes a guest only with an end date: it is asked for first
        for (const c of all) c.checked = s.roles.includes(c.value);
        win(`${s.name} as a guest`, 'A guest enters practical marks only, until the date you give.', '<form id="guestForm"><label>Account ends<input type="date" id="guestEnds" required></label><button class="btn primary">Save</button></form>');
        return;
      }
      changeStaff(s, { roles: all.filter((x) => x.checked).map((x) => x.value) }, { roles: s.roles }, 'Roles saved').then((ok) => { if (!ok) for (const c of $$('#m-rec .rolechip input')) c.checked = s.roles.includes(c.value); });
    }
    if (t.id === 'staEnds') { const s = staffAll().find((x) => x.code === rec().id); changeStaff(s, { endsOn: t.value }, { endsOn: s.endsOn || '' }, t.value ? `Account ends ${fmtShort(t.value)}` : 'End date removed'); }
    if (t.id === 'nsRole') { $('#nsEndsBox').hidden = !['EAO', 'TRAINER', 'GUEST'].includes(t.value); $('#nsEnds').required = ['EAO', 'GUEST'].includes(t.value); }   // a Trainer's end date is optional (time-limited access)
    if (t.id === 'plClass') plClassChange(t.value);
  });
  let hsWait = 0;
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.type === 'search' && filter(t)) return;
    if (t.dataset.match) t.closest('dialog').querySelector('[data-matched]').disabled = lower(t.value.trim()) !== lower(t.dataset.match);
    if (t.matches('.plSearch')) { const q = t.value.trim().toLowerCase(); t.closest('.placement').querySelectorAll('.pl-list tbody tr').forEach((li) => { li.hidden = q && !li.dataset.q.includes(q); }); }
    if (t.id === 'rgSearch') { rg.q = t.value; Tables.reset('regsDel'); drawRegs(); }
    if (t.id === 'staffSearch') { staffQ = t.value; Tables.reset('staff'); drawStaff(); }
    if (t.id === 'grpSearch') { grp.q = t.value; drawGrp(); }
    if (t.id === 'hsSearch') { hs.q = t.value; clearTimeout(hsWait); hsWait = setTimeout(() => loadHistory(), 400); }
  });
  document.addEventListener('submit', (e) => {
    const id = e.target.id; if (!['backupForm', 'archiveEmailForm', 'defaultPinForm', 'plForm', 'termForm', 'termNew', 'termSure', 'addStaff', 'guestForm'].includes(id)) return;
    e.preventDefault();
    if (id === 'backupForm') {
      const repeat = $('#backupRepeat').value, hour = Number($('#backupHour').value);
      backupAction({ repeat, hour }, e.target.querySelector('button'), repeat === 'off' ? 'Backups run only when you tap Back up now' : `Backups: ${REPEAT[repeat].toLowerCase()} at ${String(hour).padStart(2, '0')}:00`);
    } else if (id === 'archiveEmailForm') {
      const btn = e.target.querySelector('button');
      busy(btn, true, 'Saving…');
      api('setArchiveEmail', { email: $('#archiveEmail').value.trim(), quotaGb: Number($('#archiveQuota').value) || 50 }).then(need)
        .then((r) => { toast(r.email ? `Saved: ${r.email}, ${r.quotaGb} GB` : 'No backup account', 'ok'); load('backup', true); load('drive', true); })
        .catch((err) => toast(err.message, 'err')).finally(() => busy(btn, false));
    } else if (id === 'defaultPinForm') {
      const pin = $('#defaultPin').value.trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { toast('Use 4 to 8 digits for the first-time PIN', 'err'); return; }
      api('setDefaultPin', { pin }).then((r) => { need(r); closeDialog(); toast('First-time PIN saved. Tell staff privately.', 'ok'); load('staff', true); }).catch((err) => toast(err.message, 'err'));
    } else if (id === 'plForm') plSave(e.target);
    else if (id === 'termForm') saveTerm(e, state.meta.term.id, typedTerm());
    else if (id === 'termNew') termNext(e);
    else if (id === 'termSure') { if (lower($('#tSure').value.trim()) === lower(tw.name)) saveTerm(e, termCode(tw), tw); }
    else if (id === 'addStaff') addStaff();
    else { const s = staffAll().find((x) => x.code === rec().id), endsOn = $('#guestEnds').value; closeDialog(); changeStaff(s, { roles: ['GUEST'], endsOn }, { roles: s.roles, endsOn: '' }, `Guest until ${fmtShort(endsOn)}`); }
  });

  /** The class lists arrived or changed: what is made from them is drawn again (a form being filled in is left alone). */
  function listsCame() {
    if (!$('#m-home')) return;
    for (const [id, html] of [['m-term', termHtml], ['m-loading', loadingHtml]]) { const s = $('#' + id); if (s && s.hidden) replaceBody(s, html()); }
    redraw(); refreshBadge();
  }
  REC.utype = { keys: [], draw: (r) => Units.page(r.id) };
  return { open, table, facts, goBack, render, refreshBadge, drawSystem: redraw, redraw, listsCame, win, closeDialog, back, forget, grpCount };
})();
window.Admin = Admin;
