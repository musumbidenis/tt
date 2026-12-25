/* Manage tab — sections shown by role.
 *   HOD:  registers waiting for approval, department overview, students waiting for the MIS Officer, student phones, backup
 *   MIS:  term, trainer loading, class lists, student requests, staff
 * Everything here talks to the server, so it needs internet (marking does not). */
'use strict';

const Admin = (() => {
  const box = () => $('#manage');
  const ROLE_LABEL = { TRAINER: 'Trainer', HOD: 'HOD', MIS: 'MIS Officer', IAO: 'Internal Assessment Officer', EAO: 'External Assessment Officer', GUEST: 'Guest (practical marks)' };
  let cache = { signoffs: [], marksheets: [], requests: [], overview: null, staff: [], phones: [], backup: null };
  let loadingPreview = null;
  const secOpen = new Set();   // which folded-away sections the person has opened, so a refresh keeps them as they were
  const fold = (key, label, inner) => `<details class="fold" data-sec="${key}"${secOpen.has(key) ? ' open' : ''}><summary>${label}</summary>${inner}</details>`;
  const classImports = [];

  const section = (id, title, inner) => `<section class="card msec" id="${id}" aria-label="${title}">
    <div class="msec-head">${PAGES[id] ? '<button type="button" class="m-back" data-syspage="" aria-label="Back to System"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>' : ''}<h2>${title}</h2></div>${inner}</section>`;
  const PAGES = { 'm-backup': 1, 'm-drive': 1, 'm-errors': 1, 'm-health': 1 };   // opened from the System list
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = on ? label : (btn.dataset.label || btn.textContent); };
  const need = (res) => { if (!res.ok) throw new Error(res.error || 'The server refused that'); return res; };
  const dialog = (html) => { const d = $('#adminDialog'); $('#adminDialogBody').innerHTML = html; if (!d.open) d.showModal(); d.scrollTop = 0; };
  const closeDialog = () => { if ($('#adminDialog').open) $('#adminDialog').close(); };
  /** A window about one thing: its name, a line under it, and the rest. */
  const win = (title, sub, body) => dialog(`<div class="scan-head"><strong>${esc(title)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div>${sub ? `<p class="muted win-sub">${sub}</p>` : ''}${body}`);
  /** One line of a list that opens something: what it is, what is under it, what is on the right. */
  const GO = '<svg class="ml-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const line = (attr, title, sub, right = '', before = '') => `<li class="ml-row">${before}<button type="button" ${attr}><span class="ml-t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${right ? `<span class="ml-v">${right}</span>` : ''}${GO}</button></li>`;
  const facts = (list) => `<dl class="m-facts">${list.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  /** Could not be read: what the server said, and a way to ask again. */
  const failed = (id, e) => fill(id, `<div class="m-failed"><p class="err-text">${esc(e.message)}</p><button type="button" class="btn small" data-mretry="${id}">Try again</button></div>`);
  const words = (q) => { const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean); return (...x) => { const t = x.join(' ').toLowerCase(); return w.every((k) => t.includes(k)); }; };

  async function render() {
    if (!(hasRole('HOD') || hasRole('MIS') || hasRole('IAO'))) { box().innerHTML = ''; return; }
    if (!navigator.onLine) {
      box().innerHTML = '<div class="card notice"><h2>Manage needs internet</h2><p>Approvals, uploads and staff changes go straight to the server. Marking registers still works offline.</p></div>';
      return;
    }
    const parts = [];
    if (hasRole('HOD')) parts.push(section('m-signoffs', 'Registers to approve', '<p class="muted">Loading…</p>'));
    if (hasRole('HOD') || hasRole('IAO')) parts.push(section('m-marksheets', hasRole('HOD') ? 'Marksheets' : 'Marksheets to receive', '<p class="muted">Loading…</p>'));
    if (hasRole('HOD') || hasRole('MIS')) parts.push(section('m-overview', 'Class units', '<p class="muted">Loading…</p>'));
    if (!hasRole('HOD') && !hasRole('MIS') && window.Candidates?.allowed()) parts.push(section('m-candidates', 'Candidates', Candidates.html()));
    if (window.Units?.allowed()) parts.push(section('m-units', 'Units', Units.html()));
    const wait = '<p class="muted">Loading…</p>';
    if (hasRole('MIS')) {
      parts.push(section('m-requests', 'Students added by trainers', wait));
      parts.push(section('m-term', 'Term', termHtml()));
      parts.push(section('m-loading', 'Trainer loading', loadingHtml()));
      parts.push(section('m-phones', 'Students', wait), section('m-staff', 'Staff', wait), section('m-classes', 'Classes', classesHtml()));
      parts.push(section('m-system', 'System', wait), section('m-backup', 'Backup', wait), section('m-drive', 'Google Drive', wait));
      if (window.Health?.allowed()) parts.push(section('m-errors', 'Errors', wait), section('m-health', 'Server figures', wait));
    } else if (hasRole('HOD')) parts.push(section('m-requests', 'Students waiting for the MIS Officer', wait), section('m-phones', 'Students', wait), section('m-system', 'System', wait), section('m-backup', 'Backup', wait));
    if (hasRole('HOD') || hasRole('MIS')) parts.push(section('m-registers', 'Saved registers', regsHtml()));
    sysPage = '';
    box().innerHTML = groupTabs(parts) + subTabs(parts) + parts.join('');
    drawSystem(); drawClassList(); window.Candidates?.drawn();
    showGroup_();
    const jobs = [];
    if (hasRole('HOD')) jobs.push(loadSignoffs());
    if (hasRole('HOD') || hasRole('IAO')) jobs.push(loadMarksheets());
    if (hasRole('HOD') || hasRole('MIS')) jobs.push(loadOverview(), loadRequests(), loadPhones(), loadBackup(), loadPoeLinks());
    if (hasRole('MIS')) jobs.push(loadStaff().then(loadDrive));
    if (window.Health?.allowed()) jobs.push(Health.load());
    if (window.Units?.allowed()) jobs.push(Units.load());
    await Promise.allSettled(jobs);
    refreshBadge();
  }

  /* Manage is split into groups, like Reports: only one group's sections show at a time (less to scroll through). */
  const GROUPS = [['approvals', 'Approvals', ['m-signoffs', 'm-marksheets', 'm-requests']], ['reports', 'Reports', ['m-overview', 'm-candidates']],
    ['setup', 'Term and classes', ['m-term', 'm-loading', 'm-registers']], ['units', 'Units', ['m-units']], ['people', 'People', ['m-phones', 'm-staff', 'm-classes']], ['system', 'System', ['m-system', 'm-backup', 'm-drive', 'm-errors', 'm-health']]];
  /* Reports is one list of class units. People is one list at a time, chosen by small tabs, with everything that adds
   * something under one button. System opens on a short list; each line has its own page. */
  const SUBS = { people: [['m-phones', 'Students'], ['m-staff', 'Staff'], ['m-classes', 'Classes']] };
  const sub = { people: '' };
  let sysPage = '';
  let group = (() => { try { return localStorage.getItem('manageGroup') || ''; } catch { return ''; } })();
  function groupTabs(parts) {
    const html = parts.join(''), have = GROUPS.filter(([, , ids]) => ids.some((id) => html.includes(`id="${id}"`)));
    if (!have.some(([k]) => k === group)) group = have[0]?.[0] || '';
    return have.length > 1 ? `<div id="manageMode" class="view-tabs manage-mode" role="group" aria-label="Show">${have.map(([k, l]) => `<button type="button" data-mgroup="${k}" aria-pressed="${k === group}">${l}${k === 'approvals' ? ' <span class="mg-n" hidden></span>' : ''}</button>`).join('')}</div>` : '';
  }
  function subTabs(parts) {
    const html = parts.join('');
    return Object.entries(SUBS).map(([g, list]) => {
      const have = list.filter(([id]) => html.includes(`id="${id}"`));
      if (!have.some(([id]) => id === sub[g])) sub[g] = have[0]?.[0] || '';
      return have.length ? `<div class="m-subrow" data-of="${g}" hidden>${have.length > 1 ? `<div class="m-subs" role="group" aria-label="Show">${have.map(([id, l]) => `<button type="button" data-msub="${id}">${l}</button>`).join('')}</div>` : ''}
        <button type="button" class="btn m-add" ${hasRole('MIS') ? 'data-act="addMenu" aria-haspopup="dialog"' : 'data-pladd=""'}>${icon('plus')}${hasRole('MIS') ? 'Add' : 'Add a helper'}</button></div>` : '';
    }).join('');
  }
  function showGroup_() {
    const ids = GROUPS.find(([k]) => k === group)?.[2] || [];
    const on = (id) => (!$('#manageMode') || ids.includes(id)) && (!(group in SUBS) || id === sub[group]) && (group !== 'system' || id === (sysPage || 'm-system'));
    for (const s of box().querySelectorAll('section.msec')) s.hidden = !on(s.id);
    for (const t of box().querySelectorAll('.m-subrow')) {
      t.hidden = t.dataset.of !== group;
      for (const b of t.querySelectorAll('[data-msub]')) b.setAttribute('aria-pressed', String(b.dataset.msub === sub[t.dataset.of]));
    }
    $$('#manageMode [data-mgroup]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mgroup === group)));
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('.m-subs [data-msub]');
    if (t) { sub[group] = t.dataset.msub; showGroup_(); return; }
    const pg = e.target.closest('#manage [data-syspage]');
    if (pg) {
      const from = sysPage; sysPage = pg.dataset.syspage; showGroup_(); window.scrollTo(0, 0);
      (sysPage ? $(`#${sysPage} .m-back`) : $(`#m-system [data-syspage="${from}"]`))?.focus({ preventScroll: true });
      return;
    }
    const b = e.target.closest('#manageMode [data-mgroup]'); if (!b) return;
    group = b.dataset.mgroup; sysPage = '';
    try { localStorage.setItem('manageGroup', group); } catch { /* private mode */ }
    showGroup_();
  });

  /** Opens one list of a part: a person found while searching another list. */
  function goTo(g, id) { group = g; if (g in SUBS) sub[g] = id; closeDialog(); showGroup_(); window.scrollTo(0, 0); }

  function fill(id, html) { const el = $('#' + id); if (el) replaceBody(el, html); }
  function replaceBody(el, html) {
    [...el.children].slice(1).forEach((c) => c.remove());
    el.insertAdjacentHTML('beforeend', html);
  }

  /* ---------- choosing several rows (picks.js): what can be done to new students, a class's students, staff and phones ---------- */
  /** An action the server takes one row at a time. */
  const each = (fn) => async ([id]) => { need(await fn(id)); return { done: [id], failed: [] }; };
  const failedOf = (r) => (r.failed || []).map((f) => ({ id: f.id, error: f.error }));
  const them = (rows, one, many) => (rows.length === 1 ? one : many);
  let grpName = '', grpConn = '', grpList = [];
  /** The open student list: show only rows matching the search box and the college-email chip. */
  const grpHit = (li) => {
    if (Picks.only('stu')) return Picks.has('stu', li.dataset.adm);
    const q = ($('#grpSearch')?.value || '').trim().toLowerCase();
    return (!q || li.dataset.q.includes(q)) && (!grpConn || li.dataset.conn === grpConn);
  };
  function filterGrp() { $$('#adminDialog .students li').forEach((li) => { li.hidden = !grpHit(li); }); Picks.sync(); }
  const staffHit = (li) => (Picks.only('staff') ? Picks.has('staff', li.dataset.code) : (!staffShow || li.dataset.kind === staffShow) && words(staffQ)(li.dataset.q));
  function filterStaff() {
    const rows = $$('#m-staff .staff > li'); if (!rows.length) return;
    rows.forEach((li) => { li.hidden = !staffHit(li); });
    $('#staffNone').hidden = rows.some((li) => !li.hidden);
    $('#staAlso').innerHTML = Picks.only('staff') ? '' : also(staffQ, 'sta');
    Picks.sync();
  }
  const notMe = (s) => lower(s.code) !== lower(me()?.code || '');
  const canMove = (r) => hasRole('MIS') || (hasRole('HOD') && isStreamMove(r.admNo, r.classCode, r.existing?.classCode));
  const reqRows = () => (cache.requests || []).filter((r) => r.status === 'pending' && canMove(r)).map((r) => ({ id: r.id, name: r.name, sub: `${r.admNo} - ${r.classCode}`, moves: !!r.existing }));
  Picks.on('req', { root: '#m-requests', noun: 'student', all: reqRows, match: reqRows, draw: drawRequests, ready: () => !!cache.requests,
    acts: () => {
      const after = async () => { await loadRequests(); pullRoster({ silent: true }); refreshBadge(); };
      return [
        { k: 'approve', label: 'Approve', ing: 'Approving', ed: 'approved', main: true, call: each((id) => api('decideRequest', { id, decision: 'approve' })), after,
          say: (rows) => `They go on the class list. Marks already taken for them stay.${rows.some((r) => r.moves) ? ' Anyone already on another class list moves to this one.' : ''}` },
        { k: 'reject', label: 'Reject', ing: 'Rejecting', ed: 'rejected', bad: true, call: each((id) => api('decideRequest', { id, decision: 'reject' })), after,
          say: () => 'They are left out of the registers and reports.' }];
    } });
  const stuRows = () => grpList.map((s) => ({ id: s.admNo, name: s.name, sub: `${s.admNo}${s.status !== 'active' ? ' - withdrawn' : ''}`, status: s.status }));
  Picks.on('stu', { root: '#adminDialog .students', noun: 'student', all: stuRows, draw: filterGrp,
    match: () => { const on = new Set($$('#adminDialog .students li').filter(grpHit).map((li) => li.dataset.adm)); return stuRows().filter((r) => on.has(r.id)); },
    acts: () => {
      const set = (status) => (id) => api('updateStudent', { admNo: id, status }), after = async () => { pullRoster({ silent: true }); await showGroup(grpName); };
      const back = (rows, status) => async () => { for (const r of rows) need(await set(status)(r.id)); };
      return [
        { k: 'withdraw', label: 'Withdraw', ing: 'Withdrawing', ed: 'withdrawn', from: (r) => r.status === 'active', call: each(set('withdrawn')), after, undo: (rows) => back(rows, 'active'),
          say: () => 'They leave the class list and the registers. Their attendance and marks are kept, and Restore brings them back.' },
        { k: 'restore', label: 'Restore', ing: 'Restoring', ed: 'restored', from: (r) => r.status !== 'active', call: each(set('active')), after,
          undo: (rows) => (rows.every((r) => r.status === 'withdrawn') ? back(rows, 'withdrawn') : null), say: () => 'They go back on the class list and the registers.' },
        ...(hasRole('MIS') ? [{ k: 'delete', label: 'Delete', ing: 'Deleting', ed: 'deleted', bad: true, call: each((id) => api('deleteStudent', { admNo: id })), after,
          say: () => 'They go from the class lists for good. This is for people added by mistake: Withdraw keeps their record.' }] : [])];
    } });
  const staffRows = () => (cache.staff || []).filter(notMe).map((s) => ({ id: s.code, name: s.name, sub: s.code, active: s.active }));
  Picks.on('staff', { root: '#m-staff ul.staff', noun: 'staff member', all: staffRows, draw: filterStaff, ready: () => !!cache.staff,
    match: () => { const on = new Set($$('#m-staff .staff > li').filter(staffHit).map((li) => li.dataset.code)); return staffRows().filter((r) => on.has(r.id)); },
    acts: () => {
      const set = (active) => (id) => api('updateStaff', { code: id, active }), after = () => loadStaff();
      const back = (rows, active) => async () => { for (const r of rows) need(await set(active)(r.id)); };
      return [
        { k: 'off', label: 'Switch off', ing: 'Switching off', ed: 'switched off', from: (r) => r.active, call: each(set(false)), after, undo: (rows) => back(rows, true),
          say: () => 'They are signed out everywhere and cannot sign in until they are switched on again.' },
        { k: 'on', label: 'Switch on', ing: 'Switching on', ed: 'switched on', from: (r) => !r.active, call: each(set(true)), after, undo: (rows) => back(rows, false), say: () => 'They can sign in again.' },
        { k: 'delete', label: 'Delete', ing: 'Deleting', ed: 'deleted', bad: true, call: each((id) => api('deleteStaff', { code: id })), after,
          say: () => 'They can no longer sign in. Their registers and marks stay under their name.' }];
    } });
  const phoneRow = (p) => ({ id: p.admNo, name: p.name, sub: `${p.admNo} - ${p.classCode}` });
  Picks.on('phone', { root: '#phoneList', noun: 'phone', all: () => (cache.phones || []).map(phoneRow), match: () => phoneList().map(phoneRow), draw: drawPhones, ready: () => !!cache.phones,
    acts: () => [{ k: 'reset', label: 'Reset', ing: 'Resetting', ed: 'reset', bad: true, call: each((id) => api('resetPhone', { admNo: id })), after: () => loadPhones(),
      say: (rows) => `${them(rows, 'This phone stops', 'These phones stop')} checking in. The next phone or browser each student sets up becomes theirs. Their check-ins and evidence stay.` }] });

  /* ---------- HOD and MIS: saved registers of a class, to delete those marked by mistake (several at once) ---------- */
  const rg = { cls: '', unit: '', list: null };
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
  const regName = (r) => `${r.unitCode} - ${RG_DAY(r.date)} - ${r.kind === 'lesson' || /Attendance$/.test(r.period) ? r.period : `${r.kind === 'cat' ? 'CAT' : 'Extra'} - ${r.period}`}`;
  function regsList() {
    const list = rg.list || [];
    if (!list.length) return '<p class="muted">No registers for this class this term.</p>';
    const shown = Tables.slice('regsDel', Picks.only('reg') ? list.filter((r) => Picks.has('reg', r.id)) : list), off = Tables.offset('regsDel');
    return `<div class="pk-line">${Picks.head('reg', `<span role="status">${plural(list.length, 'register')}</span>`)}</div>
      <ul class="mlist">${shown.map((r, i) => `<li class="pickable" data-pktap>${r.signoff === 'approved' ? '<span class="pk-hit"></span>' : Picks.box('reg', r.id, regName(r))}
        <span class="mrow"><span><b>${off + i + 1}. ${esc(regName(r))}</b>
        <small>${esc(r.trainerName)} - ${r.present}/${r.total} present</small></span>
        ${r.signoff === 'approved' ? '<span class="pill synced">Approved</span>' : r.signoff === 'submitted' ? '<span class="pill pending">With the HOD</span>' : ''}</span></li>`).join('')}</ul>${Tables.bar('regsDel', Picks.only('reg') ? shown : list)}`;
  }
  const drawRegs = () => { const el = $('#rgList'); if (el) { el.innerHTML = regsList(); Picks.sync(); } };
  async function loadRegs() {
    rg.list = null;
    const el = $('#rgList'); if (!rg.cls || !el) { if (el) el.innerHTML = '<p class="muted">Choose a class to see its registers.</p>'; return; }
    el.innerHTML = '<p class="muted">Loading…</p>';
    try { rg.list = need(await api('sessionList', { classCode: rg.cls, unitCode: rg.unit })).sessions; Tables.reset('regsDel'); drawRegs(); }
    catch (e) { el.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }
  const regRows = () => (rg.list || []).filter((r) => r.signoff !== 'approved').map((r) => ({ id: r.id, name: regName(r), sub: `${rg.cls} - ${r.trainerName}` }));
  Picks.on('reg', { root: '#rgList', noun: 'register', all: regRows, match: regRows, draw: drawRegs, ready: () => !!rg.list,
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

  /* ---------- HOD: registers to approve ---------- */
  let soQuery = '', soSort = 'new', soShow = 'submitted', staffSort = 'name';
  /** The HOD approves the chosen registers with one PIN; each gets its own reference. */
  const soRow = (s) => ({ id: s.id, name: `${s.classCode} - ${s.unitCode}`, sub: `${s.unitName} - ${s.trainerName}` });
  const soWaiting = (list) => list.filter((s) => s.status === 'submitted').map(soRow);
  Picks.on('so', { root: '#soList', noun: 'register', all: () => soWaiting(cache.signoffs || []), match: () => soWaiting(soList()), draw: drawSignoffs, ready: () => !!cache.signoffs,
    acts: () => [{ k: 'approve', label: 'Approve', ing: 'Approving', ed: 'approved', main: true, pin: true, size: 10, after: () => { drawSignoffs(); refreshBadge(); },
      call: async (ids, { pin }) => {
        const r = Picks.need(await api('decideSignoffs', { ids, pin }));
        for (const s of r.signoffs) { const k = cache.signoffs.findIndex((x) => x.id === s.id); if (k >= 0) cache.signoffs[k] = s; }
        return { done: r.signoffs.map((s) => s.id), failed: failedOf(r) };
      },
      say: (rows) => `${them(rows, 'It gets', 'Each gets')} the comment "${OK_SAID.register}"` }] });
  const SO_SORT = {
    new: (a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)), old: (a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)),
    class: (a, b) => a.classCode.localeCompare(b.classCode) || a.unitCode.localeCompare(b.unitCode), unit: (a, b) => String(a.unitName || a.unitCode).localeCompare(String(b.unitName || b.unitCode)) || a.classCode.localeCompare(b.classCode),
    trainer: (a, b) => String(a.trainerName).localeCompare(String(b.trainerName)) || a.classCode.localeCompare(b.classCode) };
  async function loadSignoffs() {
    try {
      cache.signoffs = need(await api('signoffs')).signoffs;
      fill('m-signoffs', `<div class="list-tools"><input type="search" id="soSearch" class="so-search" placeholder="Search by class, unit or trainer" aria-label="Search registers to approve">
        <select id="soSort" aria-label="Sort"><option value="new">Newest first</option><option value="old">Oldest first</option><option value="class">Class</option><option value="unit">Unit</option><option value="trainer">Trainer</option></select>
        <select id="soStatus" aria-label="Status"></select></div><div id="soList"></div>`);
      $('#soSearch').value = soQuery; $('#soSort').value = soSort;
      drawSignoffs();
    } catch (e) { fill('m-signoffs', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  /** The registers that match the words typed and the status chosen, in the order chosen. */
  const soList = (show = soShow) => {
    if (Picks.only('so') && show) return cache.signoffs.filter((s) => Picks.has('so', s.id)).sort(SO_SORT[soSort]);
    const q = soQuery.trim().toLowerCase();
    return cache.signoffs.filter((s) => (!show || s.status === show) && (!q || [s.classCode, s.unitCode, s.unitName, s.trainerName].some((x) => String(x || '').toLowerCase().includes(q)))).sort(SO_SORT[soSort]);
  };
  function drawSignoffs() {
    const box = $('#soList'); if (!box) return;
    const list = Picks.only('so') ? soList('submitted') : soList(), any = soList('');
    $('#soStatus').innerHTML = '<option value="">All</option>' + [['submitted', 'To approve', 'a'], ['returned', 'Returned', 'r'], ['approved', 'Approved', 'g']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((s) => s.status === k).length}"${k === soShow ? ' selected' : ''}>${l}</option>`).join('');
    const item = (s) => `<li class="${s.status === 'submitted' ? 'pickable' : ''}">${s.status === 'submitted' ? Picks.box('so', s.id, `${s.classCode} ${s.unitCode}`) : ''}<button type="button" class="mrow" data-open="${esc(s.classCode)}|${esc(s.unitCode)}">
      <span><b>${esc(s.classCode)} - ${esc(s.unitCode)}</b><small>${esc(s.unitName)} - ${esc(s.trainerName)}</small></span>
      <span class="pill ${s.status === 'approved' ? 'synced' : s.status === 'returned' ? 'rejected' : 'pending'}">${s.status === 'submitted' ? 'Submitted ' + fmtShort(s.submittedAt) : s.status === 'approved' ? 'Approved' : 'Returned'}</span></button></li>`;
    const none = soQuery.trim() ? '<p class="muted">Nothing matches that search.</p>' : soShow && soShow !== 'submitted' ? '<p class="muted">Nothing here.</p>' : '<p class="muted">Nothing is waiting. Trainers submit their term registers from Reports.</p>';
    const page = Tables.slice('signoffs', list);
    box.innerHTML = list.length ? `<ul class="mlist">${page.map(item).join('')}</ul>${Tables.bar('signoffs', list)}` : none;
    Picks.sync();
  }

  /* ---------- marksheets: the Assessment Officer receives them, the HOD approves them (several at once) ---------- */
  const msRow = (m) => ({ id: m.id, name: `${m.classCode} - ${m.unitCode}`, sub: `${m.unitName} - ${m.preparedName}` });
  const msMine = (list) => (list || []).filter((m) => m.status === myStep()).map(msRow);
  Picks.on('ms', { root: '#m-marksheets .ms-out', noun: 'marksheet', all: () => msMine(cache.marksheets), match: () => msMine(msFound()), draw: drawMarksheets, ready: () => !!cache.marksheets,
    acts: () => {
      const keep = (r) => { for (const m of r.marksheets) { const k = cache.marksheets.findIndex((x) => x.id === m.id); if (k >= 0) cache.marksheets[k] = m; } };
      const after = () => { drawMarksheets(); refreshBadge(); };
      return hasRole('HOD') ? [{ k: 'approve', label: 'Approve', ing: 'Approving', ed: 'approved', main: true, pin: true, size: 10, after,
        call: async (ids, { pin }) => { const r = Picks.need(await api('msDecide', { ids, decision: 'approved', pin })); keep(r); return { done: r.marksheets.map((m) => m.id), failed: failedOf(r) }; },
        say: (rows) => `${them(rows, 'It gets', 'Each gets')} the comment "${OK_SAID.marksheet}"` }]
        : [{ k: 'receive', label: 'Mark as received', title: (c) => `Mark ${c} as received`, ing: 'Receiving', ed: 'received', main: true, size: 25, after,
          call: async (ids) => { const r = need(await api('msReceive', { ids })); keep(r); const ok = r.marksheets.filter((m) => m.status === 'received').map((m) => m.id); return { done: ok, failed: ids.filter((id) => !ok.includes(id)).map((id) => ({ id, error: 'It is no longer waiting to be received' })) }; },
          say: () => 'They go to the HOD for approval.' }];
    } });
  /** The marksheets that match the class, the unit and the words typed; with a status, only those in it. */
  const msFound = (show = msShow) => {
    if (Picks.only('ms') && show !== '') return (cache.marksheets || []).filter((m) => Picks.has('ms', m.id));
    const q = msQuery.trim().toLowerCase();
    return (cache.marksheets || []).filter((m) => (!msCls || m.classCode === msCls) && (!msUnit || m.unitCode === msUnit) && (!show || m.status === show)
      && (!q || `${m.classCode} ${m.unitCode} ${m.unitName} ${m.preparedName}`.toLowerCase().includes(q)));
  };
  let msShow = null;   // '' is "All"; null until the person's own step is known
  let msCls = '', msUnit = '', msQuery = '';   // the class / unit dropdowns in the marksheets window
  const MS_LABEL = { submitted: ['pending', 'To receive'], received: ['pending', 'To approve'], approved: ['synced', 'Approved'], returned: ['rejected', 'Returned'] };
  const myStep = () => (hasRole('HOD') ? 'received' : 'submitted');
  async function loadMarksheets() {
    try { cache.marksheets = need(await api('msList')).marksheets; drawMarksheets(); } catch (e) { fill('m-marksheets', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  function drawMarksheets() {
    const all = cache.marksheets || [], step = myStep();
    if (msShow === null) msShow = step;
    // The class / unit dropdowns list only what has actually been sent; the units narrow to the chosen class.
    const classList = [...new Set(all.map((m) => m.classCode))].sort((a, b) => a.localeCompare(b));
    if (msCls && !classList.includes(msCls)) msCls = '';
    const unitList = [...new Set(all.filter((m) => !msCls || m.classCode === msCls).map((m) => m.unitCode))].sort((a, b) => a.localeCompare(b));
    if (msUnit && !unitList.includes(msUnit)) msUnit = '';
    const any = msFound('');
    const list = Tables.sort('marksheets', Picks.only('ms') ? msFound('picked') : msFound(),
      { cls: (m) => `${m.classCode} ${m.unitCode}`, unit: (m) => `${m.unitName || m.unitCode} ${m.classCode}`, trainer: (m) => `${m.preparedName} ${m.classCode}` }, 'cls');
    const picker = `<div class="ms-pick">
      <label class="small">Class <select id="msClass" aria-label="Class"><option value="">All classes</option>${classList.map((c) => `<option value="${esc(c)}"${c === msCls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="small">Unit <select id="msUnit" aria-label="Unit"><option value="">All units</option>${unitList.map((u) => `<option value="${esc(u)}"${u === msUnit ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
      <input type="search" id="msSearch" placeholder="Search class, unit or trainer" aria-label="Search marksheets" value="${esc(msQuery)}">
      <select id="msStatus" aria-label="Status"><option value="">All</option>${[['submitted', 'To receive', 'n'], ['received', 'To approve', 'a'], ['returned', 'Returned', 'r'], ['approved', 'Approved', 'g']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((m) => m.status === k).length}"${k === msShow ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`;
    fill('m-marksheets', `<p class="muted small help">Trainers send their marksheets from Reports - Marks. Open one to review its marks and ${hasRole('HOD') ? 'approve' : 'receive'} it here - the latest marks show, including any the trainer changed after sending.</p>
      ${picker}
      <div class="ms-out">
      ${list.length ? `<ul class="mlist">${list.map((m) => { const [c, l] = MS_LABEL[m.status] || ['pending', m.status]; return `<li class="${m.status === step ? 'pickable' : ''}">
        ${m.status === step ? Picks.box('ms', m.id, `${m.classCode} ${m.unitCode}`) : ''}
        <button type="button" class="mrow" data-msreview="${esc(m.classCode)}|${esc(m.unitCode)}"><span><b>${esc(m.classCode)} - ${esc(m.unitCode)}</b>
        <small>${esc(m.unitName)} - prepared by ${esc(m.preparedName)}${m.receivedName ? ' - received by ' + esc(m.receivedName) : ''}${m.approvedName ? ' - approved by ' + esc(m.approvedName) : ''}</small></span>
        <span class="pill ${c}">${l}</span></button></li>`; }).join('')}</ul>` : '<p class="muted">Nothing here.</p>'}</div>`);
    Picks.sync();
  }
  /** Review one marksheet inside this window (no jump to the Marks tab): its current marks, then receive or approve it. */
  async function openMarksheetReview(cls, unit) {
    const m = (cache.marksheets || []).find((x) => x.id === `${cls}|${unit}`);
    if (!m) { toast('That marksheet has not been sent', 'err'); return; }
    const head = `<div class="scan-head"><strong>${esc(cls)} - ${esc(unit)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div>`;
    dialog(`${head}<p class="muted">Loading the marks…</p>`);
    try {
      const data = await Marks.dataFor(cls, unit);
      if (!$('#adminDialog').open) return;
      const [c, l] = MS_LABEL[m.status] || ['pending', m.status];
      const who = [m.preparedName && `Prepared by ${esc(m.preparedName)}`, m.receivedName && `received by ${esc(m.receivedName)}`, m.approvedName && `approved by ${esc(m.approvedName)}`].filter(Boolean).join(' - ');
      const canReceive = (hasRole('HOD') || hasRole('IAO')) && m.status === 'submitted';
      const canDecide = hasRole('HOD') && m.status === 'received';
      $('#adminDialogBody').innerHTML = `${head}
        <p><span class="pill ${c}">${l}</span> <span class="small">${who}</span></p>
        ${m.comment && m.status === 'returned' ? `<p class="so-quote small"><b>Comment:</b> ${esc(m.comment)}</p>` : ''}
        <div class="ms-review">${Marks.printHtml(data)}</div>
        ${canReceive ? `<div class="row-actions"><button type="button" class="btn primary" data-msreact="receive" data-id="${esc(m.id)}">Mark as received</button></div>` : ''}
        ${canDecide ? `<label>HOD's comment<textarea id="msrComment" rows="2" placeholder="Left empty: ${esc(OK_SAID.marksheet)}"></textarea></label>
          <div class="row-actions"><button type="button" class="btn primary" data-msreact="approved" data-id="${esc(m.id)}">Approve marksheet</button>
          <button type="button" class="btn" data-msreact="returned" data-id="${esc(m.id)}">Return to trainer</button></div>` : ''}
        ${!canReceive && !canDecide ? `<p class="muted small">This marksheet is read-only for you here.</p>` : ''}`;
    } catch (e) { if ($('#adminDialog').open) $('#adminDialogBody').innerHTML = `${head}<p class="err-text">${esc(e.message)}</p>`; }
  }
  /** Receive, approve or return the open marksheet, then close the review and refresh the list. */
  async function reviewMarksheet(action, id, btn) {
    btn.disabled = true;
    try {
      let r;
      if (action === 'receive') r = await api('msReceive', { id });
      else {
        const comment = $('#msrComment')?.value.trim() || '';
        if (action === 'returned' && !comment) { toast('Write what needs fixing, then return it', 'err'); btn.disabled = false; return; }
        r = action === 'approved' ? await withPin('Approve this marksheet', (pin) => api('msDecide', { id, decision: 'approved', comment, pin }))
          : await api('msDecide', { id, decision: 'returned', comment });
        if (!r) { btn.disabled = false; return; }
      }
      need(r);
      const m = r.marksheet || r.marksheets?.[0];
      if (m) { const k = cache.marksheets.findIndex((x) => x.id === m.id); if (k >= 0) cache.marksheets[k] = m; }
      toast(action === 'receive' ? 'Received' : action === 'approved' ? 'Marksheet approved' : 'Returned to the trainer', 'ok');
      closeDialog(); drawMarksheets(); refreshBadge();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  }
  /* ---------- class units: the HOD sees who is behind first; the MIS Officer finds a class unit to work on ---------- */
  let ovTerm = '';
  const ov = { q: '', cls: '', who: '', show: '' };
  const ovKey = (r) => `${r.classCode}|${r.unitCode}`;
  async function loadOverview() {
    try {
      cache.overview = hasRole('HOD') ? need(await api('overview', ovTerm ? { termId: ovTerm } : {})) : { term: state.meta.term, plain: true };
      Tables.reset('overview');
      drawOverview();
    } catch (e) { failed('m-overview', e); }
  }
  const ovAll = () => (cache.overview.plain ? state.units.map((u) => ({ classCode: u.classCode, unitCode: u.code, unitName: u.name, trainerName: u.trainerName || '' })) : cache.overview.rows);
  const isBehind = (r) => r.lessons < r.due - 1;
  const ovRows = (show = ov.show) => { const hit = words(ov.q); if (Picks.only('cu') && show !== '') return ovAll().filter((r) => Picks.has('cu', ovKey(r))); return ovAll().filter((r) => (!ov.who || r.trainerName === ov.who) && (!ov.cls || r.classCode === ov.cls) && (!show || (show === 'behind') === isBehind(r)) && hit(r.classCode, r.unitCode, r.unitName, r.trainerName)); };
  function drawOverview() {
    const o = cache.overview; if (!o || !$('#m-overview')) return;
    if (!o.term) { fill('m-overview', `<p class="muted">${hasRole('MIS') ? 'Set up the term first, under Term.' : 'The MIS Officer has not set up the term yet.'}</p>`); return; }
    if (!ovAll().length && !ovTerm) { fill('m-overview', '<p class="muted">Class units show here once the trainer loading is uploaded.</p>'); return; }
    const past = o.plain ? [] : (state.meta.terms || []).filter((x) => x.id !== state.meta.term?.id), classes = [...new Set(ovAll().map((r) => r.classCode))].sort(), whos = [...new Set(ovAll().map((r) => r.trainerName).filter(Boolean))].sort();
    fill('m-overview', `${o.plain ? '' : `<p class="muted m-now">${esc(o.term.name)} - ${ovTerm ? 'ended' : `Week ${o.week} of 12`}</p>`}
      <div class="list-tools ov-tools"><input type="search" id="ovSearch" placeholder="Find a class, unit or trainer" aria-label="Find a class, unit or trainer" value="${esc(ov.q)}">
        <select id="ovClass" aria-label="Class"><option value="">All classes</option>${classes.map((c) => `<option${c === ov.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <select id="ovWho" aria-label="Trainer"><option value="">All trainers</option>${whos.map((c) => `<option${c === ov.who ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        ${past.length ? `<select id="ovTerm" aria-label="Earlier term"><option value="">This term</option>${past.map((x) => `<option value="${esc(x.id)}"${x.id === ovTerm ? ' selected' : ''}>${esc(x.duration || x.name)}</option>`).join('')}</select>` : ''}
        ${o.plain ? '' : '<select id="ovStatus" aria-label="Registers"></select>'}</div>
      <div id="ovList"></div>`);
    drawOvList();
  }
  function drawOvList() {
    const el = $('#ovList'); if (!el) return;
    const plain = cache.overview.plain, any = ovRows(''), behind = any.filter(isBehind).length;
    if (!plain) $('#ovStatus').innerHTML = `<option value="">All</option>${[['behind', 'Behind', 'a', behind], ['ok', 'Up to date', 'g', any.length - behind]].map(([k, l, c, n]) => `<option value="${k}" data-c="${c}" data-n="${n}"${k === ov.show ? ' selected' : ''}>${l}</option>`).join('')}`;
    const list = Tables.sort('overview', ovRows(Picks.only('cu') ? 'picked' : ov.show).sort((a, b) => a.classCode.localeCompare(b.classCode) || a.unitName.localeCompare(b.unitName)),
      { behind: (r) => (isBehind(r) ? r.due - r.lessons : 0), cls: (r) => r.classCode, unit: (r) => r.unitName, trainer: (r) => r.trainerName, last: (r) => r.last || '0', pct: (r) => r.pct }, plain ? 'cls' : '-behind');
    el.innerHTML = list.length ? `<ul class="mlist">${Tables.slice('overview', list).map((r) => line(`data-ovopen="${esc(r.classCode)}|${esc(r.unitCode)}"`, r.unitName || r.unitCode, `${r.classCode} - ${r.trainerName || 'no trainer'}`,
      plain ? '' : `<span class="ml-x">${r.last ? `Last marked ${fmtShort(r.last)}` : 'Not marked yet'}</span><span class="ml-x">${r.pct === null ? '' : `${r.pct}% attendance`}</span><span${isBehind(r) ? ' class="warn-text"' : ''}>${r.lessons} of ${r.due}<small>${isBehind(r) ? `${r.due - r.lessons} behind` : 'marked'}</small></span>`, ovTerm ? '' : Picks.box('cu', ovKey(r), `${r.unitName}, ${r.classCode}`))).join('')}</ul>${Tables.bar('overview', list)}`
      : `<p class="muted">${ov.show === 'behind' && !ov.q && !ov.cls && !ov.who ? 'Nobody is behind.' : 'Nothing matches.'}</p>`;
    Picks.sync();
  }
  /** One class unit: its figures, its students' attendance, and what can be done with it. */
  async function openUnitWin(key) {
    const r = ovAll().find((x) => `${x.classCode}|${x.unitCode}` === key); if (!r) return;
    const plain = cache.overview.plain;
    win(r.unitName || r.unitCode, `${esc(r.classCode)} - ${esc(r.unitCode)} - ${esc(r.trainerName || 'no trainer')}`, `${ovTerm ? '' : `<div class="win-acts"><button type="button" class="btn primary" data-open="${esc(key)}">Open the report</button>
        ${window.Candidates?.allowed() ? `<button type="button" class="btn" data-ovcand="${esc(key)}">Who can sit</button>` : ''}${window.Bulk?.allowed() ? `<button type="button" class="btn" data-ovfiles="${esc(key)}">Make files</button>` : ''}</div>`}
      ${plain ? '' : facts([['Lessons marked', `<span${isBehind(r) ? ' class="warn-text"' : ''}>${r.lessons} of ${r.due}</span>`], ['Last marked', r.last ? fmtShort(r.last) : 'Not yet'], ['Attendance', r.pct === null ? 'None yet' : `${r.pct}%`], ['Term register', r.signoff ? esc(SIGNED[r.signoff] || r.signoff) : 'Not sent']])}
      <div id="ovStudents" data-key="${esc(key)}"></div>`);
    if (plain || ovTerm || state.reportTerm) return;
    try {
      const { r: rep } = await reportFor(r.classCode, r.unitCode), at = $('#ovStudents');
      if (!at || at.dataset.key !== key || !rep.list.some((x) => pctOf(x) !== null)) return;
      const low = Number(state.settings.threshold || 75);
      at.innerHTML = `<ul class="mlist m-plain">${rep.list.map((x) => ({ x, p: pctOf(x) })).sort((a, b) => (a.p ?? 101) - (b.p ?? 101)).map(({ x, p }) => `<li class="ml-row"><span class="ml-t"><b>${esc(x.name)}</b><small>${esc(x.admNo)}</small></span><span class="ml-v${p !== null && p < low ? ' err-text' : ''}">${p === null ? '–' : `${p}%`}</span></li>`).join('')}</ul>`;
    } catch { /* offline or not marked: the figures above are enough */ }
  }
  // Files are made from this term's registers and marks, so an earlier term's list has no tick boxes.
  const ovPick = (list) => (ovTerm ? [] : list.map((r) => ({ id: ovKey(r), name: `${r.unitName || r.unitCode} - ${r.classCode}` })));
  Picks.on('cu', { root: '#ovList', noun: 'class unit', all: () => ovPick(ovAll()), match: () => ovPick(ovRows(Picks.only('cu') ? 'picked' : ov.show)), draw: drawOvList, ready: () => !!cache.overview?.term,
    acts: () => [{ k: 'make', label: 'Make files', main: true, open: (rows) => Bulk.ask(rows.map((r) => r.id)) }] });
  const SIGNED = { submitted: 'With the HOD', approved: 'Approved', returned: 'Returned' };
  const pctOf = (x) => (Number.isFinite(x.pct) ? Math.round(x.pct) : null);

  function openReport(key) {
    const [cls, unit] = key.split('|');
    closeDialog();
    window.openReport(cls, unit);
  }

  /* ---------- requests (MIS decides, HOD sees) ---------- */
  async function loadRequests() {
    try {
      cache.requests = need(await api('requests')).requests;
      drawRequests();
    } catch (e) { fill('m-requests', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  function drawRequests() {
    const pending = cache.requests.filter((r) => r.status === 'pending');
    const decided = cache.requests.filter((r) => r.status !== 'pending').slice(0, 30);
    // The MIS Officer decides every request; the HOD decides moves between streams of one class.
    const can = hasRole('MIS'), shown = Picks.only('req') ? pending.filter((r) => Picks.has('req', r.id)) : pending;
    const item = (r) => `<li class="req" data-id="${esc(r.id)}">
      ${r.status === 'pending' && canMove(r) ? Picks.box('req', r.id, r.name) : ''}<div><b>${esc(r.name)}</b> <span class="tadm">${esc(r.admNo)}</span>
        <small>${esc(r.classCode)} - added by ${esc(r.requestedBy)} ${r.requestedAt ? fmtShort(r.requestedAt) : ''}${r.reason ? ' - ' + esc(r.reason) : ''}</small>
        ${r.existing ? `<small class="warn-text">Already on the list of ${esc(r.existing.classCode)} as ${esc(r.existing.name)}${r.existing.active ? '' : ' (withdrawn)'}</small>` : ''}
        ${r.status !== 'pending' ? `<small>${esc(r.status)}${r.mergedInto ? ' into ' + esc(r.mergedInto) : ''}${r.note ? ' - ' + esc(r.note) : ''}</small>` : ''}</div>
      ${canMove(r) && r.status === 'pending' ? `<div class="req-actions"><button type="button" class="btn small" data-decide="approve">${r.existing ? 'Move here' : 'Approve'}</button>
        ${can ? '<button type="button" class="btn small" data-decide="merge">Same student as...</button>' : ''}<button type="button" class="btn small danger" data-decide="reject">Reject</button></div>` : ''}</li>`;
    const many = pending.filter(canMove).length > 1;
    fill('m-requests', (many ? `<div class="pk-line">${Picks.head('req', `<span role="status">${plural(shown.length, 'student')}</span>`)}</div>` : '') + (pending.length ? `<ul class="mlist reqs">${shown.map(item).join('')}</ul>` : '<p class="muted">No students are waiting. When a trainer adds a student while marking, they appear here.</p>')
      + (decided.length ? `<details class="mdone"><summary>Decided recently (${decided.length})</summary><ul class="mlist reqs">${decided.map(item).join('')}</ul></details>` : ''));
    Picks.sync();
  }

  async function decide(id, decision) {
    const r = cache.requests.find((x) => x.id === id); if (!r) return;
    if (decision === 'merge') {
      const others = state.trainees.filter((t) => t.classCode === r.classCode && t.active !== false);
      dialog(`<div class="scan-head"><strong>Same student as...</strong><button type="button" class="btn small ghost" data-close>Cancel</button></div>
        <p class="muted small">Use this when ${esc(r.name)} (${esc(r.admNo)}) was a typo or duplicate. Their marks move to the student you choose.</p>
        <label>Student on the ${esc(r.classCode)} list<select id="mergeInto">${others.map((t) => `<option value="${esc(t.admNo)}">${esc(t.name)} - ${esc(t.admNo)}</option>`).join('')}</select></label>
        <button type="button" class="btn danger solid big" id="mergeGo" data-id="${esc(id)}">Merge</button>`);
      return;
    }
    if (decision === 'reject' && !confirm(`Reject ${r.name}? They will be left out of ${r.classCode}'s registers and reports.`)) return;
    try {
      need(await api('decideRequest', { id, decision }));
      toast(decision === 'approve' ? `${r.name} added to ${r.classCode}` : `${r.name} rejected`, 'ok');
      await loadRequests();
      pullRoster({ silent: true });
      refreshBadge();
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ---------- MIS: term ---------- */
  function termHtml() {
    const t = state.meta.term;
    const weeks = state.meta.weeks || [];
    return `${t ? `<p class="term-now">Current term: <b>${esc(t.duration || t.name)}</b></p>
      <ol class="weeks">${weeks.map((w, i) => `<li><b>Week ${i + 1}</b> ${fmtShort(w)}</li>`).join('')}</ol>` : '<p class="muted">No term is set up. Trainers can mark, but registers are not tied to weeks until you set the term.</p>'}
      <details ${t ? '' : 'open'}><summary>${t ? 'Change the term or start a new one' : 'Set up the term'}</summary>
      <form id="termForm" class="termform">
        <div class="grid2">
          <label>Term name<input id="tName" required placeholder="Term 3 2026" value="${esc(t?.name || '')}"></label>
          <label>Code<input id="tId" placeholder="2026-T3" value="${esc(t?.id || '')}"></label>
        </div>
        <div class="grid2">
          <label>Duration (as printed on registers)<input id="tDur" placeholder="Sep - Dec 2026" value="${esc(t?.duration || '')}"></label>
          <label>First teaching day<input id="tStart" type="date" required value="${esc(t?.startDate || '')}"></label>
        </div>
        <div class="grid2">
          <label>Assessment series (printed on marksheets)<input id="tSeries" placeholder="Nov/Dec 2026" value="${esc(t?.series || '')}"></label>
          <label>Hours per lesson (for the register's hours)<input id="tHours" type="number" min="0.5" max="8" step="0.25" placeholder="1.5" value="${t?.lessonHours ?? ''}"></label>
        </div>
        <label>Break weeks (no teaching), any day in each week<span id="tBreaks" class="breaks">${(t?.breaks || []).map((b) => `<input type="date" value="${esc(b)}">`).join('')}<input type="date"></span></label>
        <p class="muted small help">Every term has 12 teaching weeks; break weeks are skipped. Saving a new code starts a new term and closes the old one.</p>
        <button class="btn primary">Save term</button>
      </form></details>`;
  }
  async function saveTerm(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button.primary');
    busy(btn, true, 'Saving…');
    try {
      const breaks = $$('#tBreaks input').map((i) => i.value).filter(Boolean);
      const termId = $('#tId').value.trim(), cur = state.meta.term;
      if (cur && termId && termId !== cur.id && !confirm(`Starting ${$('#tName').value.trim() || 'a new term'} ends ${cur.name}. Every student is marked inactive until their class list for the new term is uploaded - the upload brings them back, with their marks and evidence. Continue?`)) return;
      const res = need(await api('saveTerm', { name: $('#tName').value.trim(), termId, duration: $('#tDur').value.trim(), startDate: $('#tStart').value, breaks, lessonHours: Number($('#tHours').value) || null, series: $('#tSeries').value.trim() }));
      const last = res.weeks.length;
      if (res.ended) toast(`${res.ended} ended: ${res.inactive} student${res.inactive === 1 ? '' : 's'} inactive until the new class lists are uploaded`, 'ok');
      toast(`${res.term.name} saved: week 1 starts ${fmtShort(res.weeks[0])}, week ${last} starts ${fmtShort(res.weeks[last - 1])}`, 'ok');
      await pullRoster({ silent: true });
      $('#m-term') && replaceBody($('#m-term'), termHtml());
    } catch (err) { toast(err.message, 'err'); }
    finally { busy(btn, false); }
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
        <button type="button" class="btn primary" id="uploadLoading" ${t ? '' : 'disabled'}>${t ? `Upload loading for ${esc(t.name)}` : 'Set up the term first'}</button></div>`;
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
    box.innerHTML = `<p>${rows.length} class units - ${classes.size} classes - ${trainers.size} trainers teaching - ${L.trainers.length} on the trainers list - ${rows.reduce((a, r) => a + r.hoursPerWeek, 0)} hours a week${left ? ` <span class="muted">(${left} class unit${left === 1 ? '' : 's'} of other departments left out)</span>` : ''}</p>
        ${(() => { const j = rows.filter((r) => r.classCode.includes(',')), s = new Set(rows.filter((r) => r.classCode.includes('/') && !r.classCode.includes(',')).map((r) => r.classCode));
          return j.length || s.size ? `<p class="muted small">${j.length ? `${j.length} unit${j.length === 1 ? ' is' : 's are'} taught to classes together (a comma, e.g. <i>${esc(j[0].classCode)}</i>): each class gets the unit and its trainer marks them as one lesson. ` : ''}${s.size ? `${s.size} class${s.size === 1 ? '' : 'es'} with a slash (e.g. <i>${esc([...s][0])}</i>) ${s.size === 1 ? 'is' : 'are'} one class for every unit.` : ''}</p>` : ''; })()}
        <div class="table-wrap"><table class="report-table"><thead><tr><th>Class</th><th>Unit</th><th>Trainer</th><th class="num">Lessons/wk</th><th class="num">Hrs/wk</th></tr></thead>
        <tbody>${rows.slice(0, 6).map((r) => `<tr><td>${esc(r.classCode)}</td><td>${esc(r.unitCode)} - ${esc(r.unitName)}</td><td>${esc(r.trainerName)}</td><td class="num">${r.lessonsPerWeek}</td><td class="num">${r.hoursPerWeek}</td></tr>`).join('')}
        ${rows.length > 6 ? `<tr><td colspan="5" class="muted">…and ${rows.length - 6} more</td></tr>` : ''}</tbody></table></div>`;
  }
  async function uploadLoading(btn) {
    if (!loadingPreview) return;
    busy(btn, true, 'Uploading…');
    try {
      const res = need(await api('uploadLoading', { rows: loadingRows(), trainers: loadingPreview.trainers }));
      const archived = res.archivedClasses?.length || 0;
      toast(`Loading saved: ${res.rows} class units (${res.newUnits} new, ${res.continuing} carrying on), ${res.trainers} trainers${res.newStaff ? ` (${res.newStaff} new - issue their PINs under Staff)` : ''}${archived ? ` - ${archived} class${archived === 1 ? '' : 'es'} archived` : ''}`, 'ok');
      loadingPreview = null;
      await pullRoster({ silent: true });
      replaceBody($('#m-loading'), loadingHtml());
      if (res.finished?.length) $('#m-loading').insertAdjacentHTML('beforeend', fold('finishedUnits', `Finished last term - not in this loading (${res.finished.length})`,
        `<ul class="mlist">${res.finished.map((u) => `<li><span><b>${esc(u.classCode)} - ${esc(u.unitCode)}</b><small>${esc(u.unitName)}</small></span></li>`).join('')}</ul>`));
      if (archived) $('#m-loading').insertAdjacentHTML('beforeend', fold('archivedClasses', `Archived - gone from this loading (${archived})`,
        `<p class="muted small">These classes were in the term's earlier loading but not in this one, so they were archived. Their registers and marks are kept; restore a class under Classes if it was dropped by mistake.</p>
        <ul class="mlist">${res.archivedClasses.map((c) => `<li><span><b>${esc(c)}</b></span></li>`).join('')}</ul>`));
      drawClasses();
      loadStaff();
    } catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  /* ---------- MIS: class lists ---------- */
  function classGroups() {
    const groups = new Map();
    for (const c of state.classes) {
      const g = c.misClass || '';
      if (!g) continue;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(c.code);
    }
    return groups;
  }
  let clsQ = '';
  function drawClasses() { drawClasses(); drawClassList(); }
  function drawClassList() {
    const el = $('#clsList'); if (!el) return;
    const n = new Map(); for (const t of state.trainees) if (t.active !== false) n.set(t.classCode, (n.get(t.classCode) || 0) + 1);
    const hit = words(clsQ), all = Tables.sort('classes', [...classGroups().entries()].filter(([g, codes]) => hit(g, ...codes)).map(([g, codes]) => ({ g, codes, n: codes.reduce((a, c) => a + (n.get(c) || 0), 0) })), { g: (x) => x.g, n: (x) => x.n }, 'g');
    $('#clsAlso').innerHTML = also(clsQ, 'cls');
    el.innerHTML = all.length ? `<ul class="mlist">${Tables.slice('classes', all).map((x) => line(`data-group="${esc(x.g)}"`, x.g, x.codes.length > 1 ? x.codes.map((c) => `${c.split(' ').pop()} ${n.get(c) || 0}`).join(' - ') : x.codes[0] === x.g ? '' : x.codes[0], plural(x.n, 'student'))).join('')}</ul>${Tables.bar('classes', all)}` : `<p class="muted">${clsQ ? 'No class matches.' : 'No classes yet. Tap Add, then Class lists.'}</p>`;
  }
  function classesHtml() {
    const count = (code) => state.trainees.filter((t) => t.classCode === code && t.active !== false).length;
    return `<p class="muted help">Upload the class registers from the MIS system (PDF, or the same register saved as Excel). New students are added; nobody is removed without your say.</p>
      <p class="muted help">Registration codes are the CDACC codes on the marksheets: upload any Excel or CSV with admission numbers and codes (a filled marksheet works). Trainers can enter marks before this.</p>
      <p id="regResult" class="small" role="status"></p>
      <div id="classImports">${classImports.map(importCard).join('')}</div>
      <div class="list-tools cls-tools"><input type="search" id="clsSearch" placeholder="${FINDALL()}" aria-label="${FINDALL()}" value="${esc(clsQ)}"></div>
      <div id="clsAlso"></div><div id="clsList"></div>
      ${(() => {
        const arch = archivedGroups();
        return arch.length ? fold('archived', `Archived classes (${arch.length})`, `<ul class="mlist archived-list">${arch.map((g) => `<li><span><b>${esc(g.label)}</b>
          <small>${plural(g.students, 'student')} - archived ${esc(fmtShort(g.at))}${g.by ? ' by ' + esc(g.by) : ''}</small></span>
          <span class="st-actions"><button type="button" class="btn small" data-restore="${esc(g.label)}">Bring back</button>
          <button type="button" class="btn small danger" data-delete="${esc(g.label)}">Delete…</button></span></li>`).join('')}</ul>`) : '';
      })()}
      ${(() => {
        const empty = state.classes.filter((c) => state.units.some((u) => u.classCode === c.code) && !/[,/]/.test(c.code) && !count(c.code)).map((c) => c.code).sort();
        return empty.length ? `<details class="mdone"><summary>${empty.length} classes in the loading have no students yet</summary><p class="small">${empty.map(esc).join(' - ')}</p>
          <p class="muted small">Trainers see an empty register for these. Upload their class lists and tick the matching stream.</p></details>` : '';
      })()}`;
  }

  function importCard(imp, i) {
    const loaded = state.classes.filter((c) => state.units.some((u) => u.classCode === c.code) || c.misClass).map((c) => c.code).sort();
    const d = imp.diff;
    const box = (list) => list.map((c) => `<label class="check"><input type="checkbox" value="${esc(c)}" ${imp.streams.includes(c) ? 'checked' : ''}>${esc(c)}</label>`).join('');
    const streamsBox = `<fieldset class="streams"><legend>Streams in the loading (students are split between the ticked ones)</legend>
      ${loaded.length ? box(loaded.filter((c) => imp.streams.includes(c)))
        + `<details class="more"><summary>${imp.streams.length ? 'Other classes' : 'Choose the classes'} (${loaded.length - imp.streams.length})</summary>${box(loaded.filter((c) => !imp.streams.includes(c)))}</details>`
        : '<p class="muted small">Upload the loading first so the class can be linked to its streams.</p>'}</fieldset>`;
    let diff = '';
    if (d) {
      const split = Object.entries(d.byStream).map(([s, n]) => `${esc(s.split(' ').pop())}: ${n}`).join(' - ');
      diff = `<div class="diff">
        <p class="d-add"><b>${d.added.length}</b> new student(s)${d.added.length ? ' → ' + Object.entries(d.added.reduce((m, a) => { m[a.classCode] = (m[a.classCode] || 0) + 1; return m; }, {})).map(([s, n]) => `${esc(s.split(' ').pop())} ${n}`).join(', ') : ''}</p>
        <p><b>${d.unchanged}</b> already on the list</p>
        ${d.confirmed.length ? `<p class="d-add"><b>${d.confirmed.length}</b> added by trainers and confirmed by this list</p>` : ''}
        ${d.moved.length ? `<p class="warn-text"><b>${d.moved.length}</b> moving from another class: ${d.moved.slice(0, 3).map((m) => `${esc(m.name)} (${esc(m.from)})`).join(', ')}${d.moved.length > 3 ? '…' : ''}</p>` : ''}
        ${d.renamed.length ? `<label class="check"><input type="checkbox" class="useNew" ${imp.useNewNames ? 'checked' : ''}>Use this list's spelling for ${d.renamed.length} name(s): ${d.renamed.slice(0, 2).map((r) => `${esc(r.old)} → ${esc(r.name)}`).join('; ')}${d.renamed.length > 2 ? '…' : ''}</label>` : ''}
        ${d.missing.length ? `<fieldset class="missing"><legend>${d.missing.length} on the app's list but not in this file. Tick anyone who has left:</legend>
          ${d.missing.map((m) => `<label class="check"><input type="checkbox" class="wd" value="${esc(m.admNo)}" ${imp.withdraw.includes(m.admNo) ? 'checked' : ''}>${esc(m.name)} <span class="tadm">${esc(m.admNo)} - ${esc(m.classCode)}</span></label>`).join('')}</fieldset>` : ''}
        ${placementHtml(imp)}
        <p class="muted small">After saving: ${split}</p></div>`;
    }
    return `<div class="card import" data-i="${i}">
      <div class="import-head"><b>${esc(imp.fileName)}</b><button type="button" class="btn small ghost" data-remove>Remove</button></div>
      <div class="grid2"><label>Class code (MIS)<input class="misCode" value="${esc(imp.misClass)}"></label><label>Duration<input value="${esc(imp.duration)}" disabled></label></div>
      <p class="muted small">${plural(imp.students.length, "student")} read - first: ${esc(imp.students[0].name)} (${esc(imp.students[0].admNo)})</p>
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
      <ol class="pl-list">${d.plan.map((p, k) => `<li data-k="${k}" data-q="${esc((p.name + ' ' + p.admNo).toLowerCase())}">
        <span class="pl-who"><b>${esc(p.name)}</b><small>${esc(p.admNo)}${p.isNew ? ' - new' : p.from && !imp.streams.includes(p.from) ? ` - now in ${esc(p.from)}` : ''}</small></span>
        <span class="seg">${imp.streams.map((st) => `<button type="button" data-to="${esc(st)}" aria-pressed="${p.to === st}" title="${esc(st)}">${esc(lab[st])}</button>`).join('')}</span></li>`).join('')}</ol></div>`;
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
    imp.withdraw = [...card.querySelectorAll('.wd:checked')].map((x) => x.value);
    imp.useNewNames = !!card.querySelector('.useNew')?.checked;
    return imp;
  }
  async function addClassFiles(files) {
    for (const f of files) {
      try {
        const r = await Imports.classList(f);
        const codes = state.classes.map((c) => c.code);
        const linked = state.classes.filter((c) => c.misClass && c.misClass === r.misClass).map((c) => c.code);
        classImports.push({ ...r, streams: linked.length ? linked : Imports.suggestStreams(r.misClass, codes), withdraw: [], useNewNames: false, diff: null });
      } catch (e) { toast(`${f.name}: ${e.message}`, 'err'); }
    }
    $('#classImports').innerHTML = classImports.map(importCard).join('');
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
        drawClasses();
        loadRequests();
      } else {
        imp.diff = res;
        card.outerHTML = importCard(imp, Number(card.dataset.i));
      }
    } catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  async function showGroup(group) {
    dialog(`<div class="scan-head"><strong>${esc(group)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div><p class="muted">Loading…</p>`);
    try {
      const res = need(await api('students', { misClass: group }));
      const streams = classGroups().get(group) || [];
      const list = res.students.sort((a, b) => a.name.localeCompare(b.name));
      if (grpName !== group) Picks.clear('stu');
      grpName = group; grpList = list;
      const connN = list.filter((s) => s.connected).length;
      $('#adminDialogBody').innerHTML = `<div class="scan-head"><strong>${esc(group)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div>
        <input type="search" id="grpSearch" placeholder="Search name or admission no." aria-label="Search students">
        <div class="chips" role="group" aria-label="Filter by college email"><span class="muted small">College email:</span>
          <button type="button" class="chipbtn${grpConn === '' ? ' on' : ''}" data-grpconn="">All</button>
          <button type="button" class="chipbtn${grpConn === 'yes' ? ' on' : ''}" data-grpconn="yes">Connected <span class="n">${connN}</span></button>
          <button type="button" class="chipbtn${grpConn === 'no' ? ' on' : ''}" data-grpconn="no">Not connected <span class="n">${list.length - connN}</span></button></div>
        ${list.length ? `<div class="pk-line">${Picks.head('stu', '<span role="status" data-pkn="stu"></span>')}</div>` : ''}
        <ul class="mlist students">${list.map((s) => `<li data-adm="${esc(s.admNo)}" data-q="${esc((s.name + ' ' + s.admNo).toLowerCase())}" data-conn="${s.connected ? 'yes' : 'no'}" class="${s.status !== 'active' ? 'gone' : ''}">
          ${Picks.box('stu', s.admNo, s.name)}<span><b>${esc(s.name)}</b> <span class="pill ${s.connected ? 'synced' : 'pending'}" title="College Google account ${s.connected ? 'connected' : 'not connected yet'}">Email: ${s.connected ? 'Yes' : 'No'}</span><small>${esc(s.admNo)}${s.status !== 'active' ? ' - ' + esc(s.status === 'inactive' ? 'not on this term\'s list yet' : s.status) : ''}</small>
          ${s.terms?.length ? `<small class="muted">Terms: ${s.terms.map((t) => esc(`${t.term}${t.classCode !== s.classCode ? ' (' + t.classCode + ')' : ''}`)).join(' - ')}</small>` : ''}</span>
          <span class="st-actions"><label class="check small"><input type="checkbox" data-rep="${esc(s.admNo)}"${s.rep ? ' checked' : ''}> Class rep</label><select class="moveTo" aria-label="Stream for ${esc(s.name)}">${streams.map((c) => `<option ${c === s.classCode ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <button type="button" class="btn small" data-status="${s.status === 'active' ? 'withdrawn' : 'active'}">${s.status === 'active' ? 'Withdraw' : 'Restore'}</button>
          ${hasRole('MIS') ? `<button type="button" class="btn small ghost danger-text" data-delstudent="${esc(s.admNo)}" data-name="${esc(s.name)}">Delete</button>` : ''}</span></li>`).join('')}</ul>`;
      if (hasRole('MIS')) {
        $('#adminDialogBody').insertAdjacentHTML('beforeend', `<div class="archive-row"><p class="muted small">Finished with this class? Archiving hides it, its students and its loading from day-to-day screens. Nothing is deleted, and it can be brought back.</p>
          <button type="button" class="btn" data-archive="${esc(group)}">Archive ${esc(group)}</button></div>`);
      }
      filterGrp();
    } catch (e) { $('#adminDialogBody').insertAdjacentHTML('beforeend', `<p class="err-text">${esc(e.message)}</p>`); }
  }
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
      toast(on ? `${label} archived` : `${label} is back`, 'ok');
      closeDialog();
      await pullRoster({ silent: true });
      drawClasses();
    } catch (e) { toast(e.message, 'err'); }
  }
  function askDelete(g) {
    dialog(`<div class="scan-head"><strong>Delete ${esc(g.label)} for good</strong><button type="button" class="btn small ghost" data-close>Cancel</button></div>
      <p>This removes ${esc(g.label)} from the database: its ${plural(g.students, 'student')}, loading in every term, registers, QR check-ins, marks, sign-offs and evidence records.</p>
      <p><b>The Google Drive copies stay</b> (attendance sheets, marksheets and the students' evidence files). A file with everything being deleted is saved to this device first.</p>
      <label>Type <b>${esc(g.label)}</b> to confirm<input id="delConfirm" autocomplete="off"></label>
      <button type="button" class="btn danger solid" data-delete-go="${esc(g.label)}">Save a copy and delete</button>`);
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
      drawClasses();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Save a copy and delete'; }
  }
  async function updateStudent(li, patch) {
    try {
      need(await api('updateStudent', { admNo: li.dataset.adm, ...patch }));
      toast(patch.classCode ? `Moved to ${patch.classCode}` : patch.status === 'withdrawn' ? 'Withdrawn from the class' : 'Back on the class list', 'ok');
      if (patch.status) { li.classList.toggle('gone', patch.status !== 'active'); const b = li.querySelector('[data-status]'); b.dataset.status = patch.status === 'active' ? 'withdrawn' : 'active'; b.textContent = patch.status === 'active' ? 'Withdraw' : 'Restore' }
      pullRoster({ silent: true });
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ---------- HOD and MIS: student phones ----------
   * Each student checks in from one registered phone (one browser on it). Reset frees them to set up another:
   * a new or lost phone, a reset phone, cleared browser data, or a different browser. */
  const people = { q: '', cls: '', help: '', show: '' };
  const FINDALL = () => (hasRole('MIS') ? 'Find a student, staff member or class' : 'Find a student');
  async function loadPhones() {
    try { cache.phones = need(await api('phones')).phones; drawPeople(); } catch (e) { failed('m-phones', e); }
  }
  /** Everyone on a class list, with their phone and their POE helper; also a phone whose student has left the lists. */
  function pupils() {
    const phone = new Map((cache.phones || []).map((p) => [lower(p.admNo), p])), help = new Map(pl.links.map((l) => [lower(l.beneficiaryAdm), l])), on = new Set();
    const list = state.trainees.filter((t) => t.active !== false).map((t) => { const k = lower(t.admNo); on.add(k); return { admNo: t.admNo, name: t.name, classCode: t.classCode, regCode: t.regCode, phone: phone.get(k), help: help.get(k) }; });
    for (const p of cache.phones || []) if (!on.has(lower(p.admNo))) list.push({ admNo: p.admNo, name: p.name, classCode: p.classCode, phone: p, left: true });
    return list;
  }
  const pupilList = (show = people.show, all = pupils()) => {
    if (Picks.only('phone') && show !== '') return all.filter((s) => Picks.has('phone', s.admNo));
    const hit = words(people.q);
    return all.filter((s) => (!people.cls || s.classCode === people.cls) && (!people.help || s.help) && (!show || (show === 'none') === !s.phone) && hit(s.name, s.admNo, s.classCode));
  };
  const phoneList = () => pupilList(Picks.only('phone') ? 'picked' : people.show).filter((s) => s.phone);
  function drawPeople() {
    if (!$('#m-phones') || !cache.phones) return;
    const classes = [...new Set(pupils().map((s) => s.classCode))].sort();
    fill('m-phones', `<p class="muted help">A student checks in only from the phone (and browser) they set up. If they change phones, clear the browser's data, or need a different browser, open the student and reset their phone; the next one they set up becomes theirs. Their check-ins and evidence stay.</p>
      <p class="muted help">A helper is a classmate (in the same class, or another stream of it) who scans and sends the POE of a student with no phone. The work is still filed as the student's own. Check-in and marks still need the student's own phone.</p>
      <div class="list-tools stu-tools"><input type="search" id="phoneSearch" placeholder="${FINDALL()}" aria-label="${FINDALL()}" value="${esc(people.q)}">
        <select id="phoneClass" aria-label="Class"><option value="">All classes</option>${classes.map((c) => `<option${c === people.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <select id="phoneHelp" aria-label="POE helper"><option value="">Everyone</option><option value="1"${people.help ? ' selected' : ''}>Has a helper</option></select>
        <select id="phoneStatus" aria-label="Phone"></select></div>
      <div id="stuAlso"></div><div id="phoneList"></div>`);
    drawPhones();
  }
  function drawPhones() {
    const box = $('#phoneList'); if (!box || !cache.phones) return;
    const every = pupils(), any = pupilList('', every), none = any.filter((s) => !s.phone).length, only = Picks.only('phone');
    $('#phoneStatus').innerHTML = `<option value="">All</option>${[['none', 'No phone', 'a', none], ['set', 'Phone set up', 'g', any.length - none]].map(([k, l, c, n]) => `<option value="${k}" data-c="${c}" data-n="${n}"${k === people.show ? ' selected' : ''}>${l}</option>`).join('')}`;
    $('#stuAlso').innerHTML = only ? '' : also(people.q, 'stu');
    const list = Tables.sort('phones', pupilList(only ? 'picked' : people.show, every), { name: (p) => p.name, cls: (p) => p.classCode, seen: (p) => p.phone?.lastSeen }, 'name');
    if (!list.length) {
      box.innerHTML = every.length ? '<p class="muted">No student matches.</p>' : `<div class="m-none"><p class="muted">No students yet.</p>${hasRole('MIS') ? '<button type="button" class="btn" data-act="addMenu">Add the class lists</button>' : ''}</div>`;
      Picks.sync(); return;
    }
    box.innerHTML = `<ul class="mlist">${Tables.slice('phones', list).map((s) => line(`data-stuopen="${esc(s.admNo)}"`, s.name, `${s.classCode} - ${s.admNo}${s.left ? ' - not on a list' : ''}`,
      `${s.phone ? `<span class="ml-x">Last used ${fmtShort(s.phone.lastSeen)}</span>` : ''}${s.help ? '<span class="muted">Has a helper</span>' : s.phone ? '' : '<span class="warn-text">No phone</span>'}`, s.phone ? Picks.box('phone', s.admNo, s.name) : '<span class="pk-hit"></span>')).join('')}</ul>${Tables.bar('phones', list)}`;
    Picks.sync();
  }
  function studentWin(adm) {
    const s = pupils().find((x) => x.admNo === adm); if (!s) return;
    const group = [...classGroups()].find(([, codes]) => codes.includes(s.classCode))?.[0];
    win(s.name, '', facts([['Class', esc(s.classCode)], ['Admission no.', esc(s.admNo)], s.left ? null : ['Registration code', s.regCode ? esc(s.regCode) : '<span class="muted">None yet</span>'],
      ['Phone', s.phone ? `Last used ${esc(fmtShort(s.phone.lastSeen))}` : '<span class="warn-text">None</span>'], s.phone ? ['Set up', esc(fmtShort(s.phone.registeredAt))] : null, ['POE helper', pl.err ? '<span class="warn-text">Could not be read</span>' : s.help ? esc(s.help.hostName) : 'None'], s.help?.email ? ['POE also goes to', esc(s.help.email)] : null])
      + `<div class="win-acts">${s.phone ? `<button type="button" class="btn" data-resetphone="${esc(s.admNo)}">Reset phone</button>` : ''}
        ${s.help ? `<button type="button" class="btn" data-plremove="${esc(s.admNo)}" data-who="${esc(s.name)}">Remove helper</button>` : s.left || pl.err ? '' : `<button type="button" class="btn" data-pladd="${esc(s.classCode)}|${esc(s.admNo)}">Set a helper</button>`}
        ${hasRole('MIS') && group ? `<button type="button" class="btn" data-group="${esc(group)}">Open the class</button>` : ''}</div>`);
  }
  async function resetPhone(btn) {
    const adm = btn.dataset.resetphone, p = (cache.phones || []).find((x) => x.admNo === adm), who = p ? `${p.name} (${p.admNo})` : adm;
    if (!confirm(`Reset the phone for ${who}?\n\nTheir current phone stops checking in. The next phone or browser they set up becomes theirs. Their check-ins and evidence stay.`)) return;
    busy(btn, true, 'Resetting…');
    try {
      need(await api('resetPhone', { admNo: adm }));
      cache.phones = cache.phones.filter((x) => x.admNo !== adm);
      closeDialog(); drawPhones();
      toast(`${p ? p.name : adm} can now set up a new phone`, 'ok');
    } catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }
  /** Searching one list also finds people and classes that are on another (MIS Officer). */
  function also(q, here) {
    if (!q.trim() || !hasRole('MIS')) return '';
    const hit = words(q), out = [], some = (id, title, rows, one) => { if (rows.length) out.push(`<h3 class="h-sub">${title}</h3><ul class="mlist">${rows.slice(0, 3).map(one).join('')}</ul>${rows.length > 3 ? `<button type="button" class="m-more" data-mgo="${id}" data-q="${esc(q)}">Show all ${rows.length}</button>` : ''}`); };
    if (here !== 'sta') some('m-staff', 'Staff', (cache.staff || []).filter((s) => hit(s.name, s.code)), (s) => line(`data-staopen="${esc(s.code)}"`, s.name, staffSub(s)));
    if (here !== 'cls') some('m-classes', 'Classes', [...classGroups()].filter(([g, codes]) => hit(g, ...codes)), ([g]) => line(`data-group="${esc(g)}"`, g, ''));
    if (here !== 'stu' && cache.phones) some('m-phones', 'Students', pupils().filter((s) => hit(s.name, s.admNo, s.classCode)), (s) => line(`data-stuopen="${esc(s.admNo)}"`, s.name, `${s.classCode} - ${s.admNo}`));
    return out.length ? `<div class="m-also" aria-label="Also found">${out.join('')}</div>` : '';
  }

  /* ---------- POE submission helpers: a classmate submits POE for a device-less student (POE only) ---------- */
  // A device-less student keeps their own identity everywhere; here we only say which classmate sends their POE, and to
  // which college email it is also delivered. Everything else (check-in, marks) still needs the student's own phone.
  const pl = { cls: '', ben: '', classes: [], students: [], classmates: [], links: [], err: '' };
  async function loadPoeLinks() {
    try {
      pl.links = need(await api('poeLinks')).links || [];
      if (!pl.classes.length) pl.classes = (need(await api('poeClass', {})).classes) || [];
      pl.err = '';
    } catch (e) { pl.err = e.message; }
    drawPhones();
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
      await loadPoeLinks();
    } catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }
  async function plRemove(btn) {
    if (!confirm(`Stop ${btn.dataset.who || 'this student'} being submitted for by a classmate? Past POE stays as theirs.`)) return;
    busy(btn, true, 'Removing…');
    try { need(await api('poeLinkRemove', { beneficiaryAdm: btn.dataset.plremove })); closeDialog(); await loadPoeLinks(); toast('Helper removed', 'ok'); }
    catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }

  /* ---------- HOD and MIS: backup of approved evidence into the backup account's Drive ---------- */
  const gb = (n) => (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1) + ' GB';
  const REPEAT = { off: 'Off', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
  async function loadBackup() {
    try {
      const b = cache.backup = need(await api('backupStatus'));
      cache.backupErr = ''; drawBackup(b);
      refreshBadge();
    } catch (e) { cache.backupErr = e.message; failed('m-backup', e); drawSystem(); }
  }
  function drawBackup(b) {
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
      ${r.wrongAccount ? `<p class="err-text small">The Drive bridge runs as ${esc(r.email)}, but students share their files with ${esc(r.wrongAccount)}. Make them the same account (System - Google Drive - Backup account).</p>` : ''}
      ${r.lastError && !r.wrongAccount ? `<p class="err-text small">${esc(r.lastError)}</p>` : ''}
      ${facts([['Last backup', last], ['Waiting', b.waiting ? plural(b.waiting, 'approved document') : 'Nothing'], ["Trainers' files", tlast]])}
      <div class="win-acts"><button type="button" class="btn primary" data-act="backupNow"${b.level === 'full' ? ' disabled' : ''}>Back up now</button><button type="button" class="btn" data-act="trainerBackupNow"${t.running ? ' disabled' : ''}>Back up trainers' files</button></div>
      ${t.errors?.length ? fold('trainerBackupErr', plural(t.errors.length, "problem with trainers' files", "problems with trainers' files"), `<ul class="h-facts">${t.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`) : ''}
      ${b.gaveUp.length ? fold('backupFailed', `${b.gaveUp.length} could not be copied`, `<ul class="mlist">${b.gaveUp.map((g) => `<li><span><b>${esc(g.name)}</b><small>${esc(g.admNo)} - ${esc(g.what)} - ${esc(g.error)}</small></span></li>`).join('')}</ul>
        <p class="muted small">Usually the student deleted the file or stopped sharing it.</p><button type="button" class="btn small" data-act="backupRetry">Try these again</button>`) : ''}
      <form id="backupForm" class="inline-form">
        <label class="grow">Repeat<select id="backupRepeat">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}"${k === b.plan.repeat ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="grow">At<select id="backupHour">${hours}</select></label>
        <button class="btn">Save</button>
      </form>
`);
    drawSystem();
  }
  async function backupAction(patch, btn, msg) {
    busy(btn, true, 'Saving…');
    try {
      if (patch.trainerBackupNow) {
        need(await api('trainerBackupNow', {}));
      } else {
        cache.backup = need(await api('setBackup', patch));
      }
      drawBackup(cache.backup);
      refreshBadge();
      toast(msg, 'ok');
    } catch (e) { toast(e.message, 'err'); busy(btn, false); }
  }

  /* ---------- MIS: staff ---------- */
  async function loadStaff() {
    if (!hasRole('MIS')) return;
    try {
      const res = need(await api('staff'));
      cache.staff = res.staff; cache.defaultPin = res.defaultPin;
      drawStaff();
    } catch (e) { failed('m-staff', e); }
  }
  const STAFF_SORT = {
    name: (a, b) => (b.active - a.active) || a.name.localeCompare(b.name), code: (a, b) => (b.active - a.active) || a.code.localeCompare(b.code, undefined, { numeric: true }),
    role: (a, b) => (b.active - a.active) || ['MIS', 'HOD', 'IAO', 'EAO', 'TRAINER'].findIndex((r) => a.roles.includes(r)) - ['MIS', 'HOD', 'IAO', 'EAO', 'TRAINER'].findIndex((r) => b.roles.includes(r)) || a.name.localeCompare(b.name),
    pin: (a, b) => (b.active - a.active) || Number(a.hasPin) - Number(b.hasPin) || a.name.localeCompare(b.name) };
  // Each person is one row; tap it for their roles, end date and PIN, in a window that follows each saved change.
  const staffSub = (s) => `${s.code} - ${s.roles.map((r) => ROLE_LABEL[r] || r).join(', ') || 'no role yet'}${s.endsOn && s.endsOn >= todayISO() ? ` - until ${fmtShort(s.endsOn)}` : ''}`;
  const staffKind = (s) => (!s.active ? 'off' : s.endsOn && s.endsOn < todayISO() ? 'ended' : s.hasPin ? 'ok' : 'nopin');
  let staffShow = '', staffQ = '';
  function drawStaff() {
    const def = cache.defaultPin;
    cache.staff.sort(STAFF_SORT[staffSort] || STAFF_SORT.name);
    // Without a first-time PIN, staff who have none of their own cannot sign in at all.
    const n = (k) => cache.staff.filter((s) => staffKind(s) === k).length, KIND = { nopin: ['No PIN yet', def ? 'a' : 'r'], ended: ['Ended', 'a'], ok: ['Can sign in', 'g'], off: ['Switched off', 'n'] };
    fill('m-staff', `<p class="muted help">Anyone without a PIN of their own signs in with the first-time PIN, then chooses their own.</p>
      <div class="list-tools"><input type="search" id="staffSearch" placeholder="${FINDALL()}" aria-label="${FINDALL()}" value="${esc(staffQ)}">
        <select id="staffSort" aria-label="Sort staff"><option value="name">Name</option><option value="code">Staff code</option><option value="role">Role</option><option value="pin">No PIN yet first</option></select>
        <select id="staffStatus" aria-label="Sign-in"><option value="">All</option>${Object.entries(KIND).map(([k, [l, c]]) => `<option value="${k}" data-c="${c}" data-n="${n(k)}"${k === staffShow ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div id="staAlso"></div>
      <ul class="mlist staff">${cache.staff.map((s) => {
        const k = staffKind(s);
        return line(`data-staopen="${esc(s.code)}"`, s.name, staffSub(s), k === 'ok' ? '' : `<span class="${k === 'off' ? 'muted' : k === 'nopin' && !def ? 'err-text' : 'warn-text'}">${KIND[k][0]}</span>`, notMe(s) ? Picks.box('staff', s.code, s.name) : '<span class="pk-hit"></span>')
          .replace('<li class="ml-row">', `<li class="ml-row${s.active ? '' : ' gone'}" data-code="${esc(s.code)}" data-kind="${k}" data-q="${esc((s.name + ' ' + s.code).toLowerCase())}">`);
      }).join('')}</ul><p id="staffNone" class="muted" hidden>No staff member matches.</p>`);
    $('#staffSort').value = staffSort;
    filterStaff();
    const open = $('#adminDialog[open] .staff-one > li');
    if (open) { if (cache.staff.some((s) => s.code === open.dataset.code)) staffWin(open.dataset.code); else closeDialog(); }
  }
  function staffWin(code) {
    const s = (cache.staff || []).find((x) => x.code === code); if (!s) return;
    const def = cache.defaultPin, k = staffKind(s);
    win(s.name, `${esc(s.code)}${k === 'ok' ? '' : ` - ${{ off: 'switched off', ended: 'account ended', nopin: def ? 'signs in with the first-time PIN' : '<span class="err-text">cannot sign in: no PIN yet</span>' }[k]}`}`,
      `<ul class="staff staff-one"><li data-code="${esc(s.code)}"><b class="sr">${esc(s.name)}</b>
          <span class="roles">${['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'].map((r) => `<label class="rolechip"><input type="checkbox" value="${r}" ${s.roles.includes(r) ? 'checked' : ''}>${ROLE_LABEL[r]}</label>`).join('')}
            ${['EAO', 'TRAINER', 'GUEST'].some((r) => s.roles.includes(r)) ? `<label class="ends small">Account ends<input type="date" data-ends value="${esc(s.endsOn || '')}"></label>` : ''}</span>
          <span class="win-acts"><button type="button" class="btn" data-pin>${s.hasPin ? 'Reset PIN' : def ? 'Issue own PIN' : 'Issue PIN'}</button>
          <button type="button" class="btn" data-active="${s.active ? '0' : '1'}">${s.active ? 'Switch off' : 'Switch on'}</button></span>
          ${notMe(s) ? `<div class="m-far"><button type="button" class="btn danger-text" data-delstaff="${esc(s.code)}" data-name="${esc(s.name)}">Delete this account</button></div>` : ''}</li></ul>`);
  }
  /** Everything that adds something to People, in one place. */
  function addMenu() {
    const def = cache.defaultPin, file = (id, accept, title, small) => `<li class="ml-row"><label>${icon('upload')}<span class="ml-t"><b>${title}</b><small>${small}</small></span><input type="file" id="${id}" accept="${accept}" multiple></label></li>`;
    const go = (attr, i, title, small) => `<li class="ml-row"><button type="button" ${attr}>${icon(i)}<span class="ml-t"><b>${title}</b><small>${small}</small></span>${GO}</button></li>`;
    win('Add', '', `<ul class="mlist m-menu">${file('classFiles', '.pdf,.xlsx,.xlsm,.csv', 'Class lists', 'From the MIS system: PDF, Excel or CSV')}${file('regFiles', '.xlsx,.xlsm,.csv', 'Registration codes', 'Excel or CSV')}
      ${go('data-act="addStaff"', 'add', 'Staff member', 'Creates the account and a PIN')}${go('data-act="firstPin"', 'me', 'First-time PIN', def ? 'Set' : 'Not set')}${go('data-pladd=""', 'poe', 'POE helper', 'For a student with no phone')}</ul>`);
  }
  const addStaffWin = () => win('Add a staff member', '', `<form id="addStaff" class="grid2">
          <label>Staff code<input id="nsCode" required autocapitalize="characters" placeholder="ICT070"></label><label>Name<input id="nsName" required placeholder="ICT OTIENO .J"></label>
          <label>Role<select id="nsRole"><option value="TRAINER">Trainer</option><option value="IAO">Internal Assessment Officer</option><option value="EAO">External Assessment Officer (a visitor)</option><option value="GUEST">Guest - enters practical marks only</option></select></label>
          <label id="nsEndsBox">Account ends - needed for an External officer or a Guest, optional for a Trainer<input type="date" id="nsEnds"></label>
          <button class="btn primary">Add and issue PIN</button></form>`);
  function firstPinWin() {
    const def = cache.defaultPin;
    win('First-time PIN', 'Staff with no PIN of their own sign in with this, then choose their own.', `<p>${def ? `Set${def.at ? ' ' + esc(fmtShort(def.at)) : ''}${def.by ? ' by ' + esc(def.by) : ''}.` : 'Not set. Staff without a PIN cannot sign in until you issue them one.'}</p>
      <form id="defaultPinForm"><label>${def ? 'New PIN' : 'PIN'}<input id="defaultPin" inputmode="numeric" maxlength="8" placeholder="4 to 8 digits" autocomplete="off"></label>
        <div class="win-acts"><button class="btn primary">${def ? 'Change' : 'Set the PIN'}</button>${def ? '<button type="button" class="btn" data-act="clearDefaultPin">Remove</button>' : ''}</div></form>`);
  }
  function showPin(name, code, pin) {
    dialog(`<div class="scan-head"><strong>PIN for ${esc(name)}</strong><button type="button" class="btn small ghost" data-close>Done</button></div>
      <p class="pin-big">${esc(pin)}</p><p>Staff code <b>${esc(code)}</b>. Give this PIN to them privately; they choose their own PIN the first time they sign in. It is shown only once.</p>`);
  }
  async function staffAction(li, body, okMsg) {
    try {
      const res = need(await api('updateStaff', { code: li ? li.dataset.code : body.code, ...body }));
      if (res.pin) showPin(res.staff.name, res.staff.code, res.pin);
      else if (okMsg) toast(okMsg, 'ok');
      loadStaff();
    } catch (e) { toast(e.message, 'err'); loadStaff(); }
  }

  /* ---------- MIS: CDACC registration codes ---------- */
  const REG = /^[A-Z0-9]{4,12}(\/[A-Z0-9]{1,8}){4}$/i;   // 0320134P/CSC/6/2025/130
  async function readRegCodes(files) {
    const out = $('#regResult'); out.textContent = 'Reading…';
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
      const res = need(await api('importRegCodes', { rows: [...pairs].map(([admNo, regCode]) => ({ admNo, regCode })) }));
      out.innerHTML = `<b class="ok-text">${res.updated} registration code${res.updated === 1 ? '' : 's'} saved.</b>${res.unknown.length ? ` Not on any class list, ${plural(res.unknown.length, 'admission number')}: ${res.unknown.slice(0, 5).map(esc).join(', ')}${res.unknown.length > 5 ? '…' : ''}` : ''}`;
      pullRoster({ silent: true });
    } catch (e) { out.innerHTML = `<span class="err-text">${esc(e.message)}</span>`; }
  }

  /* ---------- MIS: the Google Drive bridge (attendance sheets per trainer, POE files) ---------- */
  async function loadDrive() {
    try {
      const d = cache.drive = need(await api('driveStatus')), { secret, report: r, archiveEmail, quotaGb } = d;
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
      const opts = (sel) => `<option value="">Choose their folder…</option>${(r.folders || []).sort((a, b) => a.name.localeCompare(b.name)).map((f) => `<option value="${esc(f.id)}"${f.id === sel ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}`;
      const staff = new Map((cache.staff || []).map((x) => [lower(x.code), x]));
      // Students upload to this address. The school-only form (/a/macros/<domain>/) asks students to sign in, so uploads fail.
      const schoolOnly = /\/a\/macros\//.test(r.url || '');
      const noFolders = !(r.folders || []).length;
      fill('m-drive', `<p class="muted">Connected - last update ${esc(fmtShort(r.at))}</p>
        ${schoolOnly ? `<p class="err-text small">The bridge address is the school-only form, so students who are not signed in to the school account cannot send evidence. In Apps Script, deploy a new version of the web app with <b>Who has access: Anyone</b>, then run sync() once.</p>` : ''}
        ${noFolders ? '<p class="warn-text small">The Trainers folder in Drive has no folders inside it yet. Create one folder per trainer inside it, or paste each trainer\'s folder link below.</p>' : ''}
        ${(r.unmatched || []).length ? `<p><b>${r.unmatched.length} trainer${r.unmatched.length === 1 ? '' : 's'} without a folder.</b> A folder is made for each trainer in the loading the next time the Drive updates; you can also choose one yourself or paste its link.</p>
        <ul class="mlist drive-list">${r.unmatched.map((u) => `<li data-code="${esc(u.code)}"><span><b>${esc(u.name)}</b> <span class="muted small">${esc(u.code)}</span></span>
          <span class="drive-pick">${(r.folders || []).length ? `<select data-drivefolder aria-label="Drive folder for ${esc(u.name)}">${opts(staff.get(lower(u.code))?.driveFolder || '')}</select>` : ''}
          <input type="text" data-drivelink placeholder="or paste folder link" aria-label="Folder link for ${esc(u.name)}"></span></li>`).join('')}</ul>` : ''}
        ${gateBox}${archiveBox}`);
    } catch (e) { cache.drive = { error: e.message }; failed('m-drive', e); }
    finally { drawSystem(); }
  }

  async function setDriveFolder(input) {
    const code = input.closest('li').dataset.code;
    const value = input.dataset.drivelink !== undefined ? input.value.trim() : input.value;
    if (!value) return;
    if (input.dataset.drivelink !== undefined && !/[-\w]{20,}/.test(value)) { toast('That does not look like a Drive folder link', 'err'); return; }
    input.disabled = true;
    try { need(await api('updateStaff', { code, driveFolder: value })); toast('Saved — their sheet is made on the next Drive update (about 10 minutes)', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
    finally { input.disabled = false; }
  }

  document.addEventListener('change', async (e) => {
    if (e.target.id !== 'requireGoogle') return;
    const on = e.target.checked;
    if (!on && !confirm('Let students use the app without connecting Google?')) { e.target.checked = true; return; }
    e.target.disabled = true;
    try { need(await api('setRequireGoogle', { on })); toast(on ? 'Students must connect Google first' : 'Students can use the app without Google', 'ok'); await loadDrive(); }
    catch (err) { toast(err.message, 'err'); e.target.checked = !on; e.target.disabled = false; }
  });

  /* ---------- System: is everything working, and one line for each part of it ---------- */
  const UNREAD = 'Could not be read';
  function sysLines() {
    const out = [], b = cache.backup, d = cache.drive, wait = ['', 'Checking…', ''];
    const add = (id, title, [c, small, right]) => out.push({ id, title, c, small, right });
    if ($('#m-backup')) {
      const r = b?.report || {}, pct = r.limit ? Math.round((r.used / r.limit) * 100) : 0;
      add('m-backup', 'Backup', cache.backupErr ? ['a', UNREAD, ''] : !b ? wait
        : b.level === 'full' ? ['r', `Stopped: the Drive is ${pct}% full`, ''] : r.wrongAccount ? ['r', 'The Drive bridge runs in another account', ''] : r.lastError ? ['r', 'The last backup had a problem', '']
          : b.level === 'warn' ? ['a', `The Drive is ${pct}% full`, REPEAT[b.plan.repeat]] : b.gaveUp.length ? ['a', `${b.gaveUp.length} could not be copied`, REPEAT[b.plan.repeat]]
            : ['g', r.running ? 'Backing up now' : r.finishedAt ? `Last ${fmtTime(r.finishedAt)}` : 'No backup yet', REPEAT[b.plan.repeat]]);
    }
    const h = window.Health?.allowed() ? Health.state() : null;
    if ($('#m-drive')) {
      const r = d?.report, bad = h?.problems.filter((p) => p[2] === 'drive') || [], lost = r?.unmatched?.length || 0;
      add('m-drive', 'Google Drive', !d ? wait : d.error ? ['a', UNREAD, ''] : !r ? ['a', 'Not connected yet', ''] : bad.length ? [bad.some((p) => p[0] === 'full') ? 'r' : 'a', bad[0][1], '']
        : /\/a\/macros\//.test(r.url || '') ? ['r', 'Students cannot send evidence', ''] : lost ? ['a', `${plural(lost, 'trainer')} without a folder`, 'Connected'] : ['g', d.students?.total ? `${d.students.connected} of ${d.students.total} students connected` : '', 'Connected']);
    }
    if (h) {
      const of = (k) => h.problems.filter((p) => p[2] === k), e = of('errors'), s = of('server');
      add('m-errors', 'Errors', h.error ? ['a', UNREAD, ''] : !h.ready ? wait : e.length ? ['a', e[0][1], ''] : ['g', '', h.errors ? 'None today' : 'None']);
      add('m-health', 'Server figures', h.error ? ['a', UNREAD, ''] : !h.ready ? wait : s.length ? [s[0][0] === 'full' ? 'r' : 'a', s.length > 1 ? `${s[0][1]}, and ${s.length - 1} more` : s[0][1], ''] : ['g', 'Limits, speed and versions', '']);
    }
    return out;
  }
  function drawSystem() {
    if (!$('#m-system')) return;
    const list = sysLines(), red = list.some((x) => x.c === 'r'), look = list.filter((x) => x.c === 'r' || x.c === 'a').length, wait = list.some((x) => !x.c), checking = wait && !red;
    const unread = list.some((x) => x.small === UNREAD);
    const said = checking ? 'Checking…' : red ? 'Something needs fixing' : unread ? 'Not everything could be checked' : look ? `Working, with ${plural(look, 'thing')} to look at` : 'Everything is working', c = checking ? '' : red ? 'r' : look ? 'a' : 'g';
    const html = `<div class="sys-head" role="status"><svg class="sys-${c}" viewBox="0 0 24 24" aria-hidden="true"><path d="${c === 'g' ? 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M8 12.200l2.800 2.800L16 9.500' : c ? 'M12 4L2.500 20h19zM12 10v4.500M12 17.200v.1' : 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M12 7.500V12l3 2'}"/></svg><b>${said}</b></div>
      <ul class="mlist sys-list">${list.map((x) => line(`data-syspage="${x.id}"`, x.title, x.small, esc(x.right), `<i class="sys-dot fx-${x.c || 'n'}"></i>`)).join('')}</ul>
      <div class="sys-foot"><button type="button" class="m-more" data-act="sysRefresh">Check again</button></div>`;
    if (drawSystem.was !== html || !$('#m-system .sys-list')) { drawSystem.was = html; const at = document.activeElement?.closest?.('#m-system') && document.activeElement.dataset; fill('m-system', html); if (at) $(at.syspage ? `#m-system [data-syspage="${at.syspage}"]` : '#m-system [data-act="sysRefresh"]')?.focus({ preventScroll: true }); }
  }
  async function refreshSystem(btn) {
    busy(btn, true, 'Checking…');
    await Promise.allSettled([loadBackup(), ...(hasRole('MIS') ? [loadDrive()] : []), ...(window.Health?.allowed() ? [Health.load()] : [])]);
    drawSystem.was = ''; drawSystem();
  }

  /* ---------- badge on the Manage tab ---------- */
  /** Is this request a move from one stream of a class to another? */
  function isStreamMove(adm, classCode, from) {
    const now = from || state.trainees.find((t) => lower(t.admNo) === lower(adm))?.classCode;
    return !!now && now !== classCode && !!streamGroup(classCode)?.codes.includes(now);
  }
  function refreshBadge() {
    const dot = $('#manageCount'); if (!dot) return;
    let n = 0;
    if (hasRole('MIS')) n += (state.meta.pending || []).length;
    else if (hasRole('HOD')) n += (state.meta.pending || []).filter((p) => isStreamMove(p.admNo, p.classCode)).length;   // stream moves to decide
    if (hasRole('HOD')) n += cache.signoffs.filter((s) => s.status === 'submitted').length;
    n += (cache.marksheets || []).filter((m) => (hasRole('HOD') && m.status === 'received') || (hasRole('IAO') && m.status === 'submitted')).length;
    if (cache.backup && cache.backup.level !== 'ok') n += 1;       // the backup account's Drive is filling up
    dot.hidden = !n;
    dot.textContent = n > 9 ? '9+' : String(n);
    // The Approvals group's own count: registers and marksheets waiting, students to decide.
    const ap = $('#manageMode .mg-n');
    if (ap) {
      const w = (hasRole('HOD') ? cache.signoffs.filter((s) => s.status === 'submitted').length : 0)
        + (cache.marksheets || []).filter((m) => (hasRole('HOD') && m.status === 'received') || (hasRole('IAO') && m.status === 'submitted')).length
        + (hasRole('MIS') ? (state.meta.pending || []).length : 0);
      ap.hidden = !w; ap.textContent = w > 99 ? '99+' : String(w);
    }
  }

  /* ---------- events (delegated, the sections are re-rendered often) ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('#adminDialog [data-close]')) { closeDialog(); return; }
    if (!t.closest('#manage, #adminDialog')) return;
    const ds = t.closest('[data-delstaff]');
    if (ds) {
      if (!confirm(`Delete ${ds.dataset.name} (${ds.dataset.delstaff})? They can no longer sign in. Their registers and marks stay under their name.`)) return;
      api('deleteStaff', { code: ds.dataset.delstaff }).then((r) => { need(r); closeDialog(); toast('Staff member deleted', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
      return;
    }
    const dt = t.closest('[data-delstudent]');
    if (dt) {
      if (!confirm(`Delete ${dt.dataset.name} (${dt.dataset.delstudent}) from the class lists? Use this for someone added by mistake; Withdraw keeps their record. Their registered phone is freed.`)) return;
      api('deleteStudent', { admNo: dt.dataset.delstudent }).then((r) => { need(r); toast('Student deleted', 'ok'); dt.closest('li').remove(); pullRoster({ silent: true }); }).catch((err) => toast(err.message, 'err'));
      return;
    }
    const mso = t.closest('[data-msreview]');
    if (mso) { const [c, u] = mso.dataset.msreview.split('|'); openMarksheetReview(c, u); return; }
    const mra = t.closest('[data-msreact]');
    if (mra) { reviewMarksheet(mra.dataset.msreact, mra.dataset.id, mra); return; }
    const arc = t.closest('[data-archive]');
    if (arc) { const codes = classGroups().get(arc.dataset.archive) || []; if (codes.length && confirm(`Archive ${arc.dataset.archive}? It can be brought back later.`)) archive(codes, true, arc.dataset.archive); return; }
    const res = t.closest('[data-restore]');
    if (res) { const g = archivedGroups().find((x) => x.label === res.dataset.restore); if (g) archive(g.codes, false, g.label); return; }
    const del = t.closest('[data-delete]');
    if (del) { const g = archivedGroups().find((x) => x.label === del.dataset.delete); if (g) askDelete(g); return; }
    const go = t.closest('[data-delete-go]');
    if (go) { deleteGroup(go.dataset.deleteGo); return; }
    const at = (a) => t.closest(`[data-${a}]`)?.dataset[a];
    const again = at('mretry');
    if (again) { ({ 'm-overview': loadOverview, 'm-phones': loadPhones, 'm-staff': loadStaff, 'm-backup': loadBackup, 'm-drive': loadDrive })[again]?.(); return; }
    if (at('ovopen')) { openUnitWin(at('ovopen')); return; }
    if (at('ovcand')) { Candidates.open(...at('ovcand').split('|')); return; }
    if (at('ovfiles')) { Bulk.ask([at('ovfiles')]); return; }
    if (at('stuopen')) { studentWin(at('stuopen')); return; }
    if (at('staopen')) { staffWin(at('staopen')); return; }
    const mg = t.closest('[data-mgo]');
    if (mg) {
      const q = mg.dataset.q; goTo('people', mg.dataset.mgo);
      if (q) { if (mg.dataset.mgo === 'm-staff') { staffQ = q; staffShow = ''; drawStaff(); } else if (mg.dataset.mgo === 'm-classes') { clsQ = q; drawClasses(); } else { people.q = q; people.show = people.cls = people.help = ''; Tables.reset('phones'); drawPeople(); } }
      return;
    }
    if (t.closest('[data-act="addMenu"]')) { addMenu(); return; }
    if (t.closest('[data-act="addStaff"]')) { addStaffWin(); return; }
    if (t.closest('[data-act="firstPin"]')) { firstPinWin(); return; }
    if (t.closest('[data-act="sysRefresh"]')) { refreshSystem(t.closest('[data-act="sysRefresh"]')); return; }
    const pa = t.closest('[data-pladd]');
    if (pa) { const [c, a] = pa.dataset.pladd.split('|'); pl.cls = ''; pl.ben = ''; pl.students = []; pl.classmates = []; drawPoeForm(); if (c) plClassChange(c, a); return; }
    const open = t.closest('[data-open]'); if (open) { openReport(open.dataset.open); return; }
    const bn = t.closest('[data-act="backupNow"]'); if (bn) { backupAction({ now: true }, bn, 'Backup asked for: it starts within a few minutes'); return; }
    const tbn = t.closest('[data-act="trainerBackupNow"]'); if (tbn) { backupAction({ trainerBackupNow: true }, tbn, 'Backup of trainers\' files asked for: it starts within a few minutes'); return; }
    const br = t.closest('[data-act="backupRetry"]'); if (br) { backupAction({ retry: true, now: true }, br, 'They will be tried again in the next backup'); return; }
    if (t.closest('[data-act="clearDefaultPin"]')) {
      if (confirm('Remove the first-time PIN? Staff without their own PIN will not be able to sign in.')) {
        api('setDefaultPin', { pin: '' }).then((r) => { need(r); closeDialog(); toast('First-time PIN removed', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
      }
      return;
    }
    const dec = t.closest('[data-decide]'); if (dec) { decide(dec.closest('.req').dataset.id, dec.dataset.decide); return; }
    if (t.closest('#mergeGo')) {
      const id = t.closest('#mergeGo').dataset.id;
      api('decideRequest', { id, decision: 'merge', mergeInto: $('#mergeInto').value }).then(need)
        .then(() => { closeDialog(); toast('Merged — their marks now count for that student', 'ok'); loadRequests(); pullRoster({ silent: true }); })
        .catch((err) => toast(err.message, 'err'));
      return;
    }
    if (t.closest('#uploadLoading')) { uploadLoading(t.closest('#uploadLoading')); return; }
    const card = t.closest('.import');
    if (card && t.closest('[data-preview]')) { runImport(card, false); return; }
    if (card && t.closest('[data-apply]')) { runImport(card, true); return; }
    const seg = t.closest('.placement [data-to]');
    if (card && seg) {
      const imp = classImports[Number(card.dataset.i)], li = seg.closest('li');
      imp.diff.plan[Number(li.dataset.k)].to = seg.dataset.to;
      li.querySelectorAll('[data-to]').forEach((x) => x.setAttribute('aria-pressed', String(x === seg)));
      refreshCounts(card, imp);
      return;
    }
    if (card && t.closest('[data-resplit]')) {
      const imp = classImports[Number(card.dataset.i)], n = imp.streams.length, total = imp.diff.plan.length;
      imp.diff.plan.forEach((p, k) => { p.to = imp.streams[Math.floor((k * n) / total)]; }); // equal parts in list order
      readImportCard(card); card.outerHTML = importCard(imp, Number(card.dataset.i));
      toast('Split in list order — move anyone who belongs elsewhere, then save');
      return;
    }
    if (card && t.closest('[data-remove]')) { classImports.splice(Number(card.dataset.i), 1); $('#classImports').innerHTML = classImports.map(importCard).join(''); return; }
    const grp = t.closest('[data-group]'); if (grp) { showGroup(grp.dataset.group); return; }
    const gc = t.closest('[data-grpconn]'); if (gc) { grpConn = gc.dataset.grpconn; $$('#adminDialog [data-grpconn]').forEach((b) => b.classList.toggle('on', b.dataset.grpconn === grpConn)); filterGrp(); return; }
    const rp = t.closest('[data-resetphone]'); if (rp) { resetPhone(rp); return; }
    const plr = t.closest('[data-plremove]'); if (plr) { plRemove(plr); return; }
    const st = t.closest('.students [data-status]'); if (st) { updateStudent(st.closest('li'), { status: st.dataset.status }); return; }
    const pin = t.closest('.staff [data-pin]');
    if (pin) {
      const li = pin.closest('li'), who = li.querySelector('b').textContent;
      // Only the MIS Officer resets PINs. With a first-time PIN set, a reset sends them back to it.
      if (cache.defaultPin && confirm(`Send ${who} back to the first-time PIN? Their own PIN stops working and they choose a new one when they next sign in.\n\nCancel to issue them a one-off PIN instead.`)) {
        staffAction(li, { resetPin: true, toDefault: true }, `${who} can now sign in with the first-time PIN`);
      } else if (confirm(`Issue a one-off PIN for ${who}? Their old PIN stops working.`)) staffAction(li, { resetPin: true });
      return;
    }
    const act = t.closest('.staff [data-active]');
    if (act) { const li = act.closest('li'); staffAction(li, { active: act.dataset.active === '1' }, act.dataset.active === '1' ? 'Switched on' : 'Switched off — they are signed out everywhere'); return; }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'loadingFile' && t.files[0]) { readLoading(t.files[0]); t.value = ''; }
    if (t.closest('#loadingDepts')) drawLoadingSummary();
    if (t.id === 'ovTerm') { ovTerm = t.value; Picks.clear('cu'); loadOverview(); }
    if (['ovClass', 'ovWho', 'ovStatus'].includes(t.id)) { ov[{ ovClass: 'cls', ovWho: 'who', ovStatus: 'show' }[t.id]] = t.value; Tables.reset('overview'); drawOvList(); }
    if (['phoneClass', 'phoneHelp', 'phoneStatus'].includes(t.id)) { people[{ phoneClass: 'cls', phoneHelp: 'help', phoneStatus: 'show' }[t.id]] = t.value; Tables.reset('phones'); drawPhones(); }
    if (t.id === 'staffStatus') { staffShow = t.value; filterStaff(); }
    if (t.id === 'msClass') { msCls = t.value; msUnit = ''; drawMarksheets(); return; }
    if (t.id === 'msUnit') { msUnit = t.value; drawMarksheets(); return; }
    if (t.id === 'msStatus') { msShow = t.value; drawMarksheets(); return; }
    if (t.id === 'soSort') { soSort = t.value; Tables.reset('signoffs'); drawSignoffs(); }
    if (t.id === 'soStatus') { soShow = t.value; Tables.reset('signoffs'); drawSignoffs(); }
    if (t.id === 'staffSort') { staffSort = t.value; drawStaff(); }
    if (t.id === 'classFiles' && t.files.length) { const f = [...t.files]; goTo('people', 'm-classes'); addClassFiles(f); }
    if (t.id === 'regFiles' && t.files.length) { const f = [...t.files]; goTo('people', 'm-classes'); readRegCodes(f); }
    if (t.matches('#tBreaks input') && t.value && t === $$('#tBreaks input').at(-1)) t.insertAdjacentHTML('afterend', '<input type="date">');
    if (t.matches('.import .streams input, .import .misCode')) { const card = t.closest('.import'); const imp = readImportCard(card); imp.diff = null; card.outerHTML = importCard(imp, Number(card.dataset.i)); }
    if (t.matches('[data-drivefolder]')) setDriveFolder(t);
    if (t.matches('[data-drivelink]') && t.value.trim()) setDriveFolder(t);
    if (t.matches('.students .moveTo')) updateStudent(t.closest('li'), { classCode: t.value });
    if (t.matches('.students [data-rep]')) api('setRep', { admNo: t.dataset.rep, rep: t.checked }).then((r) => toast(r.ok ? (t.checked ? 'Class rep: added to the class reps\' group' : 'No longer a class rep') : r.error, r.ok ? 'ok' : 'err'));
    if (t.matches('.staff .rolechip input')) {
      const li = t.closest('li');
      // External (a visitor) and Guest each stand alone: ticking one clears the other roles, and any other role clears them.
      const alone = ['EAO', 'GUEST'];
      if (t.checked) for (const c of li.querySelectorAll('.rolechip input')) if (c !== t && (alone.includes(t.value) || alone.includes(c.value))) c.checked = false;
      staffAction(li, { roles: [...li.querySelectorAll('.rolechip input:checked')].map((x) => x.value) }, 'Roles saved');
    }
    if (t.matches('.staff [data-ends]')) staffAction(t.closest('li'), { endsOn: t.value }, t.value ? `Account ends ${t.value}` : 'End date removed');
    if (t.id === 'nsRole') { $('#nsEndsBox').hidden = !['EAO', 'TRAINER', 'GUEST'].includes(t.value); $('#nsEnds').required = ['EAO', 'GUEST'].includes(t.value); }   // a Trainer's end date is optional (time-limited access)
    if (t.id === 'plClass') { plClassChange(t.value); return; }
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('.plSearch')) {
      const q = t.value.trim().toLowerCase();
      t.closest('.placement').querySelectorAll('.pl-list li').forEach((li) => { li.hidden = q && !li.dataset.q.includes(q); });
    }
    if (t.id === 'phoneSearch') { people.q = t.value; Tables.reset('phones'); drawPhones(); return; }
    if (t.id === 'ovSearch') { ov.q = t.value; Tables.reset('overview'); drawOvList(); return; }
    if (t.id === 'clsSearch') { clsQ = t.value; Tables.reset('classes'); drawClassList(); return; }
    if (t.id === 'soSearch') { soQuery = t.value; Tables.reset('signoffs'); drawSignoffs(); return; }
    if (t.id === 'msSearch') { msQuery = t.value; drawMarksheets(); return; }
    if (t.id === 'grpSearch') { filterGrp(); return; }
    if (t.id === 'staffSearch') { staffQ = t.value; filterStaff(); }
  });
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.matches?.('details.fold[data-sec]')) { if (d.open) secOpen.add(d.dataset.sec); else secOpen.delete(d.dataset.sec); }
  }, true);
  Tables.on('overview', drawOvList);
  Tables.on('signoffs', drawSignoffs);
  Tables.on('phones', drawPhones);
  Tables.on('classes', drawClassList);
  document.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('tr[data-open]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'backupForm') {
      e.preventDefault();
      const repeat = $('#backupRepeat').value, hour = Number($('#backupHour').value);
      backupAction({ repeat, hour }, e.target.querySelector('button'), repeat === 'off' ? 'Backups run only when you tap Back up now' : `Backups: ${REPEAT[repeat].toLowerCase()} at ${String(hour).padStart(2, '0')}:00`);
      return;
    }
    if (e.target.id === 'archiveEmailForm') {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      busy(btn, true, 'Saving…');
      api('setArchiveEmail', { email: $('#archiveEmail').value.trim(), quotaGb: Number($('#archiveQuota').value) || 50 }).then(need)
        .then((r) => { toast(r.email ? `Saved: ${r.email}, ${r.quotaGb} GB` : 'No backup account', 'ok'); if (cache.backup) loadBackup(); })
        .catch((err) => toast(err.message, 'err')).finally(() => busy(btn, false));
      return;
    }
    if (e.target.id === 'defaultPinForm') {
      e.preventDefault();
      const pin = $('#defaultPin').value.trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { toast('Use 4 to 8 digits for the first-time PIN', 'err'); return; }
      api('setDefaultPin', { pin }).then((r) => { need(r); closeDialog(); toast('First-time PIN saved. Tell staff privately.', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
    }
    if (e.target.id === 'plForm') { e.preventDefault(); plSave(e.target); return; }
    if (e.target.id === 'termForm') saveTerm(e);
    if (e.target.id === 'addStaff') {
      e.preventDefault();
      const role = $('#nsRole').value;
      staffAction(null, { code: $('#nsCode').value.trim(), name: $('#nsName').value.trim(), roles: [role], resetPin: true, ...(['EAO', 'TRAINER', 'GUEST'].includes(role) ? { endsOn: $('#nsEnds').value } : {}) });
    }
  });

  /** The class lists arrived after Manage was drawn: the lists made from them fill in. */
  function listsCame() {
    if (!$('#manage section')) return;
    if (cache.overview?.plain) { cache.overview.term = state.meta.term; if (!$('#ovSearch') || !$('#ovList .ml-row')) drawOverview(); }
    if (!$('#phoneList .ml-row')) drawPeople(); else drawPhones();
    drawClassList();
  }
  return { render, refreshBadge, drawSystem, listsCame, win, redrawCandidates: () => { if ($('#m-candidates')) fill('m-candidates', Candidates.html()); Candidates.drawn(); } };
})();
window.Admin = Admin;
