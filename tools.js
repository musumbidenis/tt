/* Tools tab: a trainer's learning plan, session plans, CATs and practicals.
 *  - Trainers upload the questions (or answers, tasks, items) only. The cover page is made here, on the device, from the
 *    department's template, once for each class the paper is for.
 *  - The finished file goes into the trainer's own Google Drive: The Ark / Teaching Tools / <term> / <unit> /
 *    1 Plans, 2 CATs or 3 Practicals. The backup account copies it from there (the Drive bridge).
 *  - A CAT or practical with both its parts goes to the Internal Assessment Officer, who approves or returns it.
 *  - The HOD, MIS Officer and Internal Assessment Officer can open any trainer's.
 * Uses app.js (api, $, $$, esc, toast, hasRole, me, state, fmtTime, download, connectGoogle), google.js, imports.js (pdf reader),
 * tables.js (plural) and vendor/pdf-lib, which is loaded the first time a cover is made. */
'use strict';

const Tools = (() => {
  const PAPERS = [['c1', 'CAT 1'], ['c2', 'CAT 2'], ['c3', 'CAT 3'], ['c4', 'Supplementary CAT'], ['p1', 'Practical 1'], ['p2', 'Practical 2'], ['p3', 'Practical 3']];
  const TIMES = ['30 MINUTES', '45 MINUTES', '1 HOUR', '1 HOUR 30 MINUTES', '2 HOURS', '2 HOURS 30 MINUTES', '3 HOURS', '4 HOURS'];
  const WEEKS = 12, MAX = 20 * 1024 * 1024, PER_UNIT = 14;   // learning plan, session plans, and two parts for each paper; the Supplementary CAT is only for when it is needed
  const GROUPS = [['plans', 'Plans', 2], ['cats', 'CATs', 6], ['pracs', 'Practicals', 6]];
  const isCat = (k) => k[0] === 'c', isPaper = (k) => /^[cp]\d$/.test(k);
  const kindName = (k) => (k === 'lp' ? 'Learning plan' : k === 'sp' ? 'Session plan' : PAPERS.find((p) => p[0] === k)[1]);
  const partName = (k, part) => (isCat(k) ? (part === 't' ? 'Question paper' : 'Marking scheme') : (part === 't' ? 'Practical paper' : 'Observation checklist'));
  const WHAT = { ct: ['questions only', 'Choose the questions'], cg: ['answers and marks only', 'Choose the answers'], pt: ['tasks only', 'Choose the tasks'], pg: ['items to be evaluated only', 'Choose the items'] };
  const cls = (code) => String(code || '').replace(/^ICT\s+(?=\S*\d)/i, '');   // "ICT L6CS-25SA" is "L6CS-25SA" on a paper
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);

  const tl = { mode: '', trainer: '', unit: '', tab: 'plans', data: null, all: null, queue: null, q: '', seq: 0, busy: false, draft: null, kept: null, seen: new Set() };
  const ic = (n, c = '') => `<svg class="i ${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const go = '<i class="tl-go" aria-hidden="true"></i>';
  const box = () => $('#tools'), dlg = () => $('#toolsDialog'), body = () => $('#toolsDialogBody');
  const office = () => ['HOD', 'MIS', 'IAO'].some(hasRole);
  const modes = () => [hasRole('IAO') && ['check', 'To check'], hasRole('TRAINER') && ['mine', 'My units'], office() && ['all', 'All trainers']].filter(Boolean);
  const unitNow = () => (tl.data?.units || []).find((u) => u.key === tl.unit) || null;
  const fileOf = (u, kind, part = 'f') => u.files.find((f) => f.kind === kind && f.part === part);
  const need = (r) => { if (!r?.ok) throw new Error(r?.error || 'The server did not answer'); return r; };
  const googleOn = () => typeof Google !== 'undefined' && Google.on();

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
  const skeleton = () => `<div class="tl-list" role="status"><span class="sr">Loading</span>${'<div class="tl-sk"></div>'.repeat(3)}</div>`;
  const have = () => (tl.mode === 'check' ? tl.queue : tl.mode === 'all' && !tl.trainer ? tl.all : tl.data);
  function head() {
    const ms = modes();
    return `<div class="poe-head"><div class="msec-head"><h2>Tools</h2><button type="button" class="btn small ghost" data-act="reload">Refresh</button></div>
      ${ms.length > 1 ? `<div class="view-tabs" id="toolsMode" role="group" aria-label="Show">${ms.map(([m, l]) => `<button type="button" data-tm="${m}" aria-pressed="${tl.mode === m}">${l}${m === 'check' && counts.check ? ` <span class="n">${counts.check}</span>` : ''}</button>`).join('')}</div>` : ''}
      <p class="help">${tl.mode === 'check' ? 'CATs and practicals trainers have sent. Open both parts, then approve, or return with a note.'
    : 'Upload the questions only. The app makes the cover page and saves the finished paper in the trainer\'s own Google Drive, in The Ark - Teaching Tools. Only the trainer, the HOD, the MIS Officer and the Internal Assessment Officer can open them.'}</p></div>`;
  }
  function draw() {
    const at = document.activeElement?.closest?.('#tools [data-k], #tools [data-tt]'), keep = at && (at.dataset.k ? `[data-k="${CSS.escape(at.dataset.k)}"]` : `[data-tt="${at.dataset.tt}"]`);
    const u = unitNow();
    box().innerHTML = head() + (tl.mode === 'check' ? queueHtml() : tl.mode === 'all' && !tl.trainer ? allHtml() : u ? unitHtml(u) : unitsHtml());
    if (keep) box().querySelector(keep)?.focus({ preventScroll: true });
  }
  const pill = (text, c) => `<span class="pill ${c}">${esc(text)}</span>`;
  const bar = (n, of) => `<span class="tl-bar" aria-hidden="true"><i style="width:${of ? Math.round(n / of * 100) : 0}%"></i></span>`;

  function allHtml() {
    const q = tl.q.trim().toLowerCase(), list = tl.all.trainers || [];
    if (!tl.all.term) return noTerm();
    const shown = list.filter((t) => !q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q));
    return `<input type="search" id="toolsSearch" placeholder="Search a trainer" value="${esc(tl.q)}" aria-label="Search a trainer">
      <div class="tl-list" id="toolsAll">${shown.length ? shown.map((t) => { const of = t.units * PER_UNIT;
    return `<button type="button" class="tl-row" data-ta="trainer" data-k="${esc(t.code)}"><span><b>${esc(t.name)}</b>${bar(t.done, of)}<small>${t.done} of ${of} files - ${plural(t.units, 'unit')}</small>
      ${t.sent || t.approved || t.returned ? `<span class="tl-pills">${t.sent ? pill(`${t.sent} waiting`, 'pending') : ''}${t.approved ? pill(`${t.approved} approved`, 'synced') : ''}${t.returned ? pill(`${t.returned} returned`, 'rejected') : ''}</span>` : ''}</span>${go}</button>`; }).join('') : '<p class="muted">No trainer matches that.</p>'}</div>`;
  }
  const noTerm = () => '<div class="card notice"><h2>No active term</h2><p>Tools follow the active term.</p></div>';
  /** The way back and the name of what is open, on one line. */
  const topBar = (to, name, sub = '') => `<div class="tl-top"><button type="button" class="tl-back" data-ta="back" data-k="back" aria-label="Back to ${esc(to)}"><i aria-hidden="true"></i></button><div><h2 class="tl-name">${esc(name)}</h2>${sub ? `<p class="muted">${esc(sub)}</p>` : ''}</div></div>`;
  const inGroup = (u, g) => {
    if (g === 'plans') return (fileOf(u, 'lp') ? 1 : 0) + (u.files.some((f) => f.kind === 'sp') ? 1 : 0);
    return u.files.filter((f) => isPaper(f.kind) && f.kind !== 'c4' && isCat(f.kind) === (g === 'cats')).length;
  };
  const inUnit = (u) => GROUPS.reduce((n, [g]) => n + inGroup(u, g), 0);
  /** Files are saved in the trainer's own Drive, so it has to be connected before the first upload. */
  const connectCard = () => (tl.data?.canUpload && googleOn() && !Google.connected('staff')
    ? '<div class="card tl-connect"><div><b>Connect your Google Drive</b><p class="muted">Your papers are saved there. You do this once.</p></div><button type="button" class="btn primary" data-ta="connect" data-k="connect">Connect Google</button></div>' : '');
  function unitsHtml() {
    if (!tl.data.term) return noTerm();
    const us = tl.data.units, top = tl.mode === 'all' ? topBar('all trainers', tl.data.trainer.name) : '';
    if (!us.length) return top + '<div class="card notice"><h2>No units this term</h2><p>Units in the loading show here.</p></div>';
    return `${top}${connectCard()}<div class="tl-list">${us.map((u) => {
      const back = Object.values(u.checks).filter((c) => c.status === 'returned').length, send = PAPERS.filter(([k]) => ready(u, k) && !u.checks[k]).length;
      return `<button type="button" class="tl-row" data-ta="unit" data-k="${esc(u.key)}"><span><b>${esc(u.name)}</b><small>${esc(u.code)} - ${esc(u.classes.map(cls).join(', '))}</small>${bar(inUnit(u), PER_UNIT)}<small>${GROUPS.map(([g, l, of]) => `${l} ${inGroup(u, g)}/${of}`).join(' - ')}</small>
        ${back || send ? `<span class="tl-pills">${back ? pill(`${back} returned`, 'rejected') : ''}${send ? pill(`${send} ready to send`, 'pending') : ''}</span>` : ''}</span>${go}</button>`;
    }).join('')}</div>`;
  }
  const ready = (u, k) => !!(fileOf(u, k, 't') && fileOf(u, k, 'g'));
  /** One document, as one row to tap: upload it when it is missing, open it or change it when it is there. */
  function docRow(u, kind, part, label) {
    const f = fileOf(u, kind, part), key = `${kind}.${part}`;
    if (!f) return tl.data.canUpload ? `<button type="button" class="tl-doc" data-ta="up" data-k="${key}">${ic('upload', 'tl-no')}<span><b>${esc(label)}</b></span><em>Upload</em></button>`
      : `<div class="tl-doc"><i class="tl-gap" aria-hidden="true"></i><span><b>${esc(label)}</b><small>Not in yet</small></span></div>`;
    const some = isPaper(kind) && f.classes.length < u.classes.length ? ` - ${f.classes.map(cls).join(', ')} only` : '';
    return `<button type="button" class="tl-doc" data-ta="${tl.data.canUpload ? 'options' : 'open'}" data-k="${key}">${ic('check', 'tl-ok')}<span><b>${esc(label)}</b><small>Saved ${esc(fmtShort(f.at) + some)}</small></span>${go}</button>`;
  }
  /** The weeks of the term in one block: a tick for the plans that are in, and the gaps to tap. */
  function weeksHtml(u) {
    const by = new Map(u.files.filter((f) => f.kind === 'sp').map((f) => [f.week, f])), can = tl.data.canUpload;
    return `<div class="card tl-card"><div class="tl-head"><h3>Session plans</h3><small class="muted">${by.size} of ${WEEKS} weeks</small></div>
      <div class="tl-weeks">${Array.from({ length: WEEKS }, (_, i) => i + 1).map((w) => { const f = by.get(w);
    return `<button type="button" class="${f ? 'in' : ''}" data-ta="${f ? (can ? 'options' : 'open') : 'up'}" data-k="sp.f.${w}"${f || can ? '' : ' disabled'} aria-label="Week ${w}, ${f ? 'saved' : can ? 'upload' : 'not in yet'}">${f ? ic('check') : ''}<b>${w}</b></button>`; }).join('')}</div>
      ${can && by.size < WEEKS ? '<p class="muted small tl-by">Tap a week to upload its plan.</p>' : ''}</div>`;
  }
  function paperState(u, k) {
    const t = fileOf(u, k, 't'), g = fileOf(u, k, 'g'), c = u.checks[k];
    if (!t && !g) return ['', ''];
    if (!t || !g) return [`${partName(k, t ? 'g' : 't')} missing`, 'pending'];
    if (c?.status === 'approved') return ['Approved', 'synced'];
    if (c?.status === 'sent') return ['With the Assessment Officer', 'locked'];
    if (c?.status === 'returned') return ['Returned', 'rejected'];
    return ['Ready to send', 'pending'];
  }
  function unitHtml(u) {
    const can = tl.data.canUpload;
    let x = `${topBar(tl.mode === 'all' ? tl.data.trainer.name : 'my units', u.name, `${u.code} - ${u.classes.map(cls).join(', ')}`)}
      <div class="tl-tabs" role="group" aria-label="Show">${GROUPS.map(([g, l, of]) => `<button type="button" data-tt="${g}" aria-pressed="${tl.tab === g}">${l} <span>${inGroup(u, g)}/${of}</span></button>`).join('')}</div>${connectCard()}<div class="tl-cards">`;
    if (tl.tab === 'plans') return x + `<div class="card tl-card">${docRow(u, 'lp', 'f', 'Learning plan')}</div>${weeksHtml(u)}</div>`;
    x += PAPERS.filter(([k]) => isCat(k) === (tl.tab === 'cats')).map(([k, label]) => {
      const [s, c] = paperState(u, k), ch = u.checks[k], send = can && ready(u, k) && (!ch || ch.status === 'returned');
      return `<div class="card tl-card"><div class="tl-head"><h3>${label}</h3>${s ? pill(s, c) : k === 'c4' ? '<small class="muted">Only if needed</small>' : ''}</div>
        ${ch?.status === 'returned' ? `<p class="tl-note"><b>${esc(ch.by || 'Assessment Officer')}:</b> ${esc(ch.note)}</p>` : ''}${ch?.status === 'approved' ? `<p class="muted small tl-by">By ${esc(ch.by)}, ${esc(fmtTime(ch.at))}</p>` : ''}
        ${docRow(u, k, 't', partName(k, 't'))}${docRow(u, k, 'g', partName(k, 'g'))}
        ${send ? `<button type="button" class="btn primary tl-wide" data-ta="send" data-k="${k}">Send to the Assessment Officer</button>` : ''}</div>`;
    }).join('');
    return x + '</div>';
  }
  const seenKey = (f) => `${f.id}|${f.at}`;
  function queueHtml() {
    if (!tl.queue.length) return `<div class="empty-state">${ic('check')}<b>Nothing is waiting for you</b><span>Papers show here when trainers send them.</span></div>`;
    return `<div class="tl-cards">${tl.queue.map((q) => `<div class="card tl-card"><div class="tl-head"><h3>${esc(q.unitCode)} - ${esc(kindName(q.kind))}</h3></div>
      <p class="muted tl-sub">${esc(q.unitName)}<br>${esc((q.files[0]?.classes || []).map(cls).join(', '))} - ${esc(q.trainer)}<br>Sent ${esc(fmtTime(q.sentAt))}</p>
      ${q.files.map((f) => `<button type="button" class="tl-doc" data-ta="see" data-k="${esc(f.id)}">${tl.seen.has(seenKey(f)) ? ic('check', 'tl-ok') : ic('list', 'tl-no')}<span><b>${esc(partName(f.kind, f.part))}</b><small>${tl.seen.has(seenKey(f)) ? 'Opened' : 'Not opened yet'}</small></span>${go}</button>`).join('')}
      <div class="tl-two"><button type="button" class="btn" data-ta="return" data-k="${esc(q.id)}">Return</button><button type="button" class="btn primary" data-ta="approve" data-k="${esc(q.id)}">Approve</button></div></div>`).join('')}</div>`;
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
  /** The finished paper: the cover from the department's template, the trainer's pages, and (a checklist) the outcome page. */
  async function build({ kind, part, unitName, series, details: d }, className, pages) {
    const L = await pdfLib(), doc = await L.PDFDocument.create();
    const fonts = { r: await doc.embedFont(L.StandardFonts.TimesRoman), b: await doc.embedFont(L.StandardFonts.TimesRomanBold), i: await doc.embedFont(L.StandardFonts.TimesRomanItalic) };
    crestBytes = crestBytes || await (await fetch('icons/rvnp-logo.png')).arrayBuffer();
    const crest = await doc.embedPng(crestBytes), no = kindName(kind).toUpperCase(), cat = isCat(kind), check = !cat && part === 'g', w = writer(doc, fonts, L);
    w.crest(crest, check ? 84 : 104);
    const top = ['RIFT VALLEY NATIONAL POLYTECHNIC', 'COMPUTING AND INFORMATICS DEPARTMENT', cls(className).toUpperCase(), unitName.toUpperCase(),
      cat ? (part === 't' ? 'WRITTEN ASSESSMENT - ' : 'ASSESSOR\u2019S GUIDE - ') + no : 'PRACTICAL ASSESSMENT - ' + no, String(series || '').toUpperCase(), check && 'OBSERVATION CHECKLIST'].filter(Boolean);
    top.forEach((t) => w.center(t, { after: check ? 5 : 9 }));
    let tail = 0;
    if (check) {
      w.gap(8);
      w.table('Assessment Details', [['Student\u2019s name and admission No.', ''], ['Assessor\u2019s name', ''], ['Unit of competency', unitName.toUpperCase()], ['Venue of assessment', ''], ['Date of assessment', '']], 27);
      w.center('Award marks as guided for each item to be evaluated. Give a brief comment where necessary.', { font: fonts.i, size: 11.5 });
    } else {
      w.gap(14);
      if (part === 't') { w.center(d.time || '', { after: 16 }); w.heading('INSTRUCTIONS TO CANDIDATES'); } else w.heading('INSTRUCTIONS TO THE ASSESSOR');
      const base = part === 'g' ? ['Award marks as shown on the assessor\u2019s guide.'] : cat ? ['Answer ALL questions.', 'Use clear and concise language.']
        : ['Confirm that all the resources listed are available.', 'Observe the workshop and laboratory safety rules.', 'Marks for each task are indicated.'];
      [...base, ...lines(d.ins)].forEach((t, i) => w.item(`${i + 1}.`, t));
      if (!cat && lines(d.res).length) { w.gap(14); w.heading('RESOURCES REQUIRED'); lines(d.res).forEach((t) => w.item('\u2022', t)); }
    }
    const lead = w.pages;
    (await doc.copyPages(pages, pages.getPageIndices())).forEach((p) => doc.addPage(p));
    if (check) {
      const o = writer(doc, fonts, L);
      o.table('Assessment Outcome', [['The student was found to be', { boxes: ['Competent', 'Not Yet Competent'] }], ['Feedback to the student', ''], ['Student\u2019s signature and date', ''], ['Assessor\u2019s signature and date', '']], 40);
      o.center('The student is competent with 50% or more of the marks.', { font: fonts.i, size: 11.5 });
      tail = o.pages;
    }
    doc.setTitle(`${kindName(kind)} - ${partName(kind, part)} - ${cls(className)}`); doc.setCreator('The ARK');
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
    for (const n of [root, 'Teaching Tools', clean(tl.data.term.name), clean(`${u.code} - ${u.name}`), isPaper(kind) ? (isCat(kind) ? '2 CATs' : '3 Practicals') : '1 Plans']) {
      path += '/' + n;
      if (!folders.has(path)) folders.set(path, await Google.folder('staff', n, at || undefined));
      at = folders.get(path);
    }
    return at;
  }
  const extOf = (f) => (f.name.match(/\.[a-z0-9]{1,5}$/i) || ['.pdf'])[0].toLowerCase();
  const fileName = (kind, part, week, c, ext) => clean(kind === 'lp' ? 'Learning plan' : kind === 'sp' ? `Session plan - Week ${String(week).padStart(2, '0')}` : `${kindName(kind)} - ${partName(kind, part)} - ${cls(c)}`) + ext;
  async function connected() {
    if (!googleOn()) throw new Error('Google Drive is not set up for this app yet');
    if (!Google.connected('staff') && !(await connectGoogle())) throw new Error('Connect Google to save it');
  }
  /** Saves the files in the trainer's Drive (over the ones there already), then tells the server. */
  async function save({ u, kind, part, week = 0, classes, details, blobs, ext = '.pdf', mime = 'application/pdf', tell = () => {} }) {
    await connected();
    const old = kind === 'sp' ? u.files.find((f) => f.kind === 'sp' && f.week === week) : fileOf(u, kind, part), files = [];
    const once = async () => {
      const parent = await folderFor(u, kind); files.length = 0;
      for (const [c, blob] of blobs) {
        tell(files.length + 1, blobs.length);
        if (blob.size > MAX) throw new Error('The finished file is over 20 MB. Use fewer or smaller photos.');
        const f = await Google.upload('staff', blob, { name: fileName(kind, part, week, c, ext), parent, mime, replace: old?.files.find((x) => x.cls === c)?.id, description: 'Saved by The ARK' });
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
  const title = (t) => `<div class="scan-head"><strong id="toolsTitle">${esc(t)}</strong><button type="button" class="btn small ghost" data-td="close">Close</button></div>`;
  const err = '<p class="err-text" id="toolsErr" role="alert"></p>';
  function show(html) { body().innerHTML = html; if (!dlg().open) dlg().showModal(); dlg().scrollTop = 0; }
  const close = () => { tl.draft = null; tl.kept = null; if (dlg().open) dlg().close(); };
  const working = (t) => show(`${title(t)}<div class="tl-work" role="status"><i></i><span>${esc(t)}</span></div>`);
  const fail = (e) => { const p = $('#toolsErr'); if (p && dlg().open) { p.textContent = e.message; p.scrollIntoView({ block: 'nearest' }); } else toast(e.message, 'err'); };
  const parse = (k) => { const [kind, part, week] = k.split('.'); return { kind, part, week: Number(week) || 0 }; };
  const nameOf = (kind, part, week) => (kind === 'sp' ? (week ? `Session plan - Week ${week}` : 'Session plan') : isPaper(kind) ? `${kindName(kind)} - ${partName(kind, part)}` : kindName(kind));
  const detailsOf = (u, kind, part) => { const f = fileOf(u, kind, part), o = fileOf(u, kind, part === 't' ? 'g' : 't');
    return { time: isCat(kind) ? '1 HOUR' : '2 HOURS', ins: '', res: '', ...(f?.details || {}), classes: (f || o)?.classes.filter((c) => u.classes.includes(c)) || u.classes }; };

  /** The form before a paper: classes, and what goes on the cover. */
  function paperForm(kind, part, d, edit, keep) {
    const u = unitNow(), [what, pick] = WHAT[kind[0] + part], check = !isCat(kind) && part === 'g';
    const area = (id, label, hint, v) => `<label for="${id}">${label}<small>${hint}</small><textarea id="${id}" rows="3" maxlength="2000">${esc(v)}</textarea></label>`;
    const times = TIMES.includes(d.time) || !d.time ? TIMES : [...TIMES, d.time];
    show(`${title(nameOf(kind, part))}<form id="toolsForm" data-kind="${kind}" data-part="${part}"${edit ? ' data-edit="1"' : ''}${keep ? ' data-keep="1"' : ''}>
      <p class="muted">${edit || keep ? 'Your pages stay as they are. Only the cover changes.' : `Upload the ${what}. The app adds the cover page.`}</p>
      ${u.classes.length > 1 ? `<fieldset><legend>For which classes?</legend><div class="tl-classes">${u.classes.map((c) => `<label class="rolechip"><input type="checkbox" name="cls" value="${esc(c)}"${d.classes.includes(c) ? ' checked' : ''}> ${esc(cls(c))}</label>`).join('')}</div></fieldset>` : ''}
      ${part === 't' ? `<label for="tlTime">Time allowed<select id="tlTime">${times.map((t) => `<option${t === d.time ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : ''}
      ${check ? '' : area('tlIns', part === 't' ? 'Extra instructions' : 'Extra instructions for the assessor', 'One on each line. You can leave this empty.', d.ins)}
      ${kind[0] === 'p' && part === 't' ? area('tlRes', 'Resources required', 'One on each line.', d.res) : ''}
      ${err}<button type="submit" class="btn primary tl-wide">${edit || keep ? 'See the finished paper' : pick}</button>
      ${edit ? '' : keep ? '<button type="button" class="btn tl-wide" data-td="pick">Choose another file</button>' : '<p class="muted small center">PDF, Word or photos, up to 20 MB</p>'}</form>`);
  }
  function takeForm() {
    const f = $('#toolsForm'), u = unitNow(), ticks = $$('[name="cls"]', f);
    const classes = ticks.length ? ticks.filter((x) => x.checked).map((x) => x.value) : u.classes;
    if (!classes.length) { fail(new Error('Tick at least one class.')); return null; }
    return { kind: f.dataset.kind, part: f.dataset.part, edit: !!f.dataset.edit, keep: !!f.dataset.keep, classes, details: { time: $('#tlTime')?.value || '', ins: $('#tlIns')?.value || '', res: $('#tlRes')?.value || '' } };
  }
  function planForm(kind, week) {
    const u = unitNow();
    show(`${title(nameOf(kind, 'f', week))}<form id="toolsForm" data-kind="${kind}" data-part="f" data-week="${week}">
      <p class="muted">The app names it and saves it in your Google Drive.${u.classes.length > 1 ? ` It covers ${esc(u.classes.map(cls).join(' and '))}.` : ''}</p>${err}
      <button type="submit" class="btn primary tl-wide">Choose a file</button><p class="muted small center">PDF, Word, Excel or a photo, up to 20 MB</p></form>`);
  }
  /** The file chooser; `then` gets the files. */
  function choose(accept, many, then) {
    let el = $('#toolsFile'); el?.remove();
    el = document.createElement('input'); el.type = 'file'; el.id = 'toolsFile'; el.hidden = true; el.accept = accept; el.multiple = many;
    el.addEventListener('change', () => { const fs = [...el.files]; if (fs.length) then(fs); });
    document.body.appendChild(el); el.click();
  }
  async function guard(fn) { if (tl.busy) return; tl.busy = true; try { await fn(); } finally { tl.busy = false; } }

  function onSubmit(another = false) {
    const f = $('#toolsForm'), kind = f.dataset.kind; $('#toolsErr').textContent = '';
    if (!isPaper(kind)) {
      if (googleOn() && !Google.connected('staff')) { connectGoogle().then((ok) => { if (ok) { fail(new Error('Connected. Now choose the file.')); draw(); } }); return; }
      const week = Number(f.dataset.week) || 0;
      choose('.pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,application/pdf,image/*', false, ([file]) => guard(async () => {
        if (file.size > MAX) { fail(new Error('That file is over 20 MB.')); return; }
        const u = unitNow(), old = kind === 'sp' ? u.files.find((x) => x.kind === 'sp' && x.week === week) : fileOf(u, kind); working('Saving to your Google Drive…');
        try { await save({ u, kind, part: 'f', week, classes: u.classes, details: {}, blobs: [['', file]], ext: extOf(file), mime: file.type || 'application/octet-stream' }); close(); toast(old ? 'Replaced' : 'Saved in your Google Drive', 'ok'); await render(); }
        catch (e) { planForm(kind, week); fail(e); }
      }));
      return;
    }
    const t = takeForm(); if (!t) return;
    const make = (pagesOf) => guard(async () => {
      const u = unitNow(); working(t.edit || t.keep ? 'Making the new cover…' : 'Adding the cover page…');
      try {
        const pages = await pagesOf(u), spec = { kind: t.kind, part: t.part, unitName: u.name, series: tl.data.term.series, details: t.details }, made = [];
        for (const c of t.classes) made.push([c, await build(spec, c, pages)]);
        tl.kept = pages; tl.draft = { ...t, u, pages, made }; preview(t.classes[0]);
      } catch (e) { paperForm(t.kind, t.part, { ...t.details, classes: t.classes }, t.edit, t.keep); fail(e); }
    });
    if (t.keep && tl.kept && !another) make(async () => tl.kept);
    else if (t.edit) make(async (u) => { const f0 = fileOf(u, t.kind, t.part); return ownPages((await bytesOf(f0.id, f0.classes[0])).bytes, f0.details); });
    else choose('.pdf,.doc,.docx,.png,.jpg,.jpeg,application/pdf,image/*', true, (files) => { if (files.reduce((n, x) => n + x.size, 0) > MAX) fail(new Error('That is over 20 MB.')); else make(() => toPages(files)); });
  }
  /** The finished paper, page by page, before it is saved. */
  async function preview(c) {
    const d = tl.draft, made = d.made.find(([x]) => x === c)[1];
    show(`${title('Check the finished paper')}${classSeg(d.classes, c)}<div class="tl-pages" id="toolsPages" tabindex="0" role="region" aria-label="The finished paper"></div>${err}
      <button type="button" class="btn primary tl-wide" data-td="save">Save to my Google Drive</button>
      <div class="tl-two"><button type="button" class="btn" data-td="again">Change the details</button><button type="button" class="btn" data-td="download">Download</button></div>`);
    tl.shown = { bytes: made.bytes, name: fileName(d.kind, d.part, 0, c, '.pdf'), mime: 'application/pdf', c };
    await drawPages(made.bytes);
  }
  const classSeg = (list, now) => (list.length > 1 ? `<div class="tl-seg" role="group" aria-label="Class">${list.map((c) => `<button type="button" data-td="cls" data-k="${esc(c)}" aria-pressed="${c === now}">${esc(cls(c))}</button>`).join('')}</div>` : '');
  let drawing = 0;
  async function drawPages(bytes) {
    const mine = ++drawing, el = $('#toolsPages'); if (!el) return;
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
  /** Opens a saved document: PDFs here, anything else as a download. */
  async function open(f, c = f.classes[0], label = '') {
    const list = isPaper(f.kind) ? f.classes : [];
    working('Opening…');
    try {
      const got = await bytesOf(f.id, c || '');
      if (!dlg().open) return;
      if (!/pdf/.test(got.mime)) {
        if (!/^image\//.test(got.mime)) { close(); download(got.name, got.bytes, got.mime); toast('Downloaded', 'ok'); return; }
      }
      const name = label || nameOf(f.kind, f.part, f.week);
      show(`${title(name)}${got.changed ? '<p class="tl-note">This file was changed in Google Drive after it was saved here.</p>' : ''}${classSeg(list, c)}<div class="tl-pages" id="toolsPages" tabindex="0" role="region" aria-label="${esc(name)}"></div><button type="button" class="btn tl-wide" data-td="download">Download</button>`);
      tl.shown = { ...got, f, label, c };
      if (tl.mode === 'check') { tl.seen.add(seenKey(f)); const row = box().querySelector(`[data-ta="see"][data-k="${CSS.escape(f.id)}"]`); if (row) { row.querySelector('svg').outerHTML = ic('check', 'tl-ok'); row.querySelector('small').textContent = 'Opened'; } }
      if (/pdf/.test(got.mime)) await drawPages(got.bytes);
      else { const im = new Image(), url = URL.createObjectURL(new Blob([got.bytes], { type: got.mime })); im.alt = name; im.onload = im.onerror = () => URL.revokeObjectURL(url); im.src = url; $('#toolsPages').replaceChildren(im); }
    } catch (e) { close(); toast(e.message, 'err'); }
  }
  function options(k) {
    const { kind, part, week } = parse(k), u = unitNow(), f = kind === 'sp' ? u.files.find((x) => x.kind === 'sp' && x.week === week) : fileOf(u, kind, part), st = u.checks[kind]?.status;
    const cover = isPaper(kind) && !(kind[0] === 'p' && part === 'g');
    show(`${title(nameOf(kind, part, week))}<p class="muted">${isPaper(kind) ? `For ${esc(f.classes.map(cls).join(', '))} - saved ${esc(fmtTime(f.at))}` : `Saved ${esc(fmtTime(f.at))}`}. ${f.files.length && f.files.every((x) => x.backedUp) ? 'In your Google Drive and backed up.' : 'In your Google Drive.'}</p>
      ${st === 'approved' || st === 'sent' ? `<p class="tl-note">${st === 'approved' ? 'This is approved.' : 'This is with the Assessment Officer.'} If you change it, you send it again.</p>` : ''}
      <button type="button" class="btn primary tl-wide" data-td="open" data-k="${k}">Open</button>${cover ? `<button type="button" class="btn tl-wide" data-td="edit" data-k="${k}">Change the cover details</button>` : ''}
      <button type="button" class="btn tl-wide" data-td="replace" data-k="${k}">Replace the file</button><button type="button" class="btn tl-wide danger-text" data-td="remove" data-k="${k}">Remove</button>`);
  }
  async function onDialog(b) {
    const act = b.dataset.td, k = b.dataset.k, u = unitNow();
    if (act === 'close') { close(); return; }
    if (act === 'download') { download(tl.shown.name, tl.shown.bytes, tl.shown.mime); return; }
    if (act === 'cls') { if (tl.draft) await preview(k); else await open(tl.shown.f, k, tl.shown.label); $$('#toolsDialogBody [data-td="cls"]').find((x) => x.dataset.k === k)?.focus({ preventScroll: true }); return; }
    if (act === 'again') { const d = tl.draft; tl.draft = null; paperForm(d.kind, d.part, { ...d.details, classes: d.classes }, d.edit, true); return; }
    if (act === 'pick') { onSubmit(true); return; }
    if (act === 'save') return guard(async () => {
      const d = tl.draft; b.disabled = true; b.textContent = 'Saving…';
      try {
        await save({ u: d.u, kind: d.kind, part: d.part, classes: d.classes, details: { ...d.details, lead: d.made[0][1].lead, tail: d.made[0][1].tail }, blobs: d.made.map(([c, m]) => [c, new Blob([m.bytes], { type: 'application/pdf' })]), tell: (i, n) => { if (n > 1) b.textContent = `Saving ${i} of ${n}…`; } });
        close(); await render();
        const other = d.part === 't' ? 'g' : 't', un = unitNow();
        toast(!un ? 'Saved in your Google Drive' : !fileOf(un, d.kind, other) ? `Saved. Next, upload the ${partName(d.kind, other).toLowerCase()}.` : un.checks[d.kind] ? 'Saved in your Google Drive' : 'Saved. Both parts are in, so you can send it.', 'ok');
      } catch (e) { b.disabled = false; b.textContent = 'Save to my Google Drive'; fail(e); }
    });
    if (act === 'sendback') return guard(async () => {
      const note = $('#tlNote').value.trim(); if (!note) { fail(new Error('Say what needs to change.')); return; }
      b.disabled = true;
      try { const q = tl.queue.find((x) => x.id === k); need(await api('toolDecide', { id: k, sentAt: q.sentAt, note })); close(); toast('Returned to the trainer', 'ok'); await render(); }
      catch (e) { b.disabled = false; fail(e); }
    });
    const { kind, part, week } = parse(k), f = kind === 'sp' ? u.files.find((x) => x.kind === 'sp' && x.week === week) : fileOf(u, kind, part);
    if (act === 'open') await open(f);
    else if (act === 'edit') paperForm(kind, part, detailsOf(u, kind, part), true);
    else if (act === 'replace') { if (isPaper(kind)) paperForm(kind, part, detailsOf(u, kind, part)); else planForm(kind, week); }
    else if (act === 'remove') {
      if (!confirm(`Remove ${nameOf(kind, part, week)}? It goes to the bin in your Google Drive, where you can get it back for 30 days.`)) return;
      await guard(async () => { b.disabled = true;
        try { const r = need(await api('toolRemove', { id: f.id })); if (googleOn() && Google.connected('staff')) for (const id of r.unused) Google.trash('staff', id).catch(() => {}); close(); toast('Removed', 'ok'); await render(); }
        catch (e) { b.disabled = false; toast(e.message, 'err'); } });
    }
  }
  async function onClick(b) {
    const act = b.dataset.ta, k = b.dataset.k, u = unitNow();
    if (act === 'trainer') { tl.trainer = k; tl.unit = ''; tl.data = null; scrollTo(0, 0); step(); await render(); }
    else if (act === 'unit') { tl.unit = k; const re = Object.entries(unitNow().checks).find(([, c]) => c.status === 'returned'); if (re) tl.tab = isCat(re[0]) ? 'cats' : 'pracs'; scrollTo(0, 0); step(); draw(); }
    else if (act === 'back') { if (history.state?.in) history.back(); else back(); }
    else if (act === 'connect') { if (await connectGoogle()) draw(); }
    else if (act === 'up') { const { kind, part, week } = parse(k); if (isPaper(kind)) paperForm(kind, part, detailsOf(u, kind, part)); else planForm(kind, week); }
    else if (act === 'options') options(k);
    else if (act === 'open') { const { kind, part, week } = parse(k); await open(kind === 'sp' ? u.files.find((x) => x.kind === 'sp' && x.week === week) : fileOf(u, kind, part)); }
    else if (act === 'see') await open(tl.queue.flatMap((q) => q.files).find((f) => f.id === k));
    else if (act === 'send') await guard(async () => { b.disabled = true; try { need(await api('toolSend', { unit: u.key, kind: k })); toast('Sent to the Assessment Officer', 'ok'); await render(); } catch (e) { b.disabled = false; toast(e.message, 'err'); } });
    else if (act === 'approve') { const q = tl.queue.find((x) => x.id === k); if (!confirm(`${q.files.every((f) => tl.seen.has(seenKey(f))) ? '' : 'You have not opened both files.\n\n'}Approve ${q.unitCode} ${kindName(q.kind)} by ${q.trainer}? Your name and today's date are recorded.`)) return;
      await guard(async () => { b.disabled = true; try { need(await api('toolDecide', { id: k, sentAt: q.sentAt, approve: true })); toast('Approved', 'ok'); } catch (e) { toast(e.message, 'err'); } await render(); }); }
    else if (act === 'return') show(`${title('Return with a note')}<label for="tlNote">What needs to change?<textarea id="tlNote" rows="4" maxlength="1000"></textarea></label>${err}<button type="button" class="btn primary tl-wide" data-td="sendback" data-k="${esc(k)}">Return to the trainer</button>`);
  }
  /** Opening a trainer or a unit is a step the phone's Back button can undo. */
  const step = () => history.pushState({ tab: 'tools', in: true }, '');
  function back() {
    if (tl.unit && unitNow()) tl.unit = ''; else if (tl.mode === 'all' && tl.trainer) { tl.trainer = ''; tl.data = null; } else return false;
    if (have()) draw(); else render(); scrollTo(0, 0); return true;
  }
  function wire() {
    box().addEventListener('click', (e) => {
      const m = e.target.closest('[data-tm]'), t = e.target.closest('[data-tt]'), b = e.target.closest('[data-ta]');
      if (m) { Object.assign(tl, { mode: m.dataset.tm, trainer: '', unit: '', data: null }); render(); } else if (t) { tl.tab = t.dataset.tt; draw(); }
      else if (e.target.closest('[data-act="reload"]')) render(); else if (b) onClick(b);
    });
    box().addEventListener('input', (e) => { if (e.target.id !== 'toolsSearch') return; tl.q = e.target.value; const at = e.target.selectionStart, tmp = document.createElement('div'); tmp.innerHTML = allHtml(); $('#toolsAll').replaceWith(tmp.querySelector('#toolsAll')); e.target.setSelectionRange(at, at); });
    dlg().addEventListener('click', (e) => { const b = e.target.closest('[data-td]'); if (b) onDialog(b); });
    dlg().addEventListener('input', () => { const p = $('#toolsErr'); if (p) p.textContent = ''; });
    dlg().addEventListener('submit', (e) => { e.preventDefault(); onSubmit(); });
    dlg().addEventListener('close', () => { drawing++; tl.draft = null; tl.kept = null; if (!tl.busy) tl.shown = null; });
    count();
  }
  function reset() { Object.assign(tl, { mode: '', trainer: '', unit: '', data: null, all: null, queue: null, q: '', tab: 'plans' }); tl.seen.clear(); folders.clear(); Object.assign(counts, { check: 0, returned: 0 }); }
  /** For the Trainer POE: opens one of the files it picked up from here, and gives its bytes for the bundle. */
  const openById = (t) => open({ id: t.id, kind: 'lp', part: 'f', classes: [t.cls] }, t.cls, t.label);
  return { render, wire, back, count, reset, openFor: openById, bytesOf, build, toPages, ownPages };
})();
