/* System health (Manage, Setup, MIS Officer only): how the server is doing today against Cloudflare's free-plan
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

  /** One daily limit: what is used, of what, and how full it is. */
  const limit = (name, used, of, fmt = num, note = '') => ({ name, used, of, fmt, note, p: pct(used, of) });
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
    return errs.length ? `${Tables.grid(sameErrors(errs), [{ h: 'Error', c: 'mt-txt', v: ([e]) => esc(e.message) }, { h: 'From', p: 0, v: ([e]) => esc(SOURCE[e.source] || e.source) }, { h: 'Times', n: 1, v: ([, n]) => n }, { h: 'Last', p: 0, c: 'nw', v: ([e]) => esc(fmtTime(e.at)) }],
      { sub: ([e]) => `${SOURCE[e.source] || e.source} - ${fmtTime(e.at)}`, more: ([e]) => `<p>${esc([LABEL[e.action] || e.action, e.who].filter(Boolean).join(' - '))}</p>${e.detail ? `<pre>${esc(e.detail)}</pre>` : ''}` })}
        <div class="m-far"><button type="button" class="btn danger-text" data-hclear>Clear the list</button></div>` : '<p class="muted">No errors recorded.</p>';
  }
  let part = 'today';
  const TABS = [['today', 'Today'], ['uses', 'Requests'], ['days', 'Days'], ['sys', 'System']];
  function html() {
    if (!last || err) return notYet();
    const h = last, L = h.limits, t = h.today, g = h.google, todo = problems(h).filter((p) => p[2] === 'server'), warn = (s) => `<span class="warn-text">${esc(s)}</span>`;
    const body = { today() {
      const c = h.cache, rows = [limit('Server requests', t.requests, L.requests),
        limit('Database reads', t.reads, L.reads, num, c && !c.on ? 'The cache is off' : c?.readsBand === 'soft' ? 'Busy: the heaviest reports will pause if it climbs' : c?.readsBand === 'hard' ? 'Some reports are paused until 3.00 am' : ''),
        limit('Database writes', t.writes, L.writes), limit('Database size', h.db.bytes, L.dbBytes, size),
        ...(g.mailLeft !== null && g.mailLeft !== undefined ? [limit('Emails', Math.max(0, L.mail - g.mailLeft), L.mail, num, g.mailWaiting ? `${num(g.mailWaiting)} waiting to go` : '')] : [])];
      return Tables.grid(rows, [{ h: 'Limit', t: (r) => r.name, x: (r) => (r.note ? warn(r.note) : '') }, { h: 'Used', n: 1, v: (r) => r.fmt(r.used), s: (r) => pctText(r.used, r.of) }, { h: 'Of', n: 1, v: (r) => r.fmt(r.of) },
        { h: 'Share', n: 1, p: 0, v: (r) => `<span class="h-share"><span class="gauge ${level(r.p)}${r.used > 0 ? ' some' : ''}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${r.p}" aria-label="${esc(r.name)}"><span style="--pct:${r.p}%"></span></span>${pctText(r.used, r.of)}</span>` }]);
    }, uses: () => (h.actions.length ? Tables.grid(Tables.slice('health', h.actions), [{ h: 'Request', t: (a) => LABEL[a.action] || a.action }, { h: 'Times', n: 1, v: (a) => num(a.n) }, { h: 'Rows read', n: 1, p: 0, v: (a) => num(a.reads || 0) }, { h: 'Average', n: 1, v: (a) => ms(a.avgMs) },
      { h: 'Slowest', n: 1, p: 0, v: (a) => (a.maxMs > 5000 ? warn(ms(a.maxMs)) : ms(a.maxMs)) }, { h: 'Errors', n: 1, v: (a) => (a.errors ? warn(a.errors) : '0') }]) + Tables.bar('health', h.actions) : '<p class="muted">Nothing counted yet today.</p>'),
    days: () => Tables.grid([...h.days].reverse(), [{ h: 'Day', t: (d) => fmtShort(d.day) }, { h: 'Requests', n: 1, v: (d) => num(d.requests) }, { h: 'Reads', n: 1, v: (d) => num(d.reads) }, { h: 'Writes', n: 1, v: (d) => num(d.writes) }, { h: 'Average', n: 1, p: 0, v: (d) => ms(d.avgMs) }, { h: 'Errors', n: 1, p: 0, v: (d) => (d.errors ? warn(d.errors) : '0') }]),
    sys: () => Tables.grid([['Average answer today', ms(t.avgMs)], ['Refused today: wrong PIN or no permission', num(t.refused)],
      ['Drive bridge last ran', `${esc(ago(g.bridgeAt))}${g.bridgeErrors?.length ? `<br>${warn(g.bridgeErrors[0])}` : ''}`], ['Emails sent today', `${num(g.mailToday)}${g.mailFailed ? `<br>${warn(`${num(g.mailFailed)} failed`)}` : ''}`],
      ['Phones with notifications', `${num(h.push.phones)}${h.push.failing ? `<br>${warn(`${num(h.push.failing)} not answering`)}` : ''}`], ['Registers', num(h.db.counts.registers)], ['Students', num(h.db.counts.students)], ['Staff', num(h.db.counts.staff)], ['POE files', num(h.db.counts.evidence)], ['Student phones', num(h.db.counts.phones)],
      ['Server version', esc(h.version)], ...(g.bridgeVersion ? [['Drive bridge version', esc(g.bridgeVersion)]] : []), ['Checked', esc(fmtTime(h.now))]], [{ h: 'Item', t: (x) => x[0] }, { h: 'Now', n: 1, v: (x) => x[1] }])
      + '<a class="btn small ghost" href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare dashboard</a>' }[part]();
    return `${todo.length ? `<ul class="h-todo">${todo.map(([k, s]) => `<li class="${k === 'full' ? 'err-text' : 'warn-text'}">${esc(s)}</li>`).join('')}</ul>` : ''}
      <p class="muted small help">Figures are for today, counted from 3.00 am. Over the limit for server requests, the apps stop reaching the server until 3.00 am. Over the limit for database reads or writes, saving and loading stop until then. Database reads are the rows the server looked through.</p>
      <div class="m-subs" role="group" aria-label="Show">${TABS.map(([k, l]) => `<button type="button" data-hpart="${k}" aria-pressed="${k === part}">${l}</button>`).join('')}</div>${body}`;
  }
  const draw = () => {
    for (const [id, body] of [['m-health', html], ['m-errors', errorsHtml]]) { const s = $(`#${id} .m-body`); if (s) s.innerHTML = body(); }
    window.Admin?.drawSystem();
  };
  /** For the Setup list: what was read, and what needs a look. */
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
    const p = e.target.closest('[data-hpart]'); if (p) { part = p.dataset.hpart; draw(); $(`#m-health [data-hpart="${part}"]`)?.focus({ preventScroll: true }); return; }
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
