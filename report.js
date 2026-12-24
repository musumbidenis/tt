/* Term register: one class, one unit, over the term's 12 teaching weeks, up to 5 lessons a week.
 * Only the weeks with something marked are shown, headed with their dates, the latest first. Such a week has 2 lesson columns,
 * or as many as were taught, then a column for each CAT and practical done in it (from CAT Attendances).
 * Possible hours count only lessons the student was on the register for, so students who join late are not marked down.
 * A double lesson fills two cells of its week. CATs and practicals do not count in the hours or the percentage.
 * columns() is the one plan of the columns: the screen, the printed copy, the Excel file and (in worker.js) the Drive copy use it.
 * catTable() gives CAT attendance as its own table (the Excel file's CATs sheet). */
'use strict';

const TermReport = (() => {
  const WEEKS = 12, PER = 5, SHOWN = 2;   // lessons a week: the most there is room for, and the columns a marked week always has
  const mondayOf = (iso) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  };
  const round2 = (n) => Math.round(n * 100) / 100;
  const PERIOD_ORDER = (p) => { const m = /(\d+)/.exec(p || ''); return m ? Number(m[1]) : /ev/i.test(p || '') ? 9 : 0; };
  const dshort = (iso) => (iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');

  /** What a CAT register's column is headed: "CAT 1", "PRAC 3", "SUPP CAT". */
  const catShort = (a) => { const t = String(a.title || ''), m = /(CAT|Oral|Practical)\s*(\d+)/i.exec(t); return m ? `${/^p/i.test(m[1]) ? 'PRAC' : m[1].toUpperCase()} ${m[2]}` : /^Supplementary/i.test(t) ? (/Oral/i.test(t) ? 'SUPP ORAL' : 'SUPP CAT') : 'CAT'; };
  /** "5 - 9 Oct", or "30 Nov - 4 Dec". */
  const weekSpan = (monday) => {
    const f = new Date(monday + 'T00:00:00Z'); f.setUTCDate(f.getUTCDate() + 4);
    const to = f.toISOString().slice(0, 10);
    return `${monday.slice(5, 7) === to.slice(5, 7) ? Number(monday.slice(8)) : dshort(monday)} - ${dshort(to)}`;
  };

  /**
   * input = { weeks: [Monday ISO × 12], lessons: [{ id, date, period, slots (1, or 2 for a double), marks: {adm: 'P'|'A'|'L'|'E'}, names }],
   *           roster: [{ admNo, name, pending }], aliases: { fromAdm: toAdm }, rejected: Set(adm),
   *           lessonHours, latePct, excusedPct, threshold,
   *           assessments: [{ date, title, kind: 'cat'|'extra', marks }] }
   * In the result: a row's cells are PER a week, used is how many each week has, cats is [{ w (0-11), key, label: 'CAT 1' }] and a
   * row's cat is { key: mark }.
   */
  function build(input) {
    const h = Number(input.lessonHours) || 1.5;
    const late = (Number(input.latePct ?? 50)) / 100, exc = (Number(input.excusedPct ?? 100)) / 100;
    const threshold = Number(input.threshold || 75);
    const lessons = [...input.lessons].sort((a, b) => (a.date + PERIOD_ORDER(a.period)).localeCompare(b.date + PERIOD_ORDER(b.period))
      || String(a.date + a.period).localeCompare(b.date + b.period));
    let weeks = (input.weeks || []).slice(0, WEEKS);
    if (!weeks.length) weeks = [...new Set(lessons.map((l) => mondayOf(l.date)))].sort().slice(0, WEEKS);
    const slots = new Map(); // lesson id -> cell indexes; a double has two
    const used = weeks.map(() => 0);
    const overflow = [];
    for (const l of lessons) {
      const w = weeks.indexOf(mondayOf(l.date));
      if (w === -1 || used[w] >= PER) { overflow.push(l); continue; }
      const n = Math.min(Number(l.slots) === 2 ? 2 : 1, PER - used[w]);
      slots.set(l.id, Array.from({ length: n }, (_, k) => w * PER + used[w] + k));
      used[w] += n;
    }
    const alias = input.aliases || {};
    const rejected = input.rejected || new Set();
    const rows = new Map();
    const ensure = (adm, name, extra = {}) => {
      if (!rows.has(adm)) rows.set(adm, { admNo: adm, name: name || adm, cells: Array(WEEKS * PER).fill(''), cat: {}, P: 0, A: 0, L: 0, E: 0, held: 0, ...extra });
      return rows.get(adm);
    };
    for (const t of input.roster || []) if (!rejected.has(t.admNo)) ensure(t.admNo, t.name, { pending: !!t.pending });
    const placed = lessons.filter((l) => slots.has(l.id));
    for (const l of placed) {
      const cells = slots.get(l.id);
      const marks = {};
      for (const [adm, st] of Object.entries(l.marks || {})) {
        const to = alias[adm] || adm;
        if (marks[to] && to !== adm) continue; // the real student's own mark wins over a typo's
        marks[to] = st;
      }
      for (const [adm, st] of Object.entries(marks)) {
        if (!'PALE'.includes(st) || rejected.has(adm)) continue;
        const r = ensure(adm, l.names?.[adm], { unlisted: !(input.roster || []).some((t) => t.admNo === adm) });
        for (const cell of cells) { r.cells[cell] = st; r[st]++; r.held++; }
      }
    }
    const cats = [];
    for (const a of [...(input.assessments || [])].sort((x, y) => x.date.localeCompare(y.date))) {
      const w = weeks.indexOf(mondayOf(a.date)); if (w === -1) continue;
      const label = catShort(a), key = `${w}|${label}|${cats.filter((c) => c.w === w && c.label === label).length}`;   // the same CAT twice in one week: two columns
      cats.push({ w, key, label });
      for (const [adm, st] of Object.entries(a.marks || {})) {
        const r = rows.get(alias[adm] || adm);
        if (r && 'PALE'.includes(st) && !(r.cat[key] && alias[adm])) r.cat[key] = st;
      }
    }
    const list = [...rows.values()].map((r) => {
      const possible = round2(r.held * h);
      const actual = round2((r.P + r.L * late + r.E * exc) * h);
      const pct = possible ? Math.round((actual / possible) * 1000) / 10 : null;
      return { ...r, possible, actual, pct, below: pct !== null && pct < threshold };
    });
    const withPct = list.filter((r) => r.pct !== null);
    return {
      weeks, list, overflow, used, cats, lessonsHeld: placed.reduce((a, l) => a + slots.get(l.id).length, 0), lessonHours: h, threshold,
      avg: withPct.length ? Math.round(withPct.reduce((a, r) => a + r.pct, 0) / withPct.length) : 0,
      below: list.filter((r) => r.below).length,
      latePct: Math.round(late * 100), excusedPct: Math.round(exc * 100),
    };
  }

  /** The columns to show: [{ label: '5 - 9 Oct', cols: [{ label: '1', i: cell } | { label: 'CAT 1', key }] }], the latest week first. */
  const columns = (r) => r.weeks.map((monday, w) => ({ label: weekSpan(monday), cols: [
    ...Array.from({ length: r.used[w] ? Math.max(SHOWN, r.used[w]) : 0 }, (_, k) => ({ label: String(k + 1), i: w * PER + k })),
    ...r.cats.filter((c) => c.w === w)] })).filter((g) => g.cols.length).reverse();
  const markIn = (x, c) => (c.key ? x.cat?.[c.key] : x.cells[c.i]) || '';
  /** How a mark is written: absent from a CAT is Ab, as on the CATs sheet. */
  const written = (x, c) => { const v = markIn(x, c); return c.key && v === 'A' ? 'Ab' : v; };

  /** The register as a strip (phones): a group of cells for each week marked. A CAT or practical is a wider cell. */
  const strip = (x, groups) => `<span class="strip" aria-hidden="true">${groups.map((g) => `<span class="wk">${g.cols.map((c) => `<i class="${markIn(x, c) || 'n'}${c.key ? ' cat' : ''}"></i>`).join('')}</span>`).join('')}</span>`;

  /** Grid like the Excel register (tablets, computers, and phones turned sideways). */
  function sheetTable(r, esc, th) {
    // th(col, label, cls, extra): a heading that sorts the table when tapped (plain headings when not given).
    const h = th || ((col, label, cls, extra) => `<th${extra} class="${cls}">${label}</th>`);
    const groups = columns(r), end = (g, k) => (k === g.cols.length - 1 ? ' end' : '');
    const head1 = '<tr>' + h('adm', '#', 'sticky n', ' rowspan="2"') + h('adm', 'Admission no', 'sticky adm', ' rowspan="2"') + h('name', 'Name', 'sticky nm', ' rowspan="2"')
      + groups.map((g) => `<th colspan="${g.cols.length}" class="wkh">${esc(g.label)}</th>`).join('')
      + h('possible', 'Possible hrs', 'num', ' rowspan="2"') + h('actual', 'Actual hrs', 'num', ' rowspan="2"') + h('pct', '%', 'num', ' rowspan="2"') + '</tr>';
    const head2 = `<tr>${groups.map((g) => g.cols.map((c, k) => `<th class="sub${c.key ? ' cat' : ''}${end(g, k)}">${esc(c.label)}</th>`).join('')).join('')}</tr>`;
    const cellsOf = (x) => groups.map((g) => g.cols.map((c, k) => `<td class="c ${markIn(x, c)}${end(g, k)}">${written(x, c)}</td>`).join('')).join('');
    const body = r.list.map((x, i) => `<tr class="${x.below ? 'below' : ''}">
      <td class="sticky n">${x.sn || i + 1}</td><td class="sticky adm">${esc(x.admNo)}</td>
      <td class="sticky nm">${esc(x.name)}${x.stream ? ` <span class="stag" title="Stream">${esc(x.stream)}</span>` : ''}${x.pending ? ' <span class="ptag">Pending</span>' : ''}</td>
      ${cellsOf(x)}
      <td class="num">${x.possible || ''}</td><td class="num">${x.actual || ''}</td><td class="num pct">${x.pct === null ? '–' : x.pct + '%'}</td></tr>`).join('');
    return `<table class="sheet-table"><thead>${head1}${head2}</thead><tbody>${body || `<tr><td colspan="${groups.reduce((n, g) => n + g.cols.length, 6)}" class="empty">No trainees.</td></tr>`}</tbody></table>`;
  }

  /**
   * CAT attendance as a table: a column for each CAT and practical, by date. A student absent from a CAT who sat it on a later date
   * reads "Ab (Supplementary CAT - Sat 19 Mar)": the same title again, or a supplementary CAT after the latest CAT they missed.
   * students: [{ admNo, name }], items: [{ date, period, kind, title, marks }]
   */
  function catTable(students, items) {
    const sorted = [...items].sort((a, b) => (a.date + PERIOD_ORDER(a.period)).localeCompare(b.date + PERIOD_ORDER(b.period)));
    const sat = (v) => v === 'P' || v === 'L';
    // What a register is for: "cat 1", "practical 3", or '' (a make-up, or a supplementary CAT, that names none). Streams together keep apart.
    const tidy = (a) => String(a.title || '').replace(/\s*\bAttendance\b/i, '').trim();
    const forWhat = (a) => { const m = /^(CAT|Oral|Practical)\s*(\d+)/i.exec(tidy(a)) || (a.kind === 'extra' && /(CAT|Practical)\s*(\d+)/i.exec(tidy(a))); return m ? `${m[1]} ${m[2]}`.toLowerCase().replace('oral', 'cat') : ''; };
    const stream = (a) => / - (?:stream )?([A-H])$/.exec(a.title || '')?.[1] || '';
    // The first register of each CAT is its column; the same CAT on a later date, a supplementary and an old "extra" make one up.
    const cats = [], again = [];
    for (const a of sorted) {
      const w = forWhat(a), seen = w && cats.some((c) => forWhat(c) === w && stream(c) === stream(a));
      (a.kind === 'extra' || seen || /^Supplementary/i.test(tidy(a)) ? again : cats).push(a);
    }
    // One that makes up nothing on this list has its own column, so no register is left out.
    for (const x of [...again]) {
      const w = forWhat(x);
      if (!cats.some((c) => stream(c) === stream(x) && (w ? forWhat(c) === w : c.date <= x.date))) { cats.push(x); again.splice(again.indexOf(x), 1); }
    }
    cats.sort((a, b) => a.date.localeCompare(b.date));
    /** The register where a student absent from this one sat it later: the same CAT, or a supplementary after the latest CAT they missed. */
    const madeUp = (a, adm) => again.find((x) => sat(x.marks?.[adm]) && (forWhat(x) ? forWhat(x) === forWhat(a)
      : a === cats.filter((c) => c.date <= x.date && !/^Practical/i.test(tidy(c)) && c.marks?.[adm] === 'A').pop()));
    const cell = (a, adm) => {
      const v = a.marks?.[adm] || '', sup = v === 'A' && madeUp(a, adm);
      return sup ? `Ab (Supplementary${/^Practical/i.test(tidy(a)) ? '' : /^Oral/i.test(tidy(a)) ? ' Oral' : ' CAT'} - Sat ${dshort(sup.date)})` : v === 'A' ? 'Ab' : v;
    };
    const label = (a, i) => tidy(a).replace(/^cat\b/i, 'CAT') || `CAT ${i + 1}`;
    const rows = students.map((s) => ({ admNo: s.admNo, name: s.name, vals: cats.map((a) => cell(a, s.admNo)) }));
    const count = (k, test) => rows.filter((r) => test(r.vals[k])).length;
    return {
      cols: cats.map((a, i) => ({ label: label(a, i), date: dshort(a.date), kind: 'cat' })),
      rows,
      totals: [
        { label: 'Sat', vals: cats.map((a, k) => count(k, sat)) },
        { label: 'Absent', vals: cats.map((a, k) => count(k, (v) => String(v).startsWith('Ab'))) },
        { label: 'Sat the supplementary', vals: cats.map((a, k) => count(k, (v) => String(v).startsWith('Ab ('))) },
      ],
    };
  }

  /** Data for Xlsx.registerFile and the print view. info.assessments: the CATs and extra attendance, for the CATs sheet. */
  function exportData(r, info) {
    const students = [...r.list].sort((a, b) => a.admNo.localeCompare(b.admNo, undefined, { numeric: true }));
    // Nothing marked yet: two blank columns, so the form can still be printed.
    const groups = columns(r), shown = groups.length ? groups : [{ label: '', cols: [{ label: '1', i: 0 }, { label: '2', i: 1 }] }], cols = shown.flatMap((g) => g.cols);
    return {
      lecturer: info.lecturer, duration: info.duration, classLabel: info.classLabel, level: info.level,
      subject: info.subject, filter: `FILTERED BY: {Class: ${info.misClass || info.classCode}}`,
      groups: shown.map((g) => ({ label: g.label, cols: g.cols.map((c) => ({ label: c.label, cat: !!c.key })) })),
      sheetName: info.sheetName, lecturerComment: info.lecturerComment, hodComment: info.hodComment,
      // Same order as the MIS class register: by admission number.
      students: students.map((x) => ({ admNo: x.admNo, name: x.name, pending: x.pending, vals: cols.map((c) => written(x, c)), possible: x.possible, actual: x.actual })),
      catSheet: info.assessments?.length ? catTable(students, info.assessments) : null,
      approval: info.approval || null,
    };
  }

  /** Printable copy of the register (Save as PDF from the print dialog), same layout as the Excel file. The grid is one table
   * per printed page, with the headings repeated. */
  const PRINT_ROWS = { first: 24, next: 31 };
  /** The heading of the printed registers: crest, college, lecturer, class, level, subject, then the register's title. */
  const headOf = (d, esc, title) => `<div class="rp-head"><img src="icons/rvnp-logo.png" alt=""><div class="rp-title">
        <h1>RIFT VALLEY NATIONAL POLYTECHNIC</h1>
        <table class="rp-fields"><tr><th>NAME OF LECTURER</th><td>${esc(d.lecturer)}</td><th>DURATION</th><td>${esc(d.duration)}</td></tr>
        <tr><th>CLASS</th><td>${esc(d.classLabel)}</td><th>LEVEL</th><td>${esc(d.level)}</td></tr>
        <tr><th>SUBJECT</th><td colspan="3">${esc(d.subject)}</td></tr></table>
        <h2>${title}</h2><p>${esc(d.filter)}</p></div></div>`;
  function printHtml(d, esc) {
    const pages = [];
    for (let i = 0; i < d.students.length;) { const size = pages.length ? PRINT_ROWS.next : PRINT_ROWS.first; pages.push(d.students.slice(i, i + size)); i += size; }
    if (!pages.length) pages.push([]);
    // The comments need about four rows' room on the last page (nine with the approval stamp): if it is full, its last
    // students go over with them.
    const last = pages[pages.length - 1], cap = pages.length === 1 ? PRINT_ROWS.first : PRINT_ROWS.next, room = d.approval ? 9 : 4;
    if (last.length > cap - room && last.length > room) pages.push(last.splice(last.length - room));
    const ends = d.groups.flatMap((g) => g.cols.map((c, k) => (c.cat ? ' k' : '') + (k === g.cols.length - 1 ? ' e' : '')));
    const cellsOf = (s) => ends.map((e, k) => `<td class="c${e}">${s.vals[k] || ''}</td>`).join('');
    const cs = d.catSheet;
    // The CAT register: the same heading as the class register, then S/NO, admission no, names and a column per CAT.
    const catPage = cs?.cols.length ? `<div class="reg-print rp-cats">${headOf(d, esc, 'CAT ATTENDANCE REGISTER')}
      <table class="rp-grid rp-cat"><thead><tr><th>S/NO</th><th>ADMISSION NO</th><th>NAMES</th>${cs.cols.map((c) => `<th>${esc(c.label)}<br><small>${esc(c.date)}</small></th>`).join('')}</tr></thead>
      <tbody>${cs.rows.map((r, i) => `<tr><td>${i + 1}</td><td class="l">${esc(r.admNo)}</td><td class="l">${esc(r.name)}</td>${r.vals.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}
      ${cs.totals.map((t) => `<tr class="tot"><td colspan="3" class="l">${esc(t.label)}</td>${t.vals.map((v) => `<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
    const rowsOf = (list, from) => list.map((s, i) => `<tr><td>${from + i + 1}</td><td class="l">${esc(s.admNo)}</td><td class="l">${esc(s.name)}${s.pending ? ' (pending)' : ''}</td>
      ${cellsOf(s)}
      <td>${s.possible || ''}</td><td>${s.actual || ''}</td><td>${Number(s.possible) ? (Math.round((s.actual / s.possible) * 1000) / 10) + '%' : '-'}</td></tr>`).join('');
    const head = `<thead><tr><th rowspan="2">#</th><th rowspan="2">ADMISSION NO</th><th rowspan="2">NAMES</th>
        ${d.groups.map((g) => `<th colspan="${g.cols.length}" class="e">${esc(g.label).replace(/ (?!\d+ \w+$)/g, '\u00a0').replace(/ (?=\w+$)/, '\u00a0')}</th>`).join('')}<th rowspan="2">Possible Hrs</th><th rowspan="2">Actual Hrs</th><th rowspan="2">Actual Attendance %</th></tr>
        <tr>${d.groups.flatMap((g) => g.cols).map((c, k) => `<th class="c${ends[k]}">${esc(c.label)}</th>`).join('')}</tr></thead>`;
    let from = 0;
    const grids = pages.map((list, p) => { const html = `<table class="rp-grid${p ? ' rp-more' : ''}${ends.length > 32 ? ' rp-many' : ''}">${head}<tbody>${rowsOf(list, from)}</tbody></table>`; from += list.length; return html; }).join('');
    return `<div class="reg-print">
      ${headOf(d, esc, 'GENERAL CLASS REGISTER')}
      ${grids}
      <table class="rp-comments"><tr><th>Lecturer's Comment</th><td>${esc(d.lecturerComment)}</td></tr><tr><th>HOD's Comment</th><td>${esc(d.hodComment)}</td></tr></table>
      ${d.approval && typeof approvalBlock === 'function' ? approvalBlock(d.approval) : ''}
    </div>${catPage}`;
  }

  return { build, columns, strip, catTable, sheetTable, exportData, printHtml, mondayOf, WEEKS };
})();
