/* Candidates for the summative assessment (Manage tab: Assessment Officers, the HOD and the MIS Officer).
 * Choose a class unit; the rules say - the least attendance this term, which POE items must be in (all of them or at
 * least one, sent or approved), which marks must be in - and get the list of who can sit it, with the reasons for anyone
 * who cannot. Export to Excel or print / save as PDF. Uses app.js (api, state, $, $$, esc, toast, me, initials) and Tables. */
'use strict';

const Candidates = (() => {
  const POE = ['CAT1', 'CAT2', 'CAT3', 'CAT4', 'PRAC1', 'PRAC2', 'PRAC3'];
  const MARKS = ['cat1', 'cat2', 'cat3', 'prac1', 'prac2', 'prac3'];
  const label = (i) => itemName(String(i).toUpperCase().replace(/^(CAT|PRAC)(\d)$/, '$1 $2'), unitTypeAt(cs.cls, cs.unit));
  /** What the unit is assessed on: a theory unit has no practicals to ask for. */
  const itemsOf = (list) => (unitTypeAt(cs.cls, cs.unit) === 'T' ? list.filter((i) => !/^prac/i.test(i)) : list);
  const cs = { open: false, busy: false, err: '', q: '', only: '', cls: '', unit: '', res: null, show: 'yes', rules: { minAtt: 75, poe: { items: ['CAT1', 'CAT2'], need: 'all', approvedOnly: false }, marks: { items: ['cat1', 'cat2'], need: 'all' } } };
  try { const saved = JSON.parse(localStorage.getItem('candRules') || 'null'); if (saved) cs.rules = saved; } catch { /* private mode */ }
  const allowed = () => hasRole('IAO') || hasRole('HOD') || hasRole('MIS');

  const list = () => [...new Map(state.units.map((u) => [`${u.classCode}|${u.code}`, u])).values()];
  const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  /** First the class units, to choose one; then who can sit it, with the rules in one line. */
  function html() {
    if (!cs.open) {
      const all = list(), classes = [...new Set(all.map((u) => u.classCode))].sort();
      if (!all.length) return '<p class="muted">Class units show here once the trainer loading is uploaded.</p>';
      return `<p class="muted small help">Who can sit a unit's summative assessment: choose the class unit to see the list. The rules (attendance, POE and marks) can be changed there and are remembered on this device.</p>
        <p class="muted m-now">Who can sit? Choose the class unit.</p>
        <div class="list-tools cd-tools"><input type="search" id="cdSearch" placeholder="Find a class or unit" aria-label="Find a class or unit" value="${esc(cs.q)}">
          <select id="cdClass" aria-label="Class"><option value="">All classes</option>${classes.map((c) => `<option${c === cs.only ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div id="cdUnits"></div>`;
    }
    const u = list().find((x) => x.classCode === cs.cls && x.code === cs.unit);
    return `<div class="cd-head"><button type="button" class="m-back" data-cdback aria-label="Choose another class unit">${BACK}</button><div><h3>${esc(u?.name || cs.unit)}</h3><p class="muted small">${esc(cs.cls)} - ${esc(cs.unit)}</p></div></div>
      <p class="cd-rules"><span>${esc(ruleText(shownRules()).replace(/^(?!no rules)/, 'Needs ').replace('no rules', 'No rules: everyone can sit'))}</span> <button type="button" class="m-more" data-cdrules>Change</button></p>
      <div id="cdOut">${cs.busy ? '<p class="muted" role="status">Loading…</p>' : cs.err ? `<div class="m-failed"><p class="err-text">${esc(cs.err)}</p><button type="button" class="btn small" id="cdGo">Try again</button></div>` : cs.res ? resultHtml() : ''}</div>`;
  }
  function drawUnits() {
    const el = $('#cdUnits'); if (!el) return;
    const w = cs.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const rows = Tables.sort('candUnits', list().filter((u) => (!cs.only || u.classCode === cs.only) && w.every((k) => `${u.classCode} ${u.code} ${u.name} ${u.trainerName || ''}`.toLowerCase().includes(k))), { cls: (u) => `${u.classCode} ${u.name}`, unit: (u) => `${u.name} ${u.classCode}` }, 'cls');
    el.innerHTML = rows.length ? `<ul class="mlist">${Tables.slice('candUnits', rows).map((u) => `<li class="ml-row"><button type="button" data-cdunit="${esc(u.classCode)}|${esc(u.code)}"><span class="ml-t"><b>${esc(u.name || u.code)}</b><small>${esc(u.classCode)} - ${esc(u.code)}</small></span><svg class="ml-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button></li>`).join('')}</ul>${Tables.bar('candUnits', rows)}` : '<p class="muted">Nothing matches.</p>';
  }
  /** The rules as they apply to this unit: a theory unit has no practicals to ask for. */
  const shownRules = () => ({ ...cs.rules, poe: { ...cs.rules.poe, items: itemsOf(POE).filter((i) => cs.rules.poe.items.includes(i)) }, marks: { ...cs.rules.marks, items: itemsOf(MARKS).filter((i) => cs.rules.marks.items.includes(i)) } });
  function rulesWin() {
    const r = cs.rules, tick = (name, all, items) => all.map((i) => `<label class="kchip"><input type="checkbox" name="${name}" value="${i}"${items.includes(i) ? ' checked' : ''}><span>${label(i)}</span></label>`).join('');
    const need = (id, now, what) => `<select id="${id}" aria-label="${what}"><option value="all"${now === 'all' ? ' selected' : ''}>All ticked</option><option value="any"${now === 'any' ? ' selected' : ''}>At least one of them</option></select>`;
    Admin.win('Who can sit', 'These rules are remembered on this device.', `<form id="cdForm" class="cand-form">
        <label class="cd-att">Least attendance this term (%)<input id="cdAtt" type="number" min="0" max="100" step="1" inputmode="numeric" value="${r.minAtt}"></label>
        <fieldset class="cd-rule"><legend>POE sent</legend><div class="chips">${tick('cdPoe', itemsOf(POE), r.poe.items)}</div>${need('cdPoeNeed', r.poe.need, 'POE rule')}
          <label class="check small"><input type="checkbox" id="cdApproved"${r.poe.approvedOnly ? ' checked' : ''}> Approved only</label></fieldset>
        <fieldset class="cd-rule"><legend>Marks in</legend><div class="chips">${tick('cdMark', itemsOf(MARKS), r.marks.items)}</div>${need('cdMarkNeed', r.marks.need, 'Marks rule')}</fieldset>
        <button class="btn primary">Show the list</button></form>`);
  }
  function readRules() {
    // Ticks for items this unit does not have stay as they were, for the next unit.
    const kept = (list, all) => list.filter((i) => !itemsOf(all).includes(i));
    const r = {
      minAtt: Math.max(0, Math.min(100, Number($('#cdAtt').value) || 0)),
      poe: { items: [...$$('input[name=cdPoe]:checked').map((i) => i.value), ...kept(cs.rules.poe.items, POE)], need: $('#cdPoeNeed').value, approvedOnly: $('#cdApproved').checked },
      marks: { items: [...$$('input[name=cdMark]:checked').map((i) => i.value), ...kept(cs.rules.marks.items, MARKS)], need: $('#cdMarkNeed').value },
    };
    try { localStorage.setItem('candRules', JSON.stringify(r)); } catch { /* private mode */ }
    return (cs.rules = r);
  }
  const ruleText = (r) => [r.minAtt ? `attendance at least ${r.minAtt}%` : '',
    r.poe.items.length ? `POE ${r.poe.approvedOnly ? 'approved' : 'sent'} for ${r.poe.need === 'all' ? r.poe.items.map(label).join(' and ') : 'at least one of ' + r.poe.items.map(label).join(', ')}` : '',
    r.marks.items.length ? `marks in for ${r.marks.need === 'all' ? r.marks.items.map(label).join(' and ') : 'at least one of ' + r.marks.items.map(label).join(', ')}` : ''].filter(Boolean).join(' - ') || 'no rules';
  const draw = () => window.Admin?.redrawCandidates();
  async function go() {
    const key = `${cs.cls}|${cs.unit}`, here = () => cs.open && `${cs.cls}|${cs.unit}` === key;
    cs.busy = true; cs.err = ''; cs.res = null; draw();
    try {
      const r = await api('candidates', { classCode: cs.cls, unitCode: cs.unit, rules: cs.rules });
      if (!here()) return;
      if (!r.ok) throw new Error(r.error);
      cs.res = r; cs.show = r.students.some((s) => s.eligible) ? 'yes' : ''; Tables.reset('cand');   // nobody can sit: show everyone, with the reasons
    } catch (e) { if (!here()) return; cs.err = e.message; }
    cs.busy = false; draw();
  }
  function open(cls, unit) { Object.assign(cs, { open: true, cls, unit }); go(); }
  const SYM = { approved: '✓', submitted: '•', returned: '↺' };
  const poeText = (s, r) => (r.rules.poe.items.length ? r.rules.poe.items : POE.filter((i) => s.poe[i])).map((i) => `${label(i)} ${SYM[s.poe[i]] || '–'}`).join(' ');
  const markText = (s, r) => (r.rules.marks.items.length ? r.rules.marks.items : MARKS.filter((c) => s.marks[c] !== null)).map((c) => `${label(c)} ${s.marks[c] ?? '–'}`).join(' ');
  const shown = () => cs.res.students.filter((s) => cs.show === '' || (cs.show === 'yes' ? s.eligible : !s.eligible));
  function resultHtml() {
    const r = cs.res, yes = r.students.filter((s) => s.eligible).length, list = shown(), page = Tables.slice('cand', list);
    const chips = [['yes', 'Can sit', yes], ['no', 'Cannot sit', r.students.length - yes], ['', 'All', r.students.length]]
      .map(([k, l, n]) => `<button type="button" class="chipbtn${cs.show === k ? ' on' : ''}" data-cdshow="${k}">${l} <span class="n">${n}</span></button>`).join('');
    return `<div class="cand-res"><p class="muted small help">In the POE column: ✓ approved, • with the trainer, ↺ returned, – not sent. The figures are for ${esc(r.term.name)}, ${plural(r.lessonsHeld, 'lesson')} so far.</p>
      <div class="chips" role="group" aria-label="Show">${chips}</div>
      ${list.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Candidates"><table class="report-table cand-table"><thead><tr><th>S/NO</th><th>Admission no.</th><th>Name</th><th class="num">Attendance</th><th>POE</th><th>Marks</th><th>Can sit</th></tr></thead>
      <tbody>${page.map((s) => `<tr class="${s.eligible ? '' : 'below'}"><td>${r.students.indexOf(s) + 1}</td><td class="tadm">${esc(s.admNo)}</td><td><b>${esc(s.name)}</b></td>
        <td class="num">${s.att === null ? '–' : s.att + '%'}</td><td class="small">${esc(poeText(s, r))}</td><td class="small">${esc(markText(s, r))}</td>
        <td>${s.eligible ? '<span class="pill synced">Yes</span>' : `<span class="pill rejected">No</span><br><small>${esc(s.reasons.join(' - '))}</small>`}</td></tr>`).join('')}</tbody></table></div>${Tables.bar('cand', list)}`
        : '<p class="muted">Nobody here.</p>'}
      <div class="row-actions table-actions"><button type="button" class="btn" data-cdact="xlsx"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Export Excel</button>
        <button type="button" class="btn" data-cdact="pdf"><svg class="i" aria-hidden="true"><use href="#i-print"/></svg>Save as PDF</button></div></div>`;
  }
  function sheet(list) {
    const r = cs.res;
    return { head: ['S/NO', 'Admission no.', 'Reg code', 'Name', 'Attendance %', 'POE', 'Marks', 'Can sit', 'Why not'],
      rows: list.map((s, i) => [i + 1, s.admNo, s.regCode, s.name, s.att ?? '', poeText(s, r), markText(s, r), s.eligible ? 'Yes' : 'No', s.reasons.join(' - ')]) };
  }
  /** The printed list: the department heading, the class, unit and rules, the table, and who prepared it. */
  function print(list) {
    const r = cs.res, { head, rows } = sheet(list), who = me()?.name || '';
    $('#printArea').innerHTML = `<div class="tbl-print cand-print"><div class="rp-head"><img src="icons/rvnp-logo.png" alt=""><div class="rp-title">
      <h1>RIFT VALLEY NATIONAL POLYTECHNIC</h1><h2>DEPARTMENT OF COMPUTING AND INFORMATICS</h2><h2>CANDIDATES FOR SUMMATIVE ASSESSMENT</h2>
      <table class="rp-fields"><tr><th>CLASS</th><td>${esc(r.classCode)}</td><th>TERM</th><td>${esc(r.term.duration || r.term.name)}</td></tr>
      <tr><th>UNIT</th><td>${esc(r.unitCode)} - ${esc(r.unitName)}</td><th>SERIES</th><td>${esc(r.term.series)}</td></tr>
      <tr><th>TRAINER</th><td colspan="3">${esc(r.trainer)}</td></tr></table>
      <p>Rules: ${esc(ruleText(r.rules))} - ${list.filter((s) => s.eligible).length} of ${list.length} listed can sit</p></div></div>
      <table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${x.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <table class="sign-lines"><tr><th>Prepared by</th><td>${esc(who)}</td><th>Signature</th><td class="sig">${esc(initials(who))}</td><th>Date</th><td>${esc(fmtShort(new Date().toISOString()))}</td></tr>
      <tr><th>Approved by</th><td></td><th>Signature</th><td></td><th>Date</th><td></td></tr></table></div>`;
    document.body.classList.add('printing', 'print-table');
    const done = () => { document.body.classList.remove('printing', 'print-table'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 80);
  }

  function wire() {
    document.addEventListener('change', (e) => {
      if (e.target.id === 'cdClass') { cs.only = e.target.value; Tables.reset('candUnits'); drawUnits(); }
    });
    document.addEventListener('input', (e) => { if (e.target.id === 'cdSearch') { cs.q = e.target.value; Tables.reset('candUnits'); drawUnits(); } });
    document.addEventListener('submit', (e) => { if (e.target.id === 'cdForm') { e.preventDefault(); readRules(); $('#adminDialog').close(); go(); } });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#m-candidates')) return;
      const u = e.target.closest('[data-cdunit]'); if (u) { open(...u.dataset.cdunit.split('|')); window.scrollTo(0, 0); $('#m-candidates .m-back')?.focus({ preventScroll: true }); return; }
      if (e.target.closest('[data-cdback]')) { const was = `${cs.cls}|${cs.unit}`; cs.open = false; draw(); [...$$('[data-cdunit]')].find((b) => b.dataset.cdunit === was)?.focus(); return; }
      if (e.target.closest('[data-cdrules]')) { rulesWin(); return; }
      if (e.target.closest('#cdGo')) go();
      const sh = e.target.closest('[data-cdshow]'); if (sh) { cs.show = sh.dataset.cdshow; Tables.reset('cand'); $('#cdOut').innerHTML = resultHtml(); }
      const a = e.target.closest('[data-cdact]');
      if (a && cs.res) {
        const list = shown(), title = `Candidates ${cs.res.classCode} ${cs.res.unitCode}`;
        if (a.dataset.cdact === 'xlsx') { const { head, rows } = sheet(list); Tables.exportXlsx(title, head, rows); } else print(list);
      }
    });
    Tables.on('candUnits', drawUnits);
    Tables.on('cand', () => { if ($('#cdOut') && cs.res) $('#cdOut').innerHTML = resultHtml(); });
  }
  wire();
  return { html, allowed, open, drawn: drawUnits };
})();
window.Candidates = Candidates;
