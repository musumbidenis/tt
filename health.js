/* System health (Manage > System, MIS Officer only): how the server is doing today against Cloudflare's free-plan
 * limits, how fast it answers, the errors from the server, the phones and the Drive bridge, and Google's side
 * (Drive space, emails). Uses app.js (api, $, esc, toast, hasRole, fmtTime) and Tables. */
'use strict';

const Health = (() => {
  let last = null, busy = false, err = '';
  const allowed = () => hasRole('MIS');
  // Plain names for what the phones ask the server; anything else shows as it is.
  const LABEL = {
    push: 'Registers sent', mySessions: 'Registers to other devices', roster: 'Class lists', pulse: 'Checks for changes',
    checkin: 'Student check-ins', checkins: 'QR check-ins fetched', report: 'Reports', login: 'Sign-ins', marksPull: 'Marks fetched',
    marksPush: 'Marks sent', poeList: 'POE lists', poeView: 'POE opened', poeDecide: 'POE decisions', bridgeFeed: 'Drive bridge updates',
    bridgeReport: 'Drive bridge reports', bridgeHealth: 'Drive bridge reports', backupJob: 'Backup', backupDone: 'Backup',
    'GET classes': 'Student app - classes', 'GET classlist': 'Student app - class list', 'GET ping': 'Connection checks',
    'GET check': 'Approval checks (QR)', appError: 'Error reports from phones', signoffs: 'Term registers', overview: 'Class units',
    systemHealth: 'System health', myNotices: 'Messages', sendNotice: 'Messages sent', deleteSessions: 'Registers deleted',
    register: 'Student phone set-up', studentSessions: 'Student attendance', poeUpload: 'POE uploads',
  };
  const SOURCE = { server: 'Server', app: 'Staff app', student: 'Student app', bridge: 'Drive bridge' };
  const num = (n) => Number(n || 0).toLocaleString();
  const size = (b) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(1) + ' GB' : b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(1) + ' MB' : Math.max(0, Math.round(b / 1024)) + ' KB');
  const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0);
  // Reads "<0.1%" rather than a bare "0%" when there is some real usage - on the paid plan the daily caps are so
  // large that normal use rounds to zero, and "0%" next to a big number reads like missing data.
  const pctText = (a, b) => { const p = pct(a, b); return p > 0 ? p + '%' : (a > 0 ? '<0.1%' : '0%'); };
  const level = (p) => (p >= 95 ? 'full' : p >= 80 ? 'warn' : '');
  const ms = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + ' s' : Math.round(n) + ' ms');
  const ago = (iso) => { if (!iso) return 'never'; const m = Math.round((Date.now() - Date.parse(iso)) / 60e3); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

  function gauge(label, used, limit, fmt = num, note = '') {
    const p = pct(used, limit);
    return `<div class="hg"><div class="hg-top"><b>${label}</b><span>${fmt(used)} of ${fmt(limit)} - ${pctText(used, limit)}</span></div>
      <div class="gauge ${level(p)}${used > 0 ? ' some' : ''}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="${esc(label)}"><span style="--pct:${p}%"></span></div>
      ${note ? `<small class="muted">${note}</small>` : ''}</div>`;
  }
  /** What needs a look, worst first: [how bad, the words, the line of the System list it belongs to]. */
  function problems(h) {
    const out = [], L = h.limits, t = h.today, g = h.google;
    const check = (name, used, limit) => { const p = pct(used, limit); if (p >= 80) out.push([p >= 95 ? 'full' : 'warn', `${name} at ${p}% of the daily limit`, 'server']); };
    check('Server requests', t.requests, L.requests); check('Database reads', t.reads, L.reads); check('Database writes', t.writes, L.writes);
    if (pct(h.db.bytes, L.dbBytes) >= 80) out.push(['warn', `The database is ${pct(h.db.bytes, L.dbBytes)}% full`, 'server']);
    if (t.errors) out.push(['warn', `${t.errors} server error${t.errors === 1 ? '' : 's'} today`, 'errors']);
    if (g.bridgeAt && Date.now() - Date.parse(g.bridgeAt) > 3 * 3600e3) out.push([Date.now() - Date.parse(g.bridgeAt) > 24 * 3600e3 ? 'full' : 'warn', `The Drive bridge last ran ${ago(g.bridgeAt)}`, 'drive']);
    if (g.bridgeErrors?.length) out.push(['warn', 'The Drive bridge had a problem on its last run', 'drive']);
    if (g.mailFailed) out.push(['warn', `${g.mailFailed} email${g.mailFailed === 1 ? '' : 's'} could not be sent`, 'server']);
    if (g.mailLeft !== null && g.mailLeft !== undefined && g.mailLeft < 150) out.push(['warn', `Only ${g.mailLeft} emails left today`, 'server']);
    return out.sort((a, b) => (a[0] === 'full' ? -1 : 0) - (b[0] === 'full' ? -1 : 0));
  }

  // The long tables stay folded; a redraw (paging, Refresh) keeps the ones the person opened.
  const opened = new Set();
  const fold = (key, label) => `<details class="fold" data-hfold="${key}"${opened.has(key) ? ' open' : ''}><summary>${label}</summary>`;
  document.addEventListener('toggle', (e) => { const k = e.target.dataset?.hfold; if (k && e.target.isConnected) opened[e.target.open ? 'add' : 'delete'](k); }, true);
  /** The same error again is one row with how many times it happened (the newest is shown). */
  function sameErrors(errs) {
    const m = new Map();
    for (const e of errs) {
      const k = [e.source, e.action, e.message].join('|'), had = m.get(k);
      if (!had) m.set(k, [e, 1]); else { had[1]++; if (e.at > had[0].at) had[0] = e; }
    }
    return [...m.values()];
  }

  /** Two pages, opened from the System list: the errors, and the server's figures. */
  const notYet = () => (err ? `<div class="m-failed"><p class="err-text">${esc(err)}</p><button type="button" class="btn small" data-hrefresh${busy ? ' disabled' : ''}>${busy ? 'Trying…' : 'Try again'}</button></div>` : '<p class="muted" aria-busy="true">Loading…</p>');
  function errorsHtml() {
    if (!last || err) return notYet();
    const errs = last.errors || [];
    return errs.length ? `<ul class="h-errors">${sameErrors(errs).map(([e, n]) => `<li><div><b>${esc(SOURCE[e.source] || e.source)}</b> - ${n > 1 ? `${n} times, last ` : ''}${esc(fmtTime(e.at))}${e.who ? ` - ${esc(e.who)}` : ''}<small class="muted"> - ${esc(LABEL[e.action] || e.action)}</small></div>
        <p>${esc(e.message)}</p>${e.detail ? `<details><summary>Details</summary><pre>${esc(e.detail)}</pre></details>` : ''}</li>`).join('')}</ul>
        <div class="m-far"><button type="button" class="btn danger-text" data-hclear>Clear the list</button></div>` : '<p class="muted">No errors recorded.</p>';
  }
  function html() {
    if (!last || err) return notYet();
    const h = last, L = h.limits, t = h.today, g = h.google, todo = problems(h).filter((p) => p[2] === 'server');
    const actions = Tables.slice('health', h.actions);
    const days = [...h.days].reverse();
    return `${todo.length ? `<ul class="h-todo">${todo.map(([k, s]) => `<li class="${k === 'full' ? 'err-text' : 'warn-text'}">${esc(s)}</li>`).join('')}</ul>` : ''}
      <p class="muted small help">Figures are for today, counted from 3.00 am. Over the limit for server requests, the apps stop reaching the server until 3.00 am. Over the limit for database reads or writes, saving and loading stop until then. Database reads are the rows the server looked through.</p>
      <h3 class="h-sub">Today against the daily limits</h3>
      <div class="h-gauges">
        ${gauge('Server requests', t.requests, L.requests, num)}
        ${gauge('Database reads', t.reads, L.reads, num, (h.cache && !h.cache.on ? 'Cache off - turn on the KV cache to cut reads (see the README).' : '') + (h.cache && h.cache.readsBand === 'soft' ? ' Busy: heaviest reports will pause if it keeps climbing.' : h.cache && h.cache.readsBand === 'hard' ? ' At the limit: some reports are paused until 3.00 am.' : ''))}
        ${gauge('Database writes', t.writes, L.writes, num)}
        ${gauge('Database size', h.db.bytes, L.dbBytes, size, h.db.bytes ? '' : 'Shown after the next few requests.')}
        ${g.mailLeft !== null && g.mailLeft !== undefined ? gauge('Emails today', Math.max(0, L.mail - g.mailLeft), L.mail, num, `${num(g.mailLeft)} left today${g.mailWaiting ? ` - ${num(g.mailWaiting)} waiting to go` : ''}.`) : ''}
      </div>
      <h3 class="h-sub">Speed</h3>
      <ul class="h-facts">
        <li>Average answer today - ${ms(t.avgMs)}</li>
        <li>Refused - wrong PIN or no permission - ${num(t.refused)}</li>
      </ul>
      ${h.actions.length ? `${fold('uses', `What the server did (${num(h.actions.length)})`)}<div class="table-wrap" tabindex="0" role="region" aria-label="Server use, by request"><table class="report-table h-table"><thead><tr><th>What</th><th class="num">Times</th><th class="num">Rows read</th><th class="num">Average</th><th class="num">Slowest</th><th class="num">Errors</th></tr></thead>
        <tbody>${actions.map((a) => `<tr${a.errors ? ' class="h-bad"' : ''}><td>${esc(LABEL[a.action] || a.action)}</td><td class="num">${num(a.n)}</td><td class="num">${num(a.reads || 0)}</td><td class="num">${ms(a.avgMs)}</td><td class="num${a.maxMs > 5000 ? ' warn-text' : ''}">${ms(a.maxMs)}</td><td class="num">${a.errors || ''}</td></tr>`).join('')}</tbody></table></div>${Tables.bar('health', h.actions)}</details>` : '<p class="muted">Nothing counted yet today.</p>'}
      ${days.length > 1 ? `${fold('days', `Last ${days.length} days`)}<div class="table-wrap" tabindex="0" role="region" aria-label="Server use, by day"><table class="report-table h-table"><thead><tr><th>Day</th><th class="num">Requests</th><th class="num">Errors</th><th class="num">Average</th><th class="num">Reads</th><th class="num">Writes</th></tr></thead>
        <tbody>${days.map((d) => `<tr><td>${esc(fmtShort(d.day))}</td><td class="num">${num(d.requests)} <small class="muted">${pctText(d.requests, L.requests)}</small></td><td class="num">${d.errors || ''}</td><td class="num">${ms(d.avgMs)}</td><td class="num">${num(d.reads)}</td><td class="num">${num(d.writes)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      <h3 class="h-sub">Other</h3>
      <ul class="h-facts">
        <li>Checked - ${esc(fmtTime(h.now))}</li>
        <li>Drive bridge - last run ${esc(ago(g.bridgeAt))}${g.bridgeMs ? `, took ${ms(g.bridgeMs)}` : ''}${g.bridgeErrors?.length ? ` - <span class="warn-text">${esc(g.bridgeErrors[0])}</span>` : ''}</li>
        <li>Emails - ${num(g.mailToday)} sent today${g.mailFailed ? ` - <span class="warn-text">${num(g.mailFailed)} failed</span>` : ''}</li>
        <li>Phone notifications - ${num(h.push.phones)} phone${h.push.phones === 1 ? '' : 's'} signed up${h.push.failing ? ` - ${num(h.push.failing)} not answering` : ''}</li>
        <li>Stored - ${num(h.db.counts.registers)} registers - ${num(h.db.counts.students)} students - ${num(h.db.counts.staff)} staff - ${num(h.db.counts.evidence)} POE files - ${num(h.db.counts.phones)} student phone${h.db.counts.phones === 1 ? '' : 's'}</li>
        <li>Versions - server ${esc(h.version)}${g.bridgeVersion ? ` - Drive bridge ${esc(g.bridgeVersion)}` : ''}</li>
      </ul>
      <div class="row-actions">
        <a class="btn small ghost" href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a></div>`;
  }
  const draw = () => {
    for (const [id, body] of [['m-health', html], ['m-errors', errorsHtml]]) { const s = $('#' + id); if (s) { [...s.children].slice(1).forEach((c) => c.remove()); s.insertAdjacentHTML('beforeend', body()); } }
    window.Admin?.drawSystem();
  };
  /** For the System list: what was read, and what needs a look. */
  const state = () => ({ ready: !!last, error: err, problems: last ? problems(last) : [], errors: last?.errors?.length || 0 });
  async function load() {
    if (!allowed() || busy) return;
    busy = true; err = ''; draw();
    try { const r = await api('systemHealth'); if (!r.ok) throw new Error(r.error || 'Could not read the system health'); last = r; }
    catch (e) { err = e.message || 'Could not read the system health'; }
    finally { busy = false; draw(); }
  }
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#m-health, #m-errors')) return;
    if (e.target.closest('[data-hrefresh]')) { load(); return; }
    if (e.target.closest('[data-hclear]') && confirm('Clear the list of errors? The counts stay.')) {
      const r = await api('clearErrors'); if (!r.ok) toast(r.error, 'err'); else { toast('Error list cleared', 'ok'); load(); }
    }
  });
  Tables.on('health', draw);
  return { allowed, load, state };
})();
window.Health = Health;

