/* Staff sign-in: pick your profile, then enter your PIN on the number pad.
 *   - This device's own people come first. Anyone else types three letters of their name and the server answers
 *     with a few matches, so the public page never lists the whole staff.
 *   - "Use staff code" is there for a new system (code MIS) and when the names cannot be looked up.
 *   - The same pad is used to choose a new PIN (typed twice). PINs are 4 to 8 digits, so the tick key finishes.
 * Needs app.js ($, esc, state, callSheets, saveAuth, getLocal, updateLocal, toast, afterSignIn). */
'use strict';

const PIN_MIN = 4, PIN_MAX = 8;
const si = { who: null, digits: '', mode: 'pin', first: '', busy: false, found: [], known: [], timer: null };

const initialsOf = (name) => String(name || '').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w && !/^ICT$/i.test(w)).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const profileRow = (p) => `<button type="button" class="si-person" data-who="${esc(p.code)}"><span class="si-av" aria-hidden="true">${esc(initialsOf(p.name))}</span><span>${esc(p.name || p.code)}</span></button>`;
async function loadPeople() { si.known = (await getLocal('people', { list: [] })).list || []; }
async function savePeople(list) { si.known = list.slice(0, 6); await updateLocal('people', (d) => { d.list = si.known; }, { list: [] }); }

function siPane(name) {
  $('#signin').hidden = false;
  document.body.classList.add('locked');
  $('#siPick').hidden = name !== 'pick';
  $('#siPad').hidden = name !== 'pad';
}

/** The sign-in screen. Someone whose sign-in has ended goes straight to their own pad. */
function showSignin(message = '') {
  const s = state.auth?.staff;
  if (s?.code) openPad({ code: s.code, name: s.name }, 'pin', message);
  else showPeople(message);
}
async function showPeople(message = '') {
  si.who = null; si.digits = ''; si.first = ''; si.found = [];
  siPane('pick');
  $('#siPickMsg').textContent = message || (!navigator.onLine ? 'Connect to the internet to sign in.' : '');
  $('#siSearch').value = ''; $('#siCode').value = ''; $('#siCodeForm').hidden = true;
  await loadPeople();
  drawPeople();
}
function drawPeople(note = '') {
  const list = $('#siSearch').value.trim() ? si.found : si.known;
  $('#siPeople').innerHTML = list.map(profileRow).join('') + (note ? `<p class="si-note">${esc(note)}</p>` : '');
}
/** Names are looked up from the third letter, a moment after typing stops. */
function searchPeople() {
  clearTimeout(si.timer);
  $('#siPickMsg').textContent = '';
  const q = $('#siSearch').value.trim();
  si.found = si.known.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  if (q.length < 3) { drawPeople(q && !si.found.length ? 'Type at least 3 letters' : ''); return; }
  drawPeople(si.found.length ? '' : 'Searching…');
  si.timer = setTimeout(() => lookUp(q), 300);
}
async function lookUp(q) {
  const current = () => $('#siSearch').value.trim() === q;
  try {
    const res = await callSheets('GET', null, { action: 'staffsearch', q });
    if (!current()) return;
    if (!res.ok) throw new Error(res.error);
    si.found = res.staff;
    drawPeople(res.staff.length ? '' : 'No one by that name. Try another spelling.');
  } catch {
    if (current()) drawPeople(navigator.onLine ? 'Could not look up names. Use your staff code.' : 'Connect to the internet to sign in.');
  }
}

