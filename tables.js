/* Shared table helpers, so every long table behaves the same way:
 *   Tables.slice(key, list)      the rows of the page being shown
 *   Tables.bar(key, list)        the "Previous / Next / rows per page" strip (empty when the list is short)
 *   Tables.on(key, redraw)       what to call when the page or the page size changes
 *   Tables.reset(key)            back to page 1 (call when a filter changes)
 *   Tables.th(key, col, label)   a heading that sorts the table when tapped; Tables.sort(key, list, getters, first)
 *   Tables.grid(list, cols, o)   the one table every list is drawn with: headings always, the main columns on a phone (see below)
 *   Tables.exportXlsx(...)       an Excel file of a table; Tables.print(...) prints it or saves it as a PDF
 * Needs app.js ($, esc, download, toast, todayISO) and Xlsx.simple (xlsx.js). */
'use strict';

/** "1 register", "3 registers": a count with its word, never "register(s)". */
function plural(n, one, many = one + 's') { return `${n} ${Number(n) === 1 ? one : many}`; }

const Tables = (() => {
  const SIZES = [10, 25, 30, 50, 100];
  const st = new Map(), redraw = new Map(), found = new Map(), start = new Map([['marks', 30], ['register', 30], ['signoffs', 30]]);
  const get = (key) => { if (!st.has(key)) st.set(key, { page: 1, size: start.get(key) || 30 }); return st.get(key); };
  /** How many rows a table starts with (before the person chooses another number). */
  const defaults = (key, size) => { start.set(key, size); };

  /** How many rows a list has with the filters in force; count(key, n) says it for a list that uses neither sort nor slice. */
  const count = (key, n) => { if (n !== undefined) found.set(key, n); return found.get(key); };

  function slice(key, list) {
    count(key, list.length);
    const s = get(key), pages = Math.max(1, Math.ceil(list.length / s.size));
    s.page = Math.min(Math.max(1, s.page), pages);
    return list.slice((s.page - 1) * s.size, s.page * s.size);
  }
  function bar(key, list) {
    const s = get(key), n = list.length;
    if (n <= Math.min(SIZES[0], s.size) || (s.page === 1 && n <= s.size && s.size === 30)) return '';
    const pages = Math.ceil(n / s.size), from = (s.page - 1) * s.size + 1, to = Math.min(n, s.page * s.size);
    return `<nav class="pager" data-pager="${key}" aria-label="Pages">
      <span class="pg-info">${from}–${to} of ${n}</span>
      <span class="pg-ctl">
        <button type="button" class="btn small ghost" data-pg="prev"${s.page <= 1 ? ' disabled' : ''}>‹ Previous</button>
        <span class="pg-now">Page ${s.page} of ${pages}</span>
        <button type="button" class="btn small ghost" data-pg="next"${s.page >= pages ? ' disabled' : ''}>Next ›</button>
      </span>
      <select data-pg-size aria-label="Rows per page">${SIZES.map((z) => `<option value="${z}"${z === s.size ? ' selected' : ''}>${z} per page</option>`).join('')}</select>
    </nav>`;
  }
  const reset = (key) => { get(key).page = 1; };
  /** How many rows come before the page being shown (call after slice). */
  const offset = (key) => { const s = get(key); return (s.page - 1) * s.size; };

  /* ---------- sorting: tap a heading, tap it again to reverse; remembered on this device ---------- */
  const sorts = new Map();
  const saved = (key) => { try { return JSON.parse(localStorage.getItem('tsort:' + key) || 'null'); } catch { return null; } };
  const sortOf = (key, first) => { if (!sorts.has(key)) sorts.set(key, saved(key) || (String(first).startsWith('-') ? { col: first.slice(1), dir: -1 } : { col: first, dir: 1 })); return sorts.get(key); };
  function th(key, col, label, cls = '', extra = '') {
    const s = sorts.get(key), on = s && s.col === col;
    return `<th${cls ? ` class="${cls}"` : ''}${extra} data-tkey="${key}" data-tsort="${col}" tabindex="0" aria-sort="${on ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}<span class="sort-ind">${on ? (s.dir > 0 ? ' ▲' : ' ▼') : ''}</span></th>`;
  }
  /** `first` is the column a list starts in; "-at" starts it the other way round (newest first). */
  function sort(key, list, getters, first) {
    count(key, list.length);
    const s = sortOf(key, first), get = getters[s.col] || getters[String(first).replace(/^-/, '')];
    if (!get) return list;
    return [...list].sort((a, b) => {
      const x = get(a), y = get(b);
      const blank = (v) => v === null || v === undefined || v === '';
      if (blank(x) !== blank(y)) return blank(x) ? 1 : -1;        // empty cells always go last
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true, sensitivity: 'base' });
      return c * s.dir;
    });
  }
  function sortBy(el) {
    const key = el.dataset.tkey, col = el.dataset.tsort, s = sorts.get(key) || { col, dir: -1 };
    const next = { col, dir: s.col === col ? -s.dir : 1 };
    sorts.set(key, next);
    try { localStorage.setItem('tsort:' + key, JSON.stringify(next)); } catch { /* private mode */ }
    get(key).page = 1;
    redraw.get(key)?.();
  }
  document.addEventListener('click', (e) => { const h = e.target.closest?.('th[data-tsort]'); if (h) sortBy(h); });
  document.addEventListener('keydown', (e) => { const h = e.target.closest?.('th[data-tsort]'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); sortBy(h); } });
  const on = (key, fn) => { redraw.set(key, fn); };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pg]'); if (!b) return;
    const key = b.closest('[data-pager]')?.dataset.pager; if (!key) return;
    get(key).page += b.dataset.pg === 'next' ? 1 : -1;
    redraw.get(key)?.();
  });
  document.addEventListener('change', (e) => {
    const z = e.target.closest?.('[data-pg-size]'); if (!z) return;
    const key = z.closest('[data-pager]')?.dataset.pager; if (!key) return;
    const s = get(key); s.size = Number(z.value) || SIZES[0]; s.page = 1;
    redraw.get(key)?.();
  });

  /* ---------- the one table ----------
   * cols: { h: heading, k: sort key, t(row): plain text, v(row): html, n: a number (right), p: 0 = left out when there is little room,
   *         s(row): html under it when there is little room, x(row): html always under it, c: class }
   * o:    { key: for sorting, open(row): attributes of the button that opens it, more(row): html that opens under the row, tick(row): its tick box,
   *         sub(row): plain text under the first column when there is little room, row(row): attributes of the row, cls(row): its class, label } */
  const mark = (d) => `<svg class="ml-go" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`, GO = mark('M9 5l7 7-7 7'), DOWN = mark('M5 9l7 7 7-7');
  function grid(list, cols, o = {}) {
    const ticks = !!o.tick && list.some((r) => o.tick(r)), goes = !!o.more || (!!o.open && list.some((r) => o.open(r)));
    const cls = (c) => { const x = [c === cols[0] && o.sub && 'mt-1', c.n && 'num', c.p === 0 && 'mt-d', c.c].filter(Boolean).join(' '); return x ? ` class="${x}"` : ''; };
    const inner = (c, r, i) => { const sub = i ? '' : esc(o.sub?.(r) || ''), s = [sub, c.s?.(r)].filter(Boolean).join('<br>'), x = c.x?.(r); return `${c.t ? esc(c.t(r)) : c.v(r)}${s ? `<small class="mt-m">${s}</small>` : ''}${x ? `<small>${x}</small>` : ''}`; };
    const rowOf = (r) => {
      const open = o.open?.(r), more = o.more?.(r), first = open ? `<button type="button" class="mt-go" ${open}><span>` : more ? '<button type="button" class="mt-go" aria-expanded="false"><span>' : '<b>';
      const k = [open || more ? 'mt-row' : '', o.cls?.(r)].filter(Boolean).join(' ');
      return `<tr${k ? ` class="${k}"` : ''}${o.row ? ` ${o.row(r)}` : ''}>${ticks ? `<td class="mt-k">${o.tick(r) || '<span class="pk-hit"></span>'}</td>` : ''}${cols.map((c, i) => `<td${cls(c)}>${i ? inner(c, r, i) : `${first}${inner(c, r, i)}${open || more ? '</span></button>' : '</b>'}`}</td>`).join('')}${goes ? `<td class="mt-a">${open ? GO : more ? DOWN : ''}</td>` : ''}</tr>${more ? `<tr class="mt-x" hidden><td colspan="${cols.length + 1 + (ticks ? 1 : 0)}">${more}</td></tr>` : ''}`;
    };
    return `<div class="m-panel mt-box"><table class="mt"${o.label ? ` aria-label="${esc(o.label)}"` : ''}><thead><tr>${ticks ? '<td class="mt-k"></td>' : ''}${cols.map((c) => { const k = cls(c).slice(8, -1); return o.key && c.k ? th(o.key, c.k, c.h, k) : c.h ? `<th scope="col"${cls(c)}>${c.h}</th>` : `<td${cls(c)}></td>`; }).join('')}${goes ? '<td class="mt-a"></td>' : ''}</tr></thead>
      <tbody>${list.map(rowOf).join('')}</tbody></table></div>`;
  }
  /** A window over a page that is not in Manage: who it is for (the id its taps are told apart by), its name, and what is in it. */
  function win(who, title, body) {
    let d = document.getElementById('tWin');
    if (!d) { d = document.createElement('dialog'); d.id = 'tWin'; d.className = 'sheet-dialog wide'; d.innerHTML = '<div></div>'; document.body.append(d); d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); }); }
    d.dataset.for = who; d.setAttribute('aria-label', title);
    d.firstElementChild.innerHTML = `<div class="scan-head"><strong>${esc(title)}</strong><button type="button" class="btn small ghost" data-close>Close</button></div>${body}`;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  const shut = () => { const d = document.getElementById('tWin'); if (d?.open) d.close(); };
  /** A small dot and a word: how something stands. c: g green, a amber, r red, b blue, n grey. */
  const dot = (c, text) => `<span class="mt-dot"><i class="sys-dot fx-${c}"></i>${text}</span>`;
  // Anywhere on a row does what its first column does.
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('.mt-go[aria-expanded]');
    if (b) { const x = b.closest('tr').nextElementSibling, on = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(on)); x.hidden = !on; return; }
    if (!e.target.closest || e.target.closest('button, a, input, label, select, th, .mt-k')) return;
    e.target.closest('tr.mt-row')?.querySelector('.mt-go')?.click();
  });

  const fileName = (title, ext) => `${String(title).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'table'}_${todayISO()}.${ext}`;

  async function exportXlsx(title, head, rows) {
    try {
      download(fileName(title, 'xlsx'), await Xlsx.simple(title, head, rows));
      toast('Excel file saved', 'ok');
    } catch (e) { toast('Could not make the Excel file: ' + e.message, 'err'); }
  }
  function print(title, subtitle, head, rows) {
    const area = $('#printArea');
    area.innerHTML = `<div class="tbl-print"><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
      <table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    document.body.classList.add('printing', 'print-table');
    const done = () => { document.body.classList.remove('printing', 'print-table'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 80);
  }

  /** The order a table is in ({ col, dir }, or null before it is first drawn), and setting it (finder.js). */
  const sortState = (key) => sorts.get(key) || saved(key);
  function setSort(key, col, dir = 1) {
    sorts.set(key, { col, dir });
    try { localStorage.setItem('tsort:' + key, JSON.stringify({ col, dir })); } catch { /* private mode */ }
    get(key).page = 1;
  }
  return { grid, dot, win, shut, slice, offset, bar, count, reset, on, redraw: (key) => redraw.get(key)?.(), defaults, th, sort, sortState, setSort, exportXlsx, print };
})();
