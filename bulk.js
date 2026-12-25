/* Reports in bulk (Manage tab: MIS Officer and HOD). Every term register (with its CAT register) and every marksheet of
 * the chosen classes, units or trainers, as Excel and PDF, all at once: one zip file to download, and the same files saved
 * in Google Drive (Reports / <this run> / <class, unit or trainer>) through the Drive bridge.
 * Uses app.js (reportFor, registerExportData, api, state, $, $$, esc, toast, download, todayISO, fileSafe), TermReport,
 * Xlsx, Marks, HtmlPdf and JSZip. */
'use strict';

const Bulk = (() => {
  const bs = { by: 'class', q: '', busy: false, last: null, jobs: [] };
  const allowed = () => hasRole('MIS') || hasRole('HOD');
  const pairs = () => state.units.filter((u) => u.trainerCode || u.trainerName);
  /** The groups for the chosen way: each with its label and its class-units. */
  function groups() {
    const m = new Map();
    for (const u of pairs()) {
      const key = bs.by === 'class' ? u.classCode : bs.by === 'unit' ? u.code : (u.trainerCode || u.trainerName);
      const label = bs.by === 'class' ? u.classCode : bs.by === 'unit' ? `${u.code} - ${u.name}` : (u.trainerName || u.trainerCode);
      if (!m.has(key)) m.set(key, { key, label, items: [] });
      m.get(key).items.push(u);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  const WAYS = { class: ['By class', 'class', 'classes'], unit: ['By unit', 'unit', 'units'], trainer: ['By trainer', 'trainer', 'trainers'] };
  function html() {
    return `<p class="muted small help">Every term register (with its CAT register) and marksheet of the ${WAYS[bs.by][2]} you select, in Excel and PDF, in one go: a zip file to download, and the same files in Google Drive.</p>
      <div class="m-subs in" role="group" aria-label="Group the files">${Object.entries(WAYS).map(([k, [l]]) => `<button type="button" data-bkby="${k}" aria-pressed="${k === bs.by}">${l}</button>`).join('')}</div>
      <div id="bkLast" aria-live="polite">${bs.last || ''}</div>
      <div class="list-tools bk-tools"><input type="search" id="bkSearch" placeholder="Find a ${WAYS[bs.by][1]}" aria-label="Find a ${WAYS[bs.by][1]}" value="${esc(bs.q)}"></div>
      <div id="bkList"></div>`;
  }
  const shown = () => { const w = bs.q.trim().toLowerCase().split(/\s+/).filter(Boolean); return groups().filter((g) => (Picks.only('files') ? Picks.has('files', g.key) : w.every((k) => g.label.toLowerCase().includes(k)))); };
  function drawList() {
    const el = $('#bkList'); if (!el) return;
    const list = Tables.sort('files', shown(), { label: (g) => g.label, n: (g) => g.items.length }, 'label');
    el.innerHTML = list.length ? `<ul class="mlist">${Tables.slice('files', list).map((g) => `<li class="ml-row" data-pktap>${Picks.box('files', g.key, g.label)}<span class="ml-t"><b>${esc(g.label)}</b></span><span class="ml-v muted">${plural(g.items.length, bs.by === 'unit' ? 'class' : 'unit', bs.by === 'unit' ? 'classes' : 'units')}</span></li>`).join('')}</ul>${Tables.bar('files', list)}`
      : `<p class="muted">${bs.q ? 'Nothing matches.' : 'These show once the trainer loading is uploaded.'}</p>`;
    Picks.sync();
  }
  const redraw = () => { const s = $('#m-bulk'); if (s) { [...s.children].slice(1).forEach((c) => c.remove()); s.insertAdjacentHTML('beforeend', html()); drawList(); } };
  /** What to put in the files; opened for what is ticked in the list, or for one class unit. */
  function options(jobs) {
    if (bs.busy) { toast('Files are being made already', 'err'); return; }
    bs.jobs = jobs;
    const tick = (id, l) => `<label class="check"><input type="checkbox" id="${id}" checked> ${l}</label>`;
    Admin.win('Make files', `${plural(jobs.length, 'class unit')}${jobs.length === 1 ? ` - ${esc(jobs[0].u.classCode)} - ${esc(jobs[0].u.name || jobs[0].u.code)}` : ''}, in one zip file`, `<div class="bk-opts">
        ${tick('bkReg', 'Term registers and CAT registers')}${tick('bkMarks', 'Marksheets')}<hr>${tick('bkXlsx', 'Excel')}${tick('bkPdf', 'PDF')}<hr>${tick('bkDrive', 'Save in Google Drive too')}</div>
      ${jobs.length > 12 ? `<p class="muted small">About ${jobs.length * 4} files. This may be slow on a phone.</p>` : ''}
      <button type="button" class="btn primary wide-btn" id="bkGo">Make files</button><div id="bkOut" aria-live="polite"></div>`);
  }
  const ask = (cls, unit) => { const u = pairs().find((x) => x.classCode === cls && x.code === unit) || state.units.find((x) => x.classCode === cls && x.code === unit); if (u) options([{ g: { label: u.classCode }, u }]); };
  const rowsOf = (list) => list.map((g) => ({ id: g.key, name: g.label, g }));
  Picks.on('files', { root: '#bkList', get noun() { return WAYS[bs.by][1]; }, get many() { return WAYS[bs.by][2]; }, all: () => rowsOf(groups()), match: () => rowsOf(shown()), draw: drawList, ready: () => state.units.length > 0,
    acts: () => [{ k: 'make', label: 'Make files', main: true, open: (rows) => options(rows.flatMap((r) => r.g.items.map((u) => ({ g: r.g, u })))) }] });
  const b64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90);

  async function go(btn) {
    const want = { reg: $('#bkReg').checked, marks: $('#bkMarks').checked, xlsx: $('#bkXlsx').checked, pdf: $('#bkPdf').checked, drive: $('#bkDrive').checked };
    if (!want.reg && !want.marks) { toast('Tick registers, marksheets or both', 'err'); return; }
    if (!want.xlsx && !want.pdf) { toast('Tick Excel, PDF or both', 'err'); return; }
    if (!navigator.onLine) { toast('Making reports in bulk needs internet (the latest registers and marks come from the server)', 'err'); return; }
    const jobs = bs.jobs;
    if (!jobs.length || bs.busy) return;
    bs.busy = true; btn.disabled = true;
    const say = (h) => { const o = $('#bkOut'); if (o) o.innerHTML = h; }, zip = new JSZip(), run = `${todayISO()} ${new Date().toTimeString().slice(0, 5).replace(':', '.')} - ${bs.by === 'class' ? 'by class' : bs.by === 'unit' ? 'by unit' : 'by trainer'}`;
    let ticket = null, driveUrl = '', folderUrl = '', files = 0;
    const problems = [];
    try {
      if (want.drive) {
        const t = await api('bulkTicket', { run });
        if (!t.ok) { problems.push('Google Drive: ' + t.error); want.drive = false; } else { ticket = t.ticket; driveUrl = t.driveUrl; }
      }
      const regTpl = want.reg && want.xlsx ? await (await fetch('templates/class-register.xlsx')).arrayBuffer() : null;
      for (let i = 0; i < jobs.length; i++) {
        const { g, u } = jobs[i], tag = `${u.classCode} ${u.code}`;
        say(`<div class="bk-prog"><progress max="${jobs.length}" value="${i}"></progress><span>${i + 1} of ${jobs.length} - ${esc(tag)}</span></div>`);
        await new Promise((res) => setTimeout(res));
        const made = [];
        try {
          if (want.reg) {
            const d = registerExportData(await reportFor(u.classCode, u.code)), base = clean(`Register - ${u.classCode} - ${u.code}`);
            if (want.xlsx) made.push({ name: base + '.xlsx', blob: await Xlsx.registerFile(regTpl, d) });
            if (want.pdf) made.push({ name: base + '.pdf', blob: await HtmlPdf.make(TermReport.printHtml(d, esc), { landscape: true }) });
          }
          if (want.marks) {
            const d = await Marks.dataFor(u.classCode, u.code), base = clean(`Marksheet - ${u.classCode} - ${u.code}`);
            if (want.xlsx) made.push({ name: base + '.xlsx', blob: await Marks.xlsxFor(d) });
            if (want.pdf) made.push({ name: base + '.pdf', blob: await HtmlPdf.make(Marks.printHtml(d), { landscape: true }) });
          }
        } catch (e) { problems.push(`${tag}: ${e.message}`); }
        const folder = clean(g.label);
        for (const f of made) { zip.file(`${folder}/${f.name}`, f.blob); files++; }
        if (want.drive && made.length) {
          try {
            const body = { action: 'bulk', ticket, folder, files: await Promise.all(made.map(async (f) => ({ name: f.name, mime: f.blob.type || (f.name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), data: await b64(f.blob) }))) };
            const r = await (await fetch(driveUrl, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' })).json();
            if (!r.ok) throw new Error(r.error);
            folderUrl = r.url || folderUrl;
          } catch (e) { problems.push(`Google Drive, ${tag}: ${e.message}`); }
        }
      }
      say('<p class="muted">Putting the zip file together…</p>');
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      download(`Reports ${run}.zip`, blob);
      bs.last = `<p class="ok-text"><b>${files} file${files === 1 ? '' : 's'}</b> made for ${jobs.length} class unit${jobs.length === 1 ? '' : 's'} - the zip file is downloading.</p>
        ${folderUrl ? `<p><a class="btn small" href="${esc(folderUrl)}" target="_blank" rel="noopener">Open the folder in Google Drive</a></p>` : ''}
        ${problems.length ? `<details class="fold"><summary class="warn-text">${problems.length} problem${problems.length === 1 ? '' : 's'}</summary><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}`;
      say(bs.last); const at = $('#bkLast'); if (at) at.innerHTML = bs.last;
      Picks.clear('files');
      toast(`Reports made: ${files} files`, problems.length ? 'err' : 'ok');
    } catch (e) { say(`<p class="err-text">${esc(e.message)}</p>`); toast(e.message, 'err'); }
    finally { bs.busy = false; btn.disabled = false; }
  }

  document.addEventListener('click', (e) => {
    const by = e.target.closest('#m-bulk [data-bkby]');
    if (by) { bs.by = by.dataset.bkby; bs.last = null; bs.q = ''; Picks.clear('files'); Tables.reset('files'); redraw(); $(`#m-bulk [data-bkby="${bs.by}"]`)?.focus({ preventScroll: true }); return; }
    const g = e.target.closest('#bkGo'); if (g) go(g);
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'bkSearch') { bs.q = e.target.value; Tables.reset('files'); drawList(); } });
  Tables.on('files', drawList);
  return { html, allowed, redraw, drawList, ask };
})();
window.Bulk = Bulk;