/* Errors the staff app runs into go to the System health list (a few per page load, each one once). */
(() => {
  const seen = new Set();
  function report(message, detail, where) {
    const key = String(message).slice(0, 120);
    // Lost connections are normal on phones, not faults.
    if (/Failed to fetch|NetworkError|Load failed|No connection|AbortError|took too long|ResizeObserver/i.test(key)) return;
    if (seen.has(key) || seen.size >= 5 || !navigator.onLine) return;
    seen.add(key);
    try {
      const url = typeof serverUrl === 'function' ? serverUrl() : '';
      if (!url) return;
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, keepalive: true,
        body: JSON.stringify({ action: 'appError', app: 'staff', version: typeof APP_VERSION === 'string' ? APP_VERSION : '', where,
          message: String(message).slice(0, 400), detail: String(detail || '').slice(0, 1500), who: (typeof me === 'function' && me()?.code) || '' }) }).catch(() => {});
    } catch { /* never let reporting break the app */ }
  }
  window.addEventListener('error', (e) => report(e.message || 'Error', `${e.filename || ''}:${e.lineno || ''}:${e.colno || ''}\n${e.error?.stack || ''}`, location.hash || 'page'));
  window.addEventListener('unhandledrejection', (e) => report(e.reason?.message || String(e.reason), e.reason?.stack || '', 'promise'));
})();
