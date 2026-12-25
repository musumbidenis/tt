/* The finder: one way to search, filter and sort every list, in both apps.
 *
 *   - one box: type to search, or pick a class, unit, trainer... Each choice sits in the box until it is removed;
 *   - under it a thin coloured line with small labels, only where the list has a status: tap a label to see that part;
 *   - above the list, how many rows there are and the order they are in: tap the order to change it.
 *
 * As in simple.js, every screen still has its own plain controls (a search box, selects, ticks, a status group, a sort
 * select). They stay in the page, hidden, and a choice made here is made on the real one, so a screen's own code runs
 * as before. To give a list the finder, write those controls and add the list to LISTS:
 *   at      the box goes before this element (one that is not redrawn while a person types, if there is one)
 *   from    where the choices are (selects, ticks, numbers); `at` itself when left out
 *           (a select whose first choice is "" can be cleared; one with data-must always has a choice, as a register's stream does)
 *   search  the real search box
 *   status  the select or button group behind the thin line: each option has data-c (r, a, g, b or n) and data-n (its count).
 *           An option without data-c is offered in the box instead. The one with value "" or data-all shows everything
 *   sort    a select, or [label, column, direction] for a Tables list (tables.js)
 *   pick    the list's key in picks.js: a tick box beside the count selects what is shown
 *   key     the Tables key, for the count and the order;  list: the count and the order go before it;  extra: a button beside them
 * Uses $, esc, plural, Tables and Simple. Loaded after simple.js, which calls refresh when a screen changes. */
'use strict';

