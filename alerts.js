/* Absences section (HOD and MIS Officer): the last section under Reports - students who have missed more lessons
 * of a unit than the limit set here. The list can be searched, sorted, and saved as Excel or PDF.
 * Uses app.js (api, state, $, esc, toast, hasRole, me) and tables.js (Tables). */
'use strict';

const Alerts = (() => {
  const al = { rows: [], limit: 3, term: null, termId: '', q: '', cls: '', part: '', loaded: false, seq: 0 };
  const box = () => $('#alerts');
  const allowed = () => hasRole('HOD') || hasRole('MIS');

  async function load() {
    const res = await api('absences', al.termId ? { termId: al.termId } : {});
    if (!res.ok) throw new Error(res.error || 'Could not count the absences');
    Object.assign(al, { rows: res.rows || [], limit: res.limit ?? 3, term: res.term, loaded: true });
  }

  async function render() {
    if (!allowed()) { box().innerHTML = ''; return; }
    if (!navigator.onLine) { box().innerHTML = '<div class="card notice"><h2>Absences need internet</h2><p>They are counted from every trainer\'s registers on the server.</p></div>'; return; }
    if (!al.loaded) box().innerHTML = '<div class="card"><p class="muted">Counting absences…</p></div>';
    const seq = ++al.seq;
    try { await load(); } catch (e) { if (seq === al.seq) box().innerHTML = `<div class="card notice"><h2>Could not count absences</h2><p>${esc(e.message)}</p></div>`; return; }
    if (seq === al.seq) draw();
  }

  /** Below 75% attendance in that unit, or not. */
  const partOf = (r) => (r.pct !== null && r.pct < 75 ? 'low' : 'ok');
  const shown = (part = al.part) => {
    const q = al.q.trim().toLowerCase();
    return al.rows.filter((r) => (!al.cls || r.classCode === al.cls) && (!part || partOf(r) === part)
      && (!q || [r.name, r.admNo, r.unitName, r.unitCode, r.trainerName].some((x) => String(x || '').toLowerCase().includes(q))));
  };
  const sorted = (list) => Tables.sort('absences', list, { name: (r) => r.name, adm: (r) => r.admNo, cls: (r) => r.classCode, unit: (r) => r.unitName,
    trainer: (r) => r.trainerName, missed: (r) => -r.missed, pct: (r) => r.pct }, 'missed');
  function draw() {
    const list = sorted(shown()), any = shown('');
    list.forEach((r, i) => { r.sn = i + 1; });
    const classes = [...new Set(al.rows.map((r) => r.classCode))].sort();
    const now = state.meta.term?.id || '', past = (state.meta.terms || []).filter((t) => t.id !== now);
    const th = (col, label, cls) => Tables.th('absences', col, label, cls || '');
    box().innerHTML = `
      <div class="card alerts-head">
        <div class="msec-head"><h2>Absences</h2><button type="button" class="btn small ghost" data-act="reload-alerts">Refresh</button></div>
        <div class="poe-filters">
          ${past.length ? `<select id="alertTerm" aria-label="Term"><option value="">${esc(state.meta.term?.duration || state.meta.term?.name || 'Current term')} (current)</option>${past.map((t) => `<option value="${esc(t.id)}"${t.id === al.termId ? ' selected' : ''}>${esc(t.duration || t.name)}</option>`).join('')}</select>` : ''}
          <select id="alertClass" aria-label="Class"><option value="">All classes</option>${classes.map((c) => `<option value="${esc(c)}" data-n="${al.rows.filter((r) => r.classCode === c).length}"${c === al.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <select id="alertStatus" aria-label="Attendance"><option value="">All</option>${[['low', 'Below 75%', 'r'], ['ok', '75% up', 'a']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((r) => partOf(r) === k).length}"${k === al.part ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <input type="search" id="alertSearch" placeholder="Name, admission no., unit or trainer" value="${esc(al.q)}" aria-label="Search">
        </div>
        <p class="muted small help">A double lesson counts as two.</p>
        <details class="more-opts"><summary>Missed more than ${plural(al.limit, 'lesson')} of a unit</summary><form id="alertLimitForm" class="alert-limit">
          <label>Tell me about students who have missed more than
            <span class="input-suffix"><input type="number" id="alertLimit" min="0" max="60" step="1" value="${al.limit}"><span>lessons of a unit</span></span></label>
          <button class="btn small">Save</button>
        </form></details>
      </div>
      <div class="al-out">${list.length ? `<div class="card table-card"><div class="table-wrap"><table class="report-table alerts-table">
        <thead><tr><th class="num">S/N</th>${th('name', 'Student')}${th('adm', 'Admission no.')}${th('cls', 'Class')}${th('unit', 'Unit')}${th('trainer', 'Trainer')}${th('missed', 'Missed', 'num')}${th('pct', 'Attendance', 'num')}</tr></thead>
        <tbody>${Tables.slice('absences', list).map((r) => `<tr class="${r.pct !== null && r.pct < 75 ? 'below' : ''}"><td class="num">${r.sn}</td><td class="who">${esc(r.name)}</td><td class="tadm">${esc(r.admNo)}</td>
          <td>${esc(r.classCode)}</td><td>${esc(r.unitName)}</td><td>${esc(r.trainerName)}</td><td class="num"><b>${r.missed}</b> of ${r.held}</td><td class="num">${r.pct === null ? '–' : r.pct + '%'}</td></tr>`).join('')}</tbody>
      </table></div>${Tables.bar('absences', list)}
      <div class="row-actions table-actions">
        <button type="button" class="btn" data-act="alerts-xlsx"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Export Excel</button>
        <button type="button" class="btn" data-act="alerts-pdf"><svg class="i" aria-hidden="true"><use href="#i-print"/></svg>Save as PDF</button>
      </div></div>`
      : `<div class="empty-state"><svg class="i" aria-hidden="true"><use href="#i-bell"/></svg><b>No one over the limit</b><span>Nobody${al.cls ? ' in ' + esc(al.cls) : ''} has missed more than ${al.limit} lesson${al.limit === 1 ? '' : 's'} of a unit${al.q ? ' that matches the search' : ''}.</span></div>`}</div>`;
  }
  function sheet() {
    const list = sorted(shown());
    const head = ['S/N', 'Admission no.', 'Name', 'Class', 'Unit code', 'Unit', 'Trainer', 'Lessons missed', 'Lessons held', 'Attendance %'];
    return { head, rows: list.map((r, i) => [i + 1, r.admNo, r.name, r.classCode, r.unitCode, r.unitName, r.trainerName, r.missed, r.held, r.pct === null ? '' : r.pct]) };
  }

  function wire() {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#alerts')) return;
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'reload-alerts') render();
      if (a.dataset.act === 'alerts-xlsx' || a.dataset.act === 'alerts-pdf') {
        const { head, rows } = sheet();
        const title = `Absences over ${al.limit} lessons${al.cls ? ' ' + al.cls : ''}`;
        if (a.dataset.act === 'alerts-xlsx') Tables.exportXlsx(title, head, rows);
        else Tables.print(title, `${al.term ? (al.term.duration || al.term.name) + ' - ' : ''}${new Set(rows.map((r) => r[1])).size} student(s) - printed ${new Date().toLocaleDateString()}`, head, rows);
      }
    });
    document.addEventListener('submit', async (e) => {
      if (e.target.id !== 'alertLimitForm') return;
      e.preventDefault();
      try {
        const res = await api('setAbsenceLimit', { limit: Number($('#alertLimit').value) });
        if (!res.ok) throw new Error(res.error);
        toast(`You will be told about students who miss more than ${res.limit} lesson${res.limit === 1 ? '' : 's'} of a unit`, 'ok');
        Tables.reset('absences');
        render();
      } catch (err) { toast(err.message, 'err'); }
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'alertClass') { al.cls = e.target.value; Tables.reset('absences'); draw(); }
      if (e.target.id === 'alertStatus') { al.part = e.target.value; Tables.reset('absences'); draw(); }
      if (e.target.id === 'alertTerm') { al.termId = e.target.value; Tables.reset('absences'); render(); }
    });
    document.addEventListener('input', (e) => {
      if (e.target.id !== 'alertSearch') return;
      al.q = e.target.value; Tables.reset('absences');
      clearTimeout(al.qt); al.qt = setTimeout(draw, 150);
    });
    Tables.on('absences', draw);
  }
  wire();
  return { render };
})();
window.Alerts = Alerts;
