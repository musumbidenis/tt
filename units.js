/* Units (Manage, for the HOD and the MIS Officer): how each unit is assessed, and its CDACC codes.
 * One line per loading code. The type is theory and practical, practical and oral, or theory only; a course that is assessed another
 * way (a Diploma beside the CDACC courses) has its own. The server suggests types from the marks so far and codes from the CDACC
 * nominal roll; nothing is saved until a person saves it. Uses app.js (api, state, $, $$, esc, toast, plural, UNIT_TYPES) and Tables. */
'use strict';

const Units = (() => {
  const us = { list: null, q: '', course: '', show: null, picked: new Set(), open: null, seq: 0 };
  const allowed = () => hasRole('HOD') || hasRole('MIS');
  const need = (r) => { if (!r?.ok) throw new Error(r?.error || 'The server did not answer'); return r; };
  const box = () => $('#unitsBox');
  const dash = (list) => list.filter(Boolean).join(' - ');
  const hasLevel = (course) => /\d/.test(course);   // a Diploma has no CDACC codes

  const html = () => '<div id="unitsBox"><p class="muted">Loading…</p></div>';
  async function load() {
    const seq = ++us.seq;
    try {
      const r = need(await api('unitsList'));
      if (seq !== us.seq || !box()) return;
      us.list = r.units;
      if (us.show === null) us.show = us.list.some((u) => !u.type) ? 'unset' : '';
      draw();
    } catch (e) { if (box()) box().innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }

  /** What is suggested and not set yet: { type, courses: [{ course, type?, cdacc? }] }. */
  function suggestion(u) {
    const type = !u.type ? u.suggest : '';
    const courses = u.courses.map((c) => ({ course: c.course, ...(!c.type && c.suggest && !u.type ? { type: c.suggest } : {}), ...(!c.cdacc && c.best ? { cdacc: c.best } : {}) })).filter((c) => c.type || c.cdacc);
    return { type, courses, any: !!type || courses.length > 0 };
  }
  const typeLine = (type, courses) => [UNIT_TYPES[type], ...courses.filter((c) => c.type && c.type !== type).map((c) => `${UNIT_TYPES[c.type]} in ${c.course}`)].filter(Boolean).join(', ');
  const codeLine = (courses) => { const all = [...new Set(courses.map((c) => c.cdacc).filter(Boolean))]; return all.length > 2 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.join(', '); };
  /** The units that match; each is counted under how it is assessed. */
  const kindOf = (u) => u.type || 'unset';
  const shown = (show = us.show) => {
    const q = us.q.trim().toLowerCase();
    return us.list.filter((u) => (!show || kindOf(u) === show) && (!us.course || u.courses.some((c) => c.course === us.course)) && (!q || `${u.code} ${u.name} ${u.courses.map((c) => `${c.course} ${c.cdacc}`).join(' ')}`.toLowerCase().includes(q)));
  };
  function draw() {
    if (!box()) return;
    if (!us.list.length) { box().innerHTML = '<p class="muted">Units show here once the trainer loading is uploaded.</p>'; return; }
    const courses = [...new Set(us.list.flatMap((u) => u.courses.map((c) => c.course)))].sort();
    box().innerHTML = `<div class="un-tools"><input type="search" id="unitsSearch" placeholder="Search units" aria-label="Search units" value="${esc(us.q)}">
      <select id="unitsCourse" aria-label="Course"><option value="">All courses</option>${courses.map((c) => `<option value="${esc(c)}" data-n="${us.list.filter((u) => u.courses.some((x) => x.course === c)).length}"${c === us.course ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select id="unitsStatus" aria-label="Assessed by"></select></div>
      <div id="unitsList"></div>`;
    drawList();
  }
  function drawList() {
    const list = Tables.sort('units', shown(), { name: (u) => u.name, code: (u) => u.code }, 'name'), page = Tables.slice('units', list), el = $('#unitsList'); if (!el) return;
    const any = shown('');
    $('#unitsStatus').innerHTML = '<option value="">All</option>' + [['unset', 'Not set', 'n'], ['TP', UNIT_TYPES.TP, 'g'], ['PO', UNIT_TYPES.PO, 'b'], ['T', UNIT_TYPES.T, 'a']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((u) => kindOf(u) === k).length}"${k === us.show ? ' selected' : ''}>${l}</option>`).join('');
    const line = (u) => {
      const s = suggestion(u), hint = s.any ? dash([typeLine(s.type, s.courses).replace(/Theory only( in \w+)?/g, '$& (no practical marks yet)'), codeLine(s.courses)]) : '';
      return `<li class="un-row"><input type="checkbox" class="bpick" data-upick="${esc(u.code)}"${us.picked.has(u.code) ? ' checked' : ''} aria-label="Select ${esc(u.name)}">
        <button type="button" data-uopen="${esc(u.code)}"><b>${esc(u.name)}</b><small>${esc(dash([u.code, typeLine(u.type, u.courses) || 'Not set', codeLine(u.courses)]))}</small>${hint ? `<small class="un-hint">Suggested: ${esc(hint)}</small>` : ''}</button></li>`;
    };
    el.innerHTML = !list.length ? `<p class="muted">${us.show === 'unset' && !us.q ? 'Every unit is set.' : 'No unit matches.'}</p>`
      : `<div class="batch-bar un-bar"><label class="kchip"><input type="checkbox" id="unitsAll"><span>Select all ${page.length} shown</span></label>
        <select id="unitsSet" aria-label="Set the selected units to" hidden><option value="">Set to…</option><option value="*">The suggestions</option>${Object.entries(UNIT_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}<option value="-">Not set</option></select>
        <button type="button" class="btn small primary" id="unitsSave" hidden>Save</button></div>
        <ul class="mlist un-list">${page.map(line).join('')}</ul>${Tables.bar('units', list)}`;
    sync();
  }
  function sync() {
    const boxes = $$('#unitsList [data-upick]'), n = us.picked.size, save = $('#unitsSave'); if (!save) return;
    $('#unitsAll').checked = boxes.length > 0 && boxes.every((i) => i.checked);
    save.hidden = $('#unitsSet').hidden = !n;   // nothing to choose until a unit is ticked
    save.disabled = !$('#unitsSet').value;
    save.textContent = n ? `Save ${n}` : 'Save';
  }
  async function send(body, btn, said) {
    const was = btn.textContent; btn.disabled = true; btn.textContent = 'Saving…';
    try {
      need(await api('saveUnits', body));
      us.picked.clear();
      await Promise.all([load(), pullRoster({ silent: true })]);
      toast(said, 'ok');
      return true;
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = was; return false; }
  }
  function saveMany(btn) {
    const to = $('#unitsSet').value, chosen = us.list.filter((u) => us.picked.has(u.code));
    if (to !== '*') { send({ units: chosen.map((u) => ({ code: u.code, type: to === '-' ? '' : to })) }, btn, `${plural(chosen.length, 'unit')} saved`); return; }
    const with_ = chosen.map((u) => ({ u, s: suggestion(u) })).filter((x) => x.s.any);
    if (!with_.length) { toast('There are no suggestions for these units', 'err'); return; }
    send({ units: with_.filter((x) => x.s.type).map((x) => ({ code: x.u.code, type: x.s.type })), courses: with_.flatMap((x) => x.s.courses.map((c) => ({ code: x.u.code, ...c }))) }, btn,
      `${plural(with_.length, 'unit')} saved${with_.length < chosen.length ? `. ${chosen.length - with_.length} had no suggestion` : ''}`);
  }

  /* ---------- one unit ---------- */
  function openUnit(code) {
    const u = us.list.find((x) => x.code === code); if (!u) return;
    us.open = u;
    const s = suggestion(u), of = (c) => s.courses.find((x) => x.course === c.course) || {}, type = u.type || s.type;
    const opts = (v) => `<option value="">Same</option>${Object.entries(UNIT_TYPES).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${l}</option>`).join('')}`;
    const rows = u.courses.map((c, i) => `<div class="un-course" data-course="${esc(c.course)}"><b>${esc(c.course)}</b>
        <label>Assessed by<select data-utype>${opts(c.type || of(c).type || '')}</select></label>
        ${hasLevel(c.course) ? `<label>CDACC code<input type="text" data-ucode maxlength="40" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(c.cdacc || of(c).cdacc || '')}"${c.codes.length ? ` list="unCodes${i}"` : ''}></label>
        ${c.codes.length ? `<datalist id="unCodes${i}">${c.codes.map((x) => `<option value="${esc(x.code)}">${esc(x.name)}</option>`).join('')}</datalist>` : ''}` : ''}</div>`).join('');
    $('#adminDialogBody').innerHTML = `<div class="msec-head"><h2>${esc(u.name)}</h2><button type="button" class="btn small ghost" data-close>Close</button></div>
      ${s.any ? `<p class="small">Filled in from the marks and the CDACC nominal roll.${s.type === 'T' || s.courses.some((c) => c.type === 'T') ? ' Theory only is a guess because there are no practical marks yet.' : ''} Check it, then save.</p>` : ''}
      <fieldset class="cd-rule"><legend>How ${esc(u.code)} is assessed</legend><div class="chips">${[...Object.entries(UNIT_TYPES), ['', 'Not set']].map(([k, l]) => `<label class="kchip"><input type="radio" name="unType" value="${k}"${k === type ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>
      ${u.courses.length > 6 ? `<details class="fold"><summary>Courses (${u.courses.length})</summary>${rows}</details>` : rows}
      <div class="row-actions"><button type="button" class="btn primary" id="unitSaveOne">Save</button></div>`;
    $('#adminDialog').showModal();
  }
  async function saveOne(btn) {
    const u = us.open, courses = $$('#adminDialogBody .un-course').map((el) => {
      const code = el.querySelector('[data-ucode]');
      return { code: u.code, course: el.dataset.course, type: el.querySelector('[data-utype]').value, ...(code ? { cdacc: code.value } : {}) };
    });
    if (await send({ units: [{ code: u.code, type: $('input[name=unType]:checked')?.value || '' }], courses }, btn, `${u.code} saved`)) $('#adminDialog').close();
  }

  document.addEventListener('input', (e) => {
    if (e.target.id === 'unitsSearch') { us.q = e.target.value; Tables.reset('units'); drawList(); }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'unitsStatus' || t.id === 'unitsCourse') { us[t.id === 'unitsCourse' ? 'course' : 'show'] = t.value; us.picked.clear(); Tables.reset('units'); drawList(); return; }
    if (t.dataset?.upick) { if (t.checked) us.picked.add(t.dataset.upick); else us.picked.delete(t.dataset.upick); sync(); }
    if (t.id === 'unitsAll') { for (const i of $$('#unitsList [data-upick]')) { i.checked = t.checked; if (t.checked) us.picked.add(i.dataset.upick); else us.picked.delete(i.dataset.upick); } sync(); }
    if (t.id === 'unitsSet') sync();
  });
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-uopen]'); if (o) { openUnit(o.dataset.uopen); return; }
    if (e.target.closest('#unitsSave')) { saveMany(e.target.closest('#unitsSave')); return; }
    if (e.target.closest('#unitSaveOne')) saveOne(e.target.closest('#unitSaveOne'));
  });
  Tables.on('units', drawList);
  return { html, load, allowed };
})();
window.Units = Units;