/* ---------- the number pad ---------- */
/** mode: 'pin' signs in, 'new' chooses a PIN, 'again' repeats it. */
function openPad(who, mode = 'pin', message = '') {
  si.who = who; si.mode = mode; si.digits = '';
  siPane('pad');
  $('#siAv').textContent = initialsOf(who.name);
  $('#siName').textContent = who.name || who.code;
  $('#siAsk').textContent = { pin: 'Enter your PIN', new: 'Choose your own PIN, 4 to 8 digits', again: 'Enter the new PIN again' }[mode];
  $('#siBack').hidden = mode !== 'pin' && !!state.auth?.mustChange;   // a first-time PIN has to be replaced
  $('#siForget').hidden = mode !== 'pin' || !si.known.some((p) => p.code === who.code);
  $('#siMsg').textContent = message;
  drawPad();
  $('#siPad').focus({ preventScroll: true });
}
function drawPad() {
  const n = si.digits.length;
  $('#siDots').innerHTML = Array.from({ length: Math.max(PIN_MIN, n) }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
  $('#siCount').textContent = `${plural(n, 'digit')} entered`;
  $$('#siKeys button').forEach((b) => { b.disabled = si.busy || (b.dataset.key === 'ok' && n < PIN_MIN); });
}
function padKey(k) {
  if (si.busy) return;
  if (k === 'ok') { if (si.digits.length >= PIN_MIN) submitPad(); return; }
  if (k === 'del') si.digits = si.digits.slice(0, -1);
  else if (si.digits.length < PIN_MAX) si.digits += k;
  $('#siMsg').textContent = '';
  drawPad();
}
function padWrong(msg) {
  si.digits = '';
  drawPad();
  $('#siMsg').textContent = msg;
  const d = $('#siDots');
  d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake');
  navigator.vibrate?.(200);
}
async function submitPad() {
  const pin = si.digits, who = si.who, choosing = si.mode !== 'pin';
  if (si.mode === 'new') { si.first = pin; openPad(who, 'again'); return; }
  if (si.mode === 'again' && pin !== si.first) { openPad(who, 'new'); padWrong('The two PINs are different. Start again.'); return; }
  si.busy = true; $('#siMsg').textContent = choosing ? 'Saving…' : 'Signing in…'; drawPad();
  try {
    const res = choosing ? await callSheets('POST', { action: 'setPin', auth: state.auth.token, newPin: pin })
      : await callSheets('POST', { action: 'login', staff: who.code, pin });
    if (!res.ok) throw new Error(res.error);
    await saveAuth({ token: res.token, staff: res.staff, mustChange: choosing ? false : res.mustChange });
    await loadPeople();
    await savePeople([{ code: res.staff.code, name: res.staff.name }, ...si.known.filter((p) => p.code !== res.staff.code)]);
    si.busy = false; si.digits = ''; si.first = '';
    if (state.auth.mustChange) { showPinForm(); return; }
    if (choosing) toast('PIN saved', 'ok');
    await afterSignIn();
  } catch (err) {
    si.busy = false;
    if (choosing) openPad(who, 'new');
    padWrong(err.message === 'Wrong staff code or PIN' && who.name !== who.code ? 'Wrong PIN. Try again.' : err.message);
  }
}

/** Choosing a new PIN: after a first-time PIN, or from Profile. */
function showPinForm() { si.first = ''; openPad(state.auth.staff, 'new'); }
function hideSignin() { $('#signin').hidden = true; document.body.classList.remove('locked'); }

function wireSignin() {
  $('#siSearch').addEventListener('input', searchPeople);
  $('#siPeople').addEventListener('click', (e) => {
    const code = e.target.closest('[data-who]')?.dataset.who;
    const p = code && [...si.found, ...si.known].find((x) => x.code === code);
    if (p) openPad(p);
  });
  $('#siUseCode').addEventListener('click', () => { const f = $('#siCodeForm'); f.hidden = !f.hidden; if (!f.hidden) $('#siCode').focus(); });
  $('#siCodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#siCode').value.trim().toUpperCase();
    if (code) openPad({ code, name: code });
  });
  $('#siKeys').addEventListener('click', (e) => { const b = e.target.closest('[data-key]'); if (b) padKey(b.dataset.key); });
  $('#siBack').addEventListener('click', () => { if (si.busy) return; if (si.mode === 'pin') showPeople(); else hideSignin(); });
  $('#siForget').addEventListener('click', async () => { await savePeople(si.known.filter((p) => p.code !== si.who.code)); showPeople(); });
  // A computer's own keys work on the pad too.
  document.addEventListener('keydown', (e) => {
    if ($('#signin').hidden || $('#siPad').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^\d$/.test(e.key)) { e.preventDefault(); padKey(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); padKey('del'); }
    else if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); padKey('ok'); }
  });
}
