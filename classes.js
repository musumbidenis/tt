/* Manage, Classes (HOD and MIS Officer): a new class on one page with its units, trainers and students; adding units and students to a
 * class; who teaches a unit; and what an uploaded loading file would change.
 *
 *   - every save carries a number of its own (op), so sending it again after a lost answer never does it twice;
 *   - a class unit has a version (v): when somebody else saved it first, both choices are shown and nothing is overwritten;
 *   - a new class that is not finished stays on this device.
 *
 * admin.js makes one Desk with what it shares (A): its windows, lists, pages and change(). Uses app.js, tables.js and imports.js. */
'use strict';

const ClassDesk = (A) => {
  const { win, closeDialog, table, line, put, icon, svg, words, dash, uniq, recs, rec, change, cache, load, open, stale } = A;
  const MOST = 24;   // the usual most lessons a week: more is allowed, after a warning
  const KIND = { TP: 'Theory and practical', PO: 'Practical and oral', T: 'Theory only' };
  const X = svg('M6 6l12 12M18 6L6 18', 'ic'), op = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
  const key = (...x) => x.map(lower).join('|');
  const data = () => cache.classdata || { staff: [], units: [] };
  const course = (code) => String(code || '').toUpperCase().split(/[,/]/).map((x) => x.trim().replace(/^[A-Z]{2,5}\s+/, '').replace(/-\d{2}.*$/, '')).filter((x) => /[A-Z]{2}/.test(x));
  const staffName = (code) => data().staff.find((s) => lower(s.code) === lower(code))?.name || state.units.find((u) => lower(u.trainerCode) === lower(code))?.trainerName || code;
  const loaded = () => (state.units.some((u) => u.trainerCode) ? state.units : state.units.filter((u) => u.v));
  const find = (cls, unit) => state.units.find((u) => u.classCode === cls && u.code === unit);
  const said = (n) => plural(n, 'lesson');
  const onPage = () => { const r = rec(); return r ? `${r.k}:${r.id}` : 'm-classes'; };
  const panel = (rows, none) => (rows.length ? `<ul class="mlist m-panel">${rows.join('')}</ul>` : `<div class="m-panel cl-none">${none}</div>`);
  const x = (attr, what) => `<button type="button" class="cl-x" ${attr} aria-label="Remove ${esc(what)}">${X}</button>`;

  /* ---------- how many lessons a week each trainer has: classes taught together count once ---------- */
  function lessonsOf(skip = null, draft = true) {
    const n = new Map(), seen = new Set(), add = (t, l) => n.set(lower(t), (n.get(lower(t)) || 0) + l);
    for (const u of state.units) {
      if (!u.trainerCode || (skip && u.code === skip.code && (u.classCode === skip.classCode || (skip.joint || []).includes(u.classCode)))) continue;
      const k = u.joint ? key(u.code, u.trainerCode, [...u.joint].sort().join()) : key(u.code, u.classCode);
      if (!seen.has(k)) { seen.add(k); add(u.trainerCode, u.lessonsPerWeek || 2); }
    }
    if (draft && rec()?.k === 'new') for (const u of D.units) if (u.t) add(u.t, u.l);
    return (code) => Math.round((n.get(lower(code)) || 0) * 10) / 10;
  }

  /* ---------- the list of classes ---------- */
  const ls = { q: '', show: '' };
  /** One row for each class; its streams are together. */
  function groups() {
    const n = new Map(), us = new Map(), out = new Map();
    for (const t of state.trainees) if (t.active !== false) n.set(t.classCode, (n.get(t.classCode) || 0) + 1);
    for (const u of loaded()) { if (!us.has(u.classCode)) us.set(u.classCode, []); us.get(u.classCode).push(u); }
    for (const c of state.classes) {
      if (c.code.includes(',')) continue;
      const g = c.misClass || c.code; if (!out.has(g)) out.set(g, { g, codes: [], n: 0, u: 0, x: 0 });
      const r = out.get(g), mine = us.get(c.code) || []; r.codes.push(c.code); r.n += n.get(c.code) || 0; r.u += mine.length; r.x += mine.filter((u) => !u.trainerCode).length;
    }
    return [...out.values()].map((r) => ({ ...r, need: r.x > 0 || !r.u })).sort((a, b) => a.g.localeCompare(b.g, undefined, { numeric: true }));
  }
  const stateOf = (r) => (!r.u ? '<span class="warn-text">No units</span>' : r.x ? `<span class="warn-text">${r.x} without a trainer</span>` : '');
  function drawList() {
    const el = $('#clsList'); if (!el) return;
    const hit = words(ls.q), any = groups().filter((r) => hit(r.g, ...r.codes)), need = any.filter((r) => r.need).length;
    A.status('clsStatus', [['need', 'Needs a trainer', 'a', need], ['ok', 'All allocated', 'g', any.length - need]], ls.show);
    const list = Tables.sort('classes', any.filter((r) => !ls.show || (ls.show === 'need') === r.need), { need: (r) => (r.need ? r.x || 99 : 0), g: (r) => r.g, n: (r) => r.n, u: (r) => r.u }, '-need');
    const also = (r) => (r.codes.length > 1 ? r.codes.map((c) => c.split(' ').pop()).join(', ') : r.codes[0] === r.g ? '' : r.codes[0]);
    put($('#clsDraft'), begun() ? `<div class="cl-note"><span>${esc(D.code || 'A new class')} is not finished</span><button type="button" class="m-more" data-cl="new">Carry on</button></div>` : '');
    put($('#clsAlso'), A.also(ls.q, 'cls'));
    put(el, list.length ? table('classes', Tables.slice('classes', list), [{ k: 'g', h: 'Class', t: (r) => r.g }, { h: 'Streams', v: (r) => esc(also(r)) }, { k: 'u', h: 'Units', n: 1, v: (r) => r.u }, { k: 'n', h: 'Students', n: 1, v: (r) => r.n }, { k: 'need', h: 'Trainers', v: (r) => stateOf(r) || '<span class="muted">All allocated</span>' }],
      { open: (r) => A.go('cls', r.g), sub: (r) => dash(r.u && plural(r.u, 'unit'), plural(r.n, 'student')), right: stateOf }) + Tables.bar('classes', list)
      : state.classes.length ? '<p class="muted">No class matches.</p>' : '<div class="m-none"><p class="muted">No classes yet.</p><button type="button" class="btn" data-act="addClass">Add</button></div>');
  }
  Tables.on('classes', drawList);

  /* ---------- a new class: kept on this device until it is saved ---------- */
  const blank = () => ({ code: '', units: [], newUnits: [], ...people() }), people = () => ({ st: [], way: 'one', err: '', info: '', all: false });
  const store = () => `classDraft:${lower(me()?.code)}`;
  let D = blank(), whose = '', touched = false;
  function draft() {
    if (whose === store()) return D;
    whose = store(); touched = false;
    try { D = { ...blank(), ...JSON.parse(localStorage.getItem(whose) || '{}'), err: '', info: '' }; } catch { D = blank(); }
    return D;
  }
  const begun = () => { draft(); return !!(D.code || D.units.length || D.st.length); };
  function keepDraft() { try { if (begun()) localStorage.setItem(store(), JSON.stringify(D)); else localStorage.removeItem(store()); } catch { /* private mode: it lasts while the app is open */ } }
  const dropDraft = () => { D = blank(); touched = false; try { localStorage.removeItem(store()); } catch { /* private mode */ } };
  const goodCode = (c) => /^[A-Z]{2,5} [A-Z0-9][A-Z0-9/-]{2,40}$/.test(c), taken = (c) => state.classes.find((k) => lower(k.code) === lower(c)), off = (c) => (state.meta.archived || []).find((k) => lower(k.code) === lower(c));
  function codeSaid() {
    const c = D.code, t = c && taken(c);
    if (t) return `<span class="err-text">${esc(t.code)} is already there.</span> <button type="button" class="m-more" data-go="cls" data-id="${esc(t.misClass || t.code)}">Open it</button>`;
    if (c && off(c)) return `<span class="err-text">${esc(c)} is archived. ${hasRole('MIS') ? 'Bring it back from the end of the Classes list.' : 'The MIS Officer can bring it back.'}</span>`;
    if (!c) return touched ? '<span class="err-text">Type the class code</span>' : 'For example ICT L6CS-27J';
    if (!goodCode(c)) return touched ? '<span class="err-text">Write it like ICT L6CS-27J</span>' : 'For example ICT L6CS-27J';
    return state.classes.some((k) => course(k.code)[0] === course(c)[0]) ? '' : 'The first class of this course';
  }
  /** The newest class of the same course that has units: "27J" comes after "26S", which comes after "26J". */
  function like() {
    const c = course(D.code)[0]; if (!c || taken(D.code) || D.units.length) return null;
    const when = (code) => { const m = /-(\d\d)-?([JMS])/i.exec(code); return m ? Number(m[1]) * 10 + 'JMS'.indexOf(m[2].toUpperCase()) : 0; };
    return state.classes.filter((k) => !k.code.includes(',') && course(k.code)[0] === c && state.units.some((u) => u.classCode === k.code)).sort((a, b) => when(b.code) - when(a.code) || a.code.localeCompare(b.code))[0] || null;
  }
  const copyHtml = () => { const l = like(); return l ? `<div class="m-panel cl-copy"><b>Same units as ${esc(l.code)}?</b><label class="check"><input type="checkbox" id="ncWith">Copy the trainers too</label><button type="button" class="btn small" data-cl="copy">Copy ${plural(state.units.filter((u) => u.classCode === l.code).length, 'unit')}</button></div>` : ''; };
  const lessonOpts = (now) => [...new Set([1, 2, 3, 4, 5, 6, 7, 8, now])].sort((a, b) => a - b).map((n) => `<option${n === now ? ' selected' : ''}>${n}</option>`).join('');
  const kindOf = (code, u = data().units.find((k) => lower(k.code) === lower(code))) => u?.type || D.newUnits.find((k) => lower(k.code) === lower(code))?.type || '';
  function draftUnits() {
    const n = lessonsOf(), over = [...new Set(D.units.map((u) => u.t).filter(Boolean))].filter((t) => n(t) > MOST);
    const who = (u, i) => `<button type="button" class="btn small cl-who${u.t ? '' : ' warn-text'}" data-cl="who" data-i="${i}" aria-label="Trainer for ${esc(u.n)}: ${u.t ? esc(staffName(u.t)) : 'none'}">${u.t ? esc(staffName(u.t)) : 'Choose a trainer'}</button>`;
    const les = (u, i) => `<select class="cl-les" data-les="${i}" aria-label="Lessons a week, ${esc(u.n)}">${lessonOpts(u.l)}</select>`;
    const list = !D.units.length ? '' : A.wide.matches ? `<div class="m-panel"><table class="mt cl-units"><thead><tr><th>Unit</th><th>Assessed by</th><th>Trainer</th><th>Lessons a week</th><td></td></tr></thead><tbody>${D.units.map((u, i) => `<tr><td><b>${esc(u.n)}</b></td><td class="muted">${KIND[kindOf(u.c)] || ''}</td><td>${who(u, i)}</td><td>${les(u, i)}</td><td class="mt-k">${x(`data-cl="drop" data-i="${i}"`, u.n)}</td></tr>`).join('')}</tbody></table></div>`
      : `<ul class="mlist m-panel">${D.units.map((u, i) => `<li class="cl-unit"><b>${esc(u.n)}</b>${x(`data-cl="drop" data-i="${i}"`, u.n)}<div>${who(u, i)}${les(u, i)}<span class="muted small">a week</span></div></li>`).join('')}</ul>`;
    return `${over.map((t) => `<p class="cl-note">${esc(staffName(t))} would have ${n(t)} lessons a week. The usual most is ${MOST}.</p>`).join('')}${list}<button type="button" class="btn" data-cl="pickUnits">${icon('plus')}${D.units.length || !like() ? 'Add units' : 'Choose the units myself'}</button>`;
  }
  const coming = (d) => d.st.filter((s) => !s.from || s.mv);
  function sum() {
    const no = D.units.filter((u) => !u.t).length;
    return [plural(D.units.length, 'unit'), no ? `<span class="warn-text">${no} without a trainer</span>` : '', plural(coming(D).length, 'student')].filter(Boolean).join(', ');
  }
  const DRAWN = { ncMsg: () => codeSaid(), ncCopy: copyHtml, ncUnits: draftUnits, ncStu: () => stuBox(D), ncSum: sum };
  /** The parts of the page are drawn on their own, so the box being typed in is never written over. */
  function drawNew(parts = Object.keys(DRAWN)) {
    if (!$('#ncCode')) return;
    if ($('#ncCode').value.toUpperCase() !== D.code) $('#ncCode').value = D.code;
    for (const id of parts) put($('#' + id), DRAWN[id]());
    $('#ncCode').toggleAttribute('aria-invalid', touched && (!goodCode(D.code) || !!taken(D.code)));
    const h = $('#m-rec .m-name'); if (h) h.textContent = goodCode(D.code) ? D.code : 'New class';
    keepDraft();
  }
  A.REC.new = { keys: ['classdata'], draw() {
    draft();
    return { title: 'New class', body: `<div class="cl-code"><label>Class code<input id="ncCode" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-describedby="ncMsg"></label><p id="ncMsg" class="muted small"></p><div id="ncCopy"></div></div>
      <h3 class="h-sub">Units and trainers</h3><div id="ncUnits"></div><h3 class="h-sub">Students</h3><div class="cl-st" id="ncStu"></div>
      <div class="cl-foot"><span id="ncSum"></span><button type="button" class="btn primary" data-cl="saveNew">Save class</button></div>`, drawn: () => drawNew(), same: () => drawNew() };
  } };
  async function saveNew(btn) {
    touched = true;
    if (!goodCode(D.code) || taken(D.code) || off(D.code)) { drawNew(); $('#ncCode').scrollIntoView({ block: 'center' }); $('#ncCode').focus({ preventScroll: true }); return; }
    const wait = D.st.filter((s) => s.from && !s.mv);
    if (wait.length && !confirm(`${plural(wait.length, 'student')} will stay in ${wait.length === 1 ? 'their class' : 'their own classes'}. Save ${D.code} without them?`)) return;
    if (!navigator.onLine) { toast('No internet. The class is kept on this device: save it when you are online.', 'err'); return; }
    const c = D.code, body = { isNew: true, classCodes: [c], ...pack(D) };
    // The same number is used again while nothing in the class changed, so trying twice makes one class.
    const was = JSON.stringify(body); if (D.sent !== was) { D.sent = was; D.op = op(); keepDraft(); }
    A.busy(btn, true, 'Saving…');
    const ok = await change({ on: onPage(), action: 'classSave', body: { op: D.op, ...body }, said: `${c} saved`, refused: (e) => elsewhere(D, e), after: async () => { dropDraft(); await pullRoster({ silent: true }); after(); } });
    A.busy(btn, false);
    if (!ok) { drawNew(); $('#recSave')?.scrollIntoView({ block: 'center' }); } else if (rec()?.k === 'new') { recs.pop(); A.replace('cls', c); }
  }
  const pack = (d) => ({ units: (d.units || []).map((u) => ({ code: u.c, trainerCode: u.t, lessons: u.l })), newUnits: d.newUnits || [], students: coming(d).map((s) => ({ admNo: s.a, name: s.n, from: s.from || '' })) });
  /** The server knows a student in another class whom this device did not: they are marked, to be moved or left. */
  function elsewhere(d, e) {
    for (const s of e.res?.elsewhere || []) { const k = d.st.find((z) => lower(z.a) === lower(s.admNo)); if (k) Object.assign(k, { from: s.from, n: s.name, mv: false }); }
    return false;
  }
  const after = () => { stale('grp'); for (const r of recs) delete r.hist; load('recent', true); load('classdata', true); if (cache.overview) load('overview', true); };

  /* ---------- students: one at a time, pasted, or from a file ---------- */
  function addOne(d, cls, adm, name) {
    adm = String(adm || '').trim().toUpperCase(); name = String(name || '').trim().replace(/\s+/g, ' ');
    if (!adm || !name) return 'Type both the admission number and the name';
    if (d.st.some((s) => lower(s.a) === lower(adm))) return `${adm} is already in this list`;
    const had = state.trainees.find((t) => lower(t.admNo) === lower(adm));
    if (had && had.classCode === cls && had.active !== false) return `${had.name} is already in this class`;
    d.st.push({ a: had ? had.admNo : adm, n: had ? had.name : name, from: had && had.classCode !== cls ? had.classCode : '', mv: false });
    return '';
  }
  function addMany(d, cls, list) {
    let n = 0, no = 0; d.err = '';
    for (const [a, b] of list) if (addOne(d, cls, a, b)) no++; else n++;
    d.info = n || no ? `${plural(n, 'student')} read${no ? `, ${no} left out: repeated, not complete or already in the class` : ''}` : '';
    if (!n && !no) d.err = 'No students were found there';
  }
  /** "L6CS/27J/2001, Amani Kerubo" in either order, with commas, tabs or wide spaces between. */
  const lines = (text) => text.split(/\n/).filter((l) => l.trim()).map((l) => { const p = l.split(/\t|,|;|\s{2,}/).map((s) => s.trim()).filter(Boolean); return /\d/.test(p[0] || '') ? [p[0], p.slice(1).join(' ')] : [p.find((s) => /\d/.test(s)) || '', p.filter((s) => !/\d/.test(s)).join(' ')]; });
  const WAYS = [['one', 'One'], ['paste', 'Paste'], ['file', 'File']];
  function stuBox(d) {
    const list = [...d.st].sort((a, b) => !!b.from - !!a.from), few = d.all ? list : list.slice(0, 20);
    return `<div class="m-subs" role="group" aria-label="How to add">${WAYS.map(([k, l]) => `<button type="button" data-cl="way" data-i="${k}" aria-pressed="${d.way === k}">${l}</button>`).join('')}</div>
      ${d.way === 'one' ? '<div class="cl-one"><label>Admission number<input id="stAdm" autocomplete="off" autocapitalize="characters"></label><label>Name<input id="stName" autocomplete="off"></label><button type="button" class="btn" data-cl="stOne">Add</button></div>'
        : d.way === 'paste' ? '<label>One student on each line<textarea id="stText" rows="5" placeholder="Admission number, name"></textarea></label><button type="button" class="btn" data-cl="stPaste">Read the list</button>'
          : '<label>The class list from the MIS<input type="file" id="stFile" accept=".pdf,.xlsx,.xlsm,.csv"></label><p class="muted small">PDF, Excel or CSV with admission numbers and names.</p>'}
      <p class="err-text small" role="alert">${esc(d.err)}</p>${d.info ? `<p class="muted small" role="status">${esc(d.info)}</p>` : ''}
      ${list.length ? `<ul class="mlist m-panel">${few.map((s) => `<li class="ml-row cl-s"><span class="ml-t"><b>${esc(s.n)}</b><small>${esc(s.a)}</small>${s.from ? `<small class="warn-text">${s.mv ? 'Moves from' : 'Already in'} ${esc(s.from)}</small>` : ''}</span>${s.from ? `<button type="button" class="btn small" data-cl="stMove" data-i="${esc(s.a)}">${s.mv ? 'Leave there' : 'Move here'}</button>` : ''}${x(`data-cl="stDrop" data-i="${esc(s.a)}"`, s.n)}</li>`).join('')}</ul>${list.length > few.length ? `<button type="button" class="m-more" data-cl="stAll">Show all ${list.length}</button>` : ''}` : ''}`;
  }

  /* ---------- the windows ---------- */
  let P = null;   // what the open window is about
  const panelWin = (title, sub, body) => { win(title, sub, body); if (P) P.up = true; };
  const nowStu = () => (P?.k === 'stud' ? P.d : D), clsStu = () => (P?.k === 'stud' ? P.cls : D.code);
  const drawStu = () => { if (P?.k === 'stud') { put($('#stBox'), stuBox(P.d)); drawOk(); } else drawNew(['ncStu', 'ncSum']); };
  const drawOk = () => { const n = coming(P.d).length, b = $('#stOk'); if (b) { b.disabled = !n; b.textContent = n ? `Add ${plural(n, 'student')}` : 'Add students'; } };
  const find_ = (ph, id = 'clFind') => `<input type="search" id="${id}" placeholder="${ph}" aria-label="${ph}">`;
  const codesOf = (g) => groups().find((r) => r.g === g)?.codes || [];

  function addMenu() {
    const item = (attr, i, title, small = '') => `<li class="ml-row"><button type="button" ${attr}>${icon(i)}<span class="ml-t"><b>${title}</b>${small ? `<small>${small}</small>` : ''}</span></button></li>`;
    const file = (id, accept, title, small) => `<li class="ml-row"><label>${icon('upload')}<span class="ml-t"><b>${title}</b><small>${small}</small></span><input type="file" id="${id}" accept="${accept}" multiple></label></li>`;
    P = null;
    win('Add', '', `<ul class="mlist m-menu">${item('data-cl="new"', 'plus', 'Class', begun() ? `${esc(D.code || 'A new class')} is not finished` : 'With its units, trainers and students')}${item('data-cl="which" data-i="units"', 'plus', 'Units to a class')}${item('data-cl="which" data-i="stud"', 'add', 'Students to a class')}${item('data-cl="newTrainer"', 'me', 'Trainer')}
      ${hasRole('MIS') ? `${file('classFiles', '.pdf,.xlsx,.xlsm,.csv', 'Class lists', 'From the MIS system: PDF, Excel or CSV')}${file('regFiles', '.xlsx,.xlsm,.csv', 'Registration codes', 'Excel or CSV')}${item('data-set="m-loading"', 'upload', 'Trainer loading', 'The department workbook')}` : ''}</ul>`);
  }
  const whichList = () => { const hit = words(P.q), l = groups().filter((r) => hit(r.g, ...r.codes)); return panel(l.slice(0, 40).map((r) => line(`data-cl="whichGo" data-i="${esc(r.g)}"`, r.g, dash(plural(r.u, 'unit'), plural(r.n, 'student')))), 'No class matches.'); };
  function which(next) { P = { k: 'which', next, q: '' }; panelWin('Which class?', '', `${find_('Find a class')}<div id="clPick">${whichList()}</div>`); }

  /* units to add: the ones this course takes come first */
  function unitChoices() {
    const own = new Set(course(P.g ? P.cls : D.code)), has = new Set(P.g ? codesOf(P.g).filter((c, i, l) => P.cls === '*' || c === P.cls).map((c) => new Set(state.units.filter((u) => u.classCode === c).map((u) => lower(u.code)))).reduce((a, b) => new Set([...a].filter((k) => b.has(k)))) : D.units.map((u) => lower(u.c)));
    const hit = words(P.q), mine = (u) => u.courses.some((c) => own.has(c));
    const l = [...P.made, ...data().units.filter((u) => !P.made.some((m) => lower(m.code) === lower(u.code)))].filter((u) => !has.has(lower(u.code)) && hit(u.name, u.code)).sort((a, b) => P.made.includes(b) - P.made.includes(a) || mine(b) - mine(a) || a.name.localeCompare(b.name));
    if (!l.length) return `<div class="m-panel cl-none">${data().units.length ? (P.q ? 'Not in the list. Add it as a new unit.' : 'Every unit in the list is there already.') : navigator.onLine ? 'Reading the unit list…' : 'The unit list needs internet.'}</div>`;
    return `<ul class="mlist m-panel">${l.slice(0, 60).map((u) => `<li><label class="cl-tick"><input type="checkbox" data-pu="${esc(u.code)}"${P.s.has(u.code) ? ' checked' : ''}><span class="ml-t"><b>${esc(u.name)}</b><small>${esc(dash(u.code, KIND[u.type]))}</small></span>${mine(u) ? `<span class="muted small">${esc(u.courses.find((c) => own.has(c)))}</span>` : ''}</label></li>`).join('')}</ul>${l.length > 60 ? '<p class="muted small">Type to find the others.</p>' : ''}`;
  }
  const usual = (code) => { const l = state.units.filter((u) => lower(u.code) === lower(code)).map((u) => u.lessonsPerWeek || 2); return l.sort((a, b) => l.filter((n) => n === b).length - l.filter((n) => n === a).length)[0] || 2; };
  function unitsWin(g = '', p = null) {
    const codes = g ? codesOf(g) : [];
    P = p || { k: 'units', g, cls: codes.length > 1 ? '*' : codes[0], q: '', s: new Set(), made: g ? [] : [...D.newUnits] };
    panelWin('Add units', g ? esc(g) : '', `${codes.length > 1 ? `<label>For<select id="clFor"><option value="*">All ${codes.length} streams</option>${codes.map((c) => `<option${c === P.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}${find_('Find a unit')}<div id="clPick">${unitChoices()}</div>
      <div class="win-acts cl-acts"><button type="button" class="btn" data-cl="newUnit">${icon('plus')}New unit</button><button type="button" class="btn primary" id="unOk" data-cl="unitsOk"></button></div>`);
    if ($('#clFind')) $('#clFind').value = P.q; unOk();
  }
  const unOk = () => { const b = $('#unOk'), n = P.s.size; if (b) { b.disabled = !n; b.textContent = n ? `Add ${plural(n, 'unit')}` : 'Add units'; } };
  async function unitsOk() {
    const p = P, codes = [...p.s], of = (c) => p.made.find((u) => u.code === c) || data().units.find((u) => u.code === c);
    if (!p.g) { for (const c of codes) { const u = of(c); D.units.push({ c: u.code, n: u.name, t: '', l: usual(c) }); if (p.made.includes(u) && !D.newUnits.includes(u)) D.newUnits.push(u); } closeDialog(); P = null; drawNew(); return; }
    closeDialog(); P = null;
    const to = p.cls === '*' ? codesOf(p.g) : [p.cls];
    change({ on: onPage(), action: 'classSave', key: op(), name: p.g, can: true, body: { op: op(), classCodes: to, units: codes.map((c) => ({ code: c, lessons: usual(c) })), newUnits: p.made.filter((u) => p.s.has(u.code)) }, said: `${plural(codes.length, 'unit')} added`,
      after: async () => { await pullRoster({ silent: true }); after(); A.redraw(); } });
  }
  const nearTo = (name) => { const w = name.trim().toLowerCase(); if (w.length < 3) return ''; const u = data().units.find((k) => { const a = k.name.toLowerCase(); return a === w || a.startsWith(w) || w.startsWith(a); }); return u ? `${u.name} (${u.code}) is already in the list.` : ''; };
  function newUnit() {
    const b = P; P = { k: 'newUnit', back: b };
    panelWin('New unit', '', `<form id="clNewUnit"><label>Name<input id="nuName" required autocomplete="off" value="${esc(b.q)}"></label><p id="nuNear" class="warn-text small">${esc(nearTo(b.q))}</p><label>Code<input id="nuCode" required autocomplete="off" autocapitalize="characters"></label>
      <label>Assessed by<select id="nuType"><option value="">Choose later</option>${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><p class="err-text small" role="alert" id="clErr"></p>
      <div class="win-acts"><button class="btn primary">Add unit</button><button type="button" class="btn" data-cl="goBack">Back</button></div></form>`);
  }
  function saveUnit() {
    const b = P.back, name = $('#nuName').value.trim().replace(/\s+/g, ' '), code = $('#nuCode').value.trim().toUpperCase().replace(/\s+/g, ''), had = [...data().units, ...b.made].find((u) => lower(u.code) === lower(code));
    if (had) { $('#clErr').textContent = `${code} is already ${had.name}`; return; }
    if (!/^[A-Z0-9/().&-]{2,40}$/.test(code)) { $('#clErr').textContent = 'Use letters and numbers for the code'; return; }
    b.made.push({ code, name, type: $('#nuType').value, courses: [] }); b.s.add(code); b.q = ''; unitsWin(b.g, b);
  }

  /* the trainer of a unit: those who teach it first, then whoever has the fewest lessons */
  function trainerChoices() {
    const code = P.unit.code, was = new Set(state.units.filter((u) => lower(u.code) === lower(code) && u.trainerCode).map((u) => lower(u.trainerCode))), n = lessonsOf(P.row), hit = words(P.q);
    const l = data().staff.filter((s) => lower(s.code) !== lower(P.now) && hit(s.name, s.code)).map((s) => ({ ...s, w: was.has(lower(s.code)), n: n(s.code) })).sort((a, b) => b.w - a.w || a.n - b.n || a.name.localeCompare(b.name));
    if (!l.length) return `<div class="m-panel cl-none">${data().staff.length ? 'No one by that name.' : navigator.onLine ? 'Reading the staff list…' : 'The staff list needs internet.'}</div>`;
    return `<ul class="mlist m-panel">${l.slice(0, 40).map((s) => `<li class="ml-row"><button type="button" data-cl="pickTr" data-i="${esc(s.code)}"><span class="ml-t"><b>${esc(s.name)}</b><small>${s.w ? 'Teaches this unit' : esc(s.code)}</small></span><span class="cl-load${s.n > MOST ? ' warn-text' : ''}">${s.n} of ${MOST}<i style="--p-w:${Math.min(100, (s.n / MOST) * 100)}%"></i></span></button></li>`).join('')}</ul>${l.length > 40 ? '<p class="muted small">Type to find the others.</p>' : ''}`;
  }
  /** p: { unit: { code, name }, now, row (a class unit that exists) or i (its place in the new class), set (what else was changed in its window) } */
  function trainerWin(p) {
    P = { q: '', ...p, k: 'trainer' };
    panelWin(P.now ? 'Change the trainer' : 'Choose a trainer', esc(dash(P.unit.name, P.row?.classCode)), `${find_('Find a trainer')}<p class="muted small cl-hint">Lessons a week, of the usual most</p><div id="clPick">${trainerChoices()}</div>
      <div class="win-acts cl-acts"><button type="button" class="btn" data-cl="newTrainer">${icon('plus')}Someone not listed</button>${P.now ? '<button type="button" class="btn" data-cl="pickTr" data-i="">Leave without a trainer</button>' : ''}</div>`);
    $('#clFind').value = P.q;
  }
  function pickTrainer(code) {
    const p = P;
    if (p.i !== undefined) { D.units[p.i].t = code; closeDialog(); P = null; drawNew(['ncUnits', 'ncSum']); return; }
    const l = p.set?.lessons || p.row.lessonsPerWeek || 2, n = code ? lessonsOf(p.row)(code) + l : 0;
    if (p.now || n > MOST) return sureWin({ ...p, to: code, total: n });
    closeDialog(); P = null; save(p.row, { ...p.set, trainerCode: code });
  }
  function sureWin(p) {
    P = { ...p, k: 'sure' };
    const regs = (p.regs || []).reduce((a, r) => a + r.n, 0), old = p.now ? staffName(p.now) : '', to = p.to ? staffName(p.to) : '', many = p.total > MOST, mates = (p.row.joint || []).filter((c) => c !== p.row.classCode);
    panelWin(p.to ? (old ? 'Change the trainer' : 'Allocate') : 'Take the trainer off', esc(dash(p.unit.name, p.row.classCode)), `<p>${old ? `${esc(old)} to ` : ''}<b>${esc(to || 'no trainer')}</b></p>
      ${many ? `<p class="cl-note">${esc(to)} would have ${p.total} lessons a week. The usual most is ${MOST}.</p>` : ''}${mates.length ? `<p>Also for ${esc(mates.join(', '))}, taught together.</p>` : ''}
      ${old && p.to ? `<label class="cl-from">From<input type="date" id="clFrom" value="${todayISO()}" max="${todayISO()}"></label>` : ''}
      ${old ? `<p class="muted">${regs ? `The ${plural(regs, 'saved register')} and the marks stay as they are.` : 'What is already recorded stays as it is.'} ${esc(old)} can still open them.</p>` : ''}
      <div class="win-acts"><button type="button" class="btn primary" data-cl="sureOk">${p.to ? (many ? 'Allocate anyway' : old ? 'Change the trainer' : 'Allocate') : 'Take off'}</button><button type="button" class="btn" data-cl="goTrainer">Back</button></div>`);
  }
  function newTrainer() {
    P = { k: 'newTrainer', back: P?.k === 'trainer' ? P : null, op: op() };
    panelWin('New trainer', '', `<form id="clNewTrainer"><label>Name<input id="ntName" required autocomplete="off"></label><label>Staff code<input id="ntCode" required autocomplete="off" autocapitalize="characters" placeholder="ICT070"></label>
      <p class="err-text small" role="alert" id="clErr"></p><p class="muted small">They sign in with the first-time PIN and then choose their own.</p><div class="win-acts"><button class="btn primary">Add trainer</button>${P.back ? '<button type="button" class="btn" data-cl="goTrainer">Back</button>' : ''}</div></form>`);
  }
  async function saveTrainer(btn) {
    const b = P.back, name = $('#ntName').value.trim(), code = $('#ntCode').value.trim().toUpperCase();
    A.busy(btn, true, 'Adding…');
    try {
      const r = A.need(await api('trainerAdd', { op: P.op, code, name })).trainer;
      if (cache.classdata && !cache.classdata.staff.some((s) => s.code === r.code)) { cache.classdata.staff.push(r); A.keep(); }
      load('staff', true); load('recent', true);
      if (b) { P = b; pickTrainer(r.code); } else { closeDialog(); toast(`${r.name} added`, 'ok'); }
    } catch (e) { if ($('#clErr')) $('#clErr').textContent = e.message; A.busy(btn, false); }
  }

  /* one unit of a class */
  const names = (u) => (u.joint || []).filter((c) => c !== u.classCode);
  function unitWin(u, set = {}) {
    if (!u) return;
    P = { k: 'unit', row: u, unit: { code: u.code, name: u.name }, now: u.trainerCode, set, who: P?.k === 'unit' && P.row.classCode === u.classCode && P.row.code === u.code ? P.who : null };
    const mates = names(u), others = uniq(state.units.filter((k) => k.code === u.code && k.classCode !== u.classCode && !mates.includes(k.classCode)).map((k) => k.classCode)), l = set.lessons || u.lessonsPerWeek || 2, w = set.together ?? mates.join(', ');
    panelWin(u.name, esc(dash(u.classCode, KIND[kindOf(u.code)])), `<div class="m-panel"><div class="ml-row"><button type="button" data-cl="unitTr"><span class="ml-t"><small>Trainer</small><b${u.trainerCode ? '' : ' class="warn-text"'}>${esc(u.trainerName || 'No trainer')}</b></span><span class="cl-link">${u.trainerCode ? 'Change' : 'Choose'}</span></button></div></div>
      <div class="grid2"><label>Lessons a week<select id="unLes">${lessonOpts(l)}</select></label>
      ${others.length || mates.length ? `<label>Taught together with<select id="unWith"><option value="">No other class</option>${mates.length ? `<option${w === mates.join(', ') ? ' selected' : ''}>${esc(mates.join(', '))}</option>` : ''}${others.map((c) => `<option${w === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}</div><p id="unNote" class="warn-text small"></p>
      <button type="button" class="btn primary" data-cl="unitSave" id="unSave" disabled>Save</button>
      <h3 class="h-sub">Who has taught it</h3><div id="unWho">${whoHtml()}</div>
      <div class="win-acts cl-acts"><button type="button" class="btn" ${A.go('unit', `${u.classCode}|${u.code}`)}>Attendance</button><button type="button" class="btn danger-text" data-cl="unitDrop">Remove from the class</button></div>`);
    unitEdited();
    if (!P.who && navigator.onLine) { const p = P; api('unitPeople', { classCode: u.classCode, unitCode: u.code }).then(A.need).then((r) => { p.who = r; p.regs = r.registers; }, (e) => { p.who = { err: e.message }; }).finally(() => put($('#unWho'), P === p ? whoHtml() : $('#unWho')?._html)); }
  }
  function whoHtml() {
    const r = P.who; if (!r) return navigator.onLine ? '<p class="muted small">Reading…</p>' : '<p class="muted small">This needs internet.</p>';
    if (r.err) return `<p class="err-text small">${esc(r.err)}</p>`;
    const n = (code) => r.registers.filter((k) => lower(k.code) === lower(code)).reduce((a, k) => a + k.n, 0), list = (r.taught.length ? r.taught : [{ code: P.now, name: P.row.trainerName, from: '' }]).filter((t) => t.code);
    for (const k of r.registers) if (!list.some((t) => lower(t.code) === lower(k.code))) list.push({ code: k.code, name: k.name, from: null });
    return list.length ? `<ul class="m-hist m-panel">${list.map((t) => `<li>${esc(t.name)}<small>${esc(dash(t.from ? `From ${fmtShort(t.from)}` : t.from === '' ? 'From the start of the term' : '', n(t.code) && plural(n(t.code), 'saved register'), t.by && t.by !== 'Loading file' && `by ${t.by}`))}</small></li>`).join('')}</ul>` : '<p class="muted small">Nobody yet.</p>';
  }
  /** What is different in the window now: { lessons, together }. */
  function unitSet() {
    const u = P.row, l = Number($('#unLes').value), w = $('#unWith')?.value ?? '', out = {};
    if (l !== (u.lessonsPerWeek || 2)) out.lessons = l;
    if (w !== names(u).join(', ')) out.together = w;
    return out;
  }
  function unitEdited() {
    const s = unitSet(), other = s.together && find(s.together, P.unit.code); $('#unSave').disabled = !Object.keys(s).length;
    $('#unNote').textContent = other && lower(other.trainerCode) !== lower(P.now) ? `${other.trainerName || 'Nobody'} teaches it in ${s.together} now. Both classes will have ${P.now ? P.row.trainerName : 'no trainer'}.` : '';
  }
  /** Shown at once on this device; the server's own copy follows. */
  function patch(rows) { for (const r of rows || []) { const u = find(r.classCode, r.code); if (u) { Object.assign(u, { trainerCode: r.trainerCode, trainerName: r.trainerName, lessonsPerWeek: r.lessonsPerWeek, hoursPerWeek: r.hoursPerWeek, v: r.v }); if (r.joint) u.joint = r.joint; else delete u.joint; } } for (const o of cache.overview?.rows || []) { const u = find(o.classCode, o.unitCode); if (u) o.trainerName = u.trainerName; } }
  function save(u, set) {
    const body = { op: op(), classCode: u.classCode, unitCode: u.code, v: u.v || 1, ...set }, was = { trainerCode: u.trainerCode, lessons: u.lessonsPerWeek, together: names(u).join(', ') }, back = Object.fromEntries(Object.keys(set).filter((k) => k in was).map((k) => [k, was[k]]));
    const said_ = set.remove ? `${u.name} removed from ${u.classCode}` : set.trainerCode ? `${u.name} given to ${staffName(set.trainerCode)}` : set.trainerCode === '' ? 'Trainer taken off' : `${u.name} saved`;
    const o = { on: onPage(), action: 'allocate', key: key(u.classCode, u.code), merge: true, name: dash(u.name, u.classCode), can: true, body, said: said_, undo: null,
      local: () => { const row = find(u.classCode, u.code); if (!row) return; if (set.remove) state.units = state.units.filter((k) => k !== row); else if (!navigator.onLine) Object.assign(row, set.trainerCode !== undefined && { trainerCode: set.trainerCode, trainerName: set.trainerCode ? staffName(set.trainerCode) : '' }, set.lessons && { lessonsPerWeek: set.lessons }); },
      refused: (e) => { if (!e.res?.conflict) return false; firstWin(u, set, e.res); return true; },
      after: async (res) => {
        patch(res.rows); const now = res.rows?.find((r) => r.classCode === u.classCode);
        if (!set.remove && now) o.undo = { op: op(), classCode: u.classCode, unitCode: u.code, v: now.v, ...back };
        A.redraw(); pullRoster({ silent: true }).then(() => { after(); A.redraw(); });
      } };
    return change(o);
  }
  /** Somebody else saved this unit first: theirs and yours, side by side. */
  function firstWin(u, set, r) {
    const now = r.now; if (now) patch([now]);
    P = { k: 'first', u: { ...u, v: now?.v }, set };
    const mine = set.remove ? 'Remove it from the class' : dash(set.trainerCode !== undefined && (set.trainerCode ? staffName(set.trainerCode) : 'No trainer'), set.lessons && `${said(set.lessons)} a week`, set.together !== undefined && (set.together ? `With ${set.together}` : 'On its own'));
    const row = (small, b) => `<li class="ml-row"><span class="ml-t"><small>${esc(small)}</small><b>${esc(b)}</b></span></li>`;
    panelWin(`${now ? now.by || 'Someone else' : 'Someone'} changed this first`, esc(dash(u.name, u.classCode)), `<ul class="mlist m-panel">${row(now ? `Saved${now.at ? ` ${fmtTime(now.at)}` : ''}` : 'Now', now ? dash(now.trainerName || 'No trainer', `${said(now.lessonsPerWeek)} a week`) : 'Taken off the class')}${row('Your choice', mine)}</ul>
      <div class="win-acts"><button type="button" class="btn primary" data-close>Keep ${now ? 'theirs' : 'it so'}</button>${now ? '<button type="button" class="btn" data-cl="useMine">Use mine</button>' : ''}</div>`);
    pullRoster({ silent: true });
  }
  function dropWin() {
    const u = P.row, n = (P.regs || []).reduce((a, r) => a + r.n, 0), mates = names(u); P = { ...P, k: 'drop' };
    panelWin('Remove from the class?', esc(dash(u.name, u.classCode)), `<p>${n ? `It has ${plural(n, 'saved register')}. They are kept with the marks, and can still be opened from Reports.` : 'Anything recorded for it is kept.'}</p>${mates.length ? `<p>${esc(mates.join(', '))} still ${mates.length > 1 ? 'take' : 'takes'} it.</p>` : ''}
      <div class="win-acts"><button type="button" class="btn danger" data-cl="dropOk">Remove</button><button type="button" class="btn" data-cl="goUnit">Keep it</button></div>`);
  }

  function studWin(g, cls = '') {
    const codes = codesOf(g); P = { k: 'stud', g, cls: cls || codes[0], d: people(), op: op() };
    panelWin('Add students', esc(g), `${codes.length > 1 ? `<label>Stream<select id="clFor">${codes.map((c) => `<option${c === P.cls ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}<div id="stBox"></div><button type="button" class="btn primary wide-btn" id="stOk" data-cl="stOk"></button>`);
    drawStu();
  }
  function studOk() {
    const p = P, n = coming(p.d).length; closeDialog(); P = null;
    change({ on: onPage(), action: 'classSave', key: p.op, name: p.g, can: true, body: { op: p.op, classCodes: [p.cls], ...pack(p.d) }, said: `${plural(n, 'student')} added to ${p.cls}`,
      refused: (e) => { if (!e.res?.elsewhere) return false; const g = p.g; studWin(g, p.cls); P.d = p.d; elsewhere(P.d, e); P.d.err = e.message; drawStu(); return true; },
      after: async () => { await pullRoster({ silent: true }); after(); A.redraw(); } });
  }

  /* ---------- the page of a class: its units and its students together ---------- */
  function unitsHtml(codes) {
    const list = state.units.filter((u) => codes.includes(u.classCode) || u.classCode.split(/\s*,\s*/).some((c) => codes.includes(c))).sort((a, b) => !!a.trainerCode - !!b.trainerCode || a.name.localeCompare(b.name) || a.classCode.localeCompare(b.classCode)), many = codes.length > 1;
    return panel(list.map((u) => line(`data-cl="unit" data-i="${esc(`${u.classCode}|${u.code}`)}"`, u.name, dash(many && u.classCode.split(' ').pop(), `${said(u.lessonsPerWeek || 2)} a week`, names(u).length && `with ${names(u).join(', ')}`), u.trainerCode ? `<span>${esc(u.trainerName)}</span>` : '<span class="warn-text">No trainer</span>')), 'No units yet.');
  }
  const unitsHead = (g) => `<div class="cl-head"><h3 class="h-sub">Units</h3><button type="button" class="btn small" data-cl="addUnits" data-i="${esc(g)}">${icon('plus')}Add units</button></div>`;
  const studHead = (g, n) => `<div class="cl-head"><h3 class="h-sub">Students${n === undefined ? '' : ` <span class="muted">${n}</span>`}</h3><button type="button" class="btn small" data-cl="addStud" data-i="${esc(g)}">${icon('plus')}Add students</button></div>`;

  /* ---------- the loading file: what it would change ---------- */
  const L = { d: null, skip: new Set(), drop: new Set(), all: new Set(), op: '' };
  const PARTS = [['trainer', 'A different trainer', 'Use the file', 1], ['add', 'New in the file', 'Add', 1], ['detail', 'Lessons, names or classes taught together', 'Use the file', 1], ['hand', 'Added in the app, not in the file', 'Remove', 0], ['gone', 'From an earlier file, not in this one', 'Remove', 0]];
  const isOn = (r, use) => (use ? !L.skip.has(r.k) : L.drop.has(r.k));
  /** The differences are asked of the server, so they are with what everybody has saved, not with this device's copy. */
  async function compare(rows, trainers) {
    const d = A.need(await api('uploadLoading', { rows, trainers, dryRun: true }));
    Object.assign(L, { d, skip: new Set(d.trainer.filter((r) => r.byHand).map((r) => r.k)), drop: new Set(), all: new Set(), op: op() });
  }
  const changes = () => PARTS.reduce((n, [k, , , use]) => n + L.d[k].filter((r) => isOn(r, use)).length, 0);
  function compareHtml() {
    const d = L.d; if (!d) return '';
    const row = (r, use, word) => `<li><label class="cl-tick"><input type="checkbox" data-lk="${esc(r.k)}" data-use="${use}"${isOn(r, use) ? ' checked' : ''}><span class="ml-t"><b>${esc(r.unitName)}</b><small>${esc(dash(r.classCode, r.lessons && `${r.lessons[0]} to ${r.lessons[1]} lessons a week`, r.byHand && r.to && 'set in the app'))}</small></span><span class="cl-to">${r.now && r.to && r.now !== r.to ? `<small class="muted">${esc(r.now)} to</small> ${esc(r.to)}` : esc(r.to || r.now || 'No trainer')}</span></label></li>`;
    const part = ([k, title, word, use]) => { const l = d[k]; if (!l.length) return ''; const few = L.all.has(k) ? l : l.slice(0, 8), on = l.filter((r) => isOn(r, use)).length;
      return `<div class="cl-head"><h3 class="h-sub">${title} <span class="muted">${l.length}</span></h3><label class="check cl-all"><input type="checkbox" data-lall="${k}"${on === l.length ? ' checked' : ''} aria-label="${word}: all ${l.length}">${word}</label></div><ul class="mlist m-panel">${few.map((r) => row(r, use, word)).join('')}</ul>${l.length > few.length ? `<button type="button" class="m-more" data-cl="lShow" data-i="${k}">Show all ${l.length}</button>` : ''}`; };
    const any = PARTS.some(([k]) => d[k].length), n = changes();
    return `<h3 class="h-sub">What will change</h3><p class="muted">${any ? `${d.same ? `${plural(d.same, 'unit')} ${d.same === 1 ? 'is' : 'are'} the same. ` : ''}${d.first ? '' : 'Nothing is removed unless you tick it.'}` : 'Nothing: everything in this file is there already.'}</p>${PARTS.map(part).join('')}
      ${L.drop.size ? '<p class="muted small">Registers and marks of a removed unit are kept. A class left with no units is archived.</p>' : ''}${any ? `<div class="cl-foot"><span>${n ? plural(n, 'change') : 'Nothing ticked'}</span><button type="button" class="btn primary" id="uploadLoading"${n ? '' : ' disabled'}>Save</button></div>` : ''}`;
  }
  const loadingBody = () => ({ op: L.op, stamp: L.d.stamp, skip: [...L.skip], remove: [...L.drop] });

  /* ---------- taps and typing ---------- */
  const ACT = {
    new: () => { closeDialog(); draft(); load('classdata'); open('new', ''); }, which: (i) => which(i), whichGo: (g) => { const next = P.next; open('cls', g); if (next === 'units') unitsWin(g); else studWin(g); },
    copy: () => { const l = like(), t = $('#ncWith').checked; D.units = state.units.filter((u) => u.classCode === l.code).sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({ c: u.code, n: u.name, t: t ? u.trainerCode : '', l: u.lessonsPerWeek || 2 })); drawNew(); },
    pickUnits: () => { load('classdata'); unitsWin(); }, addUnits: (g) => { load('classdata'); unitsWin(g); }, unitsOk, newUnit, goBack: () => unitsWin(P.back.g, P.back), drop: (i) => { D.units.splice(i, 1); drawNew(); },
    who: (i) => { load('classdata'); const u = D.units[i]; trainerWin({ i: Number(i), unit: { code: u.c, name: u.n }, now: u.t }); }, pickTr: pickTrainer, newTrainer, saveNew: (i, b) => saveNew(b),
    goTrainer: () => { const b = P.back || P; trainerWin({ ...b, k: 'trainer' }); }, sureOk: () => { const p = P, from = $('#clFrom')?.value; closeDialog(); P = null; save(p.row, { ...p.set, trainerCode: p.to, ...(from ? { from } : {}) }); },
    unit: (i) => { load('classdata'); const [c, u] = i.split('|'); P = null; unitWin(find(c, u)); }, unitTr: () => trainerWin({ row: P.row, unit: P.unit, now: P.now, set: unitSet(), regs: P.regs }), unitSave: () => { const p = P, s = unitSet(); closeDialog(); P = null; save(p.row, s); },
    unitDrop: dropWin, goUnit: () => { const u = P.row; unitWin(u); }, dropOk: () => { const u = P.row; closeDialog(); P = null; save(u, { remove: true }); }, useMine: () => { const p = P; closeDialog(); P = null; save(p.u, p.set); },
    addStud: (g) => studWin(g), stOk: studOk, way: (i) => { Object.assign(nowStu(), { way: i, err: '', info: '' }); drawStu(); },
    stOne: () => { const d = nowStu(); d.info = ''; d.err = addOne(d, clsStu(), $('#stAdm').value, $('#stName').value); const good = !d.err, was = [$('#stAdm').value, $('#stName').value]; drawStu(); [$('#stAdm').value, $('#stName').value] = good ? ['', ''] : was; $('#stAdm').focus(); },
    stPaste: () => { const d = nowStu(), t = $('#stText').value; addMany(d, clsStu(), lines(t)); drawStu(); if ($('#stText')) $('#stText').value = d.err ? t : ''; },
    stMove: (i) => { const s = nowStu().st.find((k) => k.a === i); s.mv = !s.mv; drawStu(); }, stDrop: (i) => { const d = nowStu(); d.st = d.st.filter((k) => k.a !== i); drawStu(); }, stAll: () => { nowStu().all = true; drawStu(); },
    lShow: (i) => { L.all.add(i); A.drawLoading(); },
  };
  document.addEventListener('click', (e) => { const b = e.target.closest('#manage [data-cl], #adminDialog [data-cl]'); if (b && !b.disabled) ACT[b.dataset.cl]?.(b.dataset.i || '', b); });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'clFind' && P) { P.q = t.value; put($('#clPick'), { which: whichList, units: unitChoices, trainer: trainerChoices }[P.k]()); }
    else if (t.id === 'ncCode') { D.code = t.value.toUpperCase().replace(/\s+/g, ' ').trimStart(); touched = false; drawNew(['ncMsg', 'ncCopy', 'ncUnits']); }
    else if (t.id === 'nuName') $('#nuNear').textContent = nearTo(t.value);
    else if (t.id === 'clsSearch') { ls.q = t.value; Tables.reset('classes'); drawList(); }
  });
  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'clsStatus') { ls.show = t.value; Tables.reset('classes'); drawList(); }
    else if (t.dataset.les !== undefined) { D.units[t.dataset.les].l = Number(t.value); drawNew(['ncUnits']); }
    else if (t.dataset.pu !== undefined) { if (t.checked) P.s.add(t.dataset.pu); else P.s.delete(t.dataset.pu); unOk(); }
    else if (t.id === 'clFor' && P) { P.cls = t.value; if (P.k === 'units') put($('#clPick'), unitChoices()); }
    else if (t.id === 'unLes' || t.id === 'unWith') unitEdited();
    else if (t.dataset.lk !== undefined) { const set = t.dataset.use === '1' ? L.skip : L.drop, on = t.dataset.use === '1' ? !t.checked : t.checked; if (on) set.add(t.dataset.lk); else set.delete(t.dataset.lk); A.drawLoading(); }
    else if (t.dataset.lall) { const [k, , , use] = PARTS.find((p) => p[0] === t.dataset.lall), set = use ? L.skip : L.drop, on = use ? !t.checked : t.checked; for (const r of L.d[k]) if (on) set.add(r.k); else set.delete(r.k); A.drawLoading(); }
    else if (t.id === 'stFile' && t.files[0]) {
      const d = nowStu(), cls = clsStu();
      try { const r = await Imports.classList(t.files[0]); addMany(d, cls, r.students.map((s) => [s.admNo, s.name])); } catch (err) { d.err = err.message; d.info = ''; }
      drawStu();
    }
  });
  document.addEventListener('submit', (e) => { if (e.target.id === 'clNewUnit') { e.preventDefault(); saveUnit(); } else if (e.target.id === 'clNewTrainer') { e.preventDefault(); saveTrainer(e.target.querySelector('.primary')); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && ['stAdm', 'stName'].includes(e.target.id)) { e.preventDefault(); if (e.target.id === 'stAdm' && !$('#stName').value) $('#stName').focus(); else ACT.stOne(); } });

  /** The staff or unit list arrived while a window that shows it is open. */
  const came = () => { if (P?.k === 'units' && $('#clPick')) put($('#clPick'), unitChoices()); if (P?.k === 'trainer' && $('#clPick')) put($('#clPick'), trainerChoices()); };
  const forget = () => { whose = ''; D = blank(); P = null; L.d = null; };
  return { ls, groups, codesOf, drawList, addMenu, unitsHtml, unitsHead, studHead, compare, compareHtml, loadingBody, clear: () => { L.d = null; }, unit: (k) => ACT.unit(k), came, forget };
};
