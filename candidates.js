/* Candidates for the summative assessment (Manage, Classes, a class unit: Assessment Officers, the HOD and
 * the MIS Officer). The rules say - the least attendance this term, which POE items must be in (all of them or at
 * least one, sent or approved), which marks must be in - and get the list of who can sit it, with the reasons for anyone
 * who cannot. Export to Excel or print / save as PDF. Uses app.js (api, state, $, $$, esc, toast, me, initials) and Tables. */
'use strict';

const Candidates = (() => {
  const POE = ['CAT1', 'CAT2', 'CAT3', 'CAT4', 'PRAC1', 'PRAC2', 'PRAC3'];
  const MARKS = ['cat1', 'cat2', 'cat3', 'prac1', 'prac2', 'prac3'];
  const label = (i) => itemName(String(i).toUpperCase().replace(/^(CAT|PRAC)(\d)$/, '$1 $2'), unitTypeAt(cs.cls, cs.unit));
  /** What the unit is assessed on: a theory unit has no practicals to ask for. */
  const itemsOf = (list) => (unitTypeAt(cs.cls, cs.unit) === 'T' ? list.filter((i) => !/^prac/i.test(i)) : list);
  const cs = { busy: false, err: '', cls: '', unit: '', res: null, show: 'yes', rules: { minAtt: 75, poe: { items: ['CAT1', 'CAT2'], need: 'all', approvedOnly: false }, marks: { items: ['cat1', 'cat2'], need: 'all' } } };
  try { const saved = JSON.parse(localStorage.getItem('candRules') || 'null'); if (saved) cs.rules = saved; } catch { /* private mode */ }
  const allowed = () => hasRole('IAO') || hasRole('HOD') || hasRole('MIS');

  /** Who can sit the unit chosen: the rules in one line, and the list. It is a part of the class unit's page in Manage. */
  const page = () => `<p class="cd-rules"><span>${esc(ruleText(shownRules()).replace(/^(?!no rules)/, 'Needs ').replace('no rules', 'No rules: everyone can sit'))}</span> <button type="button" class="m-more" data-cdrules>Change</button></p>
      <div id="cdOut">${cs.busy ? '<p class="muted" role="status">Loading…</p>' : cs.err ? `<div class="m-failed"><p class="err-text">${esc(cs.err)}</p><button type="button" class="btn small" id="cdGo">Try again</button></div>` : cs.res ? resultHtml() : ''}</div>`;
  const show = () => Admin.redraw();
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
  let asked = 0;
  async function go() {
    const mine = ++asked;   // another unit was opened meanwhile: this answer is not wanted
    cs.busy = true; cs.err = ''; cs.res = null; show();
    try {
      if (!navigator.onLine) throw new Error('This list needs internet');
      const r = await api('candidates', { classCode: cs.cls, unitCode: cs.unit, rules: cs.rules });
      if (mine !== asked) return;
      if (!r.ok) throw new Error(r.error);
      cs.res = r; cs.show = r.students.some((s) => s.eligible) ? 'yes' : ''; Tables.reset('cand');   // nobody can sit: show everyone, with the reasons
    } catch (e) { if (mine !== asked) return; cs.err = e.message; }
    cs.busy = false; show();
  }
  function open(cls, unit) { Object.assign(cs, { cls, unit }); go(); }
  const at = () => (cs.cls ? `${cs.cls}|${cs.unit}` : '');
  const SYM = { approved: '✓', submitted: '•', returned: '↺' };
  const poeText = (s, r) => (r.rules.poe.items.length ? r.rules.poe.items : POE.filter((i) => s.poe[i])).map((i) => `${label(i)} ${SYM[s.poe[i]] || '–'}`).join(' ');
  const markText = (s, r) => (r.rules.marks.items.length ? r.rules.marks.items : MARKS.filter((c) => s.marks[c] !== null)).map((c) => `${label(c)} ${s.marks[c] ?? '–'}`).join(' ');
  const shown = () => cs.res.students.filter((s) => cs.show === '' || (cs.show === 'yes' ? s.eligible : !s.eligible));
  function resultHtml() {
    const r = cs.res, yes = r.students.filter((s) => s.eligible).length, list = shown(), rows = Tables.slice('cand', list);
    const chips = [['yes', 'Can sit', yes], ['no', 'Cannot', r.students.length - yes], ['', 'All', r.students.length]]
      .map(([k, l, n]) => `<button type="button" aria-pressed="${cs.show === k}" data-cdshow="${k}">${l} <span class="n">${n}</span></button>`).join('');
    return `<div class="cand-res">
      <div class="m-subs" role="group" aria-label="Show">${chips}</div>
      ${list.length ? `${Tables.grid(rows, [{ h: 'Student', t: (s) => s.name, x: (s) => (s.eligible ? '' : `<span class="err-text">${esc(s.reasons.join(' - '))}</span>`) }, { h: 'Admission no.', p: 0, v: (s) => esc(s.admNo) }, { h: 'Attendance', n: 1, p: 0, v: (s) => (s.att === null ? '-' : `${s.att}%`) },
        ...(rows.some((s) => poeText(s, r)) ? [{ h: 'POE', p: 0, v: (s) => esc(poeText(s, r)) }] : []), ...(rows.some((s) => markText(s, r)) ? [{ h: 'Marks', p: 0, v: (s) => esc(markText(s, r)) }] : []),
        { h: 'Can sit', v: (s) => `<b class="${s.eligible ? 'ok-text' : 'err-text'}">${s.eligible ? 'Yes' : 'No'}</b>` }], { sub: (s) => `${s.admNo} - ${s.att === null ? 'no attendance yet' : `${s.att}% attendance`}` })}${Tables.bar('cand', list)}`
        : '<p class="muted">Nobody here.</p>'}
      <p class="ml-x muted small">POE: ✓ approved, • with the trainer, ↺ returned, – not sent.</p>
      <div class="win-acts"><button type="button" class="btn" data-cdact="xlsx"><svg class="i" aria-hidden="true"><use href="#i-download"/></svg>Excel</button>
        <button type="button" class="btn" data-cdact="pdf"><svg class="i" aria-hidden="true"><use href="#i-print"/></svg>PDF</button></div></div>`;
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
    document.addEventListener('submit', (e) => { if (e.target.id === 'cdForm') { e.preventDefault(); readRules(); Admin.closeDialog(); go(); } });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#cdHost')) return;
      if (e.target.closest('[data-cdrules]')) { rulesWin(); return; }
      if (e.target.closest('#cdGo')) go();
      const sh = e.target.closest('[data-cdshow]'); if (sh) { cs.show = sh.dataset.cdshow; Tables.reset('cand'); show(); }
      const a = e.target.closest('[data-cdact]');
      if (a && cs.res) {
        const list = shown(), title = `Candidates ${cs.res.classCode} ${cs.res.unitCode}`;
        if (a.dataset.cdact === 'xlsx') { const { head, rows } = sheet(list); Tables.exportXlsx(title, head, rows); } else print(list);
      }
    });
    Tables.on('cand', show);
  }
  wire();
  return { allowed, open, at, page };
})();
window.Candidates = Candidates;
