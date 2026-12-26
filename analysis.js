/* Analysis section under Reports: for the units loaded in a term, how many trainees reached each competency level
 * in the assessments ticked (CAT 1-3, PRAC 1-3), per class and unit, and who has no mark yet. Levels: Mastery 80+,
 * Proficient 65–79, Competent 50–64, Not Yet Competent below 50. Counted on the server from the marks sent, so it
 * needs internet. A trainer sees their own units; the HOD, MIS Officer and Internal Assessment Officer see every unit.
 * Uses app.js (api, state, $, esc, toast, lower) and tables.js (Tables). */
'use strict';

const Analysis = (() => {
  const ALL = [['cat1', 'CAT 1'], ['cat2', 'CAT 2'], ['cat3', 'CAT 3'], ['prac1', 'PRAC 1'], ['prac2', 'PRAC 2'], ['prac3', 'PRAC 3']];
  const BIT = Object.fromEntries(ALL.map(([c], i) => [c, 1 << i]));   // same order as the server's MARK_COLS
  const LEVELS = [['m', 'Mastery', 'M', '80+'], ['p', 'Proficient', 'P', '65-79'], ['c', 'Competent', 'C', '50-64'], ['n', 'Not Yet Competent', 'NYC', 'below 50']];
  // Full heading on wide screens, the short one on a phone (styles.css swaps them) so the table needs no sideways scroll.
  const headOf = (full, short) => `<span class="an-full">${full}</span><span class="an-short" aria-hidden="true">${short}</span>`;
  const savedTicks = () => { try { const v = JSON.parse(localStorage.getItem('an:cols')); if (Array.isArray(v)) return new Set(v); } catch { /* none saved */ } return new Set(['cat1', 'cat2', 'cat3']); };
  const an = { termId: '', dept: '', cls: '', ticked: savedTicks(), thisTerm: false, res: null, open: '', q: '', part: '', seq: 0 };
  const box = () => $('#analysis');
  const cols = () => ALL.filter(([c]) => an.ticked.has(c));
  const has = (r, c) => r.type !== 'T' || !c.startsWith('prac');
  /** The ticked assessments this unit has, by its own names. One it does not have shows only when marks are in it. */
  const colsOf = (r) => cols().filter(([c]) => has(r, c) || LEVELS.some(([k]) => r.cols[c][k])).map(([c, l]) => [c, itemName(l, r.type)]);

  async function render() {
    if (!navigator.onLine) { box().innerHTML = '<div class="card notice"><h2>Analysis needs internet</h2><p>It is counted from the marks sent to the server.</p></div>'; return; }
    if (!an.res) box().innerHTML = '<div class="card"><p class="muted">Counting marks…</p></div>';
    const seq = ++an.seq;
    try {
      const res = await api('marksAnalysis', { termId: an.termId, dept: an.dept, classCode: an.cls, thisTermOnly: an.thisTerm });
      if (!res.ok) throw new Error(res.error || 'Could not count the marks');
      if (seq !== an.seq) return;
      an.res = res; an.dept = res.dept || ''; an.cls = res.classCode; an.open = '';
    } catch (e) { if (seq === an.seq) box().innerHTML = `<div class="card notice"><h2>Could not count the marks</h2><p>${esc(e.message)}</p></div>`; return; }
    draw();
  }

  /** The class's totals over all its units, as one more unit row. */
  function withTotals(rows) {
    if (rows.length < 2 || an.cls === '*') return rows;
    const sum = {};
    for (const [c] of ALL) {
      sum[c] = { m: 0, p: 0, c: 0, n: 0, none: 0 };
      for (const r of rows) for (const k of Object.keys(sum[c])) sum[c][k] += r.cols[c][k];
    }
    return [...rows, { total: true, classCode: an.cls, unitCode: '', unitName: an.q || an.part ? 'These units' : 'All units', trainerName: '', students: rows[0].students, cols: sum }];
  }
  /** The students of the unit's class with no mark in that assessment, by admission number: [[admNo, name], …]. */
  const missing = (r, c) => (has(r, c) ? an.res.students?.[r.classCode] || [] : []).filter(([adm]) => !((r.got?.[lower(adm)] || 0) & BIT[c]));

  /** Marks not entered in the ticked assessments of a unit, and which part of the list it is in: none, some or full. */
  const missingIn = (r) => colsOf(r).reduce((n, [c]) => n + r.cols[c].none, 0);
  const partOf = (r) => { const n = missingIn(r); return !n ? 'full' : colsOf(r).every(([c]) => LEVELS.every(([k]) => !r.cols[c][k])) ? 'none' : 'some'; };
  /** The units on show: the ones with a ticked assessment, that match the words typed and the part chosen, in the order chosen. */
  function units(part = an.part) {
    const q = an.q.trim().toLowerCase();
    const list = (an.res.rows || []).filter((r) => colsOf(r).length && (!part || partOf(r) === part)
      && (!q || `${r.unitName} ${r.unitCode} ${r.classCode} ${r.trainerName}`.toLowerCase().includes(q)));
    return part === an.part ? Tables.sort('analysis', list, { cls: (r) => `${r.classCode} ${r.unitName}`, unit: (r) => `${r.unitName} ${r.classCode}`, trainer: (r) => `${r.trainerName} ${r.classCode}`, missing: missingIn }, 'cls') : list;
  }

  function draw() {
    const res = an.res, any = units(null), rows = withTotals(units()), shown = cols(), all = an.cls === '*';
    const now = state.meta.term?.id || '', past = (state.meta.terms || []).filter((t) => t.id !== now);
    const termName = res.term ? res.term.duration || res.term.name : '';
    const span = (all ? 1 : 0) + 3 + LEVELS.length + 1;
    const num = (n) => (n ? `<b>${n}</b>` : '<span class="muted">0</span>');
    const body = rows.map((r, i) => {
      const mine = colsOf(r), group = mine.map(([c, label], j) => {
        const x = r.cols[c];
        const head = j ? '' : `<td class="num" rowspan="${mine.length}">${r.total ? '' : i + 1}</td>
          ${all ? `<td rowspan="${mine.length}" class="an-ccol">${esc(r.classCode)}</td>` : ''}
          <td rowspan="${mine.length}" class="an-unit"><b>${esc(r.unitName)}</b>${r.total ? '' : `<small>${all ? `<span class="an-cls">${esc(r.classCode)} - </span>` : ''}${esc(r.unitCode)}${r.trainerName ? ' - ' + esc(r.trainerName) : ''}</small>`}</td>`;
        const key = `${i}|${c}`;
        const none = !x.none ? '<span class="muted">0</span>' : r.total ? `<b>${x.none}</b>`
          : `<button type="button" class="an-none${an.open === key ? ' on' : ''}" data-anmiss="${key}" aria-expanded="${an.open === key}" title="Show who has no mark">${x.none}</button>`;
        return `<tr class="${r.total ? 'an-total' : ''}${j === 0 ? ' an-first' : ''}">${head}<td>${label}</td>
          ${LEVELS.map(([k]) => `<td class="num an-${k}">${num(x[k])}</td>`).join('')}<td class="num">${none}</td></tr>`;
      }).join('');
      const [oi, oc] = an.open.split('|');
      if (Number(oi) !== i || !an.ticked.has(oc) || r.total) return group;
      const who = missing(r, oc), label = itemName(ALL.find(([c]) => c === oc)[1], r.type);
      return group + `<tr class="an-miss"><td colspan="${span}">
        <div class="an-miss-head"><b>No ${label} mark - ${esc(r.unitName)}${all ? ' - ' + esc(r.classCode) : ''}</b><button type="button" class="btn small ghost" data-anmiss="${an.open}">Close</button></div>
        <ol>${who.map(([adm, name]) => `<li><span class="tadm">${esc(adm)}</span> ${esc(name)}</li>`).join('')}</ol></td></tr>`;
    }).join('');
    box().innerHTML = `
      <div class="card alerts-head">
        <div class="msec-head"><h2>Marks analysis</h2><button type="button" class="btn small ghost" data-act="reload-analysis">Refresh</button></div>
        <div class="poe-filters">
          ${past.length ? `<select id="anTerm" aria-label="Term"><option value="">${esc(state.meta.term?.duration || state.meta.term?.name || 'Current term')} (current)</option>${past.map((t) => `<option value="${esc(t.id)}"${t.id === an.termId ? ' selected' : ''}>${esc(t.duration || t.name)}</option>`).join('')}</select>` : ''}
          ${(res.depts || []).length > 1 ? `<select id="anDept" aria-label="Department"><option value="">All departments</option>${res.depts.map((d) => `<option${d === an.dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select>` : ''}
          <select id="anClass" aria-label="Class">${(res.classes || []).map((c) => `<option${c === an.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}${(res.classes || []).length > 1 || an.dept ? `<option value="*"${all ? ' selected' : ''}>${an.dept ? `All ${esc(an.dept)} classes` : 'All classes'}</option>` : ''}</select>
        </div>
        <input type="search" id="anSearch" placeholder="Search unit or trainer" aria-label="Search units" value="${esc(an.q)}">
        <select id="anStatus" aria-label="Marks"><option value="">All</option>${[['none', 'No marks yet', 'r'], ['some', 'Some missing', 'a'], ['full', 'All entered', 'g']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((r) => partOf(r) === k).length}"${k === an.part ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <div class="an-filters"><div class="an-ticks" role="group" aria-label="Assessments">
          ${ALL.map(([c, label]) => `<label class="check"><input type="checkbox" data-antick="${c}"${an.ticked.has(c) ? ' checked' : ''}> ${label}</label>`).join('')}
        </div>
        <label class="check"><input type="checkbox" id="anThisTerm"${an.thisTerm ? ' checked' : ''}> Only marks entered this term</label></div>
        <p class="muted small help">Units loaded for ${esc(termName)}. Tap a Not entered number to see who.</p>
      </div>
      <div class="an-out">${!shown.length ? '<div class="empty-state"><svg class="i" aria-hidden="true"><use href="#i-chart"/></svg><b>Tick an assessment</b><span>Choose at least one CAT or PRAC to analyse.</span></div>'
      : rows.length ? `<div class="card table-card"><div class="table-wrap"><table class="report-table an-table">
        <thead><tr><th class="num">S/N</th>${all ? '<th class="an-ccol">Class</th>' : ''}<th>Unit</th><th>${headOf('Assessment', 'Test')}</th>${LEVELS.map(([k, l, s]) => `<th class="num an-${k}" title="${l}">${headOf(l, s)}</th>`).join('')}<th class="num">${headOf('Not entered', 'Missing')}</th></tr></thead>
        <tbody>${body}</tbody>
      </table></div>
      <p class="an-key muted small help">${LEVELS.map(([, l, s, range]) => `<b>${s}</b> ${l} ${range}`).join(' - ')} - <b>Missing</b> no mark yet</p>
      <div class="row-actions table-actions">
        <button type="button" class="btn" data-act="analysis-xlsx"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Export Excel</button>
        <button type="button" class="btn" data-act="analysis-pdf"><svg class="i" aria-hidden="true"><use href="#i-print"/></svg>Save as PDF</button>
        <button type="button" class="btn" data-act="analysis-missing"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Not entered list</button>
      </div></div>`
      : `<div class="empty-state"><svg class="i" aria-hidden="true"><use href="#i-chart"/></svg><b>No units</b><span>${any.length || an.q ? 'No unit matches.' : 'No units are loaded for you in this term.'}</span></div>`}</div>`;
  }

  function sheet() {
    const head = ['S/N', 'Class', 'Unit code', 'Unit', 'Trainer', 'Assessment', ...LEVELS.map(([, l]) => l), 'Not entered', 'Students'];
    const rows = [];
    withTotals(units()).forEach((r, i) => colsOf(r).forEach(([c, label]) => {
      const x = r.cols[c];
      rows.push([r.total ? '' : i + 1, r.classCode, r.unitCode, r.unitName, r.trainerName, label, x.m, x.p, x.c, x.n, x.none, r.students]);
    }));
    return { head, rows };
  }
  /** Every student with no mark in a ticked assessment, one line per unit and assessment. */
  function missingSheet() {
    const head = ['S/N', 'Class', 'Unit code', 'Unit', 'Trainer', 'Assessment', 'Admission no.', 'Name'];
    const rows = [];
    for (const r of units()) for (const [c, label] of colsOf(r)) for (const [adm, name] of missing(r, c)) rows.push([rows.length + 1, r.classCode, r.unitCode, r.unitName, r.trainerName, label, adm, name]);
    return { head, rows };
  }

  function wire() {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#analysis')) return;
      const m = e.target.closest('[data-anmiss]');
      if (m) { an.open = an.open === m.dataset.anmiss ? '' : m.dataset.anmiss; draw(); return; }
      const a = e.target.closest('[data-act]'); if (!a) return;
      const t = an.res?.term, scope = an.cls === '*' ? (an.dept ? `${an.dept} classes` : 'All classes') : an.cls, names = cols().map(([, l]) => l).join(', ');
      const sub = `Department of Computing and Informatics - ${t ? (t.duration || t.name) + ' - ' : ''}${names}${an.thisTerm ? ' - marks entered this term' : ''} - printed ${new Date().toLocaleDateString()}`;
      if (a.dataset.act === 'reload-analysis') render();
      if (a.dataset.act === 'analysis-xlsx') { const s = sheet(); Tables.exportXlsx(`Marks analysis - ${scope}`, s.head, s.rows); }
      if (a.dataset.act === 'analysis-pdf') { const s = sheet(); Tables.print(`Marks analysis - ${scope}`, sub, s.head, s.rows); }
      if (a.dataset.act === 'analysis-missing') {
        const s = missingSheet();
        if (!s.rows.length) toast('Every student has a mark in the ticked assessments', 'ok');
        else Tables.exportXlsx(`Marks not entered - ${scope}`, s.head, s.rows);
      }
    });
    document.addEventListener('change', (e) => {
      if (!e.target.closest('#analysis')) return;
      if (e.target.id === 'anStatus') { an.part = e.target.value; an.open = ''; draw(); }
      if (e.target.id === 'anTerm') { an.termId = e.target.value; an.cls = an.dept ? '*' : ''; render(); }
      // A department opens with all its classes; All departments goes back to one class.
      if (e.target.id === 'anDept') { an.dept = e.target.value; an.cls = an.dept ? '*' : ''; render(); }
      if (e.target.id === 'anClass') { an.cls = e.target.value; render(); }
      if (e.target.id === 'anThisTerm') { an.thisTerm = e.target.checked; render(); }
      const tick = e.target.dataset.antick;
      if (tick) {
        if (e.target.checked) an.ticked.add(tick); else an.ticked.delete(tick);
        try { localStorage.setItem('an:cols', JSON.stringify([...an.ticked])); } catch { /* private mode */ }
        draw();
      }
    });
  }
  document.addEventListener('input', (e) => { if (e.target.id === 'anSearch') { an.q = e.target.value; an.open = ''; draw(); } });
  Tables.on('analysis', () => { an.open = ''; draw(); });
  wire();
  return { render };
})();
window.Analysis = Analysis;
