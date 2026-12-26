/* Tools tab: a trainer's learning plan, session plans, CATs and practicals.
 *  - Trainers upload the questions (or answers, tasks, items) only. The cover page is made here, on the device, from the
 *    department's template, once for each class the paper is for.
 *  - The finished file goes into the trainer's own Google Drive: The Ark / Teaching Tools / <term> / <unit> /
 *    1 Plans, 2 CATs or 3 Practical Assessments. The backup account copies it from there (the Drive bridge).
 *  - A CAT or practical with both its parts goes to the Internal Assessment Officer, who approves or returns it.
 *  - A trainer opens on what to do next: returned papers, papers to send, missing parts, plans. Adding a paper asks one
 *    question at a time.
 *  - The HOD, MIS Officer and Internal Assessment Officer can open any trainer's.
 * Uses app.js (api, $, $$, esc, toast, hasRole, me, state, fmtTime, download, connectGoogle), google.js, imports.js (pdf reader),
 * tables.js (plural) and vendor/pdf-lib, which is loaded the first time a cover is made. */
'use strict';

const Tools = (() => {
  const PAPERS = [['c1', 'CAT 1'], ['c2', 'CAT 2'], ['c3', 'CAT 3'], ['c4', 'Supplementary CAT'], ['p1', 'Practical Assessment 1'], ['p2', 'Practical Assessment 2'], ['p3', 'Practical Assessment 3']];
  const TIMES = ['30 MINUTES', '45 MINUTES', '1 HOUR', '1 HOUR 30 MINUTES', '2 HOURS', '2 HOURS 30 MINUTES', '3 HOURS', '4 HOURS'];
  const WEEKS = 12, MAX = 20 * 1024 * 1024, PER_UNIT = 14;   // learning plan, session plans, and two parts for each paper; the Supplementary CAT is only for when it is needed
  const isCat = (k) => k[0] === 'c', isPaper = (k) => /^[cp]\d$/.test(k);
  /** A paper by its unit's own name: a CAT is an oral on a practical and oral unit. */
  const kindName = (k, u) => { const n = k === 'lp' ? 'Learning plan' : k === 'sp' ? 'Session plan' : PAPERS.find((p) => p[0] === k)[1]; return u?.type === 'PO' ? n.replace('CAT', 'Oral') : n; };
  /** The papers a unit has. A theory unit has no practicals, but one already added still shows. */
  const papersOf = (u) => PAPERS.filter(([k]) => u.type !== 'T' || isCat(k) || u.checks[k] || u.files.some((f) => f.kind === k)).map(([k]) => [k, kindName(k, u)]);
  const perUnit = (u) => (u.type === 'T' ? PER_UNIT - 6 : PER_UNIT);
  const partName = (k, part) => (isCat(k) ? (part === 't' ? 'Candidate Tool' : 'Assessor Guide') : (part === 't' ? 'Practical Assessment Tool' : 'Observation checklist'));
  const cls = (code) => String(code || '').replace(/^ICT\s+(?=\S*\d)/i, '');   // "ICT L6CS-25SA" is "L6CS-25SA" on a paper
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);

  const tl = { mode: '', sub: 'todo', trainer: '', unit: '', doc: '', from: '', tab: 'cats', data: null, all: null, queue: null, q: '', seq: 0, busy: false, wz: null, draft: null, read: null, seen: new Set() };
  const ic = (n, c = '') => `<svg class="i ${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const go = '<i class="tl-go" aria-hidden="true"></i>';
  const box = () => $('#tools'), dlg = () => $('#toolsDialog'), body = () => $('#toolsDialogBody');
  const office = () => ['HOD', 'MIS', 'IAO'].some(hasRole);
  const modes = () => [hasRole('IAO') && ['check', 'To check'], hasRole('TRAINER') && ['mine', 'My work'], office() && ['all', 'All trainers']].filter(Boolean);
  const unitOf = (key) => (tl.data?.units || []).find((u) => u.key === key) || null;
  const unitNow = () => unitOf(tl.unit);
  const fileOf = (u, kind, part = 'f', week = 0) => u.files.find((f) => f.kind === kind && f.part === part && (kind !== 'sp' || f.week === week));
  const weeksIn = (u) => u.files.filter((f) => f.kind === 'sp').length;
  const need = (r) => { if (!r?.ok) throw new Error(r?.error || 'The server did not answer'); return r; };
  const googleOn = () => typeof Google !== 'undefined' && Google.on();
  /** For the middle of a sentence. Candidate Tool, Assessor Guide and Practical Assessment Tool are names, so they keep their capitals. */
  const low = (s) => (/^(Candidate Tool|Assessor Guide|Practical Assessment Tool)$/.test(s) ? s : s[0].toLowerCase() + s.slice(1));
  const names = (list) => list.map(cls).join(', ');

  /* ---------- the screens ---------- */
  async function load() {
    if (tl.mode === 'check') tl.queue = need(await api('toolsQueue')).items;
    else if (tl.mode === 'all' && !tl.trainer) tl.all = need(await api('toolsList', { all: true }));
    else tl.data = need(await api('toolsList', { trainer: tl.mode === 'all' ? tl.trainer : me().code }));
  }
  async function render(fresh = true) {
    if (!me() || !box()) return;
    const ms = modes();
    if (!ms.some(([m]) => m === tl.mode)) { tl.mode = ms[0]?.[0] || ''; if (tl.mode === 'check' && !counts.check && ms[1]) tl.mode = ms[1][0]; }
    if (!tl.mode) { box().innerHTML = ''; return; }
    if (googleOn() && hasRole('TRAINER')) Google.preload();
    if (!navigator.onLine) { box().innerHTML = head() + '<div class="card notice"><h2>Tools needs internet</h2><p>The files are in Google Drive.</p></div>'; return; }
    const seq = ++tl.seq;
    if (fresh) {
      if (!have()) box().innerHTML = head() + skeleton();
      try { await load(); } catch (e) { if (seq === tl.seq) box().innerHTML = head() + `<div class="card notice"><h2>Could not load</h2><p>${esc(e.message)}</p></div>`; return; }
      if (seq !== tl.seq) return;
      count();
    }
    draw();
  }
  /** Grey shapes where the list will be, so nothing jumps when it arrives. */
  const skeleton = () => `<div role="status"><span class="sr">Loading</span>${'<div class="tl-sk"></div>'.repeat(3)}</div>`;
  const have = () => (tl.mode === 'check' ? tl.queue : tl.mode === 'all' && !tl.trainer ? tl.all : tl.data);
  /** To do, Waiting and All units: the tabs of a trainer's own work. */
  const subTabs = () => { const own = tl.mode === 'mine' && tl.data?.canUpload; return [['todo', 'To do', own ? todos().length : 0], ['wait', 'Waiting', own ? waiting().length : 0], ['units', 'All units', 0]]; };
  function head() {
    const ms = modes(), one = ms.length === 1 && tl.mode === 'mine';
    const tabs = one ? subTabs().map(([s, l, n]) => ['data-ts', s, l, n, tl.sub === s]) : ms.map(([m, l]) => ['data-tm', m, l, m === 'check' ? counts.check : 0, tl.mode === m]);
    return `<div class="poe-head"><div class="msec-head"><h2>Tools</h2><button type="button" class="btn small ghost" data-act="reload">Refresh</button></div>
      <div class="view-tabs" id="toolsMode" role="group" aria-label="Show">${tabs.map(([a, id, l, n, on]) => `<button type="button" ${a}="${id}" aria-pressed="${on}">${l}${n ? ` <span class="n">${n}</span>` : ''}</button>`).join('')}</div></div>`;
  }
  function draw() {
    const at = document.activeElement?.closest?.('#tools [data-k], #tools [data-tt], #tools [data-ts]'), d = at?.dataset;
    const keep = d && (d.k ? `[data-ta="${d.ta}"][data-k="${CSS.escape(d.k)}"]` : d.tt ? `[data-tt="${d.tt}"]` : `[data-ts="${d.ts}"]`);
    const u = unitNow();
    if (!u) tl.doc = '';
    box().innerHTML = head() + (tl.mode === 'check' ? queueHtml() : tl.mode === 'all' && !tl.trainer ? allHtml() : !tl.data.term ? noTerm() : u ? (tl.doc === 'sp' ? weeksHtml(u) : tl.doc ? docHtml(u, tl.doc) : unitHtml(u)) : tl.mode === 'mine' ? mineHtml() : unitsHtml());
    if (keep) box().querySelector(keep)?.focus({ preventScroll: true });
  }
  const noTerm = () => '<div class="card notice"><h2>No active term</h2><p>Tools follow the active term.</p></div>';
  const empty = (b, s) => `<div class="empty-state">${ic('check')}<b>${b}</b><span>${s}</span></div>`;
  /** The way back and the name of what is open, on one line. */
  const topBar = (to, name, sub = '') => `<div class="tl-top"><button type="button" class="tl-back" data-ta="back" data-k="back" aria-label="Back to ${esc(to)}"><i aria-hidden="true"></i></button><div><h2 class="tl-name">${esc(name)}</h2>${sub ? `<p class="muted">${esc(sub)}</p>` : ''}</div></div>`;
  const tabRow = (attr, list, now, label = 'Show') => `<div class="tl-tabs" role="group" aria-label="${label}">${list.map(([id, l, n]) => `<button type="button" ${attr}="${esc(id)}" aria-pressed="${id === now}">${esc(l)}${n ? ` <span>${n}</span>` : ''}</button>`).join('')}</div>`;
  /** One line of a list: a coloured mark, what to do, and which document it is. */
  const row = (act, k, title, sub, { mark = null, right = '' } = {}) => `<button type="button" class="tl-row" data-ta="${act}" data-k="${esc(k)}">${mark ? `<i class="tl-mark ${mark[0]}">${ic(mark[1])}</i>` : ''}<span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${right}${go}</button>`;
  const say = (text) => (text ? `<small class="tl-side">${esc(text)}</small>` : '');
  const list = (rows) => `<div class="tl-list">${rows.join('')}</div>`;
  const state3 = ([c, icon, text]) => (text ? `<span class="tl-st ${c}">${icon ? ic(icon) : ''}${esc(text)}</span>` : '');

  const inUnit = (u) => (fileOf(u, 'lp') ? 1 : 0) + (weeksIn(u) ? 1 : 0) + u.files.filter((f) => isPaper(f.kind) && f.kind !== 'c4' && (u.type !== 'T' || isCat(f.kind))).length;
  const ready = (u, k) => !!(fileOf(u, k, 't') && fileOf(u, k, 'g'));
  function paperState(u, k) {
    const t = fileOf(u, k, 't'), g = fileOf(u, k, 'g'), s = u.checks[k]?.status;
    if (!t && !g) return ['', '', k === 'c4' ? 'Only if needed' : 'Not started'];
    if (!t || !g) return ['todo', 'warn', `${partName(k, t ? 'g' : 't')} missing`];
    if (s === 'approved') return ['ok', 'check', 'Approved'];
    if (s === 'sent') return ['wait', 'clock', 'With the officer'];
    if (s === 'returned') return ['back', 'return', 'Returned'];
    return ['todo', 'send', 'Ready to send'];
  }
  /** What the trainer has to do next: returned papers first, then what can be sent, then what is missing. */
  function todos() {
    const back = [], send = [], part = [], plans = [];
    for (const u of tl.data.units) {
      const key = (k) => `${u.key}::${k}`;
      for (const [k, name] of papersOf(u)) {
        const c = u.checks[k], t = fileOf(u, k, 't'), g = fileOf(u, k, 'g');
        if (c?.status === 'returned') back.push(['doc', key(k), `Fix ${name}`, `${u.code} - ${c.note}`, { mark: ['back', 'return'] }]);
        else if (t && g && !c) send.push(['doc', key(k), `Send ${name}`, `${u.code} - both parts are in`, { mark: ['wait', 'send'] }]);
        else if (!t !== !g) part.push(['doc', key(k), `Add the ${low(partName(k, t ? 'g' : 't'))}`, `${u.code} - ${name}`, { mark: ['todo', 'upload'] }]);
      }
      if (!fileOf(u, 'lp')) plans.push(['lp', key('lp'), 'Add the learning plan', u.code, { mark: ['todo', 'upload'] }]);
      if (weeksIn(u) < WEEKS) plans.push(['doc', key('sp'), 'Add session plans', `${u.code} - ${weeksIn(u)} of ${WEEKS} weeks are in`, { mark: ['todo', 'upload'] }]);
    }
    return [...back, ...send, ...part, ...plans];
  }
  const waiting = () => tl.data.units.flatMap((u) => papersOf(u).filter(([k]) => u.checks[k]?.status === 'sent').map(([k, name]) => ['doc', `${u.key}::${k}`, name, `${u.code} - with the Assessment Officer`, { mark: ['wait', 'clock'], right: say(fmtShort(u.checks[k].sentAt)) }]));
  /** Files are saved in the trainer's own Drive, so it has to be connected before the first upload. */
  const connectCard = () => (tl.data?.canUpload && googleOn() && !Google.connected('staff')
    ? '<div class="card tl-connect"><div><b>Connect your Google Drive</b><p class="muted">Your papers are saved there. You do this once.</p></div><button type="button" class="btn primary" data-ta="connect" data-k="connect">Connect Google</button></div>' : '');
  const addButton = () => `<div class="tl-foot"><button type="button" class="btn primary" data-ta="add" data-k="add">${ic('plus')}Add a document</button></div>`;
  function mineHtml() {
    const tabs = modes().length > 1 ? tabRow('data-ts', subTabs(), tl.sub) : '';
    if (!tl.data.units.length) return '<div class="card notice"><h2>No units this term</h2><p>Units in the loading show here.</p></div>';
    if (tl.sub === 'units') return tabs + connectCard() + unitRows();
    const rows = tl.sub === 'todo' ? todos() : waiting();
    return tabs + connectCard() + (rows.length ? list(rows.map((r) => row(...r))) : tl.sub === 'todo' ? empty('You are up to date', 'Nothing is waiting for you.') : empty('Nothing is waiting', 'Papers you send show here until they are checked.')) + (tl.sub === 'todo' ? addButton() : '');
  }
  const unitRows = () => list(tl.data.units.map((u) => row('unit', u.key, u.name, `${u.code} - ${names(u.classes)}`, { right: say(`${inUnit(u)} of ${perUnit(u)}`) })));
  const unitsHtml = () => topBar('all trainers', tl.data.trainer.name, 'View only') + (tl.data.units.length ? unitRows() : '<div class="card notice"><h2>No units this term</h2></div>');
  function allHtml() {
    const q = tl.q.trim().toLowerCase();
    if (!tl.all.term) return noTerm();
    const shown = (tl.all.trainers || []).filter((t) => !q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q));
    return `<input type="search" id="toolsSearch" placeholder="Search trainers" value="${esc(tl.q)}" aria-label="Search trainers"><div id="toolsAll">${shown.length
      ? list(shown.map((t) => row('trainer', t.code, t.name, '', { right: (t.returned ? state3(['back', '', `${t.returned} returned`]) : '') + say(`${t.done} of ${t.of ?? t.units * PER_UNIT}`) }))) : '<p class="muted">No trainer has that name.</p>'}</div>`;
  }
  function unitHtml(u) {
    const papers = papersOf(u), pracs = papers.some(([k]) => !isCat(k));
    if (tl.tab === 'pracs' && !pracs) tl.tab = 'cats';
    const can = tl.data.canUpload, lp = fileOf(u, 'lp'), n = weeksIn(u), key = (k) => `${u.key}::${k}`;
    const line = (act, k, name, st) => (act ? `<button type="button" class="tl-row" data-ta="${act}" data-k="${esc(key(k))}"><span><b>${name}</b></span>${state3(st)}${go}</button>` : `<div class="tl-row"><span><b>${name}</b></span>${state3(st)}</div>`);
    const rows = tl.tab === 'plans'
      ? [line(lp ? (can ? 'lpopts' : 'lpopen') : can ? 'lp' : '', 'lp', 'Learning plan', lp ? ['ok', 'check', 'Saved'] : ['todo', 'warn', 'Not in yet']),
        line('doc', 'sp', 'Session plans', n === WEEKS ? ['ok', 'check', 'All 12 weeks'] : ['todo', 'warn', `${n} of ${WEEKS} weeks`])]
      : papers.filter(([k]) => isCat(k) === (tl.tab === 'cats')).map(([k, name]) => line('doc', k, name, paperState(u, k)));
    return topBar(tl.mode === 'all' ? tl.data.trainer.name : 'all units', u.name, `${u.code} - ${names(u.classes)}`) + tabRow('data-tt', [['plans', 'Plans'], ['cats', u.type === 'PO' ? 'Orals' : 'CATs'], ...(pracs ? [['pracs', 'Practical Assessments']] : [])], tl.tab) + list(rows);
  }
  /** The weeks of the term in one block: a tick for the plans that are in, and the gaps to tap. */
  function weeksHtml(u) {
    const can = tl.data.canUpload;
    return `${topBar('the list', 'Session plans', `${u.code} - ${weeksIn(u)} of ${WEEKS} weeks`)}<div class="tl-weeks">${Array.from({ length: WEEKS }, (_, i) => i + 1).map((w) => { const f = fileOf(u, 'sp', 'f', w);
      return `<button type="button" class="${f ? 'in' : ''}" data-ta="${f ? (can ? 'weekopts' : 'weekopen') : 'week'}" data-k="${w}"${f || can ? '' : ' disabled'} aria-label="Week ${w}, ${f ? 'saved' : can ? 'add' : 'not in yet'}">${f ? ic('check') : can ? ic('plus') : ''}Week ${w}</button>`; }).join('')}</div>`;
  }
  /** One CAT or practical, from the first upload to the approval, as steps down the page. */
  function docHtml(u, k) {
    const can = tl.data.canUpload, c = u.checks[k], st = c?.status, off = (t) => ['', 'file', t, '', ''];
    const part = (p) => { const f = fileOf(u, k, p);
      if (!f) return [can ? 'todo' : '', can ? 'upload' : 'file', partName(k, p), 'Not added yet', ''];
      const some = f.classes.length < u.classes.length ? `, ${names(f.classes)} only` : '';
      return ['ok', 'check', partName(k, p), `Saved ${fmtShort(f.at)}${p === 't' && f.details.time ? `, ${low(f.details.time.toLowerCase())}` : ''}${some}`, `<div class="tl-links"><button type="button" class="tl-link" data-ta="open" data-k="${p}">Open</button>${can ? `<button type="button" class="tl-link" data-ta="options" data-k="${p}">Options</button>` : ''}</div>`]; };
    const steps = [part('t'), part('g'), ...(st === 'approved' ? [['ok', 'check', 'Approved', `${c.by}, ${fmtTime(c.at)}`, '']]
      : st === 'returned' ? [['back', 'return', 'Returned', `${c.by || 'Assessment Officer'}, ${fmtTime(c.at)}`, `<p class="tl-note">${esc(c.note)}</p>`], off('Approved')]
        : st === 'sent' ? [['wait', 'clock', 'With the Assessment Officer', `Sent ${fmtTime(c.sentAt)}`, ''], off('Approved')] : [off('Assessment Officer checks'), off('Approved')])];
    const miss = ['t', 'g'].find((p) => !fileOf(u, k, p));
    const next = !can ? '' : miss ? `<button type="button" class="btn primary" data-ta="up" data-k="${miss}">Add the ${low(partName(k, miss))}</button>`
      : !st || st === 'returned' ? `<button type="button" class="btn primary" data-ta="send" data-k="${k}">${st ? 'Send again' : 'Send to the Assessment Officer'}</button>`
        : st === 'sent' ? `<button type="button" class="btn" data-ta="unsend" data-k="${k}">Take it back</button>` : '';
    return `${topBar('the list', kindName(k, u), `${u.code} - ${names(u.classes)}`)}<ol class="tl-steps">${steps.map(([m, icon, t, s, more]) => `<li><i class="tl-mark ${m}">${ic(icon)}</i><div><b${m ? '' : ' class="muted"'}>${esc(t)}</b>${s ? `<small>${esc(s)}</small>` : ''}${more}</div></li>`).join('')}</ol>${next ? `<div class="tl-foot">${next}</div>` : ''}`;
  }
  const seenKey = (f) => `${f.id}|${f.at}`;
  function queueHtml() {
    if (!tl.queue.length) return empty('Nothing is waiting for you', 'Papers show here when trainers send them.');
    return list(tl.queue.map((q) => row('read', q.id, kindName(q.kind, q), `${q.unitCode} - ${q.trainer}`, { mark: ['wait', 'clock'], right: say(fmtShort(q.sentAt)) }))) + `<div class="tl-foot"><button type="button" class="btn primary" data-ta="read" data-k="${esc(tl.queue[0].id)}">Start checking</button></div>`;
  }

  /* ---------- the number on the tab ---------- */
  const counts = { check: 0, returned: 0 };
  async function count() {
    const dot = $('#toolsCount'); if (!dot) return;
    if (!me() || !['TRAINER', 'IAO'].some(hasRole)) { dot.hidden = true; return; }
    if (navigator.onLine) try { const r = await api('toolsCount'); if (r.ok) Object.assign(counts, { check: r.check, returned: r.returned }); } catch { /* the old number stays */ }
    const n = (hasRole('IAO') ? counts.check : 0) + (hasRole('TRAINER') ? counts.returned : 0);
    dot.hidden = !n; dot.textContent = n > 9 ? '9+' : String(n);
    const tab = $('#toolsMode [data-tm="check"]');
    if (tab) tab.innerHTML = `To check${counts.check ? ` <span class="n">${counts.check}</span>` : ''}`;
  }

  /* ---------- making the finished paper ---------- */
  let libs = null;
  const pdfLib = () => (libs = libs || new Promise((res, rej) => {
    if (window.PDFLib) { res(window.PDFLib); return; }
    const s = document.createElement('script'); s.src = 'vendor/pdf-lib/pdf-lib.min.js';
    s.onload = () => res(window.PDFLib); s.onerror = () => { libs = null; s.remove(); rej(new Error('The cover maker could not load. Check your internet and try again.')); };
    document.head.appendChild(s);
  }));
  const A4 = [595.28, 841.89];
  const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
  /** Writes down a page and carries on to a new one when it is full. */
  function writer(doc, fonts, L) {
    const M = 62, W = A4[0] - 2 * M, black = L.rgb(0, 0, 0);
    const known = new Set(fonts.r.getCharacterSet());
    const ok = (s) => [...String(s ?? '').replace(/[\u2010-\u2012\u2212]/g, '-').replace(/\u00a0/g, ' ').normalize('NFC')].map((c) => (known.has(c.codePointAt(0)) ? c : c.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || '?')).join('');
    let page = null, y = 0, pages = 0;
    const add = () => { page = doc.addPage(A4); y = A4[1] - 56; pages++; };
    add();
    const room = (h) => { if (y - h < 50) add(); };
    const wrapTo = (s, font, size, width) => { const out = []; let line = '';
      for (let w of ok(s).split(/\s+/).filter(Boolean)) {
        while (font.widthOfTextAtSize(w, size) > width) { let n = w.length; while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
        const t = line ? line + ' ' + w : w;
        if (font.widthOfTextAtSize(t, size) <= width) line = t; else { out.push(line); line = w; }
      }
      if (line) out.push(line); return out.length ? out : ['']; };
    return {
      get pages() { return pages; },
      gap: (h) => { y -= h; },
      crest(img, size) { page.drawImage(img, { x: (A4[0] - size) / 2, y: y - size, width: size, height: size }); y -= size + 20; },
      center(s, { font = fonts.b, size = 13, after = 8 } = {}) { for (const l of wrapTo(s, font, size, W)) { room(size * 1.3); page.drawText(l, { x: (A4[0] - font.widthOfTextAtSize(l, size)) / 2, y: y - size, size, font, color: black }); y -= size * 1.3; } y -= after; },
      heading(s) { room(60); page.drawText(ok(s), { x: M, y: y - 12, size: 12, font: fonts.b, color: black }); y -= 23; },
      item(mark, s) { const ls = wrapTo(s, fonts.r, 12, W - 28); ls.forEach((l, i) => { room(17); if (!i) page.drawText(mark, { x: M + 6, y: y - 12, size: 12, font: fonts.r, color: black }); page.drawText(l, { x: M + 28, y: y - 12, size: 12, font: fonts.r, color: black }); y -= 17; }); },
      /** A table with a heading across the top. A cell can hold words, or tick boxes: { boxes: ['Competent', ...] }. */
      table(title, rows, tall = 0) {
        const line = (x1, y1, x2, y2) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: .8, color: black });
        const mid = M + W * .42, put = (s, x, font, w) => wrapTo(s, font, 11.5, w).forEach((l, i) => page.drawText(l, { x, y: y - 16 - i * 15, size: 11.5, font, color: black }));
        const sides = (h) => { line(M, y, M, y - h); line(M + W, y, M + W, y - h); line(M, y, M + W, y); line(M, y - h, M + W, y - h); };
        sides(24); put(title, M + 7, fonts.b, W - 14); y -= 24;
        for (const [a, b] of rows) {
          const h = Math.max(24, tall, 9 + 15 * Math.max(wrapTo(a, fonts.r, 11.5, W * .42 - 14).length, typeof b === 'string' ? wrapTo(b, fonts.r, 11.5, W * .58 - 14).length : 1));
          sides(h); line(mid, y, mid, y - h); put(a, M + 7, fonts.r, W * .42 - 14);
          if (b?.boxes) { let x = mid + 7; for (const t of b.boxes) { page.drawRectangle({ x, y: y - 17, width: 10, height: 10, borderWidth: .9, borderColor: black }); page.drawText(t, { x: x + 15, y: y - 16, size: 11.5, font: fonts.r, color: black }); x += 27 + fonts.r.widthOfTextAtSize(t, 11.5); } }
          else if (b) put(b, mid + 7, fonts.r, W * .58 - 14);
          y -= h;
        }
        y -= 12;
      },
    };
  }
  let crestBytes = null;
  /** The words on a cover, from the department's template. The PDF and the live cover are both drawn from this. */
  function coverOf({ kind, part, unitName, series, type, details: d }, className) {
    const cat = isCat(kind), oral = cat && type === 'PO', no = cat ? kindName(kind, { type }).toUpperCase() : 'PRACTICAL ' + kind[1], check = !cat && part === 'g';
    return { check,
      top: ['RIFT VALLEY NATIONAL POLYTECHNIC', 'COMPUTING AND INFORMATICS DEPARTMENT', cls(className).toUpperCase(), unitName.toUpperCase(),
        cat ? (part === 't' ? `${oral ? 'ORAL' : 'WRITTEN'} ASSESSMENT - ` : 'ASSESSOR\u2019S GUIDE - ') + no : 'PRACTICAL ASSESSMENT - ' + no, String(series || '').toUpperCase(), check && 'OBSERVATION CHECKLIST'].filter(Boolean),
      table: check ? [['Student\u2019s name and admission No.', ''], ['Assessor\u2019s name', ''], ['Unit of competency', unitName.toUpperCase()], ['Venue of assessment', ''], ['Date of assessment', '']] : null,
      time: part === 't' ? String(d.time || '').trim().toUpperCase() : '',
      heading: part === 't' ? 'INSTRUCTIONS TO CANDIDATES' : 'INSTRUCTIONS TO THE ASSESSOR',
      items: [...(part === 'g' ? ['Award marks as shown on the assessor\u2019s guide.'] : cat ? ['Answer ALL questions.', 'Use clear and concise language.']
        : ['Confirm that all the resources listed are available.', 'Observe the workshop and laboratory safety rules.', 'Marks for each task are indicated.']), ...lines(d.ins)],
      res: !cat && part === 't' ? lines(d.res) : [] };
  }
  /** The finished paper: the cover from the department's template, the trainer's pages, and (a checklist) the outcome page. */
  async function build(spec, className, pages) {
    const { kind, part, type } = spec, v = coverOf(spec, className), L = await pdfLib(), doc = await L.PDFDocument.create();
    const fonts = { r: await doc.embedFont(L.StandardFonts.TimesRoman), b: await doc.embedFont(L.StandardFonts.TimesRomanBold), i: await doc.embedFont(L.StandardFonts.TimesRomanItalic) };
    crestBytes = crestBytes || await (await fetch('icons/rvnp-logo.png')).arrayBuffer();
    const crest = await doc.embedPng(crestBytes), { check } = v, w = writer(doc, fonts, L);
    w.crest(crest, check ? 84 : 104);
    v.top.forEach((t) => w.center(t, { after: check ? 5 : 9 }));
    let tail = 0;
    if (check) {
      w.gap(8);
      w.table('Assessment Details', v.table, 27);
      w.center('Award marks as guided for each item to be evaluated. Give a brief comment where necessary.', { font: fonts.i, size: 11.5 });
    } else {
      w.gap(14);
      if (part === 't') w.center(v.time, { after: 16 });
      w.heading(v.heading);
      v.items.forEach((t, i) => w.item(`${i + 1}.`, t));
      if (v.res.length) { w.gap(14); w.heading('RESOURCES REQUIRED'); v.res.forEach((t) => w.item('\u2022', t)); }
    }
    const lead = w.pages;
    (await doc.copyPages(pages, pages.getPageIndices())).forEach((p) => doc.addPage(p));
    if (check) {
      const o = writer(doc, fonts, L);
      o.table('Assessment Outcome', [['The student was found to be', { boxes: ['Competent', 'Not Yet Competent'] }], ['Feedback to the student', ''], ['Student\u2019s signature and date', ''], ['Assessor\u2019s signature and date', '']], 40);
      o.center('The student is competent with 50% or more of the marks.', { font: fonts.i, size: 11.5 });
      tail = o.pages;
    }
    doc.setTitle(`${kindName(kind, { type })} - ${partName(kind, part)} - ${cls(className)}`); doc.setCreator('The ARK');
    return { bytes: await doc.save(), lead, tail };
  }
  /** What the trainer chose, as one PDF: PDFs as they are, photos as pages, Word through Google. */
  async function toPages(files) {
    const L = await pdfLib(), out = await L.PDFDocument.create();
    for (const f of files) {
      const ext = (f.name.match(/\.([a-z0-9]+)$/i) || ['', ''])[1].toLowerCase();
      if (f.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext)) {
        let im; try { im = await createImageBitmap(f); } catch { throw new Error(`${f.name} is not a picture this device can read. Use a JPG or a PDF.`); }
        const k = Math.min(1, 2200 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); im.close?.();
        const jpg = await out.embedJpg(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', .85))).arrayBuffer());
        const wide = c.width > c.height, size = wide ? [A4[1], A4[0]] : A4, p = out.addPage(size), z = Math.min((size[0] - 40) / c.width, (size[1] - 40) / c.height);
        p.drawImage(jpg, { x: (size[0] - c.width * z) / 2, y: (size[1] - c.height * z) / 2, width: c.width * z, height: c.height * z });
        continue;
      }
      let bytes;
      if (['doc', 'docx'].includes(ext)) {
        if (!googleOn() || !Google.connected('staff')) throw new Error('Connect Google to use a Word file, or save it as a PDF first.');
        bytes = await Google.toPdf('staff', f.type ? f : new Blob([f], { type: ext === 'doc' ? 'application/msword' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      } else if (ext === 'pdf' || f.type === 'application/pdf') bytes = await f.arrayBuffer();
      else throw new Error('Use a PDF, a Word file or a photo.');
      let src; try { src = await L.PDFDocument.load(bytes); } catch (e) { throw new Error(/encrypt/i.test(e.message) ? `${f.name} is locked with a password. Save it without one and try again.` : `${f.name} could not be read. Save it as a PDF again.`); }
      (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
    }
    // Written and read again, so the same pages can go into one paper for each class.
    return L.PDFDocument.load(await out.save());
  }
  /** The trainer's own pages, taken back out of a finished paper (to change its cover). */
  async function ownPages(bytes, d) {
    const L = await pdfLib(), src = await L.PDFDocument.load(bytes), n = src.getPageCount();
    if (n <= d.lead + d.tail) throw new Error('This paper has changed in Google Drive. Replace the file instead.');
    const out = await L.PDFDocument.create();
    (await out.copyPages(src, src.getPageIndices().slice(d.lead, n - d.tail))).forEach((p) => out.addPage(p));
    return L.PDFDocument.load(await out.save());
  }

  /* ---------- files in and out of Google Drive ---------- */
  const folders = new Map();
  async function folderFor(u, kind) {
    const root = window.ATTENDANCE_CONFIG?.demo ? 'The Ark (demo)' : 'The Ark';   // trying the demo leaves the real folder alone
    let at = '', path = '';
    for (const n of [root, 'Teaching Tools', clean(tl.data.term.name), clean(`${u.code} - ${u.name}`), isPaper(kind) ? (isCat(kind) ? '2 CATs' : '3 Practical Assessments') : '1 Plans']) {
      path += '/' + n;
      if (!folders.has(path)) folders.set(path, await Google.folder('staff', n, at || undefined));
      at = folders.get(path);
    }
    return at;
  }
  const extOf = (f) => (f.name.match(/\.[a-z0-9]{1,5}$/i) || ['.pdf'])[0].toLowerCase();
  const fileName = (kind, part, week, c, ext, u) => clean(kind === 'lp' ? 'Learning plan' : kind === 'sp' ? `Session plan - Week ${String(week).padStart(2, '0')}` : `${kindName(kind, u)} - ${partName(kind, part)} - ${cls(c)}`) + ext;
  async function connected() {
    if (!googleOn()) throw new Error('Google Drive is not set up for this app yet');
    if (!Google.connected('staff') && !(await connectGoogle())) throw new Error('Connect Google to save it');
  }
  /** Saves the files in the trainer's Drive (over the ones there already), then tells the server. */
  async function save({ u, kind, part, week = 0, classes, details, blobs, ext = '.pdf', mime = 'application/pdf', tell = () => {} }) {
    await connected();
    const old = fileOf(u, kind, part, week), files = [];
    const once = async () => {
      const parent = await folderFor(u, kind); files.length = 0;
      for (const [c, blob] of blobs) {
        tell(files.length + 1, blobs.length);
        if (blob.size > MAX) throw new Error('The finished file is over 20 MB. Use fewer or smaller photos.');
        const f = await Google.upload('staff', blob, { name: fileName(kind, part, week, c, ext, u), parent, mime, replace: old?.files.find((x) => x.cls === c)?.id, description: 'Saved by The ARK' });
        files.push({ cls: c, id: f.id });
      }
    };
    try { await once(); } catch (e) { if (e.status !== 404) throw e; folders.clear(); await once(); }   // a folder was deleted since: find or make it again
    const r = need(await api('toolSave', { unit: u.key, kind, part, week, classes, details, files, accessToken: await Google.ensure('staff') }));
    for (const id of r.unused || []) Google.trash('staff', id).catch(() => {});
  }
  /** One file's bytes. The server sends it, or the trainer's own Drive does. */
  async function bytesOf(id, c) {
    const v = await api('toolOpen', { id, cls: c });
    if (!v.ok) {
      const own = tl.data?.canUpload && tl.data.units.flatMap((u) => u.files).find((f) => f.id === id), f = own?.files.find((x) => x.cls === c) || own?.files[0];
      if (!f || !googleOn() || !Google.connected('staff')) throw new Error(v.error);
      return { bytes: await Google.download('staff', f.id), name: f.name, mime: f.mime };
    }
    if (v.query) {
      const res = await fetch(serverUrl() + (serverUrl().includes('?') ? '&' : '?') + v.query);
      if (/json/.test(res.headers.get('Content-Type') || '')) throw new Error((await res.json()).error || 'Could not open it');
      return { bytes: new Uint8Array(await res.arrayBuffer()), name: v.name, mime: v.mime, changed: v.changed };
    }
    const out = await (await fetch(v.driveUrl + (v.driveUrl.includes('?') ? '&' : '?') + 'action=file&ticket=' + encodeURIComponent(v.ticket), { redirect: 'follow' })).json();
    if (!out.ok) throw new Error(out.error || 'The Drive did not send the file');
    return { bytes: Uint8Array.from(atob(out.data), (ch) => ch.charCodeAt(0)), name: v.name, mime: v.mime };
  }

  /* ---------- the window ---------- */
  const err = (t = '') => `<p class="err-text" id="toolsErr" role="alert">${esc(t)}</p>`;
  /** `full` is a whole screen on a phone (adding, reading); without it, a small sheet (options). */
  function show(html, full = false) { dlg().classList.toggle('tl-full', full); body().innerHTML = html; if (!dlg().open) dlg().showModal(); const m = $('.tw-main', body()); if (m) m.scrollTop = 0; }
  const close = () => { if (dlg().open) dlg().close(); else forget(); };
  const forget = () => { drawing++; tl.draft = null; tl.wz = null; tl.read = null; };
  const x = '<button type="button" class="tw-ic" data-td="close" aria-label="Close"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button>';
  const bar = (title, sub = '', back = '', more = '') => `<div class="tw-bar">${back ? `<button type="button" class="tw-ic tl-back" data-td="${back}" aria-label="Back"><i aria-hidden="true"></i></button>` : ''}<div><strong id="toolsTitle" tabindex="-1">${esc(title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${more}${x}</div>`;
  const dl = `<button type="button" class="tw-ic" data-td="download" aria-label="Download">${ic('download')}</button>`;
  const tbtn = (act, text, c = '', k = '') => `<button type="button" class="btn ${c}" data-td="${act}"${k ? ` data-k="${esc(k)}"` : ''}>${esc(text)}</button>`;
  const working = (t, sub = '') => show(`<div class="tl-work" role="status"><i></i><b id="toolsTitle">${esc(t)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`, true);
  const done = (title, sub, ...btns) => show(`<div class="tl-done"><i class="tl-mark ok">${ic('check')}</i><h2 id="toolsTitle" role="status">${esc(title)}</h2>${sub ? `<p class="muted">${esc(sub)}</p>` : ''}<div>${btns.join('')}</div></div>`, true);
  const fail = (e) => { const p = $('#toolsErr'); if (p && dlg().open) { p.textContent = e.message; p.scrollIntoView({ block: 'nearest' }); } else toast(e.message, 'err'); };
  const nameOf = (kind, part, week) => (kind === 'sp' ? `Week ${week} session plan` : isPaper(kind) ? `${kindName(kind)} - ${partName(kind, part)}` : kindName(kind));
  const classTabs = (all, now) => (all.length > 1 ? tabRow('data-td="cls" data-k', all.map((c) => [c, cls(c)]), now, 'Class') : '');
  const act2 = (act, icon, text, c = '') => `<button type="button" class="tl-act ${c}" data-td="${act}">${ic(icon)}${text}</button>`;
  async function guard(fn) { if (tl.busy) return; tl.busy = true; try { await fn(); } finally { tl.busy = false; } }

  /* ---------- adding a paper, one question at a time ---------- */
  /** `how`: new (or a replacement), or cover (the pages stay, only the cover changes). */
  function start(u, kind, part, how = 'new', prev = '') {
    const f = fileOf(u, kind, part), o = fileOf(u, kind, part === 't' ? 'g' : 't'), d = f?.details || {};
    const steps = [u.classes.length > 1 && 'cls', how === 'new' && 'file', part === 't' && 'time', part === 't' && !isCat(kind) && 'res', (part === 't' || (how === 'cover' && isCat(kind))) && 'ins'].filter(Boolean);
    tl.draft = null;
    tl.wz = { u, kind, part, how, prev, steps, i: 0, classes: (f || o)?.classes.filter((c) => u.classes.includes(c)) || [...u.classes], time: d.time || (isCat(kind) ? '1 HOUR' : '2 HOURS'), ins: d.ins || '', res: d.res || '', files: [], pages: null, err: '' };
    if (!tl.wz.classes.length) tl.wz.classes = [...u.classes];
    tl.wz.other = !TIMES.includes(tl.wz.time);
    step1();
  }
  const WHAT = { ct: 'questions', cg: 'Assessor Guide', pt: 'tasks', pg: 'checklist items' };
  const what = (w) => WHAT[w.kind[0] + w.part];
  const nice = (t) => t.toLowerCase();
  const baseLines = (w) => coverOf({ kind: w.kind, part: w.part, unitName: '', type: w.u.type, details: { ins: '', res: '' } }, '').items;
  function step1(focus = '#toolsTitle2') {
    const w = tl.wz, s = w.steps[w.i], last = w.i === w.steps.length - 1;
    const lineList = (key, ph, fixed) => `<ul class="tw-lines">${fixed.map((t) => `<li class="muted">${ic('check')}<span>${esc(t)}</span></li>`).join('')}${lines(w[key]).map((t, i) => `<li>${ic('check', 'ok')}<span>${esc(t)}</span><button type="button" class="tw-ic" data-td="delline" data-k="${i}" aria-label="Remove ${esc(t)}">${ic('close')}</button></li>`).join('')}</ul>
      <div class="tw-new"><input id="twNew" maxlength="300" autocomplete="off" placeholder="${ph}" aria-label="${ph}"><button type="button" class="btn" data-td="addline">Add</button></div>`;
    const [q, sub, field] = {
      cls: () => ['Which classes sit it?', '', `<div class="tw-picks">${w.u.classes.map((c) => `<label class="tw-pick"><input type="checkbox" name="cls" value="${esc(c)}"${w.classes.includes(c) ? ' checked' : ''}><span>${esc(cls(c))}</span></label>`).join('')}</div>`],
      file: () => [`Choose your ${what(w)}`, w.kind[0] === 'p' && w.part === 'g' ? 'The first and last pages are made for you.' : 'The cover is made for you.', w.files.length
        ? `<div class="tw-file">${ic('file')}<div><b>${esc(w.files.length > 1 ? `${w.files.length} files` : w.files[0].name)}</b><small>${esc(w.files.length > 1 ? w.files.map((f) => f.name).join(', ') : sizeOf(w.files[0].size))}</small></div><button type="button" class="tl-link" data-td="pick">Change</button></div>`
        : `<button type="button" class="tw-drop" data-td="pick">${ic('upload')}<span><b>Choose a file</b><small>PDF, Word or photos, up to 20 MB</small></span></button>`],
      time: () => ['How long is the paper?', '', `<div class="tw-picks two">${[...TIMES, 'other'].map((t) => `<label class="tw-pick"><input type="radio" name="time" value="${t}"${(t === 'other' ? w.other : !w.other && w.time === t) ? ' checked' : ''}><span>${t === 'other' ? 'Another time' : nice(t)}</span></label>`).join('')}</div>${w.other ? `<input id="twOther" maxlength="40" autocomplete="off" placeholder="For example, 50 minutes" aria-label="Time allowed" value="${esc(nice(w.time))}">` : ''}`],
      res: () => ['What do students need?', 'These are listed on the cover.', lineList('res', 'Add a resource', [])],
      ins: () => ['Any extra instructions?', '', lineList('ins', 'Add an instruction', baseLines(w))],
    }[s]();
    show(`${bar(kindName(w.kind, w.u), `${w.u.code} - ${low(partName(w.kind, w.part))}`, w.i || w.prev ? 'stepback' : '')}
      <div class="tw-steps" role="img" aria-label="Step ${w.i + 1} of ${w.steps.length}">${w.steps.map((_, i) => `<i${i <= w.i ? ' class="on"' : ''}></i>`).join('')}</div>
      <form id="toolsForm" class="tw-main" novalidate><div class="tw-q"><div><h2 id="toolsTitle2" tabindex="-1">${q}</h2>${sub ? `<p class="muted">${sub}</p>` : ''}</div>${field}${err(w.err)}</div><div class="tw-side" aria-hidden="true" id="twCover">${coverHtml(w)}</div></form>
      <div class="tw-foot"><button type="submit" form="toolsForm" class="btn primary">${!last ? 'Next' : w.classes.length > 1 ? 'Make the papers' : 'Make the paper'}</button></div>`, true);
    $(focus, body())?.focus({ preventScroll: true });
  }
  const sizeOf = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  /** The cover as it will be, beside the questions on a computer. */
  function coverHtml(w) {
    const c = coverOf({ kind: w.kind, part: w.part, unitName: w.u.name, type: w.u.type, series: tl.data.term.series, details: w }, w.classes[0] || 'Class');
    return `<div class="tw-cover"><img src="icons/rvnp-logo.png" alt="">${c.top.map((t) => `<b>${esc(t)}</b>`).join('')}${c.table ? `<table>${c.table.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>` : `${c.time ? `<b class="gap">${esc(c.time)}</b>` : ''}<strong>${c.heading}</strong><ol>${c.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>${c.res.length ? `<strong>RESOURCES REQUIRED</strong><ul>${c.res.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`}</div>`;
  }
  /** Keeps what was typed but not added yet, so nothing is lost by pressing Next. */
  function takeLine() { const el = $('#twNew'), w = tl.wz, s = w.steps[w.i]; if (!el?.value.trim()) return false; w[s] = [...lines(w[s]), el.value.trim()].join('\n').slice(0, 2000); el.value = ''; return true; }
  function next() {
    const w = tl.wz, s = w.steps[w.i]; w.err = '';
    if (s === 'cls' && !w.classes.length) w.err = 'Tick at least one class.';
    if (s === 'file' && !w.files.length) w.err = 'Choose a file first.';
    if (s === 'time' && !w.time.trim()) w.err = 'Type the time allowed.';
    if (w.err) { step1(); return; }
    takeLine();
    if (w.i < w.steps.length - 1) { w.i++; step1(); } else make();
  }
  /** One step back inside the window. False when there is nothing to go back to, so the window closes. */
  function stepBack() {
    if (!dlg().open || tl.busy) return false;
    if (tl.read?.note) { tl.read.note = false; drawRead(); return true; }
    const w = tl.wz; if (!w) return false;
    if (tl.draft) { tl.draft = null; drawing++; step1(); return true; }
    w.err = ''; takeLine();
    if (w.i) { w.i--; step1(); return true; }
    if (w.prev === 'add') { tl.wz = null; whatForm(unitOf(w.u.key) || w.u); return true; }
    return false;
  }
  /** What the trainer chose, checked before anything is made. */
  function takeFiles(files) {
    const w = tl.wz; if (!w || w.steps[w.i] !== 'file') return;
    const odd = files.find((f) => !/^image\//.test(f.type) && !/\.(pdf|docx?|jpe?g|png|webp|heic)$/i.test(f.name));
    if (odd) w.err = `${odd.name} is not a PDF, Word file or photo.`;
    else if (files.reduce((n, f) => n + f.size, 0) > MAX) w.err = 'That is over 20 MB. Use a smaller file or fewer photos.';
    else Object.assign(w, { files, pages: null, err: '' });
    step1();
  }
  const make = () => guard(async () => {
    const w = tl.wz, n = w.classes.length, title = n > 1 ? `Making ${n} papers` : 'Making the paper'; working(title);
    try {
      if (!w.pages) { const f0 = fileOf(w.u, w.kind, w.part); w.pages = w.how === 'cover' ? await ownPages((await bytesOf(f0.id, f0.classes[0])).bytes, f0.details) : await toPages(w.files); }
      const spec = { kind: w.kind, part: w.part, unitName: w.u.name, type: w.u.type, series: tl.data.term.series, details: w }, made = [];
      for (const c of w.classes) made.push([c, await build(spec, c, w.pages)]);
      if (tl.wz !== w || !dlg().open) return;
      tl.draft = { made }; preview(w.classes[0]);
    } catch (e) { if (tl.wz !== w) return; w.err = e.message; if (!w.pages && w.how === 'new') w.i = w.steps.indexOf('file'); step1(); }
  });
  /** The finished paper, page by page, before it is saved. */
  async function preview(c) {
    const w = tl.wz, made = tl.draft.made.find(([m]) => m === c)[1], n = w.classes.length;
    show(`${bar(kindName(w.kind, w.u), `${w.u.code} - ${low(partName(w.kind, w.part))}`, 'stepback', dl)}${classTabs(w.classes, c)}<div class="tl-pages" id="toolsPages" tabindex="0" role="region" aria-label="The finished paper"></div>${err()}
      <div class="tw-foot">${tbtn('stepback', 'Change')}${tbtn('save', n > 1 ? `Save for ${n} classes` : 'Save', 'primary')}</div>`, true);
    tl.shown = { bytes: made.bytes, name: fileName(w.kind, w.part, 0, c, '.pdf', w.u), mime: 'application/pdf', c };
    await drawPages(made.bytes);
  }
  const savePaper = (b) => guard(async () => {
    const w = tl.wz, { made } = tl.draft, was = b.textContent, was2 = $$('.btn', body()); was2.forEach((el) => { el.disabled = true; }); b.textContent = 'Saving…';
    try {
      await save({ u: w.u, kind: w.kind, part: w.part, classes: w.classes, details: { time: w.part === 't' ? w.time.trim().toUpperCase() : '', ins: w.ins, res: w.res, lead: made[0][1].lead, tail: made[0][1].tail }, blobs: made.map(([c, m]) => [c, new Blob([m.bytes], { type: 'application/pdf' })]), tell: (i, n) => { if (n > 1) b.textContent = `Saving ${i} of ${n}…`; } });
      await render();
      const u = unitOf(w.u.key), k = w.kind; tl.wz = null; tl.draft = null;
      if (!u) { close(); toast('Saved in your Google Drive', 'ok'); return; }
      const miss = ['t', 'g'].find((p) => !fileOf(u, k, p)), id = `${u.key}::${k}`;
      if (miss) done(`${kindName(k, u)} ${low(partName(k, w.part))} saved`, `Next, add its ${low(partName(k, miss))}.`, tbtn('nextpart', `Add the ${low(partName(k, miss))}`, 'primary', `${id}::${miss}`), tbtn('close', 'Later', 'ghost'));
      else done(`${kindName(k, u)} is complete`, 'Send it to the Internal Assessment Officer to approve.', tbtn('sendnow', 'Send now', 'primary', id), tbtn('close', 'Later', 'ghost'));
    } catch (e) { was2.forEach((el) => { el.disabled = false; }); b.textContent = was; fail(e); }
  });
  const send = (u, k) => guard(async () => {
    try { need(await api('toolSend', { unit: u.key, kind: k })); await render(); done(`${kindName(k, u)} sent`, 'You will see here when it is approved or returned.', tbtn('close', 'Done', 'primary')); }
    catch (e) { close(); toast(e.message, 'err'); }
  });
  /** What is not in yet for one unit, to choose what to add. */
  function whatForm(u) {
    const rows = [];
    for (const [k, name] of papersOf(u)) { if (u.checks[k]) continue; const p = ['t', 'g'].find((q) => !fileOf(u, k, q)); if (p) rows.push(['nextpart', `${u.key}::${k}::${p}`, name, partName(k, p) + (k === 'c4' ? ', only if needed' : '')]); }
    if (!fileOf(u, 'lp')) rows.push(['addlp', u.key, 'Learning plan', '']);
    if (weeksIn(u) < WEEKS) rows.push(['addsp', u.key, 'Session plans', `${weeksIn(u)} of ${WEEKS} weeks are in`]);
    show(`${bar('Add a document')}<div class="tw-main"><div class="tw-q"><h2 id="toolsTitle2" tabindex="-1">What are you adding?</h2>${tl.data.units.length > 1 ? `<label for="twUnit">Unit<select id="twUnit">${tl.data.units.map((v) => `<option value="${esc(v.key)}"${v.key === u.key ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : `<p>${esc(u.name)}</p>`}
      <div class="tw-what">${rows.map(([a, k, t, s]) => `<button type="button" class="tl-act" data-td="${a}" data-k="${esc(k)}">${ic('plus')}<span>${esc(t)}${s ? `<small>${esc(s)}</small>` : ''}</span></button>`).join('') || '<p class="muted">Everything for this unit is in.</p>'}</div></div></div>`, true);
    tl.adding = u.key;
  }

  /* ---------- plans ---------- */
  /** The file chooser; `then` gets the files. */
  function choose(accept, many, then) {
    let el = $('#toolsFile'); el?.remove();
    el = document.createElement('input'); el.type = 'file'; el.id = 'toolsFile'; el.hidden = true; el.accept = accept; el.multiple = many;
    el.addEventListener('change', () => { const fs = [...el.files]; if (fs.length) then(fs); });
    document.body.appendChild(el); el.click();
  }
  /** A plan is saved as it is, so choosing the file is the only step. */
  function plan(u, kind, week = 0) {
    if (googleOn() && !Google.connected('staff')) { connectGoogle().then((ok) => { if (ok) { toast('Google is connected. Now choose the file.', 'ok'); draw(); } }); return; }
    choose('.pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,application/pdf,image/*', false, ([file]) => guard(async () => {
      if (file.size > MAX) { close(); toast('That file is over 20 MB.', 'err'); return; }
      working('Saving to your Google Drive');
      try {
        await save({ u, kind, part: 'f', week, classes: u.classes, details: {}, blobs: [['', file]], ext: extOf(file), mime: file.type || 'application/octet-stream' });
        await render();
        const v = unitOf(u.key), gap = kind === 'sp' && v && Array.from({ length: WEEKS }, (_, i) => i + 1).find((n) => !fileOf(v, 'sp', 'f', n));
        if (gap) done(`Week ${week} saved`, `${weeksIn(v)} of ${WEEKS} weeks are in.`, tbtn('addweek', `Add week ${gap}`, 'primary', `${u.key}::${gap}`), tbtn('close', 'Later', 'ghost')); else { close(); toast(kind === 'sp' ? 'All session plans are in' : 'Learning plan saved', 'ok'); }
      } catch (e) { close(); toast(e.message, 'err'); }
    }));
  }

  /* ---------- reading ---------- */
  let drawing = 0;
  async function drawPages(bytes, el = $('#toolsPages'), mine = ++drawing) {
    if (!el) return;
    el.innerHTML = '<div class="tl-sk tl-sheet" role="status"><span class="sr">Opening</span></div>';
    try {
      const lib = await Imports.pdfLib(), pdf = await lib.getDocument({ data: bytes.slice(0) }).promise, w = el.clientWidth - 24;
      if (mine !== drawing) { pdf.destroy(); return; }
      el.innerHTML = '';
      for (let n = 1; n <= pdf.numPages && mine === drawing; n++) {
        const p = await pdf.getPage(n), v = p.getViewport({ scale: 1 }), s = Math.min(w, 640) / v.width * Math.min(2, window.devicePixelRatio || 1), vp = p.getViewport({ scale: s }), cv = document.createElement('canvas');
        cv.width = vp.width; cv.height = vp.height; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', `Page ${n} of ${pdf.numPages}`);
        const pg = document.createElement('div'); pg.className = 'tl-page'; pg.append(cv);
        if (pdf.numPages > 1) { const no = document.createElement('small'); no.textContent = `${n} of ${pdf.numPages}`; no.setAttribute('aria-hidden', 'true'); pg.append(no); }
        el.appendChild(pg); await p.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      }
      pdf.destroy();
    } catch (e) { if (mine === drawing) el.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
  }
  const changedNote = '<p class="tl-note">This file was changed in Google Drive after it was saved here.</p>';
  /** Opens a saved document: PDFs and pictures here, anything else as a download. */
  async function open(f, c = f.classes[0], label = '') {
    const all = isPaper(f.kind) ? f.classes : [];
    working('Opening');
    try {
      const got = await bytesOf(f.id, c || '');
      if (!dlg().open) return;
      if (!/pdf/.test(got.mime) && !/^image\//.test(got.mime)) { close(); download(got.name, got.bytes, got.mime); toast('Downloaded', 'ok'); return; }
      const name = label || nameOf(f.kind, f.part, f.week);
      show(`${bar(name, '', '', dl)}${classTabs(all, c)}${got.changed ? changedNote : ''}<div class="tl-pages" id="toolsPages" tabindex="0" role="region" aria-label="${esc(name)}"></div>`, true);
      tl.shown = { ...got, f, label, c };
      if (/pdf/.test(got.mime)) await drawPages(got.bytes); else picture(got, name, $('#toolsPages'));
    } catch (e) { close(); toast(e.message, 'err'); }
  }
  function picture(got, name, el) { const im = new Image(), url = URL.createObjectURL(new Blob([got.bytes], { type: got.mime })); im.alt = name; im.onload = im.onerror = () => URL.revokeObjectURL(url); im.src = url; el.replaceChildren(im); }

  /* ---------- checking (the Internal Assessment Officer) ---------- */
  const wide = () => matchMedia('(min-width: 1000px)').matches;
  function read(id) {
    const q = tl.queue.find((i) => i.id === id); if (!q) { close(); return; }
    tl.read = { q, part: 't', c: q.files[0]?.classes[0], got: new Map(), note: false }; drawRead();
  }
  /** Both parts side by side on a computer, one at a time on a phone. */
  async function drawRead() {
    const r = tl.read, { q } = r, both = wide(), parts = both ? q.files : q.files.filter((f) => f.part === r.part), classes = q.files[0]?.classes || [], mine = ++drawing;
    show(`${bar(`${q.unitCode} - ${kindName(q.kind, q)}`, q.trainer, '', both ? '' : dl)}${both ? '' : tabRow('data-td="part" data-k', q.files.map((f) => [f.part, partName(q.kind, f.part)]), r.part, 'Part')}${classTabs(classes, r.c)}
      <div class="tw-pair">${parts.map((f) => `<div>${both ? `<h3>${partName(q.kind, f.part)}</h3>` : ''}<div class="tl-pages" data-part="${f.part}" tabindex="0" role="region" aria-label="${partName(q.kind, f.part)}"><div class="tl-sk tl-sheet"></div></div></div>`).join('')}</div>${err()}
      <div class="tw-foot">${tbtn('note', 'Return', 'danger-text')}${tbtn('approve', 'Approve', 'primary')}</div>`, true);
    tl.shown = null;
    await Promise.all(parts.map(async (f) => {
      const el = $(`.tl-pages[data-part="${f.part}"]`, body());
      try {
        const c = f.classes.includes(r.c) ? r.c : f.classes[0], key = `${f.id}|${c}`;
        if (!r.got.has(key)) r.got.set(key, await bytesOf(f.id, c));
        const got = r.got.get(key); if (mine !== drawing || !el.isConnected) return;
        if (!both) tl.shown = got;
        if (got.changed) el.insertAdjacentHTML('beforebegin', changedNote);
        await drawPages(got.bytes, el, mine);
        if (mine === drawing) tl.seen.add(seenKey(f));
      } catch (e) { if (el.isConnected) el.innerHTML = `<p class="err-text">${esc(e.message)}</p>`; }
    }));
  }
  function noteForm() {
    tl.read.note = true; drawing++;
    const { q } = tl.read;
    show(`${bar(`${q.unitCode} - ${kindName(q.kind, q)}`, q.trainer, 'stepback')}<div class="tw-main"><div class="tw-q"><h2><label for="tlNote">What should change?</label></h2><textarea id="tlNote" rows="5" maxlength="1000"></textarea>${err()}</div></div><div class="tw-foot">${tbtn('sendback', 'Return it', 'danger')}</div>`, true);
    $('#tlNote').focus();
  }
  const decide = (b, given) => guard(async () => {
    const { q } = tl.read; b.disabled = true;
    try { need(await api('toolDecide', { id: q.id, sentAt: q.sentAt, ...given })); } catch (e) { b.disabled = false; fail(e); return; }
    tl.read = null; drawing++; await render();
    const n = tl.queue?.[0];
    done(`${q.unitCode} - ${kindName(q.kind, q)} ${given.approve ? 'approved' : 'returned'}`, n ? `Next: ${n.unitCode} - ${kindName(n.kind, n)}, ${n.trainer}` : 'That was the last one.', n ? tbtn('nextread', 'Next paper', 'primary', n.id) : '', tbtn('close', 'Back to the list', n ? 'ghost' : 'primary'));
  });

  /* ---------- options ---------- */
  function options(u, kind, part = 'f', week = 0) {
    const f = fileOf(u, kind, part, week), st = u.checks[kind]?.status, cover = isPaper(kind) && !(kind[0] === 'p' && part === 'g');
    tl.opt = { u, kind, part, week, f };
    show(`${bar(isPaper(kind) ? partName(kind, part) : nameOf(kind, part, week), `${isPaper(kind) ? `${u.code} - ${kindName(kind, u)}` : u.code}, saved ${fmtShort(f.at)}${f.files.length && f.files.every((i) => i.backedUp) ? ' and backed up' : ''}`)}
      ${st === 'approved' || st === 'sent' ? `<p class="tl-note">${st === 'approved' ? 'This is approved.' : 'This is with the Assessment Officer.'} If you change it, you send it again.</p>` : ''}
      <div>${act2('open', 'file', 'Open')}${cover ? act2('cover', 'edit', 'Change the cover') : ''}${act2('replace', 'swap', 'Replace the file')}${act2('remove', 'trash', 'Remove', 'danger-text')}</div>`);
  }
  function removeForm() {
    const o = tl.opt;
    show(`${bar(`Remove this ${low(isPaper(o.kind) ? partName(o.kind, o.part) : kindName(o.kind))}?`)}<p>It goes to the bin in your Google Drive, where you can get it back for 30 days.</p>${err()}<div class="tw-two">${tbtn('close', 'Keep it')}${tbtn('doremove', 'Remove', 'danger')}</div>`);
  }
  const fromKey = (k) => { const [key, ...rest] = k.split('::'); return [unitOf(key), ...rest]; };
  async function onDialog(b) {
    const act = b.dataset.td, k = b.dataset.k, o = tl.opt, w = tl.wz;
    if (act === 'close') close();
    else if (act === 'download') { if (tl.shown) download(tl.shown.name, tl.shown.bytes, tl.shown.mime); }
    else if (act === 'cls') { if (tl.busy) return; if (tl.read) { tl.read.c = k; await drawRead(); } else if (tl.draft) await preview(k); else await open(tl.shown.f, k, tl.shown.label); $$('[data-td="cls"]', body()).find((i) => i.dataset.k === k)?.focus({ preventScroll: true }); }
    else if (act === 'part') { tl.read.part = k; drawRead(); $(`[data-td="part"][data-k="${k}"]`, body())?.focus({ preventScroll: true }); }
    else if (act === 'stepback') { if (!stepBack()) close(); }
    else if (act === 'pick') choose('.pdf,.doc,.docx,.png,.jpg,.jpeg,application/pdf,image/*', true, takeFiles);
    else if (act === 'addline') { takeLine(); step1('#twNew'); }
    else if (act === 'delline') { const s = w.steps[w.i], l = lines(w[s]); l.splice(Number(k), 1); w[s] = l.join('\n'); step1('#twNew'); }
    else if (act === 'save') await savePaper(b);
    else if (act === 'nextpart') { const [u, kind, part] = fromKey(k); start(u, kind, part, 'new', tl.adding ? 'add' : ''); }
    else if (act === 'sendnow') { const [u, kind] = fromKey(k); b.disabled = true; await send(u, kind); }
    else if (act === 'addlp') plan(unitOf(k), 'lp');
    else if (act === 'addsp') { close(); openDoc(k, 'sp'); }
    else if (act === 'addweek') { const [u, n] = fromKey(k); plan(u, 'sp', Number(n)); }
    else if (act === 'open') await open(o.f);
    else if (act === 'cover') start(o.u, o.kind, o.part, 'cover');
    else if (act === 'replace') { if (isPaper(o.kind)) start(o.u, o.kind, o.part); else plan(o.u, o.kind, o.week); }
    else if (act === 'remove') removeForm();
    else if (act === 'doremove') await guard(async () => { b.disabled = true;
      try { const r = need(await api('toolRemove', { id: o.f.id })); if (googleOn() && Google.connected('staff')) for (const id of r.unused) Google.trash('staff', id).catch(() => {}); close(); toast('Removed', 'ok'); await render(); }
      catch (e) { b.disabled = false; fail(e); } });
    else if (act === 'note') noteForm();
    else if (act === 'sendback') { const note = $('#tlNote').value.trim(); if (note) await decide(b, { note }); else fail(new Error('Write what should change.')); }
    else if (act === 'nextread') read(k);
    else if (act === 'approve') {
      const left = tl.read.q.files.filter((f) => !tl.seen.has(seenKey(f)));
      if (left.length && !b.dataset.sure) { fail(new Error(`You have not opened the ${left.map((f) => low(partName(f.kind, f.part))).join(' and the ')}.`)); b.dataset.sure = '1'; b.textContent = 'Approve anyway'; return; }
      await decide(b, { approve: true });
    }
  }
  function onInput(e) {
    const t = e.target, w = tl.wz, p = $('#toolsErr'); if (p) p.textContent = '';
    if (t.id === 'twUnit') { whatForm(unitOf(t.value)); $('#twUnit').focus(); return; }
    if (!w) return;
    if (t.name === 'cls') w.classes = $$('[name="cls"]', body()).filter((i) => i.checked).map((i) => i.value);
    else if (t.name === 'time') { const was = w.other; w.other = t.value === 'other'; w.time = w.other ? '' : t.value; if (w.other || was) { step1(w.other ? '#twOther' : '[name="time"]:checked'); return; } }
    else if (t.id === 'twOther') w.time = t.value.toUpperCase();
    else return;
    w.err = ''; $('#twCover').innerHTML = coverHtml(w);
  }
  function openDoc(key, kind) {
    tl.from = tl.unit ? 'unit' : 'list'; tl.unit = key; tl.doc = kind; scrollTo(0, 0); step(); draw();
  }
  async function onClick(b) {
    const act = b.dataset.ta, k = b.dataset.k, u = unitNow();
    if (act === 'trainer') { Object.assign(tl, { trainer: k, unit: '', doc: '', data: null }); scrollTo(0, 0); step(); await render(); }
    else if (act === 'unit') { tl.unit = k; tl.doc = ''; tl.tab = 'cats'; scrollTo(0, 0); step(); draw(); }
    else if (act === 'doc') openDoc(...k.split('::'));
    else if (act === 'back') { if (history.state?.in) history.back(); else back(); }
    else if (act === 'connect') { if (await connectGoogle()) draw(); }
    else if (act === 'add') whatForm(unitOf(tl.adding) || tl.data.units[0]);
    else if (act === 'lp') plan(fromKey(k)[0], 'lp');
    else if (act === 'lpopts') options(u, 'lp');
    else if (act === 'lpopen') await open(fileOf(u, 'lp'));
    else if (act === 'week') plan(u, 'sp', Number(k));
    else if (act === 'weekopts') options(u, 'sp', 'f', Number(k));
    else if (act === 'weekopen') await open(fileOf(u, 'sp', 'f', Number(k)));
    else if (act === 'up') start(u, tl.doc, k);
    else if (act === 'options') options(u, tl.doc, k);
    else if (act === 'open') await open(fileOf(u, tl.doc, k));
    else if (act === 'send') { b.disabled = true; await send(u, k); b.disabled = false; }
    else if (act === 'unsend') await guard(async () => { b.disabled = true; try { need(await api('toolUnsend', { unit: u.key, kind: k })); toast(`${kindName(k, u)} is back with you`, 'ok'); } catch (e) { toast(e.message, 'err'); } await render(); });
    else if (act === 'read') read(k);
  }
  /** Opening a trainer, a unit or a document is a step the phone's Back button can undo. */
  const step = () => history.pushState({ tab: 'tools', in: true }, '');
  function back() {
    if (tl.doc) { tl.doc = ''; if (tl.from === 'list') tl.unit = ''; } else if (tl.unit && unitNow()) tl.unit = ''; else if (tl.mode === 'all' && tl.trainer) { tl.trainer = ''; tl.data = null; } else return false;
    if (have()) draw(); else render(); scrollTo(0, 0); return true;
  }
  function wire() {
    box().addEventListener('click', (e) => {
      const m = e.target.closest('[data-tm]'), s = e.target.closest('[data-ts]'), t = e.target.closest('[data-tt]'), b = e.target.closest('[data-ta]');
      if (m) { Object.assign(tl, { mode: m.dataset.tm, trainer: '', unit: '', doc: '', data: null }); render(); }
      else if (s) { Object.assign(tl, { sub: s.dataset.ts, unit: '', doc: '' }); if (have()) draw(); } else if (t) { tl.tab = t.dataset.tt; draw(); }
      else if (e.target.closest('[data-act="reload"]')) render(); else if (b) onClick(b);
    });
    box().addEventListener('input', (e) => { if (e.target.id !== 'toolsSearch') return; tl.q = e.target.value; const at = e.target.selectionStart, tmp = document.createElement('div'); tmp.innerHTML = allHtml(); $('#toolsAll').replaceWith(tmp.querySelector('#toolsAll')); e.target.setSelectionRange(at, at); });
    dlg().addEventListener('click', (e) => { const b = e.target.closest('[data-td]'); if (b) onDialog(b); });
    dlg().addEventListener('input', onInput);
    dlg().addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'twNew') { e.preventDefault(); if (takeLine()) step1('#twNew'); } });
    dlg().addEventListener('submit', (e) => { e.preventDefault(); if (tl.wz) next(); });
    dlg().addEventListener('dragover', (e) => { if (tl.wz) e.preventDefault(); });
    dlg().addEventListener('drop', (e) => { if (!tl.wz) return; e.preventDefault(); const f = [...e.dataTransfer.files]; if (f.length) takeFiles(f); });
    dlg().addEventListener('close', () => { forget(); if (!tl.busy) tl.shown = null; });
    count();
  }
  function reset() { Object.assign(tl, { mode: '', sub: 'todo', trainer: '', unit: '', doc: '', adding: '', data: null, all: null, queue: null, q: '', tab: 'cats' }); tl.seen.clear(); folders.clear(); Object.assign(counts, { check: 0, returned: 0 }); }
  /** For the Trainer POE: opens one of the files it picked up from here, and gives its bytes for the bundle. */
  const openById = (t) => open({ id: t.id, kind: 'lp', part: 'f', classes: [t.cls] }, t.cls, t.label);
  return { render, wire, back, stepBack, count, reset, openFor: openById, bytesOf, build, toPages, ownPages };
})();
