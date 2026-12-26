/* Choosing several rows of a list and acting on them together, the same way on every staff list.
 * Tick boxes sit in the rows, with one beside the count that ticks what is shown. When something is ticked, a bar opens at the bottom
 * with how many are selected and what can be done; actions that cannot be reversed are behind the three dots, in red. Every action
 * asks once, naming the rows, then shows its progress; a row that fails is named with the reason and stays selected.
 *   Picks.on(key, cfg)       a list. cfg:
 *     root    the box that holds the list: the bar shows only while this can be seen
 *     noun, many
 *     all()   every row that can be ticked now, filtered or not: [{ id, name, sub, ... }]
 *     match() of those, the rows the search and filters leave, on every page
 *     draw()  draws the list again
 *     acts()  what can be done: { k, label, ing, ed, main, bad, from(row), say(rows), pin, note, choice(rows): [[value, label]], asks, size,
 *             title(count) (the question in other words, "Mark 3 marksheets as received"),
 *             open(rows): the action has a window of its own and Picks asks nothing (making files),
 *             call(ids, { pin, note, choice }) -> { done: [ids], failed: [{ id, error }] }, after(), undo(rows) }
 *   Picks.box(key, ids, label)   a row's tick box (ids: one, or a list when a row stands for several)
 *   Picks.head(key, inside)      the tick box beside the count, around the count itself
 *   Picks.only(key) / has(key, id)   for a list's own filter: "show only what is selected" is on, and is this one selected
 *   Picks.sync()                 brings the bar and the boxes in step; simple.js calls it whenever the page changes
 * Uses app.js ($, $$, esc, toast, plural, pinMemo). */
'use strict';

