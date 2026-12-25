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
  let ovSort = { key: 'classCode', dir: 1 };
  const secOpen = new Set();   // which folded-away sections the person has opened, so a refresh keeps them as they were
  const fold = (key, label, inner) => `<details class="fold" data-sec="${key}"${secOpen.has(key) ? ' open' : ''}><summary>${label}</summary>${inner}</details>`;
  const classImports = [];

  const section = (id, title, inner, extra = '') => `<section class="card msec" id="${id}">
    <div class="msec-head"><h2>${title}</h2>${extra}</div>${inner}</section>`;
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = on ? label : (btn.dataset.label || btn.textContent); };
  const need = (res) => { if (!res.ok) throw new Error(res.error || 'The server refused that'); return res; };
  const dialog = (html) => { $('#adminDialogBody').innerHTML = html; $('#adminDialog').showModal(); };
  const closeDialog = () => $('#adminDialog').close();

  async function render() {
    if (!(hasRole('HOD') || hasRole('MIS') || hasRole('IAO'))) { box().innerHTML = ''; return; }
    if (!navigator.onLine) {
      box().innerHTML = '<div class="card notice"><h2>Manage needs internet</h2><p>Approvals, uploads and staff changes go straight to the server. Marking registers still works offline.</p></div>';
      return;
    }
    const parts = [];
    if (hasRole('HOD')) parts.push(section('m-signoffs', 'Registers to approve', '<p class="muted">Loading…</p>'));
    if (hasRole('HOD') || hasRole('IAO')) parts.push(section('m-marksheets', hasRole('HOD') ? 'Marksheets' : 'Marksheets to receive', '<p class="muted">Loading…</p>'));
    if (hasRole('HOD')) parts.push(section('m-overview', 'Department overview', '<p class="muted">Loading…</p>'));
    if (window.Candidates?.allowed()) parts.push(section('m-candidates', 'Summative assessment candidates', Candidates.html()));
    if (window.Bulk?.allowed()) parts.push(section('m-bulk', 'Reports in bulk', Bulk.html()));
    if (window.Units?.allowed()) parts.push(section('m-units', 'Units', Units.html()));
    if (hasRole('MIS')) {
      parts.push(section('m-requests', 'Students added by trainers', '<p class="muted">Loading…</p>'));
      parts.push(section('m-term', 'Term', termHtml()));
      parts.push(section('m-loading', 'Trainer loading', loadingHtml()));
      parts.push(section('m-classes', 'Class lists', classesHtml()));
      parts.push(section('m-phones', 'Student phones', '<p class="muted">Loading…</p>'));
      parts.push(section('m-poelinks', 'POE submission helpers', '<p class="muted">Loading…</p>'));
      parts.push(section('m-staff', 'Staff and roles', '<p class="muted">Loading…</p>'));
      if (window.Health?.allowed()) parts.push(section('m-health', 'System health', Health.html()));
      parts.push(section('m-backup', 'Backup', '<p class="muted">Loading…</p>'));
      parts.push(section('m-drive', 'Google Drive', '<p class="muted">Loading…</p>'));
    } else if (hasRole('HOD')) parts.push(section('m-requests', 'Students waiting for the MIS Officer', '<p class="muted">Loading…</p>'), section('m-phones', 'Student phones', '<p class="muted">Loading…</p>'), section('m-poelinks', 'POE submission helpers', '<p class="muted">Loading…</p>'), section('m-backup', 'Backup', '<p class="muted">Loading…</p>'));
    if (hasRole('HOD') || hasRole('MIS')) parts.push(section('m-registers', 'Saved registers', regsHtml()));
    box().innerHTML = groupTabs(parts) + parts.join('');
    showGroup_();
    const jobs = [];
    if (hasRole('HOD')) jobs.push(loadSignoffs(), loadOverview());
    if (hasRole('HOD') || hasRole('IAO')) jobs.push(loadMarksheets());
    if (hasRole('HOD') || hasRole('MIS')) jobs.push(loadRequests(), loadPhones(), loadBackup(), loadPoeLinks());
    if (hasRole('MIS')) jobs.push(loadStaff().then(loadDrive));
    if (window.Health?.allowed()) jobs.push(Health.load());
    if (window.Units?.allowed()) jobs.push(Units.load());
    await Promise.allSettled(jobs);
    refreshBadge();
  }

  /* Manage is split into groups, like Reports: only one group's sections show at a time (less to scroll through). */
  const GROUPS = [['approvals', 'Approvals', ['m-signoffs', 'm-marksheets', 'm-requests']], ['reports', 'Reports', ['m-overview', 'm-candidates', 'm-bulk']],
    ['setup', 'Term and classes', ['m-term', 'm-loading', 'm-registers']], ['units', 'Units', ['m-units']], ['people', 'People', ['m-classes', 'm-staff', 'm-phones', 'm-poelinks']], ['system', 'System', ['m-health', 'm-backup', 'm-drive']]];
  let group = (() => { try { return localStorage.getItem('manageGroup') || ''; } catch { return ''; } })();
  function groupTabs(parts) {
    const html = parts.join(''), have = GROUPS.filter(([, , ids]) => ids.some((id) => html.includes(`id="${id}"`)));
    if (!have.some(([k]) => k === group)) group = have[0]?.[0] || '';
    return have.length > 1 ? `<div id="manageMode" class="view-tabs manage-mode" role="group" aria-label="Show">${have.map(([k, l]) => `<button type="button" data-mgroup="${k}" aria-pressed="${k === group}">${l}${k === 'approvals' ? ' <span class="mg-n" hidden></span>' : ''}</button>`).join('')}</div>` : '';
  }
  function showGroup_() {
    const ids = GROUPS.find(([k]) => k === group)?.[2] || [];
    for (const s of box().querySelectorAll('section.msec')) s.hidden = !!$('#manageMode') && !ids.includes(s.id);
    $$('#manageMode [data-mgroup]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mgroup === group)));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#manageMode [data-mgroup]'); if (!b) return;
    group = b.dataset.mgroup;
    try { localStorage.setItem('manageGroup', group); } catch { /* private mode */ }
    showGroup_();
  });

  function fill(id, html) { const el = $('#' + id); if (el) replaceBody(el, html); }
  function replaceBody(el, html) {
    [...el.children].slice(1).forEach((c) => c.remove());
    el.insertAdjacentHTML('beforeend', html);
  }

  /* ---------- tick boxes and "act on the ticked ones" bars (requests, class list, staff, phones) ---------- */
  const picks = { req: new Set(), stu: new Set(), staff: new Set(), phone: new Set(), reg: new Set() };
  const pickBox = (kind, id, label) => `<input type="checkbox" class="bpick" data-bpick="${kind}" value="${esc(id)}"${picks[kind].has(id) ? ' checked' : ''} aria-label="Select ${esc(label)}">`;
  /** The bar: "Select all N shown" and one button per action, each showing how many are ticked. */
  const pickBar = (kind, n, actions) => `<div class="batch-bar" data-bar="${kind}"><label class="kchip"${n < 2 ? ' hidden' : ''}><input type="checkbox" data-bpickall="${kind}"><span>Select all ${n} shown</span></label>
      ${actions.map(([act, label, cls]) => `<button type="button" class="btn small ${cls || ''}" data-bact="${act}" data-label="${esc(label)}" disabled>${esc(label)}</button>`).join('')}</div>`;
  const shownPicks = (kind) => $$(`input[data-bpick="${kind}"]`).filter((i) => !i.closest('li')?.hidden);
  /** Keeps the bar's counts, disabled state and "select all" box in step with the ticks (no redraw, so searches stay). */
  function syncBar(kind) {
    const bar = document.querySelector(`[data-bar="${kind}"]`); if (!bar) return;
    const n = picks[kind].size, boxes = shownPicks(kind);
    bar.querySelectorAll('[data-bact]').forEach((b) => { b.disabled = !n; b.textContent = n ? `${b.dataset.label} (${n})` : b.dataset.label; });
    const all = bar.querySelector('[data-bpickall]'); if (all) all.checked = boxes.length > 0 && boxes.every((i) => i.checked);
  }
  /** Runs fn on each id one after another; returns how many worked, how many failed and the first error. */
  async function runEach(ids, fn) {
    let done = 0, failed = 0, firstErr = '';
    for (const id of ids) { try { await fn(id); done++; } catch (e) { failed++; if (!firstErr) firstErr = e.message; } }
    return { done, failed, firstErr };
  }
  const doneToast = ({ done, failed, firstErr }) => toast(`Done: ${done}${failed ? ` - ${failed} failed: ${firstErr}` : ''}`, failed ? 'err' : 'ok');
  let grpName = '', grpConn = '';
  /** The open student list: show only rows matching the search box and the college-email chip. */
  function filterGrp() {
    const q = ($('#grpSearch')?.value || '').trim().toLowerCase();
    $$('#adminDialog .students li').forEach((li) => { li.hidden = (q && !li.dataset.q.includes(q)) || (grpConn && li.dataset.conn !== grpConn); });
    syncBar('stu');
  }
  async function batchAct(btn) {
    const act = btn.dataset.bact, kind = act.split('-')[0], ids = [...picks[kind]];
    if (!ids.length) return;
    const n = ids.length, plural = n === 1 ? '' : 's';
    if (act === 'reg-delete') { await deleteRegs(ids); return; }
    if (act === 'req-reject' && !confirm(`Reject ${n} student${plural}? They will be left out of the registers and reports.`)) return;
    if (act === 'stu-delete' && !confirm(`Delete ${n} student${plural} from the class lists? Use this for people added by mistake; Withdraw keeps their record.`)) return;
    if (act === 'staff-delete' && !confirm(`Delete ${n} staff member${plural}? They can no longer sign in. Their registers and marks stay under their name.`)) return;
    if (act === 'staff-off' && !confirm(`Switch off ${n} staff member${plural}? They are signed out everywhere.`)) return;
    if (act === 'phone-reset' && !confirm(`Reset the phone for ${n} student${plural}?\n\nTheir current phones stop checking in. The next phone or browser they set up becomes theirs. Their check-ins and evidence stay.`)) return;
    const call = { 'req-approve': (id) => api('decideRequest', { id, decision: 'approve' }), 'req-reject': (id) => api('decideRequest', { id, decision: 'reject' }),
      'stu-withdraw': (id) => api('updateStudent', { admNo: id, status: 'withdrawn' }), 'stu-restore': (id) => api('updateStudent', { admNo: id, status: 'active' }),
      'stu-delete': (id) => api('deleteStudent', { admNo: id }),
      'staff-off': (id) => api('updateStaff', { code: id, active: false }), 'staff-delete': (id) => api('deleteStaff', { code: id }),
      'phone-reset': (id) => api('resetPhone', { admNo: id }) }[act];
    if (!call) return;
    const mine = lower(me()?.code || '');
    const todo = kind === 'staff' ? ids.filter((c) => lower(c) !== mine) : ids;
    $$(`[data-bar="${kind}"] button`).forEach((b) => { b.disabled = true; });
    const res = await runEach(todo, async (id) => { need(await call(id)); picks[kind].delete(id); });
    doneToast(res);
    if (kind === 'req') { await loadRequests(); pullRoster({ silent: true }); refreshBadge(); }
    else if (kind === 'stu') { pullRoster({ silent: true }); await showGroup(grpName); }
    else if (kind === 'staff') await loadStaff();
    else await loadPhones();
    syncBar(kind);
  }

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
  function regsList() {
    const list = rg.list || [];
    if (!list.length) return '<p class="muted">No registers for this class this term.</p>';
    for (const id of [...picks.reg]) if (!list.some((r) => r.id === id)) picks.reg.delete(id);
    const shown = Tables.slice('regsDel', list), off = Tables.offset('regsDel');
    return `${pickBar('reg', shown.length, [['reg-delete', 'Delete', 'danger']])}
      <ul class="mlist">${shown.map((r, i) => `<li class="pickable">${r.signoff === 'approved' ? '<span class="bpick"></span>' : pickBox('reg', r.id, `${r.unitCode} ${r.date}`)}
        <span class="mrow"><span><b>${off + i + 1}. ${esc(r.unitCode)} - ${esc(RG_DAY(r.date))} - ${esc(r.kind === 'lesson' || /Attendance$/.test(r.period) ? r.period : `${r.kind === 'cat' ? 'CAT' : 'Extra'} - ${r.period}`)}</b>
        <small>${esc(r.trainerName)} - ${r.present}/${r.total} present</small></span>
        ${r.signoff === 'approved' ? '<span class="pill synced">Approved</span>' : r.signoff === 'submitted' ? '<span class="pill pending">With the HOD</span>' : ''}</span></li>`).join('')}</ul>${Tables.bar('regsDel', list)}`;
  }
  const drawRegs = () => { const el = $('#rgList'); if (el) { el.innerHTML = regsList(); syncBar('reg'); } };
  async function loadRegs() {
    rg.list = null;
    const el = $('#rgList'); if (!rg.cls || !el) { if (el) el.innerHTML = '<p class="muted">Choose a class to see its registers.</p>'; return; }
    el.innerHTML = '<p class="muted">Loading…</p>';
    try { rg.list = need(await api('sessionList', { classCode: rg.cls, unitCode: rg.unit })).sessions; Tables.reset('regsDel'); drawRegs(); }
    catch (e) { el.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }
  async function deleteRegs(ids) {
    const n = ids.length;
    if (!confirm(`Delete ${n} register${n === 1 ? '' : 's'} of ${rg.cls}?\n\nTheir marks go from the reports, the term register, Google Drive and the trainer's devices. This cannot be undone.`)) return;
    $$('[data-bar="reg"] button').forEach((b) => { b.disabled = true; });
    let done = 0; const failed = [];
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const r = need(await api('deleteSessions', { ids: ids.slice(i, i + 100) }));
        done += r.deleted.length; failed.push(...r.failed);
        r.deleted.forEach((id) => picks.reg.delete(id));
      }
    } catch (e) { failed.push({ error: e.message }); }
    toast(`Deleted ${done} register${done === 1 ? '' : 's'}${failed.length ? ` - ${failed.length} not deleted: ${failed[0].error}` : ''}`, failed.length ? 'err' : 'ok');
    await loadRegs();
  }
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'rgClass') { rg.cls = t.value; rg.unit = ''; picks.reg.clear(); const s = $('#m-registers'); if (s) replaceBody(s, regsHtml()); loadRegs(); }
    else if (t.id === 'rgUnit') { rg.unit = t.value; picks.reg.clear(); loadRegs(); }
  });
  // Opened before the class lists arrived: the class box fills in when it is tapped.
  document.addEventListener('focusin', (e) => {
    if (e.target.id === 'rgClass' && e.target.options.length <= 1 && state.classes.length) { const s = $('#m-registers'); if (s) replaceBody(s, regsHtml()); }
  });
  Tables.on('regsDel', drawRegs);

  /* ---------- HOD: registers to approve ---------- */
  let soQuery = '', soSort = 'new', soShow = 'submitted', staffSort = 'name';
  const soPicked = new Set();
  /** The HOD approves the ticked registers with one PIN; each gets its own reference. */
  async function batchSignoffs(btn) {
    const ids = [...soPicked];
    if (!ids.length) return;
    btn.disabled = true;
    try {
      let done = 0, failed = 0;
      for (let i = 0; i < ids.length; i += 50) {
        const r = await withPin(`Approve ${ids.length} register${ids.length === 1 ? '' : 's'}`, (pin) => api('decideSignoffs', { ids: ids.slice(i, i + 50), pin }));
        if (!r) break;
        need(r);
        for (const s of r.signoffs) { const k = cache.signoffs.findIndex((x) => x.id === s.id); if (k >= 0) cache.signoffs[k] = s; soPicked.delete(s.id); }
        done += r.signoffs.length; failed += r.failed.length;
      }
      if (done) toast(`Approved ${done} register${done === 1 ? '' : 's'}${failed ? ` - ${failed} could not be approved` : ''}`, failed ? 'err' : 'ok');
    } catch (e) { toast(e.message, 'err'); }
    drawSignoffs(); refreshBadge();
  }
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
    const q = soQuery.trim().toLowerCase();
    return cache.signoffs.filter((s) => (!show || s.status === show) && (!q || [s.classCode, s.unitCode, s.unitName, s.trainerName].some((x) => String(x || '').toLowerCase().includes(q)))).sort(SO_SORT[soSort]);
  };
  function drawSignoffs() {
    const box = $('#soList'); if (!box) return;
    const list = soList(), any = soList(''), waiting = list.filter((s) => s.status === 'submitted');
    $('#soStatus').innerHTML = '<option value="">All</option>' + [['submitted', 'To approve', 'a'], ['returned', 'Returned', 'r'], ['approved', 'Approved', 'g']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((s) => s.status === k).length}"${k === soShow ? ' selected' : ''}>${l}</option>`).join('');
    const item = (s) => `<li class="${s.status === 'submitted' ? 'pickable' : ''}">${s.status === 'submitted' ? `<input type="checkbox" class="so-pick" data-sopick="${esc(s.id)}"${soPicked.has(s.id) ? ' checked' : ''} aria-label="Select ${esc(s.classCode)} ${esc(s.unitCode)}">` : ''}<button type="button" class="mrow" data-open="${esc(s.classCode)}|${esc(s.unitCode)}">
      <span><b>${esc(s.classCode)} - ${esc(s.unitCode)}</b><small>${esc(s.unitName)} - ${esc(s.trainerName)}</small></span>
      <span class="pill ${s.status === 'approved' ? 'synced' : s.status === 'returned' ? 'rejected' : 'pending'}">${s.status === 'submitted' ? 'Submitted ' + fmtShort(s.submittedAt) : s.status === 'approved' ? 'Approved' : 'Returned'}</span></button></li>`;
    const none = soQuery.trim() ? '<p class="muted">Nothing matches that search.</p>' : soShow && soShow !== 'submitted' ? '<p class="muted">Nothing here.</p>' : '<p class="muted">Nothing is waiting. Trainers submit their term registers from Reports.</p>';
    const page = Tables.slice('signoffs', list), shown = page.filter((s) => s.status === 'submitted');
    for (const id of [...soPicked]) if (!waiting.some((s) => s.id === id)) soPicked.delete(id);
    const bar = shown.length ? `<div class="batch-bar"><label class="kchip"${shown.length < 2 ? ' hidden' : ''}><input type="checkbox" data-sopickall${shown.every((s) => soPicked.has(s.id)) ? ' checked' : ''}><span>Select all ${shown.length} shown</span></label>
      <button type="button" class="btn primary small" id="soBatch"${soPicked.size ? '' : ' disabled'}>Approve selected${soPicked.size ? ` (${soPicked.size})` : ''}</button>
      <span class="muted small help">Approve selected gives each register the comment: ${esc(OK_SAID.register)}</span></div>` : '';
    box.innerHTML = list.length ? `${bar}<ul class="mlist">${page.map(item).join('')}</ul>${Tables.bar('signoffs', list)}` : none;
  }

  /* ---------- marksheets: the Assessment Officer receives them, the HOD approves them (several at once) ---------- */
  const msPicked = new Set();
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
    const q = msQuery.trim().toLowerCase();
    const any = all.filter((m) => (!msCls || m.classCode === msCls) && (!msUnit || m.unitCode === msUnit)
      && (!q || `${m.classCode} ${m.unitCode} ${m.unitName} ${m.preparedName}`.toLowerCase().includes(q)));
    const list = Tables.sort('marksheets', any.filter((m) => !msShow || m.status === msShow),
      { cls: (m) => `${m.classCode} ${m.unitCode}`, unit: (m) => `${m.unitName || m.unitCode} ${m.classCode}`, trainer: (m) => `${m.preparedName} ${m.classCode}` }, 'cls');
    for (const id of [...msPicked]) if (!list.some((m) => m.id === id && m.status === step)) msPicked.delete(id);
    const picker = `<div class="ms-pick">
      <label class="small">Class <select id="msClass" aria-label="Class"><option value="">All classes</option>${classList.map((c) => `<option value="${esc(c)}"${c === msCls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="small">Unit <select id="msUnit" aria-label="Unit"><option value="">All units</option>${unitList.map((u) => `<option value="${esc(u)}"${u === msUnit ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
      <input type="search" id="msSearch" placeholder="Search class, unit or trainer" aria-label="Search marksheets" value="${esc(msQuery)}">
      <select id="msStatus" aria-label="Status"><option value="">All</option>${[['submitted', 'To receive', 'n'], ['received', 'To approve', 'a'], ['returned', 'Returned', 'r'], ['approved', 'Approved', 'g']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((m) => m.status === k).length}"${k === msShow ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`;
    const mine = list.filter((m) => m.status === step);
    const verb = hasRole('HOD') ? 'Approve' : 'Mark as received';
    fill('m-marksheets', `<p class="muted small help">Trainers send their marksheets from Reports - Marks. Open one to review its marks and ${hasRole('HOD') ? 'approve' : 'receive'} it here - the latest marks show, including any the trainer changed after sending.</p>
      ${picker}
      <div class="ms-out">${mine.length ? `<div class="batch-bar"><label class="kchip"${mine.length < 2 ? ' hidden' : ''}><input type="checkbox" data-mspickall${mine.every((m) => msPicked.has(m.id)) ? ' checked' : ''}><span>Select all ${mine.length}</span></label>
        <button type="button" class="btn primary small" id="msBatch"${msPicked.size ? '' : ' disabled'}>${verb} selected${msPicked.size ? ` (${msPicked.size})` : ''}</button>
        ${hasRole('HOD') ? `<span class="muted small help">Approve selected gives each marksheet the comment: ${esc(OK_SAID.marksheet)}</span>` : ''}</div>` : ''}
      ${list.length ? `<ul class="mlist">${list.map((m) => { const [c, l] = MS_LABEL[m.status] || ['pending', m.status]; return `<li class="${m.status === step ? 'pickable' : ''}">
        ${m.status === step ? `<input type="checkbox" class="so-pick" data-mspick="${esc(m.id)}"${msPicked.has(m.id) ? ' checked' : ''} aria-label="Select ${esc(m.classCode)} ${esc(m.unitCode)}">` : ''}
        <button type="button" class="mrow" data-msreview="${esc(m.classCode)}|${esc(m.unitCode)}"><span><b>${esc(m.classCode)} - ${esc(m.unitCode)}</b>
        <small>${esc(m.unitName)} - prepared by ${esc(m.preparedName)}${m.receivedName ? ' - received by ' + esc(m.receivedName) : ''}${m.approvedName ? ' - approved by ' + esc(m.approvedName) : ''}</small></span>
        <span class="pill ${c}">${l}</span></button></li>`; }).join('')}</ul>` : '<p class="muted">Nothing here.</p>'}</div>`);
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
  async function batchMarksheets(btn) {
    const ids = [...msPicked]; if (!ids.length) return;
    btn.disabled = true;
    try {
      const r = hasRole('HOD') ? await withPin(`Approve ${ids.length} marksheet${ids.length === 1 ? '' : 's'}`, (pin) => api('msDecide', { ids, decision: 'approved', pin }))
        : await api('msReceive', { ids });
      if (!r) { btn.disabled = false; return; }
      need(r);
      for (const m of r.marksheets) { const k = cache.marksheets.findIndex((x) => x.id === m.id); if (k >= 0) cache.marksheets[k] = m; msPicked.delete(m.id); }
      toast(`${hasRole('HOD') ? 'Approved' : 'Received'} ${r.marksheets.length}${(r.failed || []).length ? ` - ${r.failed.length} could not be approved` : ''}`, (r.failed || []).length ? 'err' : 'ok');
    } catch (e) { toast(e.message, 'err'); }
    drawMarksheets(); refreshBadge();
  }

  let ovTerm = '';
  async function loadOverview() {
    try {
      const o = cache.overview = need(await api('overview', ovTerm ? { termId: ovTerm } : {}));
      Tables.reset('overview');
      drawOverview();
    } catch (e) { fill('m-overview', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  function drawOverview() {
    const o = cache.overview; if (!o) return;
    if (!o.term) { fill('m-overview', '<p class="muted">The MIS Officer has not set up the term yet.</p>'); return; }
    const { key, dir } = ovSort;
    const val = (r) => (key === 'last' ? r.last || '' : key === 'pct' ? (r.pct === null ? -1 : r.pct) : key === 'signoff' ? r.signoff || '' : r[key]);
    const rows = o.rows.sort((a, b) => {
      const x = val(a), y = val(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (c || a.classCode.localeCompare(b.classCode) || a.unitCode.localeCompare(b.unitCode)) * dir;
    });
    const behind = rows.filter((r) => r.lessons < r.due - 1).length;
    const page = Tables.slice('overview', rows);
    const th = (k, label, cls = '') => `<th${cls ? ` class="${cls}"` : ''} data-sort="${k}" tabindex="0" aria-sort="${key === k ? (dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}<span class="sort-ind">${key === k ? (dir > 0 ? ' ▲' : ' ▼') : ''}</span></th>`;
    const past = (state.meta.terms || []).filter((x) => x.id !== state.meta.term?.id);
    const termPick = past.length ? `<label class="ov-term">Term <select id="ovTerm" aria-label="Term"><option value="">${esc(state.meta.term?.duration || state.meta.term?.name || 'Current')} (current)</option>${past.map((x) => `<option value="${esc(x.id)}"${x.id === ovTerm ? ' selected' : ''}>${esc(x.duration || x.name)}</option>`).join('')}</select></label>` : '';
    fill('m-overview', termPick + `<p class="muted">${esc(o.term.name)} - ${ovTerm ? 'ended' : `Week ${o.week} of 12`}${behind ? ` (<b class="warn-text">${behind} behind on registers</b>)` : ''}</p>`
      + fold('overview', `Show the class units (${rows.length})`, `<div class="table-wrap"><table class="report-table overview-table"><thead><tr>${th('classCode', 'Class')}${th('unitCode', 'Unit')}${th('trainerName', 'Trainer')}${th('lessons', 'Marked', 'num')}${th('due', 'Due', 'num')}${th('last', 'Last')}${th('pct', 'Att.', 'num')}${th('signoff', 'HOD')}</tr></thead>
        <tbody>${page.map((r) => `<tr class="${r.lessons < r.due - 1 ? 'behind' : ''}" tabindex="0" role="link" data-open="${esc(r.classCode)}|${esc(r.unitCode)}">
          <td>${esc(r.classCode)}</td><td>${esc(r.unitCode)}<small class="sub-trainer muted">${esc(r.trainerName)}</small></td><td>${esc(r.trainerName)}</td><td class="num">${r.lessons}</td><td class="num">${r.due}</td>
          <td>${r.last ? fmtShort(r.last) : '–'}</td><td class="num">${r.pct === null ? '–' : r.pct + '%'}</td><td>${r.signoff ? esc(r.signoff) : ''}</td></tr>`).join('')}</tbody></table></div>${Tables.bar('overview', rows)}`));
  }

  function openReport(key) {
    const [cls, unit] = key.split('|');
    window.openReport(cls, unit);
  }

  /* ---------- requests (MIS decides, HOD sees) ---------- */
  async function loadRequests() {
    try {
      cache.requests = need(await api('requests')).requests;
      const pending = cache.requests.filter((r) => r.status === 'pending');
      const decided = cache.requests.filter((r) => r.status !== 'pending').slice(0, 30);
      // The MIS Officer decides every request; the HOD decides moves between streams of one class.
      const can = hasRole('MIS'), canMove = (r) => can || (hasRole('HOD') && isStreamMove(r.admNo, r.classCode, r.existing?.classCode));
      for (const id of [...picks.req]) if (!pending.some((x) => x.id === id && canMove(x))) picks.req.delete(id);
      const item = (r) => `<li class="req" data-id="${esc(r.id)}">
        ${r.status === 'pending' && canMove(r) ? pickBox('req', r.id, r.name) : ''}<div><b>${esc(r.name)}</b> <span class="tadm">${esc(r.admNo)}</span>
          <small>${esc(r.classCode)} - added by ${esc(r.requestedBy)} ${r.requestedAt ? fmtShort(r.requestedAt) : ''}${r.reason ? ' - ' + esc(r.reason) : ''}</small>
          ${r.existing ? `<small class="warn-text">Already on the list of ${esc(r.existing.classCode)} as ${esc(r.existing.name)}${r.existing.active ? '' : ' (withdrawn)'}</small>` : ''}
          ${r.status !== 'pending' ? `<small>${esc(r.status)}${r.mergedInto ? ' into ' + esc(r.mergedInto) : ''}${r.note ? ' - ' + esc(r.note) : ''}</small>` : ''}</div>
        ${canMove(r) && r.status === 'pending' ? `<div class="req-actions"><button type="button" class="btn small" data-decide="approve">${r.existing ? 'Move here' : 'Approve'}</button>
          ${can ? '<button type="button" class="btn small" data-decide="merge">Same student as...</button>' : ''}<button type="button" class="btn small danger" data-decide="reject">Reject</button></div>` : ''}</li>`;
      const reqCan = pending.filter(canMove).length;
      fill('m-requests', (reqCan > 1 ? pickBar('req', reqCan, [['req-approve', 'Approve selected', 'primary'], ['req-reject', 'Reject selected', 'danger']]) : '') + (pending.length ? `<ul class="mlist reqs">${pending.map(item).join('')}</ul>` : '<p class="muted">No students are waiting. When a trainer adds a student while marking, they appear here.</p>')
        + (decided.length ? `<details class="mdone"><summary>Decided recently (${decided.length})</summary><ul class="mlist reqs">${decided.map(item).join('')}</ul></details>` : ''));
      syncBar('req');
    } catch (e) { fill('m-requests', `<p class="err-text">${esc(e.message)}</p>`); }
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
      replaceBody($('#m-classes'), classesHtml());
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
  function classesHtml() {
    const groups = classGroups();
    const count = (code) => state.trainees.filter((t) => t.classCode === code && t.active !== false).length;
    return `<p class="muted help">Upload the class registers from the MIS system (PDF, or the same register saved as Excel). New students are added; nobody is removed without your say.</p>
      <label class="btn file-btn"><svg class="i" aria-hidden="true"><use href="#i-upload"/></svg>Choose class register files<input type="file" id="classFiles" accept=".pdf,.xlsx,.xlsm,.csv" multiple></label>
      <div id="classImports">${classImports.map(importCard).join('')}</div>
      <div class="regcodes"><p class="small"><b>CDACC registration codes</b></p>
        <p class="small help">CDACC registration codes for the marksheets: upload any Excel or CSV with admission numbers and registration codes (a filled marksheet works). Trainers can enter marks before this.</p>
        <label class="btn small file-btn"><svg class="i" aria-hidden="true"><use href="#i-upload"/></svg>Upload registration codes<input type="file" id="regFiles" accept=".xlsx,.xlsm,.csv" multiple></label>
        <span id="regResult" class="small"></span></div>
      ${groups.size ? (() => {
        const all = Tables.sort('classes', [...groups.entries()].map(([g, codes]) => ({ g, codes, n: codes.reduce((a, c) => a + count(c), 0) })),
          { g: (x) => x.g, streams: (x) => x.codes.length, n: (x) => x.n }, 'g');
        const page = Tables.slice('classes', all);
        return fold('classes', `Show the classes (${all.length})`, `<div class="table-wrap"><table class="report-table class-table"><thead><tr>${Tables.th('classes', 'g', 'Class')}${Tables.th('classes', 'streams', 'Streams')}${Tables.th('classes', 'n', 'Students', 'num')}</tr></thead>
          <tbody>${page.map(({ g, codes, n }) => `<tr data-group="${esc(g)}" tabindex="0" role="button"><td><b>${esc(g)}</b></td>
            <td class="muted small">${codes.map((c) => `${esc(c.split(' ').pop())} ${count(c)}`).join(' - ')}</td><td class="num">${n}</td></tr>`).join('')}</tbody></table></div>${Tables.bar('classes', all)}`);
      })() : ''}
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
          <p class="muted small">Trainers see an empty register for these. Upload their class registers above and tick the matching stream.</p></details>` : '';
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
      <p class="muted small">${imp.students.length} students read - first: ${esc(imp.students[0].name)} (${esc(imp.students[0].admNo)})</p>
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
        replaceBody($('#m-classes'), classesHtml());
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
      if (grpName !== group) picks.stu.clear();
      grpName = group;
      for (const id of [...picks.stu]) if (!list.some((s) => s.admNo === id)) picks.stu.delete(id);
      const connN = list.filter((s) => s.connected).length;
      $('#adminDialogBody').innerHTML = `<div class="scan-head"><strong>${esc(group)} - ${list.filter((s) => s.status === 'active').length} students</strong><button type="button" class="btn small ghost" data-close>Close</button></div>
        <input type="search" id="grpSearch" placeholder="Search name or admission no." aria-label="Search students">
        <div class="chips" role="group" aria-label="Filter by college email"><span class="muted small">College email:</span>
          <button type="button" class="chipbtn${grpConn === '' ? ' on' : ''}" data-grpconn="">All</button>
          <button type="button" class="chipbtn${grpConn === 'yes' ? ' on' : ''}" data-grpconn="yes">Connected <span class="n">${connN}</span></button>
          <button type="button" class="chipbtn${grpConn === 'no' ? ' on' : ''}" data-grpconn="no">Not connected <span class="n">${list.length - connN}</span></button></div>
        ${list.length ? pickBar('stu', list.length, [['stu-withdraw', 'Withdraw selected', 'danger'], ['stu-restore', 'Restore selected'], ...(hasRole('MIS') ? [['stu-delete', 'Delete selected', 'danger-text']] : [])]) : ''}
        <ul class="mlist students">${list.map((s) => `<li data-adm="${esc(s.admNo)}" data-q="${esc((s.name + ' ' + s.admNo).toLowerCase())}" data-conn="${s.connected ? 'yes' : 'no'}" class="${s.status !== 'active' ? 'gone' : ''}">
          ${pickBox('stu', s.admNo, s.name)}<span><b>${esc(s.name)}</b> <span class="pill ${s.connected ? 'synced' : 'pending'}" title="College Google account ${s.connected ? 'connected' : 'not connected yet'}">Email: ${s.connected ? 'Yes' : 'No'}</span><small>${esc(s.admNo)}${s.status !== 'active' ? ' - ' + esc(s.status === 'inactive' ? 'not on this term\'s list yet' : s.status) : ''}</small>
          ${s.terms?.length ? `<small class="muted">Terms: ${s.terms.map((t) => esc(`${t.term}${t.classCode !== s.classCode ? ' (' + t.classCode + ')' : ''}`)).join(' - ')}</small>` : ''}</span>
          <span class="st-actions"><label class="check small"><input type="checkbox" data-rep="${esc(s.admNo)}"${s.rep ? ' checked' : ''}> Class rep</label><select class="moveTo" aria-label="Stream for ${esc(s.name)}">${streams.map((c) => `<option ${c === s.classCode ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <button type="button" class="btn small" data-status="${s.status === 'active' ? 'withdrawn' : 'active'}">${s.status === 'active' ? 'Withdraw' : 'Restore'}</button>
          ${hasRole('MIS') ? `<button type="button" class="btn small ghost danger-text" data-delstudent="${esc(s.admNo)}" data-name="${esc(s.name)}">Delete</button>` : ''}</span></li>`).join('')}</ul>`;
      if (hasRole('MIS')) {
        $('#adminDialogBody').insertAdjacentHTML('beforeend', `<div class="archive-row"><p class="muted small">Finished with this class? Archiving hides it, its students and its loading from day-to-day screens. Nothing is deleted, and it can be brought back.</p>
          <button type="button" class="btn" data-archive="${esc(group)}">Archive ${esc(group)}</button></div>`);
      }
      syncBar('stu');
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
      const el = $('#m-classes'); if (el) replaceBody(el, classesHtml());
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
      const el = $('#m-classes'); if (el) replaceBody(el, classesHtml());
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
  let phoneQuery = '';
  async function loadPhones() {
    try {
      cache.phones = need(await api('phones')).phones;
      fill('m-phones', `<p class="muted help">A student checks in only from the phone (and browser) they set up. If they change phones, clear the browser's data, or need a different browser, reset their phone here; the next one they set up becomes theirs. Their check-ins and evidence stay.</p>
        ${fold('phones', `Show registered phones (${cache.phones.length})`, `<input type="search" id="phoneSearch" placeholder="Search name, admission no. or class" aria-label="Search student phones"><div id="phoneList"></div>`)}`);
      $('#phoneSearch').value = phoneQuery;
      drawPhones();
    } catch (e) { fill('m-phones', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  function drawPhones() {
    const box = $('#phoneList'); if (!box) return;
    const q = phoneQuery.trim().toLowerCase();
    const hit = (p) => !q || [p.name, p.admNo, p.classCode].some((x) => String(x || '').toLowerCase().includes(q));
    const list = Tables.sort('phones', (cache.phones || []).filter(hit),
      { name: (p) => p.name, cls: (p) => p.classCode, seen: (p) => p.lastSeen }, 'name');
    if (!list.length) { box.innerHTML = `<p class="muted">${q ? 'Nothing matches that search.' : 'No student phones are registered yet.'}</p>`; return; }
    const page = Tables.slice('phones', list), first = list.indexOf(page[0]);
    for (const id of [...picks.phone]) if (!(cache.phones || []).some((p) => p.admNo === id)) picks.phone.delete(id);
    box.innerHTML = `${pickBar('phone', page.length, [['phone-reset', 'Reset selected', 'danger']])}<div class="table-wrap"><table class="report-table phone-table"><thead><tr><th class="pick"><span class="sr">Select</span></th><th class="num">S/N</th>${Tables.th('phones', 'name', 'Student')}<th><span class="sr">Reset</span></th>${Tables.th('phones', 'cls', 'Class')}${Tables.th('phones', 'seen', 'Last used')}</tr></thead>
      <tbody>${page.map((p, i) => `<tr data-adm="${esc(p.admNo)}"><td class="pick">${pickBox('phone', p.admNo, p.name)}</td><td class="num">${first + i + 1}</td><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.admNo)}</small></td>
        <td><button type="button" class="btn small" data-resetphone>Reset phone</button></td><td>${esc(p.classCode)}</td>
        <td class="small" title="Set up ${esc(fmtShort(p.registeredAt))}">${esc(fmtShort(p.lastSeen))}</td></tr>`).join('')}</tbody></table></div>${Tables.bar('phones', list)}`;
    syncBar('phone');
  }
  async function resetPhone(btn) {
    const tr = btn.closest('tr'), adm = tr.dataset.adm, p = (cache.phones || []).find((x) => x.admNo === adm), who = p ? `${p.name} (${p.admNo})` : adm;
    if (!confirm(`Reset the phone for ${who}?\n\nTheir current phone stops checking in. The next phone or browser they set up becomes theirs. Their check-ins and evidence stay.`)) return;
    busy(btn, true, 'Resetting…');
    try {
      need(await api('resetPhone', { admNo: adm }));
      cache.phones = cache.phones.filter((x) => x.admNo !== adm);
      const sum = $('#m-phones summary'); if (sum) sum.textContent = `Show registered phones (${cache.phones.length})`;
      drawPhones();
      toast(`${p ? p.name : adm} can now set up a new phone`, 'ok');
    } catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }

  /* ---------- POE submission helpers: a classmate submits POE for a device-less student (POE only) ---------- */
  // A device-less student keeps their own identity everywhere; here we only say which classmate sends their POE, and to
  // which college email it is also delivered. Everything else (check-in, marks) still needs the student's own phone.
  const pl = { cls: '', classes: [], students: [], classmates: [], links: [] };
  async function loadPoeLinks() {
    try {
      pl.links = need(await api('poeLinks')).links || [];
      if (!pl.classes.length) pl.classes = (need(await api('poeClass', {})).classes) || [];
      drawPoeLinks();
    } catch (e) { fill('m-poelinks', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  const plOpts = (list, sel, blank) => `<option value="">${esc(blank)}</option>${list.map((s) => `<option value="${esc(s.admNo)}"${s.admNo === sel ? ' selected' : ''}>${esc(s.name)} (${esc(s.admNo)})</option>`).join('')}`;
  // The host list spans every stream of the class; show the stream when it differs from the chosen one.
  const plHostOpts = (list, blank) => `<option value="">${esc(blank)}</option>${list.map((s) => `<option value="${esc(s.admNo)}">${esc(s.name)} (${esc(s.admNo)})${s.stream && s.stream !== pl.cls ? ' - ' + esc(s.stream) : ''}</option>`).join('')}`;
  function drawPoeLinks() {
    const links = pl.links.map((l) => `<tr><td><b>${esc(l.beneficiaryName)}</b><br><small class="muted">${esc(l.beneficiaryAdm)}</small></td>
        <td>${esc(l.classCode)}</td><td>${esc(l.hostName)}<br><small class="muted">${esc(l.hostAdm)}</small></td><td class="small">${esc(l.email)}</td>
        <td><button type="button" class="btn small ghost danger-text" data-plremove="${esc(l.beneficiaryAdm)}" data-who="${esc(l.beneficiaryName)}">Remove</button></td></tr>`).join('');
    fill('m-poelinks', `<p class="muted help">For a student who has no phone of their own: choose a classmate in the same class (the same stream, or another stream of it) to scan and send that student's POE. The work is still filed as the student's own. The email is optional - add it when the student has one and their POE is shared to it and copied into their own Drive. This affects POE only — check-in and marks still need the student's own phone.</p>
      <form id="plForm" class="pl-form">
        <label>Class<select id="plClass"><option value="">Choose a class…</option>${pl.classes.map((c) => `<option value="${esc(c)}"${c === pl.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label>Student who needs help<select id="plBen" ${pl.cls ? '' : 'disabled'}>${plOpts(pl.students, '', pl.cls ? 'Choose the student…' : 'Choose a class first')}</select></label>
        <label>Classmate who will submit for them<select id="plHost" ${pl.cls ? '' : 'disabled'}>${plHostOpts(pl.classmates, pl.cls ? 'Choose the classmate (any stream)…' : 'Choose a class first')}</select></label>
        <label>Student's college Google email <span class="muted">(optional)</span><input type="email" id="plEmail" placeholder="name@rvnp.ac.ke - leave blank if none yet" autocomplete="off"></label>
        <button type="submit" class="btn primary" ${pl.cls ? '' : 'disabled'}>Link them</button>
      </form>
      ${pl.links.length ? `<div class="table-wrap"><table class="report-table"><thead><tr><th>Student</th><th>Class</th><th>Submitted by</th><th>Their email</th><th><span class="sr">Remove</span></th></tr></thead><tbody>${links}</tbody></table></div>`
        : '<p class="muted small">No helpers set up yet.</p>'}`);
  }
  async function plClassChange(cls) {
    pl.cls = cls; pl.students = []; pl.classmates = [];
    if (cls) { try { const r = need(await api('poeClass', { classCode: cls })); pl.students = r.students || []; pl.classmates = r.classmates || r.students || []; } catch (e) { toast(e.message, 'err'); } }
    drawPoeLinks();
  }
  async function plSave(form) {
    const beneficiaryAdm = $('#plBen')?.value || '', hostAdm = $('#plHost')?.value || '', email = ($('#plEmail')?.value || '').trim();
    if (!beneficiaryAdm || !hostAdm) { toast('Choose the student and the classmate', 'err'); return; }
    if (beneficiaryAdm === hostAdm) { toast('The student and the classmate must be different people', 'err'); return; }
    const btn = form.querySelector('button[type=submit]'); busy(btn, true, 'Linking…');
    try {
      need(await api('poeLinkSave', { beneficiaryAdm, hostAdm, email }));
      toast('Linked. The classmate can now send this student\'s POE.', 'ok');
      await loadPoeLinks();
    } catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }
  async function plRemove(btn) {
    if (!confirm(`Stop ${btn.dataset.who || 'this student'} being submitted for by a classmate? Past POE stays as theirs.`)) return;
    busy(btn, true, 'Removing…');
    try { need(await api('poeLinkRemove', { beneficiaryAdm: btn.dataset.plremove })); await loadPoeLinks(); toast('Removed', 'ok'); }
    catch (e) { busy(btn, false); toast(e.message, 'err'); }
  }

  /* ---------- HOD and MIS: backup of approved evidence into the backup account's Drive ---------- */
  const gb = (n) => (n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1) + ' GB';
  const REPEAT = { off: 'Off', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
  async function loadBackup() {
    try {
      const b = cache.backup = need(await api('backupStatus'));
      drawBackup(b);
      refreshBadge();
    } catch (e) { fill('m-backup', `<p class="err-text">${esc(e.message)}</p>`); }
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
    const last = r.running ? `<p><b>Backing up now…</b> ${r.copied || 0} copied so far.</p>`
      : r.finishedAt ? `<p>Last backup ${esc(fmtTime(r.finishedAt))}: <b>${r.copied || 0}</b> copied${r.changed ? `, ${r.changed} changed after sending` : ''}${r.failed ? `, <span class="err-text">${r.failed} could not be copied</span>` : ''}.</p>`
        : r.paused ? '<p class="err-text">The last backup stopped because the Drive is nearly full.</p>' : '<p class="muted">No backup yet.</p>';
    // Trainers' folders (their sheets and anything they keep there) and the Reports folder, copied at the same times.
    const t = r.trainers || {};
    const tline = t.running ? `<b>Copying now…</b> ${t.copied || 0} copied so far.`
      : t.finishedAt ? `Last copied ${esc(fmtTime(t.finishedAt))} - <b>${t.copied || 0}</b> new or changed${t.same ? ` - ${t.same} unchanged` : ''}${t.failed ? ` - <span class="err-text">${t.failed} could not be copied</span>` : ''}.`
        : t.paused ? '<span class="err-text">Stopped because the Drive is nearly full.</span>' : 'Not copied yet - they go with the next backup.';
    const trainersBox = `<h3 class="h-sub">Trainers' files</h3><p class="muted small help">Each trainer's Drive folder (attendance and marks sheets, and anything they keep there) and the Reports folder are copied into <b>The ARK - Archive</b> too. A file is copied again only after it changes.</p>
      <p class="small">${tline}</p>${t.errors?.length ? fold('trainerBackupErr', `${t.errors.length} problem${t.errors.length === 1 ? '' : 's'}`, `<ul class="h-facts">${t.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`) : ''}
      <div class="row-actions"><button type="button" class="btn" data-act="trainerBackupNow"${t.running ? ' disabled' : ''}>Backup Now - Personal Drives</button></div>`;
    const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === Number(b.plan.hour) ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
    fill('m-backup', `${banner}
      <p class="muted help">Approved POE documents that students keep in their own Drive are copied into <b>The ARK - Archive</b> in ${esc(who)}'s Drive, so the college keeps them after a student leaves. If you change the backup account, copies already made stay where they are.</p>
      ${gauge}
      ${r.wrongAccount ? `<p class="err-text small">The Drive bridge runs as ${esc(r.email)}, but students share their files with ${esc(r.wrongAccount)}. Make them the same account (Manage - Google Drive - Backup account).</p>` : ''}
      ${r.lastError && !r.wrongAccount ? `<p class="err-text small">${esc(r.lastError)}</p>` : ''}
      ${last}
      <p class="small">${b.waiting ? `<b>${b.waiting}</b> approved and waiting for the next backup.` : 'Every approved document is backed up.'}</p>
      ${trainersBox}
      ${b.gaveUp.length ? fold('backupFailed', `${b.gaveUp.length} could not be copied`, `<ul class="mlist">${b.gaveUp.map((g) => `<li><span><b>${esc(g.name)}</b><small>${esc(g.admNo)} - ${esc(g.what)} - ${esc(g.error)}</small></span></li>`).join('')}</ul>
        <p class="muted small">Usually the student deleted the file or stopped sharing it.</p><button type="button" class="btn small" data-act="backupRetry">Try these again</button>`) : ''}
      <form id="backupForm" class="inline-form">
        <label class="grow">Repeat<select id="backupRepeat">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}"${k === b.plan.repeat ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="grow">At<select id="backupHour">${hours}</select></label>
        <button class="btn">Save</button>
      </form>
      <div class="row-actions"><button type="button" class="btn primary" data-act="backupNow"${b.level === 'full' ? ' disabled' : ''}>Back up now</button></div>
`);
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
    } catch (e) { fill('m-staff', `<p class="err-text">${esc(e.message)}</p>`); }
  }
  const STAFF_SORT = {
    name: (a, b) => (b.active - a.active) || a.name.localeCompare(b.name), code: (a, b) => (b.active - a.active) || a.code.localeCompare(b.code, undefined, { numeric: true }),
    role: (a, b) => (b.active - a.active) || ['MIS', 'HOD', 'IAO', 'EAO', 'TRAINER'].findIndex((r) => a.roles.includes(r)) - ['MIS', 'HOD', 'IAO', 'EAO', 'TRAINER'].findIndex((r) => b.roles.includes(r)) || a.name.localeCompare(b.name),
    pin: (a, b) => (b.active - a.active) || Number(a.hasPin) - Number(b.hasPin) || a.name.localeCompare(b.name) };
  // Each person is one row; tap it for their roles, end date and PIN. A saved change redraws the list, so the open rows are kept.
  const staffOpen = new Set();
  document.addEventListener('toggle', (e) => { const d = e.target; if (d.matches?.('.st-more') && d.isConnected) staffOpen[d.open ? 'add' : 'delete'](d.closest('li').dataset.code); }, true);
  function drawStaff() {
    try {
      const q = $('#staffSearch')?.value || '';
      cache.staff.sort(STAFF_SORT[staffSort] || STAFF_SORT.name);
      for (const id of [...picks.staff]) if (!cache.staff.some((x) => x.code === id) || lower(id) === lower(me()?.code || '')) picks.staff.delete(id);
      const noPin = cache.staff.filter((s) => s.active && !s.hasPin).length, def = cache.defaultPin;
      const firstPin = `<form id="defaultPinForm" class="default-pin"><div><b>First-time PIN</b>
          <p class="muted small">${def ? `Set${def.at ? ' ' + esc(fmtShort(def.at)) : ''}${def.by ? ' by ' + esc(def.by) : ''}.` : 'Not set. Staff without a PIN cannot sign in until you issue them one.'}</p><p class="muted small help">Anyone without a PIN of their own signs in with the first-time PIN, then chooses their own.</p></div>
        <span class="dp-row"><input id="defaultPin" inputmode="numeric" maxlength="8" placeholder="4 to 8 digits" aria-label="First-time PIN" autocomplete="off">
        <button class="btn small primary">${def ? 'Change' : 'Set'}</button>${def ? '<button type="button" class="btn small ghost" data-act="clearDefaultPin">Remove</button>' : ''}</span></form>`;
      fill('m-staff', `${firstPin}${noPin && !def ? `<p class="warn-text">${plural(noPin, 'staff member')} can't sign in yet. Set a first-time PIN above, or tap Issue PIN and give them a PIN privately.</p>` : ''}
        ${fold('staff', `Show the staff (${cache.staff.length})`, `<div class="list-tools"><input type="search" id="staffSearch" placeholder="Search staff" aria-label="Search staff">
        <select id="staffSort" aria-label="Sort staff"><option value="name">Name</option><option value="code">Staff code</option><option value="role">Role</option><option value="pin">No PIN yet first</option></select></div>
        ${pickBar('staff', cache.staff.filter((s) => lower(s.code) !== lower(me()?.code || '')).length, [['staff-off', 'Switch off selected'], ['staff-delete', 'Delete selected', 'danger-text']])}
        <ul class="mlist staff">${cache.staff.map((s, i) => `<li data-code="${esc(s.code)}" data-q="${esc((s.name + ' ' + s.code).toLowerCase())}" class="${s.active ? '' : 'gone'}">
          ${lower(s.code) === lower(me()?.code || '') ? '' : pickBox('staff', s.code, s.name)}
          <details class="st-more"${staffOpen.has(s.code) ? ' open' : ''}><summary><b>${esc(s.name)}</b>${s.active ? '' : ' <span class="pill">Off</span>'}${s.active && !s.hasPin ? ' <span class="pill pending">No PIN yet</span>' : ''}${s.endsOn && s.endsOn < todayISO() ? ' <span class="pill rejected">Ended</span>' : ''}
            <small>${esc(s.code)} - ${s.roles.map((r) => ROLE_LABEL[r] || r).join(', ') || 'no role yet'}${s.endsOn && s.endsOn >= todayISO() ? ` - until ${esc(fmtShort(s.endsOn))}` : ''}</small></summary>
          <span class="roles">${['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'].map((r) => `<label class="rolechip"><input type="checkbox" value="${r}" ${s.roles.includes(r) ? 'checked' : ''}>${ROLE_LABEL[r]}</label>`).join('')}
            ${['EAO', 'TRAINER', 'GUEST'].some((r) => s.roles.includes(r)) ? `<label class="ends small">Account ends<input type="date" data-ends value="${esc(s.endsOn || '')}"></label>` : ''}</span>
          <span class="st-actions"><button type="button" class="btn small" data-pin>${s.hasPin ? 'Reset PIN' : def ? 'Issue own PIN' : 'Issue PIN'}</button>
          <button type="button" class="btn small" data-active="${s.active ? '0' : '1'}">${s.active ? 'Switch off' : 'Switch on'}</button>
          ${lower(s.code) === lower(me()?.code || '') ? '' : `<button type="button" class="btn small ghost danger-text" data-delstaff="${esc(s.code)}" data-name="${esc(s.name)}">Delete</button>`}</span></details></li>`).join('')}</ul>`)}
        <details class="mdone"><summary>Add a staff member</summary><form id="addStaff" class="grid2">
          <label>Staff code<input id="nsCode" required autocapitalize="characters" placeholder="ICT070"></label><label>Name<input id="nsName" required placeholder="ICT OTIENO .J"></label>
          <label>Role<select id="nsRole"><option value="TRAINER">Trainer</option><option value="IAO">Internal Assessment Officer</option><option value="EAO">External Assessment Officer (a visitor)</option><option value="GUEST">Guest - enters practical marks only</option></select></label>
          <label id="nsEndsBox">Account ends - needed for an External officer or a Guest, optional for a Trainer<input type="date" id="nsEnds"></label>
          <button class="btn primary">Add and issue PIN</button></form></details>`);
      $('#staffSort').value = staffSort;
      syncBar('staff');
      if (q) { const s = $('#staffSearch'); s.value = q; s.dispatchEvent(new Event('input', { bubbles: true })); }
    } catch (e) { fill('m-staff', `<p class="err-text">${esc(e.message)}</p>`); }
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
      const d = need(await api('driveStatus')), { secret, report: r, archiveEmail, quotaGb } = d;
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
    } catch (e) { fill('m-drive', `<p class="err-text">${esc(e.message)}</p>`); }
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
    if (t.closest('#soBatch')) { batchSignoffs(t.closest('#soBatch')); return; }
    const ba = t.closest('[data-bact]'); if (ba) { batchAct(ba); return; }
    const ds = t.closest('[data-delstaff]');
    if (ds) {
      if (!confirm(`Delete ${ds.dataset.name} (${ds.dataset.delstaff})? They can no longer sign in. Their registers and marks stay under their name.`)) return;
      api('deleteStaff', { code: ds.dataset.delstaff }).then((r) => { need(r); toast('Staff member deleted', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
      return;
    }
    const dt = t.closest('[data-delstudent]');
    if (dt) {
      if (!confirm(`Delete ${dt.dataset.name} (${dt.dataset.delstudent}) from the class lists? Use this for someone added by mistake; Withdraw keeps their record. Their registered phone is freed.`)) return;
      api('deleteStudent', { admNo: dt.dataset.delstudent }).then((r) => { need(r); toast('Student deleted', 'ok'); dt.closest('li').remove(); pullRoster({ silent: true }); }).catch((err) => toast(err.message, 'err'));
      return;
    }
    if (t.closest('#msBatch')) { batchMarksheets(t.closest('#msBatch')); return; }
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
    const sortTh = t.closest('th[data-sort]');
    if (sortTh) { const k = sortTh.dataset.sort; ovSort = { key: k, dir: ovSort.key === k ? -ovSort.dir : 1 }; Tables.reset('overview'); drawOverview(); return; }
    const open = t.closest('[data-open]'); if (open) { openReport(open.dataset.open); return; }
    const bn = t.closest('[data-act="backupNow"]'); if (bn) { backupAction({ now: true }, bn, 'Backup asked for: it starts within a few minutes'); return; }
    const tbn = t.closest('[data-act="trainerBackupNow"]'); if (tbn) { backupAction({ trainerBackupNow: true }, tbn, 'Personal Drives backup asked for: it starts within a few minutes'); return; }
    const br = t.closest('[data-act="backupRetry"]'); if (br) { backupAction({ retry: true, now: true }, br, 'They will be tried again in the next backup'); return; }
    if (t.closest('[data-act="clearDefaultPin"]')) {
      if (confirm('Remove the first-time PIN? Staff without their own PIN will not be able to sign in.')) {
        api('setDefaultPin', { pin: '' }).then((r) => { need(r); toast('First-time PIN removed', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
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
    if (t.matches?.('[data-bpick]')) { const k = t.dataset.bpick; if (t.checked) picks[k].add(t.value); else picks[k].delete(t.value); syncBar(k); return; }
    if (t.matches?.('[data-bpickall]')) { const k = t.dataset.bpickall; for (const i of shownPicks(k)) { i.checked = t.checked; if (t.checked) picks[k].add(i.value); else picks[k].delete(i.value); } syncBar(k); return; }
    if (t.id === 'loadingFile' && t.files[0]) { readLoading(t.files[0]); t.value = ''; }
    if (t.closest('#loadingDepts')) drawLoadingSummary();
    if (t.id === 'ovTerm') { ovTerm = t.value; loadOverview(); }
    if (t.id === 'msClass') { msCls = t.value; msUnit = ''; drawMarksheets(); return; }
    if (t.id === 'msUnit') { msUnit = t.value; drawMarksheets(); return; }
    if (t.id === 'msStatus') { msShow = t.value; drawMarksheets(); return; }
    if (t.matches?.('[data-mspick]')) { if (t.checked) msPicked.add(t.dataset.mspick); else msPicked.delete(t.dataset.mspick); drawMarksheets(); return; }
    if (t.matches?.('[data-mspickall]')) { for (const b of $$('#m-marksheets [data-mspick]')) { if (t.checked) msPicked.add(b.dataset.mspick); else msPicked.delete(b.dataset.mspick); } drawMarksheets(); return; }
    if (t.matches?.('[data-sopick]')) { if (t.checked) soPicked.add(t.dataset.sopick); else soPicked.delete(t.dataset.sopick); drawSignoffs(); return; }
    if (t.matches?.('[data-sopickall]')) {
      for (const s of Tables.slice('signoffs', soList()).filter((x) => x.status === 'submitted')) { if (t.checked) soPicked.add(s.id); else soPicked.delete(s.id); }
      drawSignoffs(); return;
    }
    if (t.id === 'soSort') { soSort = t.value; Tables.reset('signoffs'); drawSignoffs(); }
    if (t.id === 'soStatus') { soShow = t.value; Tables.reset('signoffs'); drawSignoffs(); }
    if (t.id === 'staffSort') { staffSort = t.value; drawStaff(); }
    if (t.id === 'classFiles' && t.files.length) { addClassFiles([...t.files]); t.value = ''; }
    if (t.id === 'regFiles' && t.files.length) { readRegCodes([...t.files]); t.value = ''; }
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
    if (t.id === 'phoneSearch') { phoneQuery = t.value; Tables.reset('phones'); drawPhones(); return; }
    if (t.id === 'soSearch') { soQuery = t.value; Tables.reset('signoffs'); drawSignoffs(); return; }
    if (t.id === 'msSearch') { msQuery = t.value; drawMarksheets(); return; }
    if (t.id === 'grpSearch') { filterGrp(); return; }
    if (t.id === 'staffSearch') {
      const q = t.value.trim().toLowerCase();
      $$('#m-staff .staff li').forEach((li) => { li.hidden = q && !li.dataset.q.includes(q); });
      syncBar('staff');
    }
  });
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.matches?.('details.fold[data-sec]')) { if (d.open) secOpen.add(d.dataset.sec); else secOpen.delete(d.dataset.sec); }
  }, true);
  Tables.on('overview', drawOverview);
  Tables.on('signoffs', drawSignoffs);
  Tables.on('phones', drawPhones);
  Tables.on('classes', () => { const el = $('#m-classes'); if (el) replaceBody(el, classesHtml()); });
  document.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('tr[data-group], tr[data-open]');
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
      api('setDefaultPin', { pin }).then((r) => { need(r); toast('First-time PIN saved. Tell staff privately.', 'ok'); loadStaff(); }).catch((err) => toast(err.message, 'err'));
    }
    if (e.target.id === 'plForm') { e.preventDefault(); plSave(e.target); return; }
    if (e.target.id === 'termForm') saveTerm(e);
    if (e.target.id === 'addStaff') {
      e.preventDefault();
      const role = $('#nsRole').value;
      staffAction(null, { code: $('#nsCode').value.trim(), name: $('#nsName').value.trim(), roles: [role], resetPin: true, ...(['EAO', 'TRAINER', 'GUEST'].includes(role) ? { endsOn: $('#nsEnds').value } : {}) });
    }
  });

  return { render, refreshBadge, redrawCandidates: () => fill('m-candidates', Candidates.html()) };
})();
window.Admin = Admin;