const Finder = (() => {
  const { choices, short, wanted, tabEl, text } = Simple;
  const STUDENT = document.body.classList.contains('student');
  const marks = () => document.querySelector('#tab-reports')?.classList.contains('marks-mode');
  const evUnit = () => $('#poeUnitF')?.value && !Picks.only('poe');
  const LISTS = STUDENT ? [
    { tab: 'subs', at: '#poeListCard .list-tools', search: '#poeSearch', status: '#poeFilter', key: 'poeMine', list: '#poeList', noun: 'document',
      sort: [['Newest first', 'at', -1], ['Oldest first', 'at', 1], ['Unit', 'unit', 1], ['Status', 'status', 1]] },
    { tab: 'subs', at: '#historyCard .list-tools', sort: '#histSort', list: '#history', noun: 'check-in', count: () => $('#history').children.length },
    { tab: 'subs', at: '#attendCard .list-tools', search: '#attSearch', status: '#attStatus', key: 'attMine', list: '#attendList', noun: 'lesson',
      sort: [['Newest first', 'date', -1], ['Oldest first', 'date', 1], ['Unit', 'unit', 1]] },
  ] : [
    { tab: 'mark', at: '#register .reg-tools', from: [], search: '#regSearch', status: '#counts', sort: '#regSort', key: 'register', list: '#traineeList', noun: 'student' },
    { tab: 'reports', at: '.report-filters', search: () => (marks() ? '#marksSearch' : '#repSearch'), status: () => (marks() ? '' : '#repStatus'),
      key: () => (marks() ? 'marks' : 'report'), list: () => (marks() ? '#marksTable' : '#reportBody'), extra: () => (marks() ? '' : '#viewToggle'), noun: 'student',
      sort: () => (marks() ? [['Admission no.', 'sn', 1], ['Name', 'name', 1], ['Lowest CAT average', 'cat', 1], ['Highest CAT average', 'cat', -1],
        ...($('#marksTable [data-tsort="prac"]') ? [['Lowest practical average', 'prac', 1]] : [])]
        : [['Admission no.', 'adm', 1], ['Name', 'name', 1], ['Lowest first', 'pct', 1], ['Highest first', 'pct', -1]]) },
    { tab: 'reports', at: '#analysis', from: ['#analysis .poe-filters', '#analysis .an-filters'], search: '#anSearch', status: '#anStatus', key: 'analysis', list: '#analysis .an-out', noun: 'unit',
      sort: [['Class', 'cls', 1], ['Unit', 'unit', 1], ['Trainer', 'trainer', 1], ['Most missing', 'missing', -1]] },
    { tab: 'reports', at: '#alerts', from: ['#alerts .poe-filters'], search: '#alertSearch', status: '#alertStatus', key: 'absences', list: '#alerts .al-out', noun: 'record',
      sort: [['Most missed', 'missed', 1], ['Lowest attendance', 'pct', 1], ['Name', 'name', 1], ['Class', 'cls', 1], ['Unit', 'unit', 1], ['Trainer', 'trainer', 1]] },
    { tab: 'poe', at: '#poe', from: ['#poe .ev-filters'], search: '#poeSearch', status: '#poeStatus', pick: 'poe', key: () => (evUnit() ? 'poeUnit' : 'poeAll'), list: '#poe .ev-out', noun: () => (evUnit() ? 'student' : 'submission'),
      sort: () => (evUnit() ? [['Name', 'name', 1], ['Admission no.', 'adm', 1], ['Most to review', 'pending', -1]]
        : [['Newest first', 'sent', -1], ['Oldest first', 'sent', 1], ['Name', 'name', 1], ['Class', 'cls', 1], ['Unit', 'unit', 1]]) },
    { tab: 'poe', at: '#poe', id: 'stats', from: ['#poestats .filters'], search: '#statsQ', status: '#statsStatus', key: 'poeStats', list: '#poestats .ps-out', noun: () => ($('#statsWho')?.value === '' ? 'class' : 'unit'), many: () => ($('#statsWho')?.value === '' ? 'classes' : 'units'),
      sort: [['Class', 'class', 1], ['Least submitted', 'pct', 1], ['Most submitted', 'pct', -1], ['Most to check', 'pending', -1]] },
    { tab: 'manage', at: '#m-signoffs .list-tools', search: '#soSearch', status: '#soStatus', sort: '#soSort', pick: 'so', key: 'signoffs', list: '#soList', noun: 'register' },
    { tab: 'manage', at: '#m-marksheets .ms-pick', search: '#msSearch', status: '#msStatus', pick: 'ms', key: 'marksheets', list: '#m-marksheets .ms-out', noun: 'marksheet',
      sort: [['Class', 'cls', 1], ['Unit', 'unit', 1], ['Trainer', 'trainer', 1]] },
    { tab: 'manage', at: '#m-overview .ov-tools', search: '#ovSearch', status: '#ovStatus', key: 'overview', list: '#ovList', noun: 'class unit',
      sort: () => [...($('#ovStatus') ? [['Behind first', 'behind', -1]] : []), ['Class', 'cls', 1], ['Unit', 'unit', 1], ['Trainer', 'trainer', 1], ...($('#ovStatus') ? [['Lowest attendance', 'pct', 1], ['Longest since marked', 'last', 1]] : [])] },
    { tab: 'manage', at: '#m-candidates .cd-tools', search: '#cdSearch', key: 'candUnits', list: '#cdUnits', noun: 'class unit', sort: [['Class', 'cls', 1], ['Unit', 'unit', 1]] },
    { tab: 'manage', at: '#m-bulk .bk-tools', search: '#bkSearch', pick: 'files', key: 'files', list: '#bkList', noun: () => $('#m-bulk [data-bkby][aria-pressed="true"]')?.dataset.bkby || 'class', many: () => ({ unit: 'units', trainer: 'trainers' })[$('#m-bulk [data-bkby][aria-pressed="true"]')?.dataset.bkby] || 'classes',
      sort: [['Name', 'label', 1], ['Most units', 'n', -1]] },
    { tab: 'manage', at: '#m-phones .stu-tools', search: '#phoneSearch', status: '#phoneStatus', pick: 'phone', key: 'phones', list: '#phoneList', noun: 'student',
      sort: [['Name', 'name', 1], ['Class', 'cls', 1], ['Phone used last', 'seen', -1]] },
    { tab: 'manage', at: '#m-classes .cls-tools', search: '#clsSearch', key: 'classes', list: '#clsList', noun: 'class', many: 'classes', sort: [['Name', 'g', 1], ['Most students', 'n', -1]] },
    { tab: 'manage', at: '#m-staff .list-tools', search: '#staffSearch', status: '#staffStatus', sort: '#staffSort', pick: 'staff', list: '#m-staff ul.staff', noun: 'staff member', count: () => $('#m-staff ul.staff').querySelectorAll(':scope > li:not([hidden])').length },
    { tab: 'manage', at: '#unitsBox .un-tools', search: '#unitsSearch', status: '#unitsStatus', pick: 'units', key: 'units', list: '#unitsList', noun: 'unit',
      sort: [['Name', 'name', 1], ['Code', 'code', 1]] },
  ];
  const FEW = 6;   // a longer list of choices shows this many, then "Show all"
  const icon = (d) => `<svg class="fx-i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const X = icon('M6 6l12 12M18 6L6 18'), DOWN = icon('M6 9l6 6 6-6'), SORT = icon('M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3'), TICK = icon('M5 12.5l4.5 4.5L19 7.5'),
    FIND = '<svg class="fx-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/></svg>';
  const all = new Map();   // what each list's finder is showing: { box, res, input, open, only, focus }
  const val = (v) => (typeof v === 'function' ? v() : v);
  const el = (cfg, k) => { const s = val(cfg[k]); return s && typeof s === 'string' ? tabEl(cfg.tab).querySelector(s) : null; };
  const changed = (x) => x.dispatchEvent(new Event('change', { bubbles: true }));
  /** Written only when different: simple.js watches the page, so writing the same thing again would never end. */
  const put = (node, html) => { if (node._html !== html) { node._html = html; node.innerHTML = html; } };
  const hide = (node, off) => { if (node.hidden !== off) node.hidden = off; };

  /* ---------- reading the real controls ---------- */
  function states(cfg) {
    const src = el(cfg, 'status'); if (!src) return [];
    const list = src.tagName === 'SELECT' ? [...src.options] : [...src.querySelectorAll('button')];
    return list.filter((o) => !o.hidden).map((o, i) => ({ i, src, o, label: text(o), n: Number(o.dataset.n || 0), c: o.dataset.c || '',
      all: 'all' in o.dataset || (src.tagName === 'SELECT' && o.value === ''), on: src.tagName === 'SELECT' ? o.selected : o.getAttribute('aria-pressed') === 'true' }));
  }
  const pickState = (s) => { if (s.src.tagName === 'SELECT') { s.src.value = s.o.value; changed(s.src); } else s.o.click(); };
  const everything = (cfg) => { const list = states(cfg), a = list.find((s) => s.all); if (a && !a.on) pickState(a); };
  /** The class, unit, ticks...: { id, label, kind, opts: [{ i, label, on, n }], token, clear } */
  function picks(cfg) {
    const tab = tabEl(cfg.tab), roots = cfg.from ? cfg.from.map((s) => tab.querySelector(s)).filter(Boolean) : [el(cfg, 'at')];
    const skip = [el(cfg, 'status'), el(cfg, 'sort')], out = [], ticks = new Map();
    for (const c of roots.flatMap((r) => choices({ tab: cfg.tab }, r))) {
      if (skip.includes(c.el) || c.type === 'button' || c.type === 'group' || skip.some((s) => s?.contains(c.el))) continue;
      c.holder.classList.add('sx-src');
      if (!c.show || c.el.disabled) continue;
      if (c.type === 'select') {
        const opts = [...c.el.options].map((o, i) => ({ i, label: text(o), on: o.selected, n: o.dataset.n, none: o.value === '' })), now = opts.find((o) => o.on), free = opts.some((o) => o.none) && !('must' in c.el.dataset);
        if (!now || (free && opts.length === 1)) continue;
        out.push({ kind: 'select', el: c.el, label: c.label, opts, free, token: now.none ? '' : short(now.label) });
      } else if (c.type === 'checkbox') {
        const g = c.el.closest('[role="group"]');
        if (!g) { out.push({ kind: 'tick', el: c.el, label: c.label, free: true, token: c.el.checked ? c.label : '' }); continue; }
        if (!ticks.has(g)) { ticks.set(g, { kind: 'ticks', el: g, label: g.getAttribute('aria-label'), opts: [], free: false }); out.push(ticks.get(g)); }
        ticks.get(g).opts.push({ i: ticks.get(g).opts.length, label: c.label, on: c.el.checked, box: c.el });
      } else if (c.type === 'number') out.push({ kind: 'number', el: c.el, label: c.label, free: false, token: '' });
    }
    for (const t of ticks.values()) t.token = t.opts.filter((o) => o.on).map((o) => o.label).join(', ') || t.label;
    return out;
  }
  function sorts(cfg) {
    const s = val(cfg.sort);
    if (typeof s === 'string') { const sel = el(cfg, 'sort'); return sel ? [...sel.options].map((o, i) => ({ i, label: text(o), on: o.selected, go: () => { sel.selectedIndex = i; changed(sel); } })) : []; }
    if (!s) return [];
    const key = val(cfg.key), now = Tables.sortState(key);
    return s.map(([label, col, dir], i) => ({ i, label, on: now?.col === col && now.dir === dir, go: () => { Tables.setSort(key, col, dir); Tables.redraw(key); } }));
  }

  /* ---------- drawing ---------- */
  const opt = (act, label, on, n) => `<button type="button" class="fx-opt" data-fx="${act}"${on === undefined ? '' : ` aria-pressed="${!!on}"`}><span>${esc(label)}</span>${on ? TICK : n ? `<span class="fx-n">${esc(n)}</span>` : ''}</button>`;
  const group = (label, rows) => (rows.length ? `<h3>${esc(label)}</h3>${rows.join('')}` : '');
  function menu(cfg, st) {
    const q = st.input.value.trim().toLowerCase(), words = q.split(/\s+/), hit = (s) => !q || words.every((w) => s.toLowerCase().includes(w));
    if (st.open === 'sort') return sorts(cfg).map((s) => opt(`sort.${s.i}`, s.label, s.on)).join('');
    const list = picks(cfg), parts = [];
    list.forEach((p, n) => {
      if (st.only !== null && st.only !== n) return;
      if (p.kind === 'select') {
        const rows = p.opts.filter((o) => (st.only === n || (!o.none && !o.on)) && hit(o.label)), few = st.only === n || q ? 40 : FEW, more = rows.length > few + 1;
        parts.push(group(p.label, [...(more ? rows.slice(0, few) : rows).map((o) => opt(`pick.${n}.${o.i}`, o.label, st.only === n ? o.on : undefined, o.n)),
          ...(more ? [q ? '<p class="fx-more">Type more to narrow this down.</p>' : opt(`only.${n}`, `Show all ${rows.length}`)] : [])]));
      } else if (p.kind === 'ticks') { if (st.only === n || q) parts.push(group(p.label, p.opts.filter((o) => hit(o.label)).map((o) => opt(`box.${n}.${o.i}`, o.label, o.on)))); }
      else if (p.kind === 'tick') { if (!p.token && hit(p.label)) parts.push(opt(`tick.${n}`, p.label)); }
      else if (!q) parts.push(`<label class="fx-num">${esc(p.label)}<input type="number" data-fxn="${n}" value="${esc(p.el.value)}" min="${esc(p.el.min)}" max="${esc(p.el.max)}" step="${esc(p.el.step)}"></label>`);
    });
    if (st.only === null) {
      // The line below already shows the statuses, and the order has its own word: typed, they can be picked here too.
      const s = states(cfg).filter((x) => !x.on && !x.all && (q ? hit(x.label) : !x.c && x.n));
      parts.push(group('Show', s.map((x) => opt(`state.${x.i}`, x.label, undefined, String(x.n)))));
      if (q) parts.push(group('Sort', sorts(cfg).filter((x) => !x.on && hit(x.label)).map((x) => opt(`sort.${x.i}`, x.label))));
    }
    return parts.join('');
  }
  function draw(cfg, st) {
    const list = picks(cfg), ss = states(cfg), search = el(cfg, 'search');
    // The box: what is chosen, then the words being typed.
    const other = ss.find((s) => s.on && !s.all && !s.c);
    put(st.toks, list.map((p, n) => (!p.token ? '' : p.free ? `<button type="button" class="fx-tok" data-fx="off.${n}" aria-label="Remove ${esc(p.token)}"><span>${esc(p.token)}</span>${X}</button>`
      : `<button type="button" class="fx-tok must" data-fx="only.${n}" aria-label="${esc(p.label)}: ${esc(p.token)}. Change"><span>${esc(p.token)}</span>${DOWN}</button>`)).join('')
      + (other ? `<button type="button" class="fx-tok" data-fx="all" aria-label="Remove ${esc(other.label)}"><span>${esc(other.label)}</span>${X}</button>` : ''));
    const some = list.some((p) => p.kind !== 'number' && p.token), can = list.length > 0;
    const said = search?.placeholder.startsWith('Find ') ? search.placeholder : '';   // a list that says what can be found keeps its words
    const hint = !search ? 'Filter' : said && !some ? said : some ? 'Search' : can ? 'Search or filter' : search.placeholder;
    if (st.input.placeholder !== hint) { st.input.placeholder = hint; st.input.setAttribute('aria-label', search ? (can ? 'Search or filter' : search.getAttribute('aria-label') || hint) : 'Filter'); }
    if (search && !st.focus && st.input.value !== search.value) st.input.value = search.value;
    hide(st.fld, !search && !can);
    // The thin line, and its labels.
    const bars = ss.filter((s) => s.c), picked = bars.some((s) => s.on), parts = bars.filter((s) => s.n).length > 1;
    hide(st.bar, !parts && !picked); hide(st.leg, !parts && !picked);   // one part alone has nothing to compare or choose
    put(st.bar, bars.filter((s) => s.n).map((s) => `<i class="fx-${s.c}${s.on || !picked ? '' : ' dim'}" style="flex-grow:${s.n}"></i>`).join(''));
    put(st.leg, bars.filter((s) => s.n || s.on).map((s) => `<button type="button" data-fx="state.${s.i}" aria-pressed="${s.on}"><i class="fx-${s.c}"></i>${esc(s.label)} <b>${s.n}</b></button>`).join(''));
    // The count and the order.
    const at = el(cfg, 'list'), key = val(cfg.key), n = cfg.count ? cfg.count() : Tables.count(key), so = sorts(cfg), now = so.find((s) => s.on), extra = el(cfg, 'extra');
    const shown = !!at && at.childElementCount > 0 && !at.hidden && n !== undefined && (n > 0 || picked || some || !!search?.value);
    if (shown && at.previousElementSibling !== st.res) at.before(st.res);
    hide(st.res, !shown);
    const only = cfg.pick && Picks.only(cfg.pick), clear = !only && (picked || other || !!search?.value || list.some((p) => p.free && p.token));
    const many = `<span role="status">${esc(plural(n ?? 0, val(cfg.noun), val(cfg.many)))}</span>`;
    put(st.line, `${cfg.pick && document.querySelector(`[data-pk="${cfg.pick}"]`) ? Picks.head(cfg.pick, many) : many}${clear ? '<button type="button" class="fx-clear" data-fx="clear">Clear</button>' : ''}`
      + (extra ? `<button type="button" class="fx-view" data-fx="extra" aria-label="${esc(text(extra))}" title="${esc(text(extra))}">${extra.querySelector('svg')?.outerHTML || ''}</button>` : '')
      + (so.length > 1 && n > 1 ? `<button type="button" class="fx-sort" data-fx="order" aria-haspopup="true" aria-expanded="${st.open === 'sort'}" aria-label="Order: ${esc(now?.label || 'a column')}. Change"><span>${esc(now?.label || 'Sort')}</span>${SORT}</button>` : ''));
    // The choices, under the box or under the order.
    const html = st.open ? menu(cfg, st) : '';
    put(st.pop, st.open === 'box' ? html : ''); put(st.spop, st.open === 'sort' ? html : '');
    hide(st.pop, !(st.open === 'box' && html)); hide(st.spop, !(st.open === 'sort' && html));
    if (st.input.getAttribute('aria-expanded') !== String(!st.pop.hidden)) st.input.setAttribute('aria-expanded', !st.pop.hidden);
  }
  function make(cfg) {
    const box = document.createElement('div'), res = document.createElement('div');
    box.className = 'fx sx'; res.className = 'fx-res sx';
    box.innerHTML = `<div class="fx-box"><div class="fx-fld">${FIND}<span class="fx-toks"></span><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" role="combobox" aria-haspopup="dialog" aria-expanded="false"></div><div class="fx-pop" role="dialog" aria-label="Choices" hidden></div></div>
      <div class="fx-bar" aria-hidden="true" hidden></div><div class="fx-leg" role="group" aria-label="Status" hidden></div>`;
    res.innerHTML = '<div class="fx-line"></div><div class="fx-pop" role="dialog" aria-label="Order" hidden></div>';
    const id = `fx${all.size}`;
    box.querySelector('.fx-pop').id = id; box.querySelector('input').setAttribute('aria-controls', id);
    const g = (s, r = box) => r.querySelector(s);
    const st = { cfg, box, res, fld: g('.fx-fld'), toks: g('.fx-toks'), input: g('input'), pop: g('.fx-pop'), bar: g('.fx-bar'), leg: g('.fx-leg'), line: g('.fx-line', res), spop: g('.fx-pop', res), open: '', only: null, focus: false };
    box._st = res._st = st;
    all.set(cfg, st);
    return st;
  }
  function refresh(tab) {
    for (const cfg of LISTS) {
      if (cfg.tab !== tab) continue;
      const at = el(cfg, 'at'), from = cfg.from?.length ? tabEl(tab).querySelector(cfg.from[0]) : at;
      let st = all.get(cfg);
      const live = !!at && !!from && wanted(from, tabEl(tab)) && wanted(at, tabEl(tab));
      if (!live) { if (st) { hide(st.box, true); hide(st.res, true); st.open = ''; } continue; }
      if (!st) st = make(cfg);
      for (const k of ['search', 'status', 'sort', 'extra']) { const x = el(cfg, k); if (x) (x.closest('label') || x).classList.add('sx-src'); }
      if (st.box.nextElementSibling !== at) {
        // A screen that drew itself again: the same box goes back in, and typing carries on where it was.
        const typing = st.focus, pos = st.input.selectionStart;
        at.before(st.box);
        if (typing) { st.input.focus({ preventScroll: true }); st.input.setSelectionRange(pos, pos); }
      }
      hide(st.box, !!cfg.pick && Picks.only(cfg.pick));   // only what is selected is shown: searching is not part of that
      draw(cfg, st);
      for (const root of cfg.from ? cfg.from.map((s) => tabEl(tab).querySelector(s)).filter(Boolean) : [at]) root.classList.toggle('sx-src', [...root.children].every((n) => n.classList.contains('sx-src') || n.classList.contains('fx')));
    }
  }

  /* ---------- using it ---------- */
  function close(st, back) {
    if (!st.open) return;
    const from = st.open; st.open = ''; st.only = null; draw(st.cfg, st);
    if (back) (from === 'sort' ? st.line.querySelector('.fx-sort') : st.input)?.focus({ preventScroll: true });
  }
  function type(st, words) {
    if (st.input.value !== words) st.input.value = words;
    const real = el(st.cfg, 'search');
    if (real && real.value !== words) {
      const typing = st.focus;   // the screen may draw itself again now and take the box out for a moment
      real.value = words; real.dispatchEvent(new Event('input', { bubbles: true }));
      st.focus = typing;
    }
  }
  /** A choice was made: the words that found it have done their work. */
  const done = (st) => { type(st, ''); st.open = ''; st.only = null; st.focus = false; st.input.blur(); };
  let busy = false;   // while a choice is made on a real control, its own click is not a click somewhere else
  function act(st, what) { const was = busy; busy = true; try { run(st, what); } finally { busy = was; } }
  function run(st, what) {
    const cfg = st.cfg, [a, n, i] = what.split('.'), p = () => picks(cfg)[n];
    if (a === 'state') { const s = states(cfg).find((x) => x.i === Number(n)); if (st.open) done(st); if (s?.on) everything(cfg); else if (s) pickState(s); }
    else if (a === 'all') everything(cfg);
    else if (a === 'sort') { const s = sorts(cfg)[n]; if (st.open === 'box') done(st); else close(st, true); s?.go(); }
    else if (a === 'order') { st.only = null; st.open = st.open === 'sort' ? '' : 'sort'; draw(cfg, st); st.spop.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true }); return; }
    else if (a === 'only') { type(st, ''); st.only = Number(n); st.open = 'box'; draw(cfg, st); st.pop.scrollTop = 0; (st.pop.querySelector('[aria-pressed="true"]') || st.pop.querySelector('button'))?.focus({ preventScroll: true }); return; }
    else if (a === 'pick') { const x = p(); done(st); if (x && x.el.selectedIndex !== Number(i)) { x.el.selectedIndex = Number(i); changed(x.el); } }
    else if (a === 'tick') { const x = p(); done(st); x?.el.click(); }
    else if (a === 'box') { p()?.opts[i]?.box.click(); draw(cfg, st); return; }
    else if (a === 'off') { const x = p(); if (x?.kind === 'tick') x.el.click(); else if (x) { x.el.selectedIndex = x.opts.find((o) => o.none).i; changed(x.el); } }
    else if (a === 'extra') el(cfg, 'extra')?.click();
    else if (a === 'clear') {
      st.open = ''; st.only = null;
      type(st, '');
      everything(cfg);
      // One at a time: clearing the class can draw the unit's box again.
      for (let left = 6; left; left--) { const k = picks(cfg).findIndex((x) => x.free && x.token); if (k < 0) break; act(st, `off.${k}`); }
    }
    refresh(cfg.tab);
  }
  const owner = (node) => node.closest?.('.fx, .fx-res')?._st;
  document.addEventListener('click', (e) => {
    if (busy) return;
    const st = owner(e.target);
    for (const o of all.values()) if (o !== st) close(o);
    if (!st) return;
    const b = e.target.closest('[data-fx]');
    if (b) { act(st, b.dataset.fx); return; }
    if (e.target.closest('.fx-fld')) { st.input.focus(); st.only = null; st.open = 'box'; draw(st.cfg, st); st.pop.scrollTop = 0; } else if (!e.target.closest('.fx-pop')) close(st);
  });
  document.addEventListener('focusin', (e) => {
    for (const o of all.values()) { o.focus = e.target === o.input; if (o.open && !o.box.contains(e.target) && !o.res.contains(e.target)) close(o); }
  });
  document.addEventListener('focusout', (e) => { const st = owner(e.target); if (st && e.target === st.input && st.input.isConnected) st.focus = false; });
  document.addEventListener('input', (e) => {
    const st = owner(e.target); if (!st || e.target !== st.input) return;
    st.focus = true; st.open = 'box'; st.only = null;
    type(st, st.input.value);
    draw(st.cfg, st);
  });
  document.addEventListener('change', (e) => {
    const st = owner(e.target); if (!st || !e.target.dataset.fxn) return;
    const p = picks(st.cfg)[e.target.dataset.fxn]; p.el.value = e.target.value; changed(p.el);
  });
  document.addEventListener('keydown', (e) => {
    const st = owner(e.target); if (!st) return;
    const pop = st.open === 'sort' ? st.spop : st.pop, opts = [...pop.querySelectorAll('.fx-opt')], at = opts.indexOf(document.activeElement);
    if (e.key === 'Escape' && st.open) { e.preventDefault(); e.stopPropagation(); close(st, true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!st.open) { if (e.target !== st.input) return; st.open = 'box'; draw(st.cfg, st); e.preventDefault(); return; }
      if (!opts.length) return;
      e.preventDefault();
      const to = at + (e.key === 'ArrowDown' ? 1 : -1);
      if (to < 0) st.input.focus({ preventScroll: true }); else (opts[to] || opts[0]).focus();
    } else if (e.key === 'Enter' && e.target === st.input) {
      // The words found rows: show them. They found none but name a choice ("to review"): take it.
      e.preventDefault();
      if (st.input.value.trim() && opts.length && !(st.cfg.count ? st.cfg.count() : Tables.count(val(st.cfg.key)))) act(st, opts[0].dataset.fx); else { close(st); st.input.blur(); }
    } else if (e.key === 'Backspace' && e.target === st.input && !st.input.value) {
      const last = [...st.toks.querySelectorAll('[data-fx^="off"], [data-fx="all"]')].at(-1);
      if (last) { act(st, last.dataset.fx); st.input.focus(); }
    }
  });
  return { refresh };
})();
window.Finder = Finder;
Simple.refresh();
