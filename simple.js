/* The simple look of both apps: one row of tabs, one line, one "?".
 *
 * Every screen still draws its own tabs, choice boxes and help text; this file only shows them another way:
 *   - the tabs inside a screen become one clean row, the same on every screen (a screen without tabs shows its name);
 *   - boxes that say what to open or mark become one line ("L6CS-25S - FOP"), which opens a panel with all of them
 *     (the ones that search, filter or sort a list are finder.js);
 *   - help text (class "help") is read by tapping "?".
 * The real tabs and boxes stay in the page, hidden. A choice in the panel is made on the real one, so each screen's own
 * code runs exactly as before. Search boxes are left where they are.
 * Uses $ and esc, and in the staff app `state` (app.js). Loaded last. The student app has its own lists below. */
'use strict';

const Simple = (() => {
  const STUDENT = document.body.classList.contains('student');
  /** The tabs inside each screen. `name` gives a clearer word than the tab's own label. */
  const TITLES = STUDENT ? [
    { tab: 'checkin', title: 'Check-in' }, { tab: 'poe', title: 'Send evidence' },
    { tab: 'subs', title: 'Submissions', items: '#subsMode button' }, { tab: 'msgs', title: 'Messages' },
  ] : [
    { tab: 'mark', items: '#sessionForm input[name="fKind"]', name: { lesson: 'Lesson', cat: 'CAT Attendances' } },
    { tab: 'reports', items: '#reportMode button' },
    { tab: 'poe', items: '.poe-mode button' },
    { tab: 'manage', items: '#manageMode button' },
    { tab: 'sumprac', items: '.sp > .view-tabs button' },
    { tab: 'board', items: '.nt-top .view-tabs button:not([data-ntab="new"])' },
    { tab: 'tools', items: '#toolsMode button' }, { tab: 'me' },
  ];
  /** Choice boxes that become one line: the line goes before `at`, and also covers the boxes in `more`. */
  const LINES = STUDENT ? [] : [
    { tab: 'mark', at: '#sessionForm .sf-row' },
    { tab: 'poe', at: '.poe-filters:not(.ev-filters)' },
    { tab: 'manage', at: '.poe-filters' },
    { tab: 'sumprac', at: '.sp-pick', more: '.sp-parts' },
  ];
  /** Shorter words for a phone, so a row fits without sliding. */
  /** The row gets narrower when the "?" shows beside it: the tab that is on stays in view. */
  const keepSeen = new ResizeObserver((list) => { for (const { target: row } of list) { const b = row.querySelector('[aria-pressed="true"]'); if (b && (b.offsetLeft < row.scrollLeft || b.offsetLeft + b.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2; } });
  const SHORT = { 'Term and classes': 'Term', 'Trainer POE': 'Trainers', 'POE stats': 'Stats', Verification: 'Verify', 'My evidence': 'Evidence', 'My check-ins': 'Check-ins', 'My attendance': 'Attendance', 'All trainers': 'Trainers', 'All units': 'Units' };
  const REFRESH = '[data-act="reload"], [data-act="treload"], [data-vact="reload"], [data-act="reload-analysis"], [data-act="reload-alerts"]';
  const FEW = 6;   // up to this many choices are shown as buttons, more as a list to pick from
  let open = null, drawn = '';

  const tabEl = (tab) => $(STUDENT ? `.view-${tab}` : `#tab-${tab}`);
  const activeTab = () => (STUDENT ? document.body.dataset.view || 'checkin' : state.activeTab);
  const seen = (el) => !!el && el.getClientRects().length > 0;
  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  /** Only when it changes: this file watches `hidden`, so setting it again each time would never end. */
  const hide = (el, off) => { if (el.hidden !== off) el.hidden = off; };
  /** Would this be on show if this file were not hiding it? (An ancestor hidden by the screen itself counts.) */
  function wanted(el, stop) {
    for (let n = el; n && n !== stop; n = n.parentElement) {
      if (n.hidden) return false;
      const had = n.classList.contains('sx-src');
      if (had) n.classList.remove('sx-src');
      const none = getComputedStyle(n).display === 'none';
      if (had) n.classList.add('sx-src');
      if (none) return false;
    }
    return true;
  }

  /* ---------- the tabs ---------- */
  function titleItems(t) {
    if (!t.items) return [];
    return [...tabEl(t.tab).querySelectorAll(t.items)].filter((el) => !el.hidden).map((el) => {
      const radio = el.type === 'radio', label = radio ? el.closest('label') : el, copy = label.cloneNode(true);
      const num = [...copy.querySelectorAll('.mg-n, .dot, .n')], n = num.filter((x) => !x.hidden).map(text).join('');
      num.forEach((x) => x.remove());
      return { el, n, label: t.name?.[el.value] || text(copy),
        on: radio ? el.checked : el.getAttribute('aria-pressed') === 'true', off: el.disabled, why: label.title };
    });
  }
  function drawTitle(t) {
    const tab = tabEl(t.tab);
    let head = tab.querySelector(':scope > .sx-head');
    if (!head) {
      head = document.createElement('div');
      head.className = 'sx-head sx';
      head.innerHTML = `<span class="sx-t"></span><span class="sx-btns"><button type="button" class="sx-ic" data-sx="refresh" aria-label="Refresh" title="Refresh" hidden><svg class="i" aria-hidden="true"><use href="#i-reload"/></svg></button>
        <button type="button" class="sx-ic" data-sx="help" aria-label="Help for this screen" title="Help" aria-haspopup="dialog" hidden>?</button></span>`;
      const h1 = tab.querySelector(':scope > h1');
      if (h1) h1.after(head); else tab.prepend(head);
    }
    const items = titleItems(t), slot = head.querySelector('.sx-t');
    // While a screen loads its tabs are not there yet: the ones it had stay.
    if (items.length || !slot.innerHTML) {
      const words = (i) => { const s = SHORT[i.label]; return `${s ? `<span class="sx-long">${esc(i.label)}</span><span class="sx-short">${esc(s)}</span>` : esc(i.label)}${i.n ? ` <span class="sx-n">${esc(i.n)}</span>` : ''}`; };
      const html = items.length > 1
        ? `<div class="sx-row" role="group" aria-label="${esc(t.title || text(tab.querySelector(':scope > h1')) || 'Show')}">${items.map((i, n) => `<button type="button" data-sx="tab" data-n="${n}">${words(i)}</button>`).join('')}</div>`
        : `<span class="sx-title">${esc(t.title || items[0]?.label || text(tab.querySelector(':scope > h1')))}</span>`;
      if (slot.dataset.html !== html) {
        const n = slot.contains(document.activeElement) ? document.activeElement.dataset.n : '';
        slot.dataset.html = html; slot.innerHTML = html;
        if (n) slot.querySelector(`[data-n="${n}"]`)?.focus({ preventScroll: true });
      }
      // The one that is on is marked in place, so the keyboard stays where it is.
      slot.querySelectorAll('[data-n]').forEach((b) => {
        const i = items[b.dataset.n], was = b.getAttribute('aria-pressed');
        if (was !== String(i.on)) {
          b.setAttribute('aria-pressed', i.on);
          if (i.on) { const row = b.parentElement; row.scrollLeft = b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2; if (!row.dataset.seen) { row.dataset.seen = 1; keepSeen.observe(row); } }
        }
        if (i.off) { b.setAttribute('aria-disabled', 'true'); b.title = i.why || ''; } else { b.removeAttribute('aria-disabled'); b.removeAttribute('title'); }
      });
    }
    for (const i of items) (i.el.closest('.view-tabs, .kind-row') || i.el).classList.add('sx-tabs');
    hide(head.querySelector('[data-sx="refresh"]'), !refreshButton(t.tab));
    hide(head.querySelector('[data-sx="help"]'), !helps(t.tab).length);
  }
  const refreshButton = (tab) => [...tabEl(tab).querySelectorAll(REFRESH)].find((b) => seen(b.closest('.msec-head')?.parentElement));
  /** The help text that belongs to what is on the screen now. */
  const helps = (tab) => [...tabEl(tab).querySelectorAll('.help')].filter((h) => !h.hidden && text(h) && seen(h.parentElement) && !h.closest('.sx-src'));

  /* ---------- the line ---------- */
  /** The choices in a group of boxes: selects, numbers, ticks and button groups. Search boxes are not among them. */
  function choices(cfg, at) {
    const tab = tabEl(cfg.tab), out = [];
    const roots = [at, ...(cfg.more ? tab.querySelectorAll(cfg.more) : [])];
    for (const root of roots) {
      const boxes = 'select, input[type="number"], input[type="checkbox"], [role="group"], button';
      const chosen = root.matches(boxes) ? [root] : root.querySelectorAll(boxes);
      for (const el of chosen) {
        const group = el.getAttribute('role') === 'group';
        if (group && !el.querySelector('button')) continue;
        if (el.tagName === 'BUTTON' && el.parentElement.closest('[role="group"]')) continue;
        const holder = el.closest('label') || el;
        out.push({ el, holder, type: group ? 'group' : el.tagName === 'SELECT' ? 'select' : el.tagName === 'BUTTON' ? 'button' : el.type,
          label: el.getAttribute('aria-label') || (holder === el ? text(el) : [...holder.childNodes].filter((n) => n !== el && !n.contains?.(el)).map(text).join(' ').trim()),
          show: wanted(holder, tab) });
      }
    }
    return out;
  }
  const isOn = (b) => b.classList.contains('on') || b.getAttribute('aria-pressed') === 'true';
  /** "ICT L6CS-25S (streams A, B)" is "L6CS-25S" on the line and "FOP - Fundamentals of Programming" is "FOP"; the panel shows them in full. */
  const short = (s) => s.replace(/\s*\([^)]*\)/g, '').split(' - ')[0].replace(/^ICT (?=\S*\d)/, '').trim();
  /** What the line says: what is chosen, leaving out what is at its usual setting. */
  function said(list) {
    const out = [];
    for (const c of list.filter((x) => x.show)) {
      if (c.type === 'select') {
        const o = c.el.selectedOptions[0];
        if (!o || c.el.disabled || /\(current\)$/.test(text(o)) || (/^Sort/.test(c.label) && c.el.selectedIndex === 0)) continue;
        if (text(o) !== 'All') out.push(short(text(o)));
      } else if (c.type === 'group') {
        const bs = [...c.el.querySelectorAll('button')], i = bs.findIndex(isOn);
        if (i >= 0 && text(bs[i]) !== 'All') out.push(short(text(bs[i])));
      } else if (c.type === 'checkbox' && c.el.checked && !c.el.closest('[role="group"]')) out.push(c.label);
    }
    const first = list.find((c) => c.show && c.type === 'select');
    return out.filter(Boolean).join(' - ') || text(first?.el.selectedOptions[0]) || 'Choose what to show';
  }
  function drawLine(cfg, at) {
    const list = choices(cfg, at);
    let line = at.previousElementSibling;
    if (!line?.classList.contains('sx-line')) line = null;
    if (!list.some((c) => c.type === 'select')) return;   // nothing to choose here (a search box alone)
    if (!line) {
      line = document.createElement('button');
      line.type = 'button'; line.className = 'sx-line sx'; line.dataset.sx = 'line'; line.setAttribute('aria-haspopup', 'dialog');
      line.innerHTML = '<b></b><span class="sx-v" aria-hidden="true"></span>';
      at.before(line);
    }
    const words = said(list), b = line.firstElementChild;
    if (b.textContent !== words) { b.textContent = words; line.setAttribute('aria-label', `Showing ${words}. Change`); }
    hide(line, !list.some((c) => c.show));
    for (const c of list) c.holder.classList.add('sx-src');
    // A box holding nothing but choices would leave an empty gap.
    for (const box of new Set([at, ...list.map((c) => c.holder.parentElement)])) {
      box.classList.toggle('sx-src', [...box.children].every((n) => n.classList.contains('sx-src')));
    }
  }

  /* ---------- the panel ---------- */
  const dlg = () => $('#sxDialog');
  const cfgOf = (line) => LINES.find((c) => tabEl(c.tab)?.contains(line) && line.nextElementSibling?.matches(c.at) && [...tabEl(c.tab).querySelectorAll(c.at)].includes(line.nextElementSibling));
  const atOf = (o) => [...tabEl(o.cfg.tab).querySelectorAll(o.cfg.at)][o.nth];
  const optBtn = (key, label, on, off, why) => `<button type="button" class="sx-opt" data-k="${key}" aria-pressed="${!!on}"${off ? ` disabled${why ? ` title="${esc(why)}"` : ''}` : ''}><span>${esc(label)}${off && why ? `<small>${esc(why)}</small>` : ''}</span></button>`;
  function panelHtml() {
    if (open.kind === 'help') {
      let last = '';
      return open.items.map((h) => {
        const over = h.closest('details.vcard, section:not(.tab), .card'), name = text(over?.querySelector('h2'));
        const head = name && name !== last ? `<h3>${esc(name)}</h3>` : '';
        last = name || last;
        const copy = h.cloneNode(true);
        copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
        return `${head}<div class="sx-help${h.classList.contains('legend') ? ' legend' : ''}">${copy.innerHTML}</div>`;
      }).join('');
    }
    const at = atOf(open);
    if (!at) return '';
    return choices(open.cfg, at).map((c, n) => {
      if (!c.show) return '';
      const id = `sxf${n}`;
      if (c.type === 'select') {
        const opts = [...c.el.options].filter((o) => !o.hidden);
        if (!opts.length) return '';
        if (opts.length <= FEW) return `<h3 id="${id}">${esc(c.label)}</h3><div class="sx-list" role="group" aria-labelledby="${id}">${opts.map((o) => optBtn(`${n}.${o.index}`, text(o), o.selected, o.disabled || c.el.disabled)).join('')}</div>`;
        return `<label for="${id}">${esc(c.label)}</label><select id="${id}" data-k="${n}"${c.el.disabled ? ' disabled' : ''}>${opts.map((o) => `<option value="${o.index}"${o.selected ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(text(o))}</option>`).join('')}</select>`;
      }
      if (c.type === 'group') return `<h3 id="${id}">${esc(c.label)}</h3><div class="sx-list" role="group" aria-labelledby="${id}">${[...c.el.querySelectorAll('button')].map((b, i) => (b.hidden ? '' : optBtn(`${n}.${i}`, text(b), isOn(b), b.disabled))).join('')}</div>`;
      if (c.type === 'checkbox') return `<label class="check"><input type="checkbox" data-k="${n}"${c.el.checked ? ' checked' : ''}> ${esc(c.label)}</label>`;
      if (c.type === 'number') return `<label for="${id}">${esc(c.label)}</label><input type="number" id="${id}" data-k="${n}" value="${esc(c.el.value)}" min="${esc(c.el.min)}" max="${esc(c.el.max)}" step="${esc(c.el.step)}">`;
      return `<button type="button" class="btn sx-act" data-k="${n}">${esc(c.label)}</button>`;
    }).join('');
  }
  function drawPanel() {
    if (!open || !dlg().open) return;
    const html = panelHtml();
    if (html === drawn) return;
    drawn = html;
    const body = $('#sxBody'), key = body.contains(document.activeElement) ? document.activeElement.dataset.k : '', top = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = top;
    if (key) body.querySelector(`[data-k="${key}"]`)?.focus({ preventScroll: true });
  }
  function show(what, title) {
    open = what; drawn = '';
    $('#sxTitle').textContent = title;
    $('#sxDone').hidden = what.kind !== 'line';
    $('#sxBody').innerHTML = '';
    // The phone's Back button closes an open panel (onBack in both apps). On the first screen there is no step to go back
    // from yet, so one is added; otherwise Back would leave the app.
    const here = STUDENT ? { view: activeTab() } : { tab: activeTab() };
    if (!history.state) history.replaceState({ ...here, first: true }, '');
    if (history.state.first) history.pushState(here, '');
    dlg().showModal();
    drawPanel();
    $('#sxBody').scrollTop = 0;
    $('#sxBody [aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  const changed = (el) => el.dispatchEvent(new Event('change', { bubbles: true }));
  /** A choice made in the panel is made on the real box. */
  function choose(key, value) {
    const [a, b] = key.split('.');
    const at = atOf(open), c = at && choices(open.cfg, at)[a];
    if (!c) return;
    if (c.type === 'select') {
      const i = Number(b ?? value), only = choices(open.cfg, at).filter((x) => x.show).length === 1;
      if (c.el.selectedIndex !== i) { c.el.selectedIndex = i; changed(c.el); }
      if (only) dlg().close();
    }
    else if (c.type === 'group') c.el.querySelectorAll('button')[b]?.click();
    else if (c.type === 'checkbox') c.el.click();
    else if (c.type === 'number') { c.el.value = value; changed(c.el); }
    else { dlg().close(); c.el.click(); }
    later();
  }

  /* ---------- keeping it up to date ---------- */
  function refresh() {
    const t = TITLES.find((x) => x.tab === activeTab());
    if (!t || !tabEl(t.tab) || (STUDENT && $('#viewTabs').hidden)) return;
    for (const cfg of LINES) if (cfg.tab === t.tab) tabEl(cfg.tab).querySelectorAll(cfg.at).forEach((at) => drawLine(cfg, at));
    if (typeof Finder !== 'undefined') Finder.refresh(t.tab);
    if (typeof Picks !== 'undefined') Picks.sync();
    drawTitle(t);
    drawPanel();
  }
  let waiting = 0;
  const later = () => { clearTimeout(waiting); waiting = setTimeout(refresh, 0); };

  function wire() {
    dlg().addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]');
      if (b) return choose(b.dataset.k);
      if (e.target === dlg() || e.target.closest('[data-sxclose]')) dlg().close();
    });
    dlg().addEventListener('change', (e) => { if (e.target.dataset.k) { e.stopPropagation(); choose(e.target.dataset.k, e.target.value); } });
    dlg().addEventListener('close', () => { open = null; });
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sx]');
      if (!b) return later();
      const t = TITLES.find((x) => x.tab === activeTab());
      if (b.dataset.sx === 'tab') {
        const i = titleItems(t)[b.dataset.n];
        if (i?.off) { if (i.why) toast(i.why); } else if (i && !i.on) { i.el.click(); window.scrollTo(0, 0); later(); }
      }
      else if (b.dataset.sx === 'help') show({ kind: 'help', items: helps(t.tab) }, 'Help');
      else if (b.dataset.sx === 'refresh') refreshButton(t.tab)?.click();
      else {
        const cfg = cfgOf(b);
        if (cfg) show({ kind: 'line', cfg, nth: [...tabEl(cfg.tab).querySelectorAll(cfg.at)].indexOf(b.nextElementSibling) }, 'Show');
      }
    });
    document.addEventListener('change', later);
    document.addEventListener('toggle', later, true);
    // Runs before the screen is painted, so the boxes themselves are never seen.
    new MutationObserver(refresh).observe($('main'), { childList: true, attributes: true, attributeFilter: ['hidden'], subtree: true });
    refresh();
  }
  wire();
  return { refresh, choices, short, wanted, tabEl, text };
})();
