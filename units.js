/* Unit types (Manage, Setup, for the HOD and the MIS Officer): how each unit is assessed, and its CDACC codes.
 * One line per loading code. The type is theory and practical, practical and oral, or theory only; a course that is assessed another
 * way (a Diploma beside the CDACC courses) has its own. The server suggests types from the marks so far and codes from the CDACC
 * nominal roll; nothing is saved until a person saves it. Uses app.js (api, state, $, $$, esc, toast, plural, UNIT_TYPES) and Tables. */
'use strict';

const Units = (() => {
  const us = { list: null, err: '', q: '', course: '', show: null, open: null, seq: 0 };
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
      us.list = r.units; us.err = '';
      if (us.show === null) us.show = us.list.some((u) => !u.type) ? 'unset' : '';
      draw();
    } catch (e) { us.err = e.message; if (box() && !us.list) box().innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }

  /** What is suggested and not set yet: { type, courses: [{ course, type?, cdacc? }] }. */
  function suggestion(u) {
    const type = !u.type ? u.suggest : '';
    const courses = u.courses.map((c) => ({ course: c.course, ...(!c.type && c.suggest && !u.type ? { type: c.suggest } : {}), ...(!c.cdacc && c.best ? { cdacc: c.best } : {}) })).filter((c) => c.type || c.cdacc);
    return { type, courses, any: !!type || courses.length > 0 };
  }
  const NOTSET = '<span class="warn-text">Not set</span>';
  const typeLine = (type, courses) => [UNIT_TYPES[type], ...courses.filter((c) => c.type && c.type !== type).map((c) => `${UNIT_TYPES[c.type]} in ${c.course}`)].filter(Boolean).join(', ');
  const codeLine = (courses) => { const all = [...new Set(courses.map((c) => c.cdacc).filter(Boolean))]; return all.length > 2 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.join(', '); };
  /** The units that match; each is counted under how it is assessed. */
  const kindOf = (u) => u.type || 'unset';
  const shown = (show = us.show) => {
    if (Picks.only('units') && show !== '') return us.list.filter((u) => Picks.has('units', u.code));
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
    const list = Tables.sort('units', Picks.only('units') ? shown('picked') : shown(), { name: (u) => u.name, code: (u) => u.code }, 'name'), page = Tables.slice('units', list), el = $('#unitsList'); if (!el) return;
    const any = shown('');
    $('#unitsStatus').innerHTML = '<option value="">All</option>' + [['unset', 'Not set', 'n'], ['TP', UNIT_TYPES.TP, 'g'], ['PO', UNIT_TYPES.PO, 'b'], ['T', UNIT_TYPES.T, 'a']].map(([k, l, c]) => `<option value="${k}" data-c="${c}" data-n="${any.filter((u) => kindOf(u) === k).length}"${k === us.show ? ' selected' : ''}>${l}</option>`).join('');
    const hint = (u) => { const s = suggestion(u); return s.any ? esc(dash([typeLine(s.type, s.courses).replace(/Theory only( in \w+)?/g, '$& (no practical marks yet)'), codeLine(s.courses)])) : ''; };
    const cols = [{ k: 'name', h: 'Unit', t: (u) => u.name, s: (u) => (hint(u) ? `Suggested: ${hint(u)}` : '') }, { k: 'code', h: 'Code', p: 0, v: (u) => esc(u.code) }, { h: 'Assessed by', v: (u) => esc(typeLine(u.type, u.courses)) || NOTSET },
      { h: 'CDACC code', p: 0, v: (u) => esc(codeLine(u.courses)) }, ...(page.some((u) => hint(u)) ? [{ h: 'Suggested', p: 0, v: hint }] : [])];
    el.innerHTML = !list.length ? `<p class="muted">${us.show === 'unset' && !us.q ? 'Every unit is set.' : 'No unit matches.'}</p>`
      : Tables.grid(page, cols, { key: 'units', open: (u) => `data-go="utype" data-id="${esc(u.code)}"`, sub: (u) => u.code, tick: (u) => Picks.box('units', u.code, u.name) }) + Tables.bar('units', list);
    Picks.sync();
  }
  async function send(body, btn, said) {
    const was = btn.textContent; btn.disabled = true; btn.textContent = 'Saving…';
    try {
      need(await api('saveUnits', body));
      await Promise.all([load(), pullRoster({ silent: true })]);
      toast(said, 'ok');
      return true;
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = was; return false; }
  }
  /* Several units at once: one type for all of them, or what is suggested for each. */
  const rowsOf = (list) => list.map((u) => ({ id: u.code, name: u.name, sub: dash([u.code, typeLine(u.type, u.courses) || 'Not set']), u }));
  async function setMany(ids, { choice }) {
    const chosen = us.list.filter((u) => ids.includes(u.code)), body = { units: [], courses: [] }, failed = [];
    for (const u of chosen) {
      if (choice !== '*') { body.units.push({ code: u.code, type: choice === '-' ? '' : choice }); continue; }
      const s = suggestion(u);
      if (!s.any) { failed.push({ id: u.code, error: 'Nothing is suggested for this unit' }); continue; }
      if (s.type) body.units.push({ code: u.code, type: s.type });
      body.courses.push(...s.courses.map((c) => ({ code: u.code, ...c })));
    }
    const done = ids.filter((id) => !failed.some((f) => f.id === id));
    if (done.length) need(await api('saveUnits', body));
    return { done, failed };
  }
  Picks.on('units', { root: '#unitsList', noun: 'unit', all: () => rowsOf(us.list || []), match: () => rowsOf(shown()), draw: drawList, ready: () => !!us.list,
    acts: () => [{ k: 'type', label: 'Set type', title: (c) => `Set the type of ${c}`, ing: 'Saving', ed: 'saved', main: true, size: 100, asks: 'Assessed by',
      choice: (rows) => [...(rows.some((r) => suggestion(r.u).any) ? [['*', 'What is suggested for each']] : []), ...Object.entries(UNIT_TYPES), ['-', 'Not set']],
      say: () => '', call: setMany, after: () => Promise.all([load(), pullRoster({ silent: true })]),
      undo: (rows) => async () => { need(await api('saveUnits', { units: rows.map((r) => ({ code: r.id, type: r.u.type || '' })), courses: rows.flatMap((r) => r.u.courses.map((c) => ({ code: r.id, course: c.course, type: c.type || '', cdacc: c.cdacc || '' }))) })); } }] });

  /* ---------- one unit: its page (admin.js draws it), and a window for its type and for each course ---------- */
  function page(code) {
    if (!us.list) { if (!us.err) load().then(() => window.Admin.redraw()); return { title: code, body: us.err ? `<p class="err-text">${esc(us.err)}</p>` : '<p class="muted">Loading…</p>' }; }
    const u = us.list.find((x) => x.code === code); if (!u) return null;
    const s = suggestion(u), of = (c) => s.courses.find((x) => x.course === c.course) || {}, sug = (t) => (t ? `Suggested: ${esc(t)}` : '');
    return { title: u.name, acts: `<button type="button" class="btn" data-utype="${esc(code)}">Change</button>${s.any ? `<button type="button" class="btn primary" data-usug="${esc(code)}">Use what is suggested</button>` : ''}`,
      body: `${Admin.facts([['Code', esc(u.code)], ['Assessed by', u.type ? UNIT_TYPES[u.type] : `${NOTSET}${s.type ? `<small class="un-hint">${sug(UNIT_TYPES[s.type])}</small>` : ''}`]])}
        <h3 class="h-sub">Courses</h3>${Tables.grid(u.courses, [{ h: 'Course', t: (c) => c.course }, { h: 'Assessed by', v: (c) => (c.type ? UNIT_TYPES[c.type] : '<span class="muted">Same</span>'), x: (c) => sug(UNIT_TYPES[of(c).type]) },
          { h: 'CDACC code', v: (c) => esc(c.cdacc) || (hasLevel(c.course) ? '<span class="muted">None</span>' : '-'), x: (c) => sug(of(c).cdacc) }], { open: (c) => `data-ucourse="${esc(c.course)}" data-u="${esc(code)}"` })}` };
  }
  const redraw = () => window.Admin.redraw();
  const typeOpts = (now, none) => [['', none], ...Object.entries(UNIT_TYPES)].map(([k, l]) => `<option value="${k}"${k === now ? ' selected' : ''}>${l}</option>`).join('');
  /** The window for the unit itself, or for one of its courses. */
  function edit(code, course) {
    const u = us.list.find((x) => x.code === code), s = suggestion(u), c = course && u.courses.find((x) => x.course === course), of = (c && s.courses.find((x) => x.course === course)) || {};
    us.open = { u, c };
    window.Admin.win(c ? c.course : u.name, '', `<label>Assessed by<select id="unType">${typeOpts(c ? c.type || of.type || '' : u.type || s.type || '', c ? 'Same as the unit' : 'Not set')}</select></label>
      ${c && hasLevel(c.course) ? `<label>CDACC code<input type="text" id="unCode" maxlength="40" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(c.cdacc || of.cdacc || '')}"${c.codes.length ? ' list="unCodes"' : ''}></label>
        ${c.codes.length ? `<datalist id="unCodes">${c.codes.map((x) => `<option value="${esc(x.code)}">${esc(x.name)}</option>`).join('')}</datalist>` : ''}` : ''}
      <button type="button" class="btn primary wide-btn" id="unitSaveOne">Save</button>`);
  }
  async function saveOne(btn) {
    const { u, c } = us.open, type = $('#unType').value, code = $('#unCode');
    if (await send(c ? { units: [], courses: [{ code: u.code, course: c.course, type, ...(code ? { cdacc: code.value } : {}) }] } : { units: [{ code: u.code, type }], courses: [] }, btn, `${u.code} saved`)) { window.Admin.closeDialog(); redraw(); }
  }
  async function useSuggested(btn) {
    const u = us.list.find((x) => x.code === btn.dataset.usug), s = suggestion(u);
    if (await send({ units: s.type ? [{ code: u.code, type: s.type }] : [], courses: s.courses.map((c) => ({ code: u.code, ...c })) }, btn, `${u.code} saved`)) redraw();
  }

  document.addEventListener('input', (e) => {
    if (e.target.id === 'unitsSearch') { us.q = e.target.value; Tables.reset('units'); drawList(); }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'unitsStatus' || t.id === 'unitsCourse') { us[t.id === 'unitsCourse' ? 'course' : 'show'] = t.value; Tables.reset('units'); drawList(); return; }
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-utype]'), c = e.target.closest('[data-ucourse]'), s = e.target.closest('[data-usug]');
    if (t) edit(t.dataset.utype); else if (c) edit(c.dataset.u, c.dataset.ucourse); else if (s) useSuggested(s);
    if (e.target.closest('#unitSaveOne')) saveOne(e.target.closest('#unitSaveOne'));
  });
  Tables.on('units', drawList);
  /** For the Setup list: how many have no type yet. */
  const state = () => ({ ready: !!us.list, error: us.err, unset: us.list?.filter((u) => !u.type).length || 0 });
  return { html, load, allowed, state, page };
})();
window.Units = Units;
