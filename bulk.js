/* Files (Manage - Reports: MIS Officer and HOD). Every term register (with its CAT register) and every marksheet of
 * the class units ticked in the list, as Excel and PDF, all at once: one zip file to download, and the same files saved
 * in Google Drive (Reports / <this run> / <class, unit or trainer>) through the Drive bridge.
 * Uses app.js (reportFor, registerExportData, api, state, $, $$, esc, toast, download, todayISO, fileSafe), TermReport,
 * Xlsx, Marks, HtmlPdf and JSZip. */
'use strict';

const Bulk = (() => {
  const bs = { by: 'class', busy: false, last: null, jobs: [] };
  const allowed = () => hasRole('MIS') || hasRole('HOD');
  /** The folder of the zip file (and of Google Drive) each class unit's files go into. */
  const folderOf = (u) => (bs.by === 'class' ? u.classCode : bs.by === 'unit' ? `${u.code} - ${u.name}` : u.trainerName || u.trainerCode || 'No trainer');
  /** What to put in the files, for the class units ticked in Reports or the one that is open. */
  function options(jobs) {
    if (bs.busy) { toast('Files are being made already', 'err'); return; }
    bs.jobs = jobs;
    const tick = (id, l) => `<label class="check"><input type="checkbox" id="${id}" checked> ${l}</label>`;
    Admin.win('Make files', `${plural(jobs.length, 'class unit')}${jobs.length === 1 ? ` - ${esc(jobs[0].classCode)} - ${esc(jobs[0].name || jobs[0].code)}` : ''}, in one zip file`, `<div class="bk-opts">
        ${tick('bkReg', 'Term registers and CAT registers')}${tick('bkMarks', 'Marksheets')}<hr>${tick('bkXlsx', 'Excel')}${tick('bkPdf', 'PDF')}<hr>${tick('bkDrive', 'Save in Google Drive too')}</div>
      ${jobs.length > 1 ? `<label>Folders<select id="bkBy">${[['class', 'One for each class'], ['unit', 'One for each unit'], ['trainer', 'One for each trainer']].map(([k, l]) => `<option value="${k}"${k === bs.by ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      ${jobs.length > 12 ? `<p class="muted small">About ${jobs.length * 4} files. This may be slow on a phone.</p>` : ''}
      <button type="button" class="btn primary wide-btn" id="bkGo">Make files</button><div id="bkOut" aria-live="polite"></div>`);
  }
  /** keys: "class|unit" of each class unit. */
  const ask = (keys) => { const jobs = keys.map((k) => state.units.find((u) => `${u.classCode}|${u.code}` === k)).filter(Boolean); if (jobs.length) options(jobs); else toast('The class lists are still loading. Try again in a moment.', 'err'); };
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
    bs.by = $('#bkBy')?.value || 'class';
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
        const u = jobs[i], tag = `${u.classCode} ${u.code}`;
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
        const folder = clean(folderOf(u));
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
      const open = $('#bkOut'); say(bs.last);
      Picks.clear('cu');
      toast(`Reports made: ${plural(files, 'file')}`, problems.length ? 'err' : 'ok', open ? null : { label: 'See', run: () => Admin.win('Files made', '', bs.last) });
    } catch (e) { say(`<p class="err-text">${esc(e.message)}</p>`); toast(e.message, 'err'); }
    finally { bs.busy = false; btn.disabled = false; }
  }

  document.addEventListener('click', (e) => { const g = e.target.closest('#bkGo'); if (g) go(g); });
  return { allowed, ask };
})();
window.Bulk = Bulk;
