/* Analysis section under Report(s): for the units loaded in a term, how many trainees reached each competency level
 * in every CAT (or PRAC), per class and unit. Levels: Mastery 80+, Proficient 65–79, Competent 50–64, Not Yet
 * Competent below 50. Counted on the server from the marks sent, so it needs internet. A trainer sees their own units;
 * the HOD, MIS Officer and Internal Assessment Officer see every unit.
 * Uses app.js (api, state, $, esc, toast) and tables.js (Tables). */
'use strict';

const Analysis = (() => {
  const an = { termId: '', cls: '', kind: 'cat', thisTerm: false, res: null, seq: 0 };
  const box = () => $('#analysis');
  const LEVELS = [['m', 'Mastery', '80+'], ['p', 'Proficient', '65–79'], ['c', 'Competent', '50–64'], ['n', 'Not Yet Competent', 'below 50']];
  const COLS = { cat: [['cat1', 'CAT 1'], ['cat2', 'CAT 2'], ['cat3', 'CAT 3']], prac: [['prac1', 'PRAC 1'], ['prac2', 'PRAC 2'], ['prac3', 'PRAC 3']] };

  async function render() {
    if (!navigator.onLine) { box().innerHTML = '<div class="card notice"><h2>Analysis needs internet</h2><p>It is counted from the marks sent to the server.</p></div>'; return; }
    if (!an.res) box().innerHTML = '<div class="card"><p class="muted">Counting marks…</p></div>';
    const seq = ++an.seq;
    try {
      const res = await api('marksAnalysis', { termId: an.termId, classCode: an.cls, thisTermOnly: an.thisTerm });
      if (!res.ok) throw new Error(res.error || 'Could not count the marks');
      if (seq !== an.seq) return;
      an.res = res; an.cls = res.classCode;
    } catch (e) { if (seq === an.seq) box().innerHTML = `<div class="card notice"><h2>Could not count the marks</h2><p>${esc(e.message)}</p></div>`; return; }
    draw();
  }

  /** The class's totals over all its units, as one more unit row. */
  function withTotals(rows) {
    if (rows.length < 2 || an.cls === '*') return rows;
    const cols = {};
    for (const [c] of [...COLS.cat, ...COLS.prac]) {
      cols[c] = { m: 0, p: 0, c: 0, n: 0, none: 0 };
      for (const r of rows) for (const k of Object.keys(cols[c])) cols[c][k] += r.cols[c][k];
    }
    return [...rows, { total: true, classCode: an.cls, unitCode: '', unitName: 'All units', trainerName: '', students: rows[0].students, cols }];
  }

  function draw() {
    const res = an.res, rows = withTotals(res.rows || []), cols = COLS[an.kind], all = an.cls === '*';
    const now = state.meta.term?.id || '', past = (state.meta.terms || []).filter((t) => t.id !== now);
    const termName = res.term ? res.term.duration || res.term.name : '';
    const num = (n, of) => (n ? `<b>${n}</b>${of ? `<small> ${Math.round((100 * n) / of)}%</small>` : ''}` : '<span class="muted">0</span>');
    const body = rows.map((r, i) => cols.map(([c, label], j) => {
      const x = r.cols[c], entered = x.m + x.p + x.c + x.n;
      const head = j ? '' : `<td class="num" rowspan="${cols.length}">${r.total ? '' : i + 1}</td>
        ${all ? `<td rowspan="${cols.length}">${esc(r.classCode)}</td>` : ''}
        <td rowspan="${cols.length}" class="an-unit"><b>${esc(r.unitName)}</b>${r.total ? '' : `<small>${esc(r.unitCode)}${r.trainerName ? ' - ' + esc(r.trainerName) : ''}</small>`}</td>`;
      return `<tr class="${r.total ? 'an-total' : ''}${j === 0 ? ' an-first' : ''}">${head}<td>${label}</td>
        ${LEVELS.map(([k]) => `<td class="num an-${k}">${num(x[k], entered)}</td>`).join('')}
        <td class="num">${x.none ? x.none : '<span class="muted">0</span>'}</td></tr>`;
    }).join('')).join('');
    box().innerHTML = `
      <div class="card alerts-head">
        <div class="msec-head"><h2>Marks analysis</h2><button type="button" class="btn small ghost" data-act="reload-analysis">Refresh</button></div>
        <div class="poe-filters">
          ${past.length ? `<select id="anTerm" aria-label="Term"><option value="">${esc(state.meta.term?.duration || state.meta.term?.name || 'Current term')} (current)</option>${past.map((t) => `<option value="${esc(t.id)}"${t.id === an.termId ? ' selected' : ''}>${esc(t.duration || t.name)}</option>`).join('')}</select>` : ''}
          <select id="anClass" aria-label="Class">${(res.classes || []).map((c) => `<option${c === an.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}${(res.classes || []).length > 1 ? `<option value="*"${all ? ' selected' : ''}>All classes</option>` : ''}</select>
          <div class="chips" role="group" aria-label="Show">
            <button type="button" class="chipbtn${an.kind === 'cat' ? ' on' : ''}" data-ankind="cat">CATs</button>
            <button type="button" class="chipbtn${an.kind === 'prac' ? ' on' : ''}" data-ankind="prac">PRACs</button>
          </div>
          <label class="check"><input type="checkbox" id="anThisTerm"${an.thisTerm ? ' checked' : ''}> Only marks entered this term</label>
        </div>
        <p class="muted small">Units loaded for ${esc(termName)} - Mastery 80+ - Proficient 65–79 - Competent 50–64 - Not Yet Competent below 50.</p>
      </div>
      ${rows.length ? `<div class="card table-card"><div class="table-wrap"><table class="report-table an-table">
        <thead><tr><th class="num">S/N</th>${all ? '<th>Class</th>' : ''}<th>Unit</th><th>${an.kind === 'cat' ? 'CAT' : 'PRAC'}</th>${LEVELS.map(([k, l]) => `<th class="num an-${k}">${l}</th>`).join('')}<th class="num">Not entered</th></tr></thead>
        <tbody>${body}</tbody>
      </table></div>
      <div class="row-actions table-actions">
        <button type="button" class="btn" data-act="analysis-xlsx"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Export Excel</button>
        <button type="button" class="btn" data-act="analysis-pdf"><svg class="i" aria-hidden="true"><use href="#i-print"/></svg>Save as PDF</button>
      </div></div>`
      : '<div class="empty-state"><svg class="i" aria-hidden="true"><use href="#i-chart"/></svg><b>No units</b><span>No units are loaded for you in this term.</span></div>'}`;
  }

  function sheet() {
    const head = ['S/N', 'Class', 'Unit code', 'Unit', 'Trainer', 'Assessment', ...LEVELS.map(([, l]) => l), 'Not entered', 'Students'];
    const rows = [];
    withTotals(an.res.rows || []).forEach((r, i) => COLS[an.kind].forEach(([c, label]) => {
      const x = r.cols[c];
      rows.push([r.total ? '' : i + 1, r.classCode, r.unitCode, r.unitName, r.trainerName, label, x.m, x.p, x.c, x.n, x.none, r.students]);
    }));
    return { head, rows };
  }

  function wire() {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#analysis')) return;
      const k = e.target.closest('[data-ankind]');
      if (k) { an.kind = k.dataset.ankind; draw(); return; }
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'reload-analysis') render();
      if (a.dataset.act === 'analysis-xlsx' || a.dataset.act === 'analysis-pdf') {
        const { head, rows } = sheet(), t = an.res.term;
        const title = `Marks analysis - ${an.cls === '*' ? 'All classes' : an.cls} - ${an.kind === 'cat' ? 'CATs' : 'PRACs'}`;
        if (a.dataset.act === 'analysis-xlsx') Tables.exportXlsx(title, head, rows);
        else Tables.print(title, `Department of Computing and Informatics - ${t ? (t.duration || t.name) + ' - ' : ''}${an.thisTerm ? 'marks entered this term - ' : ''}printed ${new Date().toLocaleDateString()}`, head, rows);
      }
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'anTerm') { an.termId = e.target.value; an.cls = ''; render(); }
      if (e.target.id === 'anClass') { an.cls = e.target.value; render(); }
      if (e.target.id === 'anThisTerm') { an.thisTerm = e.target.checked; render(); }
    });
  }
  wire();
  return { render };
})();
window.Analysis = Analysis;
