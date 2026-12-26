/* Summative practicals - TVET CDACC moderated practical marks (the Practicals tab).
 * Candidates (MIS Officer, HOD): upload the CDACC nominal roll - its own upload, separate from the class lists, which it
 *   never changes - tick the courses to keep and fill each course's sheet heading.
 * Marks: anyone signed in as a trainer, a guest (an account with an end date, for people outside the staff) or an external
 *   officer types in the internal assessor's and the external verifier's marks of any unit; they save by themselves as they
 *   are typed. Whoever saves the internal marks is the Internal Assessor named on the sheet; the External Verifier lines are
 *   always left blank (signed by hand).
 *   The moderated marks are worked out by the server, CDACC style, and cannot be typed: the verifier's sample must be at
 *   least 10% of the candidates assessed; mean deviation = sum of (external - internal) over the sample / the number
 *   sampled; within +/-5 the internal marks stand, beyond it every mark moves by the mean deviation. The screen and the
 *   per-unit sheet show the formula and the workings. AB in the internal column: the candidate was absent (not assessed,
 *   moderated mark AB).
 *   A level 3 or 4 unit (by its code, e.g. CR/01/4/MA or CR/3/4/A, or set so on the course card) has a theory (T) and a practical (P) mark
 *   in each column, entered and moderated apart; the screen shows one part at a time.
 * Sheets: the CDACC forms - all units of a course (CBA/SAMSP/2), and per unit of competency (CBA/SAMSP/1) - and their
 *   modular-curricula forms (CDACC/CBA/SAMSP/1, CDACC/CBA/SAMSP) with T and P columns, as PDF and Excel, made on this
 *   device. A course with both kinds of unit gets each form as its own file.
 * Uses app.js (state, api, $, $$, esc, toast, hasRole, me, download, fileSafe, todayISO) and Xlsx, HtmlPdf. */
'use strict';