const Picks = (() => {
  const lists = new Map();   // key -> { cfg, sel: Set, only }
  const SEP = '\u001f';
  let live = '';             // the list whose rows are selected: one at a time, so a button never means two lists
  let job = null;            // the action being asked about or running: { l, act, rows, ... }
  const get = (key) => lists.get(key);
  const on = (key, cfg) => lists.set(key, { key, cfg, sel: new Set(), only: false });
  const idsOf = (i) => i.value.split(SEP);
  const box = (key, ids, label) => `<label class="pk-hit"><input type="checkbox" class="pk-box" data-pk="${key}" value="${esc([].concat(ids).join(SEP))}" aria-label="Select ${esc(label)}"${[].concat(ids).every((id) => has(key, id)) ? ' checked' : ''}></label>`;
  const head = (key, inside) => `<label class="pk-all"><input type="checkbox" class="pk-box" data-pkall="${key}" aria-label="Select all shown">${inside}</label>`;
  const has = (key, id) => !!get(key)?.sel.has(id);
  const only = (key) => !!get(key)?.only;
  const seen = (n) => !!n && (n.checkVisibility ? n.checkVisibility() : n.getClientRects().length > 0);   // not in a closed section
  const root = (l) => document.querySelector(l.cfg.root);
  const boxes = (key) => $$(`input[data-pk="${key}"]`).filter((i) => !i.closest('[hidden]'));
  const count = (n, l) => plural(n, l.cfg.noun, l.cfg.many);
  const rowsOf = (l) => l.cfg.all().filter((r) => l.sel.has(r.id));
  const forAct = (l, a) => rowsOf(l).filter((r) => !a.from || a.from(r));
  const put = (n, html) => { if (n._html !== html) { n._html = html; n.innerHTML = html; } };
  const DOTS = '<svg class="pk-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.500"/></svg>', X = '<svg class="pk-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* ---------- the bar ---------- */
  function bar() {
    let b = $('#pkBar');
    if (!b) { b = document.createElement('div'); b.id = 'pkBar'; b.className = 'pk-bar'; b.hidden = true; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Selected'); document.body.append(b); }
    return b;
  }
  function sync() {
    for (const l of lists.values()) {
      if (l.sel.size && l.cfg.ready?.() !== false) { const can = new Set(l.cfg.all().map((r) => r.id)); for (const id of [...l.sel]) if (!can.has(id)) l.sel.delete(id); }
      if (!l.sel.size) l.only = false;
      const list = boxes(l.key), on = list.filter((i) => idsOf(i).every((id) => l.sel.has(id)));
      for (const i of list) {
        const yes = on.includes(i); if (i.checked !== yes) i.checked = yes;
        i.indeterminate = !yes && idsOf(i).some((id) => l.sel.has(id));
        const row = i.closest('li, tr'); if (row && row.classList.contains('pk-on') !== yes) row.classList.toggle('pk-on', yes);
      }
      for (const a of $$(`input[data-pkall="${l.key}"]`)) { a.checked = list.length > 0 && on.length === list.length; a.indeterminate = on.length > 0 && on.length < list.length; if (a.hidden !== list.length < 2) a.hidden = list.length < 2; }
      for (const s of $$(`[data-pkn="${l.key}"]`)) { const t = count(l.cfg.match().length, l); if (s.textContent !== t) s.textContent = t; }
    }
    const l = get(live), b = bar(), show = !!l && l.sel.size > 0 && seen(root(l));
    if (b.hidden === show) b.hidden = !show;
    if (document.body.classList.contains('pk-open') !== (show && !b.closest('dialog'))) document.body.classList.toggle('pk-open', show && !b.closest('dialog'));
    if (!show) return;
    const host = root(l).closest('dialog') || document.body;
    if (b.parentElement !== host) { host.append(b); document.body.classList.toggle('pk-open', host === document.body); }
    const n = l.sel.size, here = new Set(boxes(l.key).flatMap(idsOf)), away = [...l.sel].filter((id) => !here.has(id)).length;
    const more = !l.only && !away && [...here].every((id) => l.sel.has(id)) ? l.cfg.match().length : 0;
    const acts = l.cfg.acts().filter((a) => forAct(l, a).length), easy = acts.filter((a) => !a.bad), bad = acts.filter((a) => a.bad), open = easy.length ? easy : bad;
    const some = open.some((a) => forAct(l, a).length !== n);
    const was = document.activeElement?.dataset?.pkact;
    put(b, `<div class="pk-in"><div class="pk-top"><b role="status">${count(n, l)} selected</b>${more > n ? `<button type="button" class="pk-link" data-pkact="all">Select all ${more}</button>`
      : l.only ? '<button type="button" class="pk-link" data-pkact="only">Back to the list</button>' : away ? `<button type="button" class="pk-link" data-pkact="only">${away} not in view</button>` : ''}
      <button type="button" class="pk-x" data-pkact="none" aria-label="Clear the selection">${X}</button></div>
      <div class="pk-acts">${open.map((a) => `<button type="button" class="btn${a.bad ? ' danger solid' : a.main ? ' primary' : ''}" data-pkact="do.${a.k}">${esc(a.label)}${some ? ` ${forAct(l, a).length}` : ''}</button>`).join('')}
      ${easy.length && bad.length ? `<button type="button" class="btn pk-dots" data-pkact="menu" aria-haspopup="dialog" aria-label="More actions">${DOTS}</button>` : ''}</div></div>`);
    if (was && !b.contains(document.activeElement)) b.querySelector(`[data-pkact="${was}"]`)?.focus({ preventScroll: true });
  }
  function choose(l, ids, yes) {
    if (yes && live !== l.key) { const old = get(live); live = l.key; if (old?.sel.size) { const redraw = old.only; old.sel.clear(); old.only = false; if (redraw) old.cfg.draw(); } }
    for (const id of ids) l.sel[yes ? 'add' : 'delete'](id);
    if (!l.sel.size && l.only) { l.only = false; l.cfg.draw(); }
    sync();
  }
  function clear(l) { const redraw = l.only; l.sel.clear(); l.only = false; if (redraw) l.cfg.draw(); sync(); }

  /* ---------- asking, doing, saying what happened ---------- */
  function sheet() {
    let d = $('#pkDialog');
    if (!d) {
      document.body.insertAdjacentHTML('beforeend', '<dialog id="pkDialog" class="sheet-dialog pk-dialog" aria-labelledby="pkTitle"></dialog>');
      d = $('#pkDialog');
      d.addEventListener('cancel', (e) => { if (job?.busy) e.preventDefault(); });
      d.addEventListener('close', () => { job = null; d.innerHTML = ''; sync(); });
      d.addEventListener('input', () => { const x = d.querySelector('#pkErr'); if (x) x.textContent = ''; });
      d.addEventListener('submit', (e) => { e.preventDefault(); go(); });
      d.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pkact]'); if (!b) return;
        const [k, x] = b.dataset.pkact.split('.');
        if (k === 'close') d.close();
        else if (k === 'do') { const l = job.l; ask(l, x); }
        else if (k === 'retry') { job.rows = job.rows.filter((r) => job.bad.some((f) => f.id === r.id)); if (job.act.pin && !(pinMemo && pinMemo.until > Date.now())) draw('ask'); else run(); }
      });
    }
    return d;
  }
  const names = (rows, why) => `<ul class="pk-names" tabindex="0" aria-label="Selected rows">${rows.map((r) => `<li>${esc(r.name)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}${why?.get(r.id) ? `<span class="err-text">${esc(why.get(r.id))}</span>` : ''}</li>`).join('')}</ul>`;
  function ask(l, k) {
    const act = l.cfg.acts().find((a) => a.k === k); if (!act) return;
    const rows = forAct(l, act);
    if (act.open) { if (rows.length) act.open(rows); return; }
    job = { l, act, rows };
    if (rows.length) draw('ask');
  }
  function draw(step, error = '') {
    const d = sheet(), { l, act, rows } = job, of = count(rows.length, l), what = !act ? '' : act.title ? act.title(of) : `${act.label} ${of}`;
    if (step === 'menu') d.innerHTML = `<h2 id="pkTitle">${count(l.sel.size, l)} selected</h2><div class="pk-menu">${l.cfg.acts().filter((a) => a.bad && forAct(l, a).length).map((a) => `<button type="button" class="btn danger-text" data-pkact="do.${a.k}">${esc(a.label)} ${count(forAct(l, a).length, l)}</button>`).join('')}</div>
      <div class="pk-foot"><button type="button" class="btn" data-pkact="close">Close</button></div>`;
    if (step === 'ask') {
      const pin = act.pin && !(pinMemo && pinMemo.until > Date.now());
      d.innerHTML = `<form novalidate><h2 id="pkTitle">${esc(what)}?</h2>${names(rows)}${act.say(rows) ? `<p>${esc(act.say(rows))}</p>` : ''}
        ${act.choice ? `<fieldset class="pk-choice"><legend>${esc(act.asks)}</legend>${act.choice(rows).map(([v, label]) => `<label><input type="radio" name="pkChoice" value="${esc(v)}"${job.choice === v ? ' checked' : ''}><span>${esc(label)}</span></label>`).join('')}</fieldset>` : ''}
        ${act.note ? `<label>${esc(act.note)}<textarea id="pkNote" rows="3" maxlength="500">${esc(job.note || '')}</textarea></label>` : ''}
        ${pin ? '<label>Your PIN<input id="pkPin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="12"></label>' : ''}
        <p class="err-text" id="pkErr" role="alert">${esc(error)}</p>
        <div class="pk-foot"><button class="btn ${act.bad ? 'danger solid' : 'primary'}">${esc(what)}</button><button type="button" class="btn" data-pkact="close">Cancel</button></div></form>`;
    }
    if (step === 'run') d.innerHTML = `<h2 id="pkTitle" role="status" tabindex="-1">${esc(act.ing)} <span id="pkAt">0</span> of ${rows.length}</h2><progress id="pkProg" max="${rows.length}" value="0" aria-labelledby="pkTitle"></progress>`;
    if (step === 'end') d.innerHTML = `<h2 id="pkTitle" tabindex="-1">${job.ok} ${esc(act.ed)}, ${job.bad.length} not</h2><p>${job.bad.length === 1 ? 'This one is' : 'These are'} still selected.</p>
      ${names(rows.filter((r) => job.bad.some((f) => f.id === r.id)), new Map(job.bad.map((f) => [f.id, f.error])))}
      <div class="pk-foot"><button type="button" class="btn primary" data-pkact="retry">Try again</button><button type="button" class="btn" data-pkact="close">Back to the list</button></div>`;
    if (!d.open) d.showModal();
    // Where the keys start: what has to be typed; on a delete, Cancel, so that Enter alone never deletes.
    (d.querySelector('#pkNote, #pkPin') || (act?.bad && step === 'ask' ? d.querySelector('[data-pkact="close"]') : d.querySelector('.pk-foot button, .pk-choice input, #pkTitle')))?.focus({ preventScroll: true });
    d.scrollTop = 0;
  }
  function go() {
    const d = sheet(), { act } = job, pin = d.querySelector('#pkPin'), note = d.querySelector('#pkNote'), err = (t, at) => { d.querySelector('#pkErr').textContent = t; at?.focus(); };
    if (act.choice) { const c = d.querySelector('[name="pkChoice"]:checked'); if (!c) return err('Choose one first', d.querySelector('[name="pkChoice"]')); job.choice = c.value; }
    if (note) { job.note = note.value.trim(); if (!job.note) return err('Write a note first', note); }
    if (pin) { if (!pin.value.trim()) return err('Type your PIN', pin); pinMemo = { pin: pin.value.trim(), until: Date.now() + 5 * 6e4 }; }
    return run();
  }
  /** The rows go in small groups, so the count moves; a group the server refuses is listed with its reason and the rest go on. */
  async function run() {
    const { l, act, rows } = job, size = act.size || 1, bad = [], done = [];
    job.busy = true; draw('run');
    for (let i = 0; i < rows.length; i += size) {
      const part = rows.slice(i, i + size).map((r) => r.id);
      try {
        if (!navigator.onLine && !act.offline) throw new Error('No internet connection');
        const r = await act.call(part, { pin: pinMemo?.pin, note: job.note, choice: job.choice });
        done.push(...r.done); bad.push(...r.failed);
      } catch (e) {
        if (e.needPin) { pinMemo = null; job.busy = false; for (const id of done) l.sel.delete(id); job.rows = rows.filter((r) => !done.includes(r.id)); draw('ask', e.message); return; }
        bad.push(...part.map((id) => ({ id, error: e.message })));
      }
      const at = Math.min(rows.length, i + size); $('#pkAt').textContent = at; $('#pkProg').value = at;
    }
    for (const id of done) l.sel.delete(id);
    try { await act.after?.(done); } catch (e) { toast(e.message, 'err'); }
    job.busy = false; job.ok = done.length; job.bad = bad;
    if (!l.sel.size) l.only = false;
    l.cfg.draw(); sync();
    if (bad.length) { draw('end'); return; }
    const went = rows.filter((r) => done.includes(r.id)), undo = act.undo && act.undo(went, job.choice);
    sheet().close();
    say(l, `${count(done.length, l)} ${act.ed}`, undo && (async () => { try { await undo(); await act.after?.(done); l.cfg.draw(); say(l, 'Put back as it was'); } catch (e) { say(l, e.message, null, 'err'); } }));
  }
  /** The message goes into the window that is open, if one is: behind it, Undo could not be tapped. */
  function say(l, text, undo, kind = 'ok') {
    const t = $('#toast'), d = root(l)?.closest('dialog[open]');
    if (d && t.parentElement !== d) { d.append(t); d.addEventListener('close', () => document.body.append(t), { once: true }); }
    toast(text, kind, undo ? { label: 'Undo', run: undo } : null);
  }
  /** What a call needs from the server's answer; a wrong PIN is asked for again. */
  const need = (r) => { if (!r?.ok) throw Object.assign(new Error(r?.error || 'The server did not answer'), { needPin: !!r?.needPin }); return r; };

  document.addEventListener('change', (e) => {
    const t = e.target, l = get(t.dataset?.pk || t.dataset?.pkall); if (!l) return;
    if (t.dataset.pk) choose(l, idsOf(t), t.checked);
    else choose(l, boxes(l.key).flatMap(idsOf), t.checked);
  });
  // A row with nothing of its own to open (data-pktap) is ticked by tapping anywhere on it.
  document.addEventListener('click', (e) => { const row = e.target.closest?.('[data-pktap]'); if (row && !e.target.closest('.pk-hit')) row.querySelector('.pk-box')?.click(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('#pkBar [data-pkact]'), l = get(live); if (!b || !l) return;
    const [k, x] = b.dataset.pkact.split('.');
    if (k === 'none') { clear(l); (root(l)?.querySelector(`[data-pkall="${l.key}"], [data-pk="${l.key}"]`))?.focus({ preventScroll: true }); }
    else if (k === 'all') choose(l, l.cfg.match().map((r) => r.id), true);
    else if (k === 'only') { l.only = !l.only; l.cfg.draw(); sync(); }
    else if (k === 'menu') { job = { l, act: null, rows: [] }; draw('menu'); }
    else ask(l, x);
  });
  // Searching or filtering means looking at the list again, not only at what is selected. Before the list's own listeners.
  const again = (e) => {
    const l = get(live), t = e.target; if (!l?.only || t.closest?.('#pkDialog') || root(l)?.contains(t)) return;
    if (e.type === 'click' ? t.closest?.('[data-grpconn]') : t.matches?.('select, input:not([type=checkbox])')) l.only = false;
  };
  for (const type of ['input', 'change', 'click']) document.addEventListener(type, again, true);
  // A window that is closed takes its selection with it.
  document.addEventListener('close', (e) => { for (const l of lists.values()) if (l.sel.size && e.target.id !== 'pkDialog' && root(l) && e.target.contains(root(l))) { l.sel.clear(); l.only = false; } sync(); }, true);
  document.addEventListener('keydown', (e) => {
    const l = get(live); if (e.key !== 'Escape' || e.defaultPrevented || !l || bar().hidden || $('dialog[open]')) return;
    if (/^(text|search|textarea|select-one|date|number)$/.test(document.activeElement?.type || '')) return;
    clear(l);
  });
  return { on, box, head, has, only, sync, need, clear: (key) => { const l = get(key); if (l) { l.sel.clear(); l.only = false; sync(); } }, size: (key) => get(key)?.sel.size || 0 };
})();
window.Picks = Picks;