const SummativePracticals = (() => {
  const sp = {
    view: 'marks', data: null, courseId: '', unitCode: '', marks: null, edits: new Map(), part: 'p',
    roll: null, pick: new Set(), find: '', open: '', sheetUnits: null, sheetUnit: '', busy: false,
  };
  const allowed = () => ['MIS', 'HOD', 'IAO', 'TRAINER', 'EAO', 'GUEST'].some(hasRole);
  const uploader = () => hasRole('MIS') || hasRole('HOD');
  const office = () => hasRole('MIS') || hasRole('HOD') || hasRole('IAO');
  const enters = () => ['TRAINER', 'HOD', 'EAO', 'GUEST'].some(hasRole);
  const need = (r) => { if (!r || !r.ok) throw new Error(r && r.error ? r.error : 'The server refused that'); return r; };
  const box = () => $('#sumprac');
  const lc = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const course = () => sp.data?.courses.find((c) => c.id === sp.courseId) || null;
  const unitOf = (c, code) => c?.units.find((u) => u.code === code) || null;
  const KINDS = ['internal', 'external', 'internalT', 'externalT'];
  // The columns of each part: practical (every unit) and theory (modular units). The kind names are the candidate's fields.
  const PARTS = { p: { i: 'internal', x: 'external', m: 'moderated', label: 'Practical' }, t: { i: 'internalT', x: 'externalT', m: 'moderatedT', label: 'Theory' } };
  const KIND_LABEL = { internal: 'internal', external: 'external', internalT: 'internal theory', externalT: 'external theory' };
  const shortLevel = (l) => String(l || '').replace(/^level\s*/i, 'L');
  const courseLabel = (c) => `${c.course} ${shortLevel(c.level)}${c.series ? ' - ' + c.series : ''}`.trim();
  const unitLabel = (u) => `${u.seq}. ${u.name} - ${u.code} (${u.moderated}/${u.candidates})`;
  // AB: absent. The server keeps it as -1; it can only go in an internal column.
  const AB = -1;
  const isAb = (v) => /^ab$/i.test(String(v ?? '').trim());
  const markOk = (v, kind = 'internal') => { const t = String(v ?? '').trim(); return t === '' || (isAb(t) && kind.startsWith('internal')) || (/^\d{1,3}$/.test(t) && Number(t) <= 100); };
  const markNum = (v) => { const t = String(v ?? '').trim(); return t === '' ? null : isAb(t) ? AB : Number(t); };
  const show = (v) => (v === AB ? 'AB' : v ?? '');
  const has = (v) => v !== null && v !== undefined;
  const splitKey = (k) => { const i = k.indexOf('|'); return [k.slice(0, i), k.slice(i + 1)]; };
  const val = (kind, c) => { const k = kind + '|' + c.regNo; return sp.edits.has(k) && markOk(sp.edits.get(k), kind) ? markNum(sp.edits.get(k)) : c[kind] ?? null; };
  const candOf = (reg) => sp.marks?.candidates.find((x) => x.regNo === reg) || null;
  /** Typed marks that differ from the saved ones and are valid, by column; and how many typed ones are not valid. */
  function changes() {
    const out = {};
    let bad = 0;
    for (const [k, v] of sp.edits) {
      const [kind, reg] = splitKey(k), c = candOf(reg);
      if (!c || !KINDS.includes(kind)) continue;
      if (!markOk(v, kind)) { bad++; continue; }
      if (markNum(v) !== (c[kind] ?? null)) (out[kind] = out[kind] || []).push({ regNo: reg, mark: v });
    }
    return { out, bad, n: Object.values(out).reduce((t, l) => t + l.length, 0) };
  }

  /* ---------- loading and drawing ---------- */
  async function loadCourses() {
    sp.data = need(await api('spCourses'));
    if (!course()) { sp.courseId = sp.data.courses[0]?.id || ''; sp.unitCode = ''; sp.marks = null; sp.sheetUnits = null; }
    const c = course();
    if (sp.unitCode && !unitOf(c, sp.unitCode)) { sp.unitCode = ''; sp.marks = null; }
    if (!sp.unitCode && c?.units.length && sp.view === 'marks') sp.unitCode = c.units[0].code;
  }
  async function loadMarks() {
    sp.marks = null; sp.edits.clear();
    if (!sp.courseId || !sp.unitCode) return;
    setMarks(need(await api('spMarks', { courseId: sp.courseId, unitCode: sp.unitCode })));
  }
  /** A fresh copy of a unit from the server: keep it, and its counts in the course list. */
  function setMarks(res) {
    sp.marks = res; sp.edits.clear();
    keepUnit(res.unit);
  }
  function keepUnit(u) { const c = course(), i = c ? c.units.findIndex((x) => x.code === u.code) : -1; if (i >= 0) c.units[i] = u; }
  async function render() {
    const el = box();
    if (!el) return;
    if (!allowed()) { el.innerHTML = ''; return; }
    if (!navigator.onLine) { el.innerHTML = '<div class="card notice"><h2>Practicals need internet</h2><p>Marks and sheets come straight from the server.</p></div>'; return; }
    if (!sp.data) el.innerHTML = '<div class="card"><p class="muted">Loading summative practicals…</p></div>';
    try {
      await loadCourses();
      if (sp.view === 'marks' && sp.unitCode && !changes().n && !saving) await loadMarks();
    } catch (e) {
      el.innerHTML = `<div class="card"><p class="err-text">${esc(e.message)}</p><button type="button" class="btn" data-sp="reload">Try again</button></div>`;
      return;
    }
    draw();
  }
  function draw() {
    const el = box();
    if (!el || !sp.data) return;
    const body = sp.view === 'roll' && office() ? rollHtml() : sp.view === 'sheets' ? sheetsHtml() : marksHtml();
    el.innerHTML = `<div class="sp">${viewTabs()}${body}</div>`;
  }
  function viewTabs() {
    const tabs = [['marks', 'Marks'], ...(office() ? [['roll', 'Candidates']] : []), ['sheets', 'Sheets']];
    return `<div class="view-tabs" role="group" aria-label="View">${tabs.map(([k, l]) => `<button type="button" data-spview="${k}" aria-pressed="${sp.view === k}">${l}</button>`).join('')}</div>`;
  }
  function emptyHtml() {
    const why = uploader() ? 'Upload the CDACC nominal roll under Candidates.' : 'The MIS Officer or HOD uploads the CDACC nominal roll first.';
    return `<div class="empty-state"><svg class="i" aria-hidden="true"><use href="#i-chart"/></svg><b>No courses yet</b><span>${why}</span></div>`;
  }
  function pickers(withUnit) {
    const c = course();
    return `<div class="sp-pick"><label>Course<select id="spCourse">${sp.data.courses.map((x) => `<option value="${esc(x.id)}"${x.id === sp.courseId ? ' selected' : ''}>${esc(courseLabel(x))}</option>`).join('')}</select></label>
      ${withUnit ? `<label>Unit<select id="spUnit"><option value="">Choose a unit</option>${(c?.units || []).map((u) => `<option value="${esc(u.code)}"${u.code === sp.unitCode ? ' selected' : ''}>${esc(unitLabel(u))}</option>`).join('')}</select></label>` : ''}</div>`;
  }

  /* ---------- CDACC moderation: the same rules as the server (spModeration in worker.js) ---------- */
  const SAMPLE_DIV = 10, TOLERANCE = 5;
  const signed = (v) => { const r = Math.round(v * 100) / 100; return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r); };
  const md2 = (v) => { const r = Math.round(v * 100) / 100; return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r).toFixed(2); };
  /** From the sampled candidates' marks ([internal, external] pairs): the terms, their sum and the mean deviation. */
  function deviation(pairs) {
    const terms = pairs.map(([i, x]) => x - i), sum = terms.reduce((t, d) => t + d, 0);
    return { pairs, terms, sum, n: terms.length, md: terms.length ? Math.round((sum / terms.length) * 100) / 100 : null };
  }
  /** One part of a unit (p practical, t theory): who was assessed (AB, absent, is not), the sample, mean deviation, decision. */
  function moderation(list, get, part = 'p') {
    const { i, x } = PARTS[part], g = (k, c) => get(k, c) ?? null;
    const assessed = list.filter((c) => has(g(i, c)) && g(i, c) >= 0), both = assessed.filter((c) => has(g(x, c)));
    const needN = assessed.length ? Math.max(1, Math.ceil(assessed.length / SAMPLE_DIV)) : 0;
    const d = deviation(both.map((c) => [g(i, c), g(x, c)]));
    const ready = assessed.length > 0 && both.length >= needN;
    return { ...d, part, assessed: assessed.length, need: needN, sampled: both.length, ready, adjust: ready && Math.abs(d.md) > TOLERANCE ? d.md : 0 };
  }
  const modOf = (c, m) => { const i = val(PARTS[m.part].i, c); return !has(i) ? null : i < 0 ? AB : m.ready ? Math.max(0, Math.min(100, Math.round(i + m.adjust))) : null; };
  /** "(64 − 60) + (80 − 70) = (+4) + (+10) = +14; +14 ÷ 2 = +7.00" */
  const workText = (m) => `${m.pairs.map(([i, x]) => `(${x} − ${i})`).join(' + ')} = ${m.terms.map((t) => `(${signed(t)})`).join(' + ')} = ${signed(m.sum)}; ${signed(m.sum)} ÷ ${m.n} = ${md2(m.md)}`;
  function modHtml(m, label = '') {
    const head = `<p><b>${label ? label + ' - mean deviation' : 'Mean deviation'}</b> = Σ (External − Internal) ÷ number of sampled candidates</p>`;
    if (!m.assessed) return head + '<p class="muted">Enter the internal assessor’s marks first.</p>';
    return `${head}
      <p>Sample: <b>${m.sampled}</b> of the ${m.assessed} candidate${m.assessed === 1 ? '' : 's'} assessed - CDACC needs at least 10%, here ${m.need}. Absent (AB) candidates are not counted.</p>
      ${m.n ? `<p>Workings: ${workText(m)}</p>` : '<p class="muted">Workings: no external marks yet.</p>'}`;
  }

  /* ---------- marks ---------- */
  function cell(kind, c, edit) {
    const k = kind + '|' + c.regNo, saved = c[kind] ?? null, raw = sp.edits.has(k) ? sp.edits.get(k) : show(saved);
    if (!edit) return `<td class="mkc">${has(saved) ? show(saved) : '<span class="muted">-</span>'}</td>`;
    const ok = markOk(raw, kind), changed = sp.edits.has(k) && ok && markNum(raw) !== saved;
    // The internal boxes offer AB (absent) as a suggestion: a phone's number pad has no letters.
    return `<td class="mkc"><input class="spmk${ok ? '' : ' bad'}${changed ? ' changed' : ''}" inputmode="numeric" maxlength="3" autocomplete="off"${kind.startsWith('internal') ? ' list="spAbList"' : ''} data-kind="${kind}" data-reg="${esc(c.regNo)}" value="${esc(raw)}" aria-label="${KIND_LABEL[kind]} mark for ${esc(c.name)}"></td>`;
  }
  const devCell = (c, part) => { const i = val(PARTS[part].i, c), x = val(PARTS[part].x, c); if (!has(i) || !has(x) || i < 0) return ''; const d = x - i; return `<span class="sp-dev ${d < 0 ? 'neg' : d > 0 ? 'pos' : ''}">${signed(d)}</span>`; };
  const modCell = (c, m) => { const v = modOf(c, m); return v === null ? '<span class="muted">-</span>' : `<b>${show(v)}</b>`; };
  /** The part on screen: theory or practical on a modular unit, else practical. */
  const partOf = (u) => (u?.modular ? sp.part : 'p');
  function marksHtml() {
    if (!sp.data.courses.length) return emptyHtml();
    let out = `<section class="card">${pickers(true)}`;
    if (!sp.unitCode) return out + '<p class="muted">Choose a unit to enter or see its marks.</p></section>';
    const m = sp.marks;
    if (!m) return out + '<p class="muted">Loading the unit…</p></section>';
    const u = m.unit, edit = enters(), part = partOf(u), P = PARTS[part], mod = moderation(m.candidates, val, part), tp = u.modular ? `<span class="sp-tp"> ${part.toUpperCase()}</span>` : '';
    out += `<div class="sp-unit-head"><div><b>${esc(u.name)}</b> <span class="muted small">${esc(u.code)}</span>
        <div class="small muted">Internal assessor on the sheet: ${esc(u.assessorName || 'not yet')} - ${u.candidates} candidates</div></div>
      ${edit ? `<span class="sp-save small" id="spSave" role="status">${saveText()}</span>` : ''}</div>`;
    if (u.modular) {
      out += `<div class="sp-parts"><div class="view-tabs" role="group" aria-label="Marks">${Object.entries(PARTS).map(([k, x]) => `<button type="button" data-sppart="${k}" aria-pressed="${part === k}">${x.label} (${k.toUpperCase()})</button>`).join('')}</div>
        <span class="small muted help">Modular curriculum: theory and practical are entered and moderated apart, each out of 100.</span></div>`;
    }
    if (!m.candidates.length) return out + '<p class="empty">No candidates for this unit on the roll.</p></section>';
    out += edit ? '<p class="small muted help">Type AB in the internal column for a candidate who was absent (on a phone, pick AB from the suggestions).</p><datalist id="spAbList"><option value="AB"></option></datalist>'
      : '<p class="small muted">You can see this unit’s marks. Trainers, guests and external officers enter them.</p>';
    out += `<div class="table-wrap"><table class="report-table sp-table"><thead><tr><th>S/N</th><th class="sp-reg">Reg No</th><th>Name</th>
        <th class="mkc">Internal${tp}</th><th class="mkc">External${tp}</th><th class="mkc sp-devc">Deviation</th><th class="mkc">Moderated${tp}</th></tr></thead>
      <tbody>${m.candidates.map((c, i) => `<tr><td>${i + 1}</td><td class="tadm sp-reg">${esc(c.regNo)}</td><td class="sp-who">${esc(c.name)}<span class="adm sp-reg-m">${esc(c.regNo)}</span>${c.admNo ? `<span class="adm">${esc(c.admNo)}</span>` : ''}</td>
        ${cell(P.i, c, edit)}${cell(P.x, c, edit)}<td class="mkc sp-devc" data-dev="${esc(c.regNo)}">${devCell(c, part)}</td><td class="mkc sp-modc" data-mod="${esc(c.regNo)}">${modCell(c, mod)}</td></tr>`).join('')}</tbody></table></div>
      <div class="sp-mdbox" id="spMd">${modHtml(mod, u.modular ? `${P.label} (${part.toUpperCase()})` : '')}</div>
      <div class="row-actions">
        <button type="button" class="btn ghost" data-sp="unit-pdf">Sheet - PDF</button>
        <button type="button" class="btn ghost" data-sp="unit-xlsx">Sheet - Excel</button>
        <button type="button" class="btn ghost" data-sp="sign-open">Sign-off details</button>
      </div>
      <p class="small muted help">The internal assessor is whoever types in the marks. The External Verifier lines, the signatures and the dates beside them are left blank on the sheet, for signing by hand.</p></section>`;
    return out;
  }
  function signHtml(m) {
    const u = m.unit, ok = enters() || office();
    const f = (id, label, v, can, ph = '') => `<label>${label}<input id="${id}" value="${esc(v)}"${can ? '' : ' readonly'}${ph ? ` placeholder="${esc(ph)}"` : ''}></label>`;
    return `<div class="grid2">
        ${f('spAName', 'Internal assessor', u.assessorName, false, 'Whoever types in the marks')}
        ${f('spAReg', 'Assessor Reg. Code / National ID', u.assessorReg, ok)}
        ${f('spMName', 'Assessment Center Manager / Officer', u.managerName, ok)}
        ${f('spADate', 'Date of assessment', u.assessDate, ok, m.course.assessDate || 'e.g. 12/11/2026')}
      </div>
      ${ok ? '<button type="button" class="btn primary wide-btn" data-sp="sign-save">Save</button>' : ''}`;
  }
  /** After a keystroke or a save: deviations, moderated marks, workings and the save status, without redrawing the inputs. */
  function refreshDev() {
    if (!sp.marks) return;
    const u = sp.marks.unit, part = partOf(u), mod = moderation(sp.marks.candidates, val, part);
    for (const c of sp.marks.candidates) {
      const e = CSS.escape(c.regNo), td = $(`[data-dev="${e}"]`), tm = $(`[data-mod="${e}"]`);
      if (td) td.innerHTML = devCell(c, part);
      if (tm) tm.innerHTML = modCell(c, mod);
    }
    const p = $('#spMd'); if (p) p.innerHTML = modHtml(mod, u.modular ? `${PARTS[part].label} (${part.toUpperCase()})` : '');
    const s = $('#spSave'); if (s) { s.textContent = saveText(); s.dataset.state = saveState; }
    $('#sumprac .sp-table')?.classList.toggle('sp-preview', changes().n > 0 || !!saving);
  }

  /* ---------- saving by itself: a moment after typing stops, when a box is left, and before leaving the unit ---------- */
  const AUTOSAVE_MS = 800;
  let saveTimer = null, saving = null, saveState = 'saved', saveErr = '';
  function saveText() {
    const ch = sp.marks ? changes() : { n: 0, bad: 0 };
    if (saveState === 'error') return `Not saved - ${saveErr}. It tries again when you type or reconnect.`;
    if (saving || saveState === 'saving') return 'Saving…';
    if (ch.bad) return `${ch.bad} mark${ch.bad === 1 ? ' is' : 's are'} not a whole number from 0 to 100 (or AB in an internal column) - not saved`;
    if (ch.n) return 'Saving…';
    return 'All marks saved';
  }
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => flush(), AUTOSAVE_MS); }
  /** Sends what has changed. Resolves true when everything valid is saved. */
  async function flush() {
    clearTimeout(saveTimer);
    if (saving) await saving;
    if (!sp.marks) return true;
    const { out, n } = changes();
    if (!n) { saveState = 'saved'; refreshDev(); return true; }
    const cid = sp.courseId, unit = sp.unitCode;
    saving = (async () => {
      saveState = 'saving'; refreshDev();
      try {
        let res = null;
        for (const kind of Object.keys(out)) res = need(await api('spSave', { courseId: cid, unitCode: unit, kind, marks: out[kind] }));
        if (sp.courseId !== cid || sp.unitCode !== unit) return true;
        // What was sent is saved; anything typed while it was on the way stays to be sent next.
        for (const kind of Object.keys(out)) for (const it of out[kind]) { const k = kind + '|' + it.regNo; if (sp.edits.get(k) === it.mark) sp.edits.delete(k); }
        sp.marks = { ...res, candidates: res.candidates }; keepUnit(res.unit);
        for (const inp of $$('#sumprac input.spmk')) { const c = candOf(inp.dataset.reg), k = inp.dataset.kind + '|' + inp.dataset.reg; if (c && !sp.edits.has(k)) inp.classList.remove('changed'); }
        const head = $('#sumprac .sp-unit-head .small.muted'); if (head) head.textContent = `Internal assessor on the sheet: ${res.unit.assessorName || 'not yet'} - ${res.unit.candidates} candidates`;
        saveState = 'saved'; saveErr = '';
        return true;
      } catch (e) { saveState = 'error'; saveErr = e.message; return false; }
    })();
    const ok = await saving;
    saving = null;
    refreshDev();
    if (ok && changes().n) scheduleSave();
    return ok;
  }
  /** Before leaving the unit: save, and if that cannot happen, ask. */
  async function leaveOk() {
    if (!sp.marks || (!changes().n && !changes().bad && !saving)) return true;
    const ok = await flush();
    const { n, bad } = changes();
    if (ok && !n && !bad) return true;
    return confirm(bad ? 'Some marks are not whole numbers from 0 to 100 (or AB) and were not saved. Leave them?' : 'Some marks could not be saved (no connection?). Leave them?');
  }
  async function saveSign(btn) {
    const u = sp.marks.unit, body = { courseId: sp.courseId, unitCode: sp.unitCode };
    const take = (id, key) => { const el = $('#' + id); if (el && !el.readOnly && el.value.trim() !== (u[key] || '')) body[key] = el.value; };
    take('spAReg', 'assessorReg'); take('spADate', 'assessDate'); take('spMName', 'managerName');
    if (Object.keys(body).length === 2) { toast('Nothing changed', 'ok'); return; }
    btn.disabled = true;
    try {
      const res = need(await api('spUnitSave', body));
      sp.marks.unit = res.unit; keepUnit(res.unit);
      Tables.shut(); toast('Details saved', 'ok'); draw();
    }
    catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  }

  /* ---------- the CDACC nominal roll (candidates) ---------- */
  const H = {   // column headings, matched exactly first, then loosely (in this order, so "Center Reg No" is not taken as "Reg No")
    adm: ['center reg no', 'centre reg no', 'center reg number', 'admission no', 'admission number', 'adm no'],
    reg: ['reg no', 'registration no', 'registration number', 'reg number', 'registration code', 'reg code', 'cdacc reg no'],
    name: ['name', 'candidate name', 'candidates name', 'full name'],
    unit: ['unit code', 'unit of competency code'],
    unitName: ['unit name', 'unit title', 'unit of competency'],
    level: ['course level', 'level'],
    course: ['course', 'qualification', 'course name', 'qualification title'],
    series: ['series', 'assessment series'],
    center: ['assessment center', 'assessment centre', 'center', 'centre'],
  };
  const hnorm = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function columns(head) {
    const hs = Array.from(head, hnorm), col = {}, taken = new Set();
    for (const [f, names] of Object.entries(H)) { const i = hs.findIndex((h, j) => !taken.has(j) && names.includes(h)); if (i >= 0) { col[f] = i; taken.add(i); } }
    for (const [f, names] of Object.entries(H)) {
      if (col[f] !== undefined) continue;
      const i = hs.findIndex((h, j) => h && !taken.has(j) && names.some((n) => h.includes(n)));
      if (i >= 0) { col[f] = i; taken.add(i); }
    }
    return col;
  }
  async function readRoll(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['xlsx', 'xlsm'].includes(ext)) throw new Error('Choose the Excel file (.xlsx) of the CDACC nominal roll');
    const wb = await Xlsx.open(await file.arrayBuffer());
    for (const name of wb.names) {
      const rows = Array.from(await wb.rows(name), (r) => r || []);
      for (let h = 0; h < Math.min(10, rows.length); h++) {
        const col = columns(rows[h]);
        if (col.reg === undefined || col.name === undefined || col.unit === undefined) continue;
        if (col.course === undefined) throw new Error(`The sheet "${name}" has no Course column, so its candidates cannot be put under a course`);
        return group(rows.slice(h + 1), col);
      }
    }
    throw new Error('No sheet has the columns Reg No, Name and Unit Code (the CDACC nominal roll)');
  }
  // Only core units have practicals: CDACC codes mark the unit type as BC (basic), CC (common) or CR (core), e.g.
  // ENG/OS/AUT/CR/1/3/MA, sometimes with stray spaces ("CR /01"). A code with no marker is kept.
  const notCore = (code) => /(^|\/)\s*(BC|CC)\s*(\/|$)/i.test(code);
  function group(rows, col) {
    const s = (r, f) => (col[f] === undefined ? '' : String(r[col[f]] ?? '').replace(/\s+/g, ' ').trim());
    const map = new Map();
    for (const r of rows) {
      const row = { regNo: s(r, 'reg'), admNo: s(r, 'adm'), name: s(r, 'name'), unitCode: s(r, 'unit'), unitName: s(r, 'unitName') };
      if (!row.regNo || !row.name || !row.unitCode || notCore(row.unitCode)) continue;
      const level = s(r, 'level'), courseName = s(r, 'course'), series = s(r, 'series');
      const key = [level, courseName, series].map(lc).join('|');
      if (!map.has(key)) map.set(key, { key, level, course: courseName, series, center: '', rows: [], regs: new Set(), units: new Set() });
      const g = map.get(key);
      if (!g.center) g.center = s(r, 'center');
      g.rows.push(row); g.regs.add(lc(row.regNo)); g.units.add(row.unitCode.toUpperCase());
    }
    if (!map.size) throw new Error('No core-unit rows were found under the headings (basic and common units are left out)');
    return [...map.values()].sort((a, b) => a.course.localeCompare(b.course) || a.level.localeCompare(b.level));
  }
  function rollHtml() {
    const one = sp.open && sp.data.courses.find((c) => c.id === sp.open); if (one) return courseHtml(one);
    const have = new Set(sp.data.courses.map((c) => c.id));
    let up = '';
    if (uploader()) {
      up = `<section class="card"><h2 class="card-h">Upload the CDACC nominal roll</h2>
        <p class="muted small help">The Excel file from CDACC with one row per candidate per unit: Reg No, Center Reg No, Name, Unit Code, Unit Name, Course, Course Level, Series and Assessment Center.
        Only the core units are taken; basic and common units are left out. It is separate from the class lists and does not change them. Uploading it again updates the courses you tick; candidates who already have marks are kept.</p>
        <label class="btn file-btn"><svg class="i" aria-hidden="true"><use href="#i-upload"/></svg>Choose the Excel file<input type="file" id="spFile" accept=".xlsx,.xlsm"></label>`;
      if (sp.roll) {
        const shown = sp.roll.filter((g) => !sp.find || lc(`${g.course} ${g.level} ${g.series}`).includes(lc(sp.find)));
        up += `<p class="small">${sp.roll.length} course${sp.roll.length === 1 ? '' : 's'} in the file. Tick the ones for this department${have.size ? ' (those already here are ticked)' : ''}.</p>
          <label class="sp-find">Find a course<input id="spFind" value="${esc(sp.find)}" placeholder="e.g. Computer Science" autocomplete="off"></label>
          <div class="table-wrap"><table class="report-table"><thead><tr><th><input type="checkbox" id="spPickAll" aria-label="Tick all shown"${shown.length && shown.every((g) => sp.pick.has(g.key)) ? ' checked' : ''}></th><th>Course</th><th>Level</th><th>Series</th><th class="num">Candidates</th><th class="num">Units</th><th></th></tr></thead>
          <tbody>${shown.map((g) => `<tr><td><input type="checkbox" data-pick="${esc(g.key)}"${sp.pick.has(g.key) ? ' checked' : ''} aria-label="${esc(g.course)}"></td><td>${esc(g.course)}</td><td>${esc(g.level)}</td><td>${esc(g.series)}</td>
            <td class="num">${g.regs.size}</td><td class="num">${g.units.size}</td><td>${have.has(g.key) ? '<span class="pill synced">Here - updates</span>' : '<span class="pill locked">New</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No course matches</td></tr>'}</tbody></table></div>
          <div class="row-actions"><button type="button" class="btn primary" data-sp="roll-save"${sp.pick.size ? '' : ' disabled'}>Register ${sp.pick.size} course${sp.pick.size === 1 ? '' : 's'}</button>
          <button type="button" class="btn ghost" data-sp="roll-cancel">Cancel</button></div>`;
      }
      up += '</section>';
    }
    const l = sp.data.courses, list = l.length && Tables.grid(l, [{ h: 'Course', t: (c) => `${c.course} ${shortLevel(c.level)}`.trim() }, { h: 'Series', p: 0, v: (c) => esc(c.series || '') }, { h: 'Units', n: 1, v: (c) => c.units.length }, { h: 'Candidates', n: 1, v: (c) => c.candidates }], { open: (c) => `data-spcourse="${esc(c.id)}"`, sub: (c) => c.series });
    return up + `<section class="card"><h2 class="card-h">Courses</h2>
      <p class="muted small help">Anyone signed in as a trainer, a guest or an external officer can enter the marks of any unit, and their names go on the sheet. Someone outside the staff gets a Guest account in Manage &gt; People &gt; Staff, with an end date: it only reaches Practicals and stops on that date.</p>
      ${list || '<p class="muted">No courses yet.</p>'}</section>`;
  }
  /** The page of one course: its units, and what is printed at the top of its sheets. */
  function courseHtml(c) {
    const up = uploader(), off = office();
    return `<section class="card" data-course="${esc(c.id)}"><div class="msec-head"><h2>${esc(`${c.course} ${shortLevel(c.level)}`.trim())}</h2><button type="button" class="btn small ghost" data-sp="course-back">‹ Back</button></div>
      <dl class="m-facts">${[['Series', c.series], ['Candidates', c.candidates], ['Date of assessment', c.assessDate || 'Not set']].filter((x) => x[1] !== '').map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="win-acts"><button type="button" class="btn" data-sp="course-head">Sheet heading</button></div>
      <h3 class="h-sub">Units</h3>
      <p class="small muted help">Marks are the internal, external and moderated marks in. Level 3 and 4 units (the level is the number after the unit number in the code, e.g. CR/01/4/MA) have theory and practical marks (T + P); others have practical marks only. Untick or tick one the code gets wrong.</p>
      ${Tables.grid(c.units, [{ h: 'Unit', t: (u) => u.name, x: (u) => esc(u.code) }, { h: 'Candidates', n: 1, p: 0, v: (u) => u.candidates }, { h: 'Marks I/E/M', n: 1, v: (u) => `${u.internal}/${u.external}/${u.moderated}` }, { h: 'Internal assessor', p: 0, v: (u) => esc(u.assessorName || '') || '<span class="muted">None yet</span>' },
        { h: 'T + P', c: 'mt-c', v: (u) => (off ? `<label class="pk-hit"><input type="checkbox" class="pk-box" data-modular="${esc(u.code)}"${u.modular ? ' checked' : ''} aria-label="Theory and practical marks - ${esc(u.name)}"></label>` : u.modular ? 'Yes' : 'No') }], { sub: (u) => u.assessorName || 'No assessor yet' })}
      ${up ? '<div class="m-far"><button type="button" class="btn danger-text" data-sp="course-delete">Remove this course</button></div>' : ''}</section>`;
  }
  function headWin(c) {
    const up = uploader(), f = (k, label, v, ph = '') => `<label>${label}<input data-cf="${k}" value="${esc(v)}"${up ? '' : ' readonly'}${ph ? ` placeholder="${esc(ph)}"` : ''}></label>`;
    Tables.win('sumprac', 'Sheet heading', `<div data-course="${esc(c.id)}"><div class="grid2">${f('centerCode', 'Assessment Center Code', c.centerCode)}${f('centerName', 'Assessment Center Name', c.centerName)}
        ${f('qualCode', 'Course/Qualification Code', c.qualCode, 'From CDACC')}${f('course', 'Course/Qualification Title', c.course)}
        ${f('assessDate', 'Date of assessment', c.assessDate, 'e.g. 10/11/2026 - 14/11/2026')}</div>
      ${up ? '<button type="button" class="btn primary wide-btn" data-sp="course-save">Save</button>' : ''}</div>`);
  }
  async function rollFile(input) {
    const file = input.files[0];
    if (!file) return;
    try {
      toast('Reading the roll…', 'ok');
      sp.roll = await readRoll(file);
      const have = new Set(sp.data.courses.map((c) => c.id));
      sp.pick = new Set(sp.roll.filter((g) => have.has(g.key)).map((g) => g.key));
      sp.find = '';
      draw();
    } catch (e) { toast(e.message, 'err'); }
    input.value = '';
  }
  async function rollSave(btn) {
    const todo = sp.roll.filter((g) => sp.pick.has(g.key));
    if (!todo.length) return;
    btn.disabled = true;
    let cands = 0, kept = 0;
    const failed = [];
    for (let i = 0; i < todo.length; i++) {
      const g = todo[i];
      btn.textContent = `Registering ${i + 1} of ${todo.length}…`;
      try {
        const res = need(await api('spUpload', { level: g.level, course: g.course, series: g.series, center: g.center, rows: g.rows }));
        cands += res.candidates; kept += res.kept;
      } catch (e) { failed.push(`${g.course} ${shortLevel(g.level)}: ${e.message}`); }
    }
    sp.roll = null; sp.pick.clear();
    try { await loadCourses(); } catch { /* the list shows what it has */ }
    draw();
    if (failed.length) toast(`Not registered - ${failed.join('; ')}`, 'err');
    else toast(`${todo.length} course${todo.length === 1 ? '' : 's'} registered - ${cands} candidates${kept ? `; ${kept} entries off the roll kept for their marks` : ''}`, 'ok');
  }
  async function courseSave(btn) {
    const card = btn.closest('[data-course]'), body = { id: card.dataset.course };
    for (const el of card.querySelectorAll('[data-cf]')) body[el.dataset.cf] = el.value;
    btn.disabled = true;
    try {
      const res = need(await api('spCourseSave', body));
      const i = sp.data.courses.findIndex((c) => c.id === body.id);
      if (i >= 0) sp.data.courses[i] = { ...sp.data.courses[i], ...res.course };
      Tables.shut(); toast('Sheet heading saved', 'ok'); draw();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  }
  async function courseDelete(btn) {
    const id = btn.closest('[data-course]').dataset.course, c = sp.data.courses.find((x) => x.id === id);
    if (!c || !confirm(`Remove ${courseLabel(c)} with its ${c.candidates} candidates and every mark entered for it? This cannot be undone.`)) return;
    btn.disabled = true;
    try { need(await api('spCourseDelete', { id })); if (sp.courseId === id) { sp.courseId = ''; sp.unitCode = ''; sp.marks = null; } await loadCourses(); sp.open = ''; toast('Course removed', 'ok'); draw(); }
    catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  }
  async function setModular(t) {
    const cid = t.closest('[data-course]')?.dataset.course, c = sp.data.courses.find((x) => x.id === cid);
    if (!c) return;
    t.disabled = true;
    try {
      const res = need(await api('spUnitSave', { courseId: cid, unitCode: t.dataset.modular, modular: t.checked }));
      const i = c.units.findIndex((u) => u.code === res.unit.code); if (i >= 0) c.units[i] = res.unit;
      if (sp.courseId === cid && sp.unitCode === res.unit.code) sp.marks = null;   // loaded again on the Marks view
      toast(`${res.unit.name}: ${res.unit.modular ? 'modular - theory and practical marks' : 'practical marks only'}`, 'ok');
    } catch (e) { t.checked = !t.checked; toast(e.message, 'err'); }
    t.disabled = false;
  }
  /* ---------- sheets (the CDACC forms), made on this device ----------
   * Two kinds of unit, two families of form: practical only (all units CBA/SAMSP/2, per unit CBA/SAMSP/1) and modular
   * curricula, with a theory and a practical column (all units CDACC/CBA/SAMSP/1, per unit CDACC/CBA/SAMSP). */
  const GROUPS = { ord: { name: 'practical-only', label: 'Practical-only units', all: 'All units - practical only (CBA/SAMSP/2)' },
    mod: { name: 'modular', label: 'Modular units', all: 'All units - modular curricula, theory and practical (CDACC/CBA/SAMSP/1)' } };
  const groupOf = (u) => (u.modular ? 'mod' : 'ord');
  const groupsOf = (units) => ['ord', 'mod'].map((g) => [g, units.filter((u) => groupOf(u) === g)]).filter(([, l]) => l.length);
  function sheetsHtml() {
    if (!sp.data.courses.length) return emptyHtml();
    const c = course();
    if (!c) return '';
    if (!sp.sheetUnits) sp.sheetUnits = new Set(c.units.map((u) => u.code));
    const groups = groupsOf(c.units), two = groups.length > 1, sel = sheetPick(c);
    const allHtml = groups.map(([g, list]) => `<h3>${two ? GROUPS[g].all : g === 'mod' ? 'All units - theory and practical, moderated marks' : 'All units - moderated marks'}</h3>
      <p class="muted small help">${g === 'mod' ? 'The modularized-curricula form: candidates down the side, two columns per unit (numbered, named under KEY) - P practical and T theory, each the moderated mark out of 100.'
        : 'Candidates down the side, one numbered column per unit (named under KEY), each cell the moderated mark out of 100.'} Candidates with none of the ticked units are left out.${two ? ' The course has both kinds of unit, so each form is its own file.' : ''}</p>
      <div class="sp-check-list">${list.map((u) => `<label class="check"><input type="checkbox" data-su="${esc(u.code)}"${sp.sheetUnits.has(u.code) ? ' checked' : ''}>${u.seq}. ${esc(u.name)} <span class="muted small">(${u.moderated}/${u.candidates})</span></label>`).join('')}</div>
      <div class="row-actions"><button type="button" class="btn primary" data-sp="all-pdf" data-group="${g}">${two ? GROUPS[g].label : 'All units'} - PDF</button><button type="button" class="btn" data-sp="all-xlsx" data-group="${g}">${two ? GROUPS[g].label : 'All units'} - Excel</button></div>`).join('');
    const every = two ? groups.map(([g]) => `<option value="*${g}"${sel === '*' + g ? ' selected' : ''}>Every ${GROUPS[g].name} unit (one PDF)</option>`).join('') : '<option value="">Every unit (one PDF)</option>';
    return `<section class="card sp-sec">${pickers(false)}
      <div class="sp-zip">
        <p class="muted small help">Download the ticked units as one zip: a <b>Per unit of competency</b> PDF for every ticked unit, plus the <b>all units</b> marksheet. The all-units marksheet holds at most 10 units per document, so a course with more units produces further batches.</p>
        <div class="row-actions"><button type="button" class="btn primary" data-sp="zip-all">Download all ticked units (zip)</button></div>
        <div id="spZipOut" class="sp-zip-out"></div>
      </div>${allHtml}
      <h3>Per unit of competency</h3>
      <p class="muted small help">Internal assessor’s marks (all candidates), the external verifier’s (sampled), the moderated marks, the mean deviation and the sign-offs${groups.some(([g]) => g === 'mod') ? '. A modular unit has a T and a P column under each, and a mean deviation for each' : ''}. “Every unit” puts one sheet per unit into a single PDF.</p>
      <label>Unit<select id="spSheetUnit">${every}${c.units.map((u) => `<option value="${esc(u.code)}"${u.code === sel ? ' selected' : ''}>${esc(u.seq + '. ' + u.name)}${u.modular ? ' (T + P)' : ''}</option>`).join('')}</select></label>
      <div class="row-actions"><button type="button" class="btn primary" data-sp="per-pdf">Per unit - PDF</button><button type="button" class="btn" data-sp="per-xlsx"${sel && !sel.startsWith('*') ? '' : ' disabled title="Choose one unit for Excel"'}>Per unit - Excel</button></div></section>`;
  }
  /** The per-unit choice: a unit code, '*ord' or '*mod' (every unit of that kind, when the course has both), or '' (every unit). */
  function sheetPick(c) {
    const groups = groupsOf(c.units), v = sp.sheetUnit;
    if (v && !v.startsWith('*')) return c.units.some((u) => u.code === v) ? v : '';
    if (groups.length < 2) return '';
    return groups.some(([g]) => '*' + g === v) ? v : '*' + groups[0][0];
  }
  const CDACC = 'TVET CURRICULUM DEVELOPMENT, ASSESSMENT AND CERTIFICATION COUNCIL (TVET CDACC)';
  // Candidates per printed sheet (landscape A4). The KEY and the sign-offs go on the last sheet only, so it holds fewer.
  // A unit's last sheet also carries the mean deviation, its workings (one row fewer per line they take) and a breather.
  // The modular forms (_M) have more heading rows, and the all-units one a third sign-off.
  const ALL_FULL = 24, ALL_LAST = 18, UNIT_FULL = 24, UNIT_LAST = 18;
  const ALL_FULL_M = 22, ALL_LAST_M = 15, UNIT_FULL_M = 23, UNIT_LAST_M = 16;
  const title = (c) => [c.course, c.level].filter(Boolean).join(' - ');
  /** Splits a list into sheets: as few as fit, evened out so no sheet is nearly empty. Full sheets hold `full` and the last one
   * `last`; the first sheet carries the crest, which takes the room of `crest` rows (so a one-sheet form holds last - crest). */
  function pagesOf(list, full, last, crest = 2) {
    const n = list.length, first = full - crest;
    if (n <= last - crest) return [list];
    const P = 2 + Math.max(0, Math.ceil((n - first - last) / full)), lastSize = Math.min(last, Math.round(n / P)), rest = n - lastSize;
    const out = [list.slice(0, Math.min(first, Math.ceil(rest / (P - 1))))];
    let i = out[0].length;
    for (let k = 0; k < P - 2; k++) { const take = Math.ceil((rest - i) / (P - 2 - k)); out.push(list.slice(i, i + take)); i += take; }
    out.push(list.slice(i));
    return out;
  }
  const ln = (v, cls = '') => `<span class="ln${cls ? ' ' + cls : ''}">${esc(v || '')}</span>`;
  /** The top of a form: crest, form number (and SHEET x OF y on the all-units forms), heading, the centre and course lines. */
  function headHtml(c, o) {
    // The heading (crest, council name, form line, title and the identification fields) heads the first sheet of a
    // form only; later sheets repeat just the table's own column headers.
    if (!o.first) return '';
    const [codeL, titleL] = o.modular ? ['Course Code:', 'Course Title:'] : ['Course/Qualification Code:', 'Course/Qualification Title:'];
    return `<div class="sp-top"><img src="icons/cdacc-logo.png" alt=""><div class="sp-org">${CDACC}</div></div>
      <div class="sp-form"><span>${o.form}</span>${o.of ? `<span>SHEET ${o.sheet} OF ${o.of}</span>` : ''}</div>
      <h1>${o.heading}</h1>
      <table class="sp-fields"><tr><th>Assessment Center Code:</th><td>${esc(c.centerCode)}</td><th>Assessment Center Name:</th><td>${esc(c.centerName)}</td></tr>
        <tr><th>${codeL}</th><td>${esc(c.qualCode)}</td><th>${titleL}</th><td>${esc(title(c))}</td></tr>
        ${o.noDate ? '' : `<tr><th>Date of Assessment:</th><td>${fromTo(o.date)}</td><th>Assessment Series:</th><td>${esc(c.series)}</td></tr>`}${o.extra || ''}</table>`;
  }
  /** "10/11/2026 - 14/11/2026" (or one date) the way the forms ask for it: From … to … */
  function fromTo(s) {
    const t = String(s || '').trim(), gap = '&nbsp;'.repeat(16);
    if (!t) return `From${gap}to${gap}`;
    const [a, b] = t.split(/\s+(?:-|–|—|to)\s+/i);
    return `From ${esc(a)} to ${esc(b || a)}`;
  }
  const common = (units, key) => { const v = [...new Set(units.map((u) => u[key]).filter(Boolean))]; return v.length === 1 ? v[0] : ''; };
  /** Each candidate on any of these units, with their [practical, theory] moderated marks per unit, in Reg No order. */
  function peopleOf(d, units) {
    const codes = new Set(units.map((u) => u.code)), people = new Map();
    for (const m of d.marks) {
      if (!codes.has(m.unit)) continue;
      const k = m.regNo.toLowerCase();
      if (!people.has(k)) people.set(k, { regNo: m.regNo, name: m.name, admNo: m.admNo, marks: {} });
      people.get(k).marks[m.unit] = [m.moderated ?? null, m.moderatedT ?? null];
    }
    return [...people.values()].sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true }));
  }
  function allUnitsPages(d, units, modular) {
    const c = d.course, list = peopleOf(d, units), cols = units.length * (modular ? 2 : 1);
    // The KEY runs in three columns; a long unit name wraps (about 60 characters a line), and each KEY line costs a row.
    const keyLines = Math.ceil(units.reduce((t, u) => t + Math.ceil((String(u.name || '').length + 5) / 60), 0) / 3);
    const pages = pagesOf(list, modular ? ALL_FULL_M : ALL_FULL, Math.max(6, (modular ? ALL_LAST_M : ALL_LAST) - keyLines));
    const key = `<div class="sp-key"><b>KEY:</b>${units.map((u, j) => `<span>${j + 1} - ${esc(u.name)}</span>`).join('')}</div>`;
    const sign = `<div class="sp-sign"><p>1. Name of External Verifier:${ln('')}External Verifier Reg. Code/National ID. No:${ln('', 's')}</p>
      <p>Signature:${ln('', 's')}Date:${ln('', 's')}</p>
      <p>2. Name of Assessment Center Manager/Officer:${ln(common(units, 'managerName'))}Signature:${ln('', 's')}Date:${ln('', 's')}</p>
      <p>Institutional stamp:${ln('', 's')}</p>${modular ? `<p>3. Verified by Council Officer at the Center:${ln('')}Signature:${ln('', 's')}Date:${ln('', 's')}</p>` : ''}</div>`;
    const head = modular
      ? `<tr><th rowspan="5" class="sn">S/N</th><th rowspan="5" class="rg">Candidate’s Registration Code/National Id No.</th><th rowspan="5">Candidate’s Name</th><th colspan="${cols}">Candidate’s Score Per Unit of Competency (units numbered as under KEY)</th></tr>
        <tr><th colspan="${cols}">MODERATED MARKS</th></tr><tr><th colspan="${cols}">Marks out of 100% [P: Practical (100%) T: Theory (100%)]</th></tr>
        <tr>${units.map((u, j) => `<th colspan="2">UNIT ${j + 1}</th>`).join('')}</tr><tr>${units.map(() => '<th class="mk">P</th><th class="mk">T</th>').join('')}</tr>`
      : `<tr><th rowspan="3" class="sn">S/N</th><th rowspan="3" class="rg">Candidate’s Registration Code/National Id No.</th><th rowspan="3">Candidate’s Name</th>
        <th colspan="${cols}">Candidate’s Score Per Unit of Competency out of 100% (units numbered as under KEY)</th></tr>
        <tr><th colspan="${cols}">MODERATED MARKS</th></tr><tr>${units.map((u, j) => `<th class="mk">${j + 1}</th>`).join('')}</tr>`;
    // A candidate not sitting a unit gets "-"; one sitting it with no moderated mark yet, a blank.
    const cells = (s, u) => { if (!(u.code in s.marks)) return modular ? '<td class="mk">-</td><td class="mk">-</td>' : '<td class="mk">-</td>'; const [p, t] = s.marks[u.code]; return `<td class="mk">${show(p)}</td>${modular ? `<td class="mk">${show(t)}</td>` : ''}`; };
    let n = 0;
    return pages.map((rows, p) => `${headHtml(c, { form: modular ? 'CDACC/CBA/SAMSP/1' : 'CBA/SAMSP/2', sheet: p + 1, of: pages.length, first: p === 0, modular, date: c.assessDate || common(units, 'assessDate'),
        heading: modular ? 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL AND THEORY MARKS SHEETS FOR ALL UNITS OF COMPETENCY FOR MODULARIZED CURRICULA' : 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS FOR ALL UNITS OF COMPETENCY' })}
      <table class="sp-grid${cols > 14 ? ' many' : ''}"><thead>${head}</thead>
      <tbody>${rows.map((s) => `<tr><td class="c">${++n}</td><td class="nw">${esc(s.regNo)}</td><td class="nw">${esc(s.name)}</td>${units.map((u) => cells(s, u)).join('')}</tr>`).join('')}</tbody></table>
      ${p === pages.length - 1 ? key + sign : ''}`);
  }
  const sheetGet = (k, x) => x[k] ?? null;
  /** One mean deviation's workings on the sheet, in the short numeric form only:
   *    Mean Deviation = (Σexternal − Σinternal)/number sampled
   *                   = figure                                   (on the next line) */
  const mdLine = (m, tag = '') => (m.n ? `<p class="sp-mdw">${tag ? `<b>${tag}:</b> ` : ''}Mean Deviation = <span class="sp-mdcalc">(${m.pairs.reduce((t, p) => t + p[1], 0)}-${m.pairs.reduce((t, p) => t + p[0], 0)})/${m.n}<br>=${m.md.toFixed(2)}</span></p>` : '');
  function perUnitPages(c, u, cands) {
    const mod = !!u.modular, mp = moderation(cands, sheetGet, 'p'), mt = mod ? moderation(cands, sheetGet, 't') : null;
    const workLines = (mod ? [mt, mp] : [mp]).reduce((t, m) => t + (m.n ? 2 : 0), 0);   // each working prints on two lines
    const pages = pagesOf(cands, mod ? UNIT_FULL_M : UNIT_FULL, Math.max(6, (mod ? UNIT_LAST_M : UNIT_LAST) - workLines));
    const extra = `<tr><th>Unit Code:</th><td>${esc(u.code)}</td><th>Unit Title:</th><td>${esc(u.name)}</td></tr>${mod ? `<tr><th>Assessment Series:</th><td colspan="3">${esc(c.series)}</td></tr>` : ''}`;
    const no = (k) => (mod ? '' : k + '. ');   // the modular form does not number its sign-offs
    const sign = `<div class="sp-sign"><p>${no(1)}Name of Internal Assessor${ln(u.assessorName)}Internal Assessor Reg. Code/National ID. No.${ln(u.assessorReg, 's')}Signature${ln('', 's')}Date${ln('', 's')}</p>
      <p>${no(2)}Name of External Verifier${ln('')}External Verifier Reg. Code/National ID. No.${ln('', 's')}Signature${ln('', 's')}Date${ln('', 's')}</p>
      <p>${no(3)}Name of Assessment Center Manager${mod ? '' : '/Officer'}${ln(u.managerName)}Signature${ln('', 's')}Date${ln('', 's')}Institutional stamp${ln('', 's')}</p></div>`;
    // The modular form shows two workings (theory first, as in its columns); the ordinary form one.
    const md = `<div class="sp-mdblock">${mod ? mdLine(mt, 'Theory (T)') + mdLine(mp, 'Practical (P)') : mdLine(mp)}</div>`;
    const head = mod
      ? `<tr><th rowspan="2" class="sn">S/N</th><th rowspan="2" class="rg">Candidate’s CDACC Registration Code</th><th rowspan="2">Candidate’s Name</th><th colspan="2">Internal assessor’s marks (All Candidates)</th>
        <th colspan="2">External verifier’s marks (Sampled Candidates)</th><th colspan="2">Moderated Marks</th></tr><tr>${'<th class="w2">T (100%)</th><th class="w2">P (100%)</th>'.repeat(3)}</tr>`
      : `<tr><th class="sn">S/N</th><th class="rg">Candidate’s Registration Code</th><th>Candidate’s Name</th><th class="w">Internal assessor’s marks (All Candidates) (100%)</th>
        <th class="w">External verifier’s (Sampled Candidates) (100%)</th><th class="w">Moderated Marks (100%)</th></tr>`;
    const row = (s) => (mod ? [s.internalT, s.internal, s.externalT, s.external, s.moderatedT, s.moderated] : [s.internal, s.external, s.moderated]).map((v) => `<td class="mk">${show(v ?? null)}</td>`).join('');
    let n = 0;
    return pages.map((rows, p) => `${headHtml(c, mod
        ? { first: p === 0, form: 'CDACC/CBA/SAMSP', modular: true, noDate: true, extra, heading: 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS PER UNIT OF COMPETENCY (MODULARIZED CURRICULA)' }
        : { first: p === 0, form: 'CBA/SAMSP/1', date: u.assessDate || c.assessDate, extra, heading: 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS PER UNIT OF COMPETENCY' })}
      <table class="sp-grid"><thead>${head}</thead>
      <tbody>${rows.map((s) => `<tr><td class="c">${++n}</td><td class="nw">${esc(s.regNo)}</td><td class="nw">${esc(s.name)}</td>${row(s)}</tr>`).join('')}</tbody></table>
      ${p === pages.length - 1 ? md + sign : ''}`);
  }
  /** Puts "Page x of y" on every page of the document and wraps it for HtmlPdf. */
  const doc = (pages) => `<div class="sp-print">${pages.map((p, i) => `<div class="sp-page">${p}<div class="sp-foot">Page ${i + 1} of ${pages.length}</div></div>`).join('')}</div>`;
  async function sheetData() { return need(await api('spSheet', { courseId: sp.courseId })); }
  const stamp = () => todayISO();

  /* ---------- the official forms as a styled Excel workbook, a replica of the PDF (via Xlsx.spWorkbook) ---------- */
  const SN_W = 5, REG_W = 26, NAME_W = 28, SIG = '__________________';
  const FROM_TO = (s) => { const t = String(s || '').trim(); if (!t) return 'From ________ to ________'; const [a, b] = t.split(/\s+(?:-|–|—|to)\s+/i); return `From ${a} to ${b || a}`; };
  async function crestBytes() { try { return new Uint8Array(await (await fetch('icons/cdacc-logo.png')).arrayBuffer()); } catch { return null; } }
  const C = (v, s, n) => ({ v, s: s || 'plain', n: !!n });
  // A mark cell: AB stays AB, a number is numeric, nothing shows blank, a candidate not sitting the unit shows "-".
  const markCell = (v) => (v === AB ? C('AB', 'sn') : v === '-' ? C('-', 'sn') : (v == null || v === '') ? C('', 'sn') : C(Number(v), 'sn', true));
  function sheetBuilder(name, cols) {
    const grid = [], merges = [], heights = {};
    return {
      name, cols, crest: true, grid, merges, heights, W: cols.length,
      blank() { grid.push(cols.map(() => null)); return grid.length - 1; },
      merge(r0, c0, r1, c1) { merges.push([r0, c0, r1, c1]); },
      h(r, pt) { heights[r] = pt; },
    };
  }
  // A full-width line: one value in column A, blanks (same style) across the rest, merged into one banner.
  function banner(S, value, style, h) {
    const r = S.cols.map((_, c) => (c === 0 ? C(value, style) : C('', style)));
    const ri = S.grid.push(r) - 1; S.merge(ri, 0, ri, S.W - 1); if (h) S.h(ri, h);
    return ri;
  }
  // A left-aligned line of text in column A that overflows across the (empty) rest of the row - no wrap, no clipping.
  // Used for KEY, Mean Deviation and sign-off lines, where wrapping inside a cell would cut the text off.
  function flow(S, value, bold, h) {
    const r = S.cols.map(() => null); r[0] = C(value, bold ? 'form' : 'plain');
    const ri = S.grid.push(r) - 1; if (h) S.h(ri, h);
    return ri;
  }
  // One identification row: a label/value pair across the full width. Excel shares one column grid, so narrow data
  // columns would clip the labels - the label takes the wide left columns, the value the rest, both merged.
  function fieldsRow(S, label, value) {
    const W = S.W, px = (w) => Math.round(w * 7) + 5, target = Math.max(150, S.cols.reduce((t, w) => t + px(w), 0) * 0.3);
    let k = 0, acc = 0;
    while (k < W - 2) { acc += px(S.cols[k]); k++; if (acc >= target) break; }   // label = cols 0..k-1, value = cols k..W-1
    const row = S.cols.map(() => null);
    row[0] = C(label, 'lbl'); for (let c = 1; c < k; c++) row[c] = C('', 'lbl');
    row[k] = C(value, 'val'); for (let c = k + 1; c < W; c++) row[c] = C('', 'val');
    const ri = S.grid.push(row) - 1;
    if (k - 1 > 0) S.merge(ri, 0, ri, k - 1);
    if (W - 1 > k) S.merge(ri, k, ri, W - 1);
    S.h(ri, 22);
  }
  function header(S, o) {
    const cr = S.blank(); S.h(cr, 115);                        // the crest floats over this first row
    banner(S, CDACC, 'org', 30);                               // the council's name
    const fr = S.cols.map(() => null); fr[0] = C(o.form, 'form'); S.h(S.grid.push(fr) - 1, 16);
    banner(S, o.heading, 'title', 34);
    for (const [label, value] of o.fields) fieldsRow(S, label, value);
    S.blank();                                                  // a spacer before the grid
  }
  // Writes a merged header cell across r0..r1 / c0..c1 (borders + shading on every covered cell).
  const hspan = (S, r0, c0, r1, c1, v) => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) S.grid[r][c] = C(r === r0 && c === c0 ? v : '', 'hdr'); if (r1 > r0 || c1 > c0) S.merge(r0, c0, r1, c1); };

  function allUnitsSheet(d, units, modular) {
    const c = d.course, people = peopleOf(d, units), dataCols = units.length * (modular ? 2 : 1), base = 3;
    const S = sheetBuilder(modular ? 'All units (T&P)' : 'All units', [SN_W, REG_W, NAME_W, ...Array(dataCols).fill(modular ? 6 : 9)]);
    const [codeL, titleL] = modular ? ['Course Code:', 'Course Title:'] : ['Course/Qualification Code:', 'Course/Qualification Title:'];
    header(S, {
      form: modular ? 'CDACC/CBA/SAMSP/1' : 'CBA/SAMSP/2',
      heading: modular ? 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL AND THEORY MARKS SHEETS FOR ALL UNITS OF COMPETENCY FOR MODULARIZED CURRICULA'
        : 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS FOR ALL UNITS OF COMPETENCY',
      fields: [
        ['Assessment Center Code:', c.centerCode], ['Assessment Center Name:', c.centerName],
        [codeL, c.qualCode], [titleL, title(c)],
        ['Date of Assessment:', FROM_TO(c.assessDate || common(units, 'assessDate'))], ['Assessment Series:', c.series],
      ],
    });
    const h0 = S.grid.length, rows = modular ? 5 : 3;
    for (let i = 0; i < rows; i++) S.blank();
    hspan(S, h0, 0, h0 + rows - 1, 0, 'S/N');
    hspan(S, h0, 1, h0 + rows - 1, 1, 'Candidate’s Registration Code/National Id No.');
    hspan(S, h0, 2, h0 + rows - 1, 2, 'Candidate’s Name');
    if (modular) {
      hspan(S, h0, base, h0, S.W - 1, 'Candidate’s Score Per Unit of Competency (units numbered as under KEY)');
      hspan(S, h0 + 1, base, h0 + 1, S.W - 1, 'MODERATED MARKS');
      hspan(S, h0 + 2, base, h0 + 2, S.W - 1, 'Marks out of 100% [P: Practical (100%) T: Theory (100%)]');
      units.forEach((u, j) => { const a = base + j * 2; hspan(S, h0 + 3, a, h0 + 3, a + 1, `UNIT ${j + 1}`); S.grid[h0 + 4][a] = C('P', 'hdr'); S.grid[h0 + 4][a + 1] = C('T', 'hdr'); });
      S.h(h0, 30);
    } else {
      hspan(S, h0, base, h0, S.W - 1, 'Candidate’s Score Per Unit of Competency out of 100% (units numbered as under KEY)');
      hspan(S, h0 + 1, base, h0 + 1, S.W - 1, 'MODERATED MARKS');
      units.forEach((u, j) => { S.grid[h0 + 2][base + j] = C(String(j + 1), 'hdr'); });
      S.h(h0, 34);
    }
    people.forEach((s, i) => {
      const r = S.cols.map(() => null);
      r[0] = C(i + 1, 'sn', true); r[1] = C(s.regNo, 'txt'); r[2] = C(s.name, 'txt');
      units.forEach((u, j) => {
        const has = u.code in s.marks, pt = has ? s.marks[u.code] : [null, null];
        if (modular) { r[base + j * 2] = markCell(has ? pt[0] : '-'); r[base + j * 2 + 1] = markCell(has ? pt[1] : '-'); }
        else r[base + j] = markCell(has ? pt[0] : '-');
      });
      S.grid.push(r);
    });
    S.blank();
    flow(S, 'KEY:', true, 15);
    units.forEach((u, j) => flow(S, `${j + 1} - ${u.name}`, false, 14));
    S.blank();
    const mgr = common(units, 'managerName');
    [`1. Name of External Verifier: ${SIG}    External Verifier Reg. Code/National ID. No: ${SIG}`,
      `Signature: ${SIG}    Date: ${SIG}`,
      `2. Name of Assessment Center Manager/Officer: ${mgr || SIG}`,
      `Signature: ${SIG}    Date: ${SIG}    Institutional stamp: ${SIG}`,
      ...(modular ? [`3. Verified by Council Officer at the Center: ${SIG}    Signature: ${SIG}    Date: ${SIG}`] : [])].forEach((l) => flow(S, l, false, 15));
    return S;
  }

  function perUnitSheet(c, u, cands) {
    const mod = !!u.modular, base = 3;
    const S = sheetBuilder(u.code || u.name, mod ? [SN_W, REG_W, NAME_W, 9, 9, 9, 9, 9, 9] : [SN_W, REG_W, NAME_W, 17, 17, 17]);
    const [codeL, titleL] = mod ? ['Course Code:', 'Course Title:'] : ['Course/Qualification Code:', 'Course/Qualification Title:'];
    header(S, {
      form: mod ? 'CDACC/CBA/SAMSP' : 'CBA/SAMSP/1',
      heading: mod ? 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS PER UNIT OF COMPETENCY (MODULARIZED CURRICULA)'
        : 'SUMMATIVE ASSESSMENT MODERATED PRACTICAL MARKS SHEETS PER UNIT OF COMPETENCY',
      fields: mod
        ? [['Assessment Center Code:', c.centerCode], ['Assessment Center Name:', c.centerName], [codeL, c.qualCode], [titleL, title(c)],
          ['Unit Code:', u.code], ['Unit Title:', u.name], ['Assessment Series:', c.series]]
        : [['Assessment Center Code:', c.centerCode], ['Assessment Center Name:', c.centerName], [codeL, c.qualCode], [titleL, title(c)],
          ['Date of Assessment:', FROM_TO(u.assessDate || c.assessDate)], ['Assessment Series:', c.series], ['Unit Code:', u.code], ['Unit Title:', u.name]],
    });
    const h0 = S.grid.length;
    if (mod) {
      S.blank(); S.blank();
      hspan(S, h0, 0, h0 + 1, 0, 'S/N'); hspan(S, h0, 1, h0 + 1, 1, 'Candidate’s CDACC Registration Code'); hspan(S, h0, 2, h0 + 1, 2, 'Candidate’s Name');
      hspan(S, h0, base, h0, base + 1, 'Internal assessor’s marks (All Candidates)');
      hspan(S, h0, base + 2, h0, base + 3, 'External verifier’s marks (Sampled Candidates)');
      hspan(S, h0, base + 4, h0, base + 5, 'Moderated Marks');
      ['T (100%)', 'P (100%)', 'T (100%)', 'P (100%)', 'T (100%)', 'P (100%)'].forEach((v, k) => { S.grid[h0 + 1][base + k] = C(v, 'hdr'); });
      S.h(h0, 30);
    } else {
      S.blank();
      ['S/N', 'Candidate’s Registration Code', 'Candidate’s Name', 'Internal assessor’s marks (All Candidates) (100%)', 'External verifier’s (Sampled Candidates) (100%)', 'Moderated Marks (100%)']
        .forEach((v, k) => { S.grid[h0][k] = C(v, 'hdr'); });
      S.h(h0, 34);
    }
    cands.forEach((s, i) => {
      const r = S.cols.map(() => null);
      r[0] = C(i + 1, 'sn', true); r[1] = C(s.regNo, 'txt'); r[2] = C(s.name, 'txt');
      (mod ? [s.internalT, s.internal, s.externalT, s.external, s.moderatedT, s.moderated] : [s.internal, s.external, s.moderated]).forEach((v, k) => { r[base + k] = markCell(v ?? null); });
      S.grid.push(r);
    });
    S.blank();
    const mp = moderation(cands, sheetGet, 'p'), mt = mod ? moderation(cands, sheetGet, 't') : null;
    const mdLines = (m, tag) => { if (!m.n) return; const ext = m.pairs.reduce((t, p) => t + p[1], 0), int = m.pairs.reduce((t, p) => t + p[0], 0);
      flow(S, `${tag ? tag + ': ' : ''}Mean Deviation = (${ext}-${int})/${m.n}`, true, 14);
      flow(S, `${' '.repeat((tag ? tag.length + 2 : 0) + 17)}=${m.md.toFixed(2)}`, false, 14); };
    if (mod) { mdLines(mt, 'Theory (T)'); mdLines(mp, 'Practical (P)'); } else mdLines(mp, '');
    S.blank();
    const no = (k) => (mod ? '' : k + '. ');
    [`${no(1)}Name of Internal Assessor: ${u.assessorName || SIG}    Reg. Code/National ID. No.: ${u.assessorReg || SIG}`,
      `Signature: ${SIG}    Date: ${SIG}`,
      `${no(2)}Name of External Verifier: ${SIG}    Reg. Code/National ID. No.: ${SIG}`,
      `Signature: ${SIG}    Date: ${SIG}`,
      `${no(3)}Name of Assessment Center Manager${mod ? '' : '/Officer'}: ${u.managerName || SIG}`,
      `Signature: ${SIG}    Date: ${SIG}    Institutional stamp: ${SIG}`].forEach((l) => flow(S, l, false, 15));
    return S;
  }

  async function makeAll(kind, btn) {
    const g = btn.dataset.group || 'ord', mod = g === 'mod', pick = (u) => sp.sheetUnits?.has(u.code) && groupOf(u) === g;
    if (!(course()?.units.filter(pick) || []).length) { toast('Tick at least one unit', 'err'); return; }
    btn.disabled = true;
    try {
      const d = await sheetData(), units = d.units.filter(pick), c = d.course;
      if (!units.length) throw new Error('Those units are no longer on the course - refresh the page');
      const name = `CDACC moderated ${mod ? 'theory and practical (modular)' : 'practicals'} - all units - ${fileSafe(c.course + ' ' + shortLevel(c.level))}_${stamp()}`;
      if (kind === 'pdf') {
        toast('Making the PDF…', 'ok');
        download(name + '.pdf', await HtmlPdf.make(doc(allUnitsPages(d, units, mod)), { landscape: true }));
      } else {
        download(name + '.xlsx', await Xlsx.spWorkbook([allUnitsSheet(d, units, mod)], await crestBytes()));
      }
      toast('Sheet saved to this device', 'ok');
    } catch (e) { toast(e.message, 'err'); }
    btn.disabled = false;
  }
  async function makePerUnit(kind, btn, only) {
    btn.disabled = true;
    try {
      const d = await sheetData(), c = d.course, many = !only || only.startsWith('*');
      const units = !only ? d.units : many ? d.units.filter((u) => groupOf(u) === only.slice(1)) : d.units.filter((u) => u.code === only);
      if (!units.length) throw new Error('That unit is not on the course');
      const candsOf = (u) => d.marks.filter((m) => m.unit === u.code).sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true }));
      const what = !only ? 'every unit' : many ? `every ${GROUPS[only.slice(1)].name} unit` : fileSafe(units[0].name);
      const base = `CDACC moderated practicals - ${what} - ${fileSafe(c.course + ' ' + shortLevel(c.level))}_${stamp()}`;
      if (kind === 'pdf') {
        toast('Making the PDF…', 'ok');
        download(base + '.pdf', await HtmlPdf.make(doc(units.flatMap((u) => perUnitPages(c, u, candsOf(u)))), { landscape: true }));
      } else {
        download(base + '.xlsx', await Xlsx.spWorkbook(units.map((u) => perUnitSheet(c, u, candsOf(u))), await crestBytes()));
      }
      toast('Sheet saved to this device', 'ok');
    } catch (e) { toast(e.message, 'err'); }
    btn.disabled = false;
  }
  // The whole course in one zip: a per-unit-of-competency PDF for each ticked unit, plus the all-units marksheet,
  // split so no all-units document carries more than MAX_ALL units (the rest spill into further batches).
  const MAX_ALL = 10;
  async function makeZip(btn) {
    const chosen = (course()?.units || []).filter((u) => sp.sheetUnits?.has(u.code));
    if (!chosen.length) { toast('Tick at least one unit', 'err'); return; }
    if (!navigator.onLine) { toast('Marksheets come from the server - this needs internet', 'err'); return; }
    const out = $('#spZipOut');
    btn.disabled = true;
    try {
      const d = await sheetData(), c = d.course, picked = new Set(chosen.map((u) => u.code));
      const units = d.units.filter((u) => picked.has(u.code));
      if (!units.length) throw new Error('Those units are no longer on the course - refresh the page');
      const candsOf = (u) => d.marks.filter((m) => m.unit === u.code).sort((a, b) => a.regNo.localeCompare(b.regNo, undefined, { numeric: true }));
      const grouped = groupsOf(units);                                    // [[g, list], ...], a list per form family
      const total = units.length + grouped.reduce((t, [, l]) => t + Math.ceil(l.length / MAX_ALL), 0);
      if (total > 24 && !confirm(`This builds ${total} PDFs and may be slow on a phone. Continue?`)) { btn.disabled = false; if (out) out.innerHTML = ''; return; }
      const zip = new JSZip();
      let n = 0;
      const tick = (label) => { if (out) out.innerHTML = `<div class="bk-prog"><progress max="${total}" value="${n}"></progress><span>${Math.min(n + 1, total)} of ${total} - ${esc(label)}</span></div>`; };
      const safe = fileSafe(c.course + ' ' + shortLevel(c.level));
      // Per unit of competency: one PDF per ticked unit.
      for (const u of units) {
        tick(`Per unit: ${u.name}`); await new Promise((res) => setTimeout(res));
        zip.file(`Per unit of competency/${fileSafe(u.seq + ' ' + u.name)}.pdf`, await HtmlPdf.make(doc(perUnitPages(c, u, candsOf(u))), { landscape: true }));
        n++;
      }
      // All units of competency: per form family, at most MAX_ALL units a document.
      for (const [g, list] of grouped) {
        const mod = g === 'mod', count = Math.ceil(list.length / MAX_ALL), kind = mod ? 'theory and practical (modular)' : 'practicals';
        for (let i = 0, b = 1; i < list.length; i += MAX_ALL, b++) {
          tick(`All units${count > 1 ? ` (batch ${b} of ${count})` : ''}`); await new Promise((res) => setTimeout(res));
          const suffix = count > 1 ? ` - batch ${b} of ${count}` : '';
          zip.file(`All units of competency/CDACC moderated ${kind} - all units${suffix}.pdf`, await HtmlPdf.make(doc(allUnitsPages(d, list.slice(i, i + MAX_ALL), mod)), { landscape: true }));
          n++;
        }
      }
      if (out) out.innerHTML = '<p class="muted">Putting the zip together…</p>';
      download(`CDACC marksheets - ${safe}_${stamp()}.zip`, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
      if (out) out.innerHTML = `<p class="ok-text">${total} PDF${total === 1 ? '' : 's'} zipped — the file is downloading.</p>`;
      toast('Zip saved to this device', 'ok');
    } catch (e) { if (out) out.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; toast(e.message, 'err'); }
    btn.disabled = false;
  }

  /* ---------- events ---------- */
  function wire() {
    document.addEventListener('click', async (e) => {
      const root = box();
      if (!root || !(root.contains(e.target) || e.target.closest('#tWin[data-for=sumprac]'))) return;
      const v = e.target.closest('[data-spview]');
      if (v) {
        if (v.dataset.spview === sp.view || !(await leaveOk())) return;
        sp.view = v.dataset.spview; sp.open = ''; sp.edits.clear();
        const c = course();
        if (sp.view === 'marks' && !sp.unitCode && c?.units.length) sp.unitCode = c.units[0].code;
        draw();
        if (sp.view === 'marks' && sp.unitCode) { try { await loadMarks(); } catch (er) { toast(er.message, 'err'); } draw(); }
        return;
      }
      // Theory or practical on a modular unit: typed marks wait under their own column, so nothing needs saving first.
      const pt = e.target.closest('[data-sppart]');
      if (pt) { if (pt.dataset.sppart !== sp.part) { sp.part = pt.dataset.sppart; draw(); } return; }
      const co = e.target.closest('[data-spcourse]'); if (co) { sp.open = co.dataset.spcourse; draw(); return; }
      const b = e.target.closest('[data-sp]');
      if (!b || b.disabled) return;
      const act = b.dataset.sp;
      if (act === 'reload') return render();
      if (act === 'sign-open') return Tables.win('sumprac', 'Sign-off details', signHtml(sp.marks));
      if (act === 'course-back') { sp.open = ''; draw(); return; }
      if (act === 'course-head') return headWin(sp.data.courses.find((c) => c.id === sp.open));
      if (act === 'sign-save') return saveSign(b);
      if (act === 'unit-pdf' || act === 'unit-xlsx') { await flush(); return makePerUnit(act === 'unit-pdf' ? 'pdf' : 'xlsx', b, sp.unitCode); }
      if (act === 'roll-save') return rollSave(b);
      if (act === 'roll-cancel') { sp.roll = null; sp.pick.clear(); draw(); return; }
      if (act === 'course-save') return courseSave(b);
      if (act === 'course-delete') return courseDelete(b);
      if (act === 'zip-all') return makeZip(b);
      if (act === 'all-pdf') return makeAll('pdf', b);
      if (act === 'all-xlsx') return makeAll('xlsx', b);
      if (act === 'per-pdf') return makePerUnit('pdf', b, sheetPick(course()));
      if (act === 'per-xlsx') return makePerUnit('xlsx', b, sheetPick(course()));
    });
    document.addEventListener('change', async (e) => {
      const t = e.target, root = box();
      if (!root || !root.contains(t)) return;
      if (t.id === 'spCourse') {
        if (!(await leaveOk())) { t.value = sp.courseId; return; }
        sp.courseId = t.value; sp.unitCode = ''; sp.marks = null; sp.edits.clear(); sp.sheetUnits = null; sp.sheetUnit = '';
        const c = course();
        if (sp.view === 'marks' && c?.units.length) { sp.unitCode = c.units[0].code; draw(); try { await loadMarks(); } catch (er) { toast(er.message, 'err'); } }
        draw(); return;
      }
      if (t.id === 'spUnit') {
        if (!(await leaveOk())) { t.value = sp.unitCode; return; }
        sp.unitCode = t.value; sp.marks = null; sp.edits.clear(); draw();
        try { await loadMarks(); } catch (er) { toast(er.message, 'err'); }
        draw(); return;
      }
      if (t.id === 'spFile') return rollFile(t);
      if (t.dataset.pick !== undefined) { if (t.checked) sp.pick.add(t.dataset.pick); else sp.pick.delete(t.dataset.pick); draw(); return; }
      if (t.id === 'spPickAll') { for (const g of sp.roll.filter((x) => !sp.find || lc(`${x.course} ${x.level} ${x.series}`).includes(lc(sp.find)))) { if (t.checked) sp.pick.add(g.key); else sp.pick.delete(g.key); } draw(); return; }
      if (t.dataset.modular !== undefined) return setModular(t);
      if (t.dataset.su !== undefined) { if (t.checked) sp.sheetUnits.add(t.dataset.su); else sp.sheetUnits.delete(t.dataset.su); return; }
      if (t.id === 'spSheetUnit') { sp.sheetUnit = t.value; draw(); }
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'spFind' && box()?.contains(t)) {
        sp.find = t.value; const pos = t.selectionStart; draw();
        const f = $('#spFind'); if (f) { f.focus(); f.setSelectionRange(pos, pos); }
        return;
      }
      if (!t.matches || !t.matches('#sumprac input.spmk')) return;
      const k = t.dataset.kind + '|' + t.dataset.reg, c = candOf(t.dataset.reg);
      sp.edits.set(k, t.value.trim());
      const ok = markOk(t.value, t.dataset.kind);
      t.classList.toggle('bad', !ok);
      t.classList.toggle('changed', !!c && ok && markNum(t.value) !== (c[t.dataset.kind] ?? null));
      if (saveState === 'error') saveState = 'saved';
      refreshDev();
      scheduleSave();
    });
    // Enter goes down the column, as in a spreadsheet.
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      if (e.key !== 'Enter' || !t.matches || !t.matches('#sumprac input.spmk')) return;
      e.preventDefault();
      const col = $$(`#sumprac input.spmk[data-kind="${t.dataset.kind}"]`), i = col.indexOf(t);
      const next = col[i + (e.shiftKey ? -1 : 1)];
      if (next) { next.focus(); next.select(); }
    });
    // Leaving a mark box saves at once; a connection coming back sends what is waiting; closing the page warns if anything is.
    document.addEventListener('focusout', (e) => { if (e.target.matches?.('#sumprac input.spmk')) flush(); });
    window.addEventListener('online', () => { if (sp.marks && changes().n) flush(); });
    window.addEventListener('beforeunload', (e) => { if (sp.marks && (changes().n || saving)) { e.preventDefault(); e.returnValue = ''; } });
  }
  wire();
  return { render, allowed };
})();
window.SummativePracticals = SummativePracticals;
