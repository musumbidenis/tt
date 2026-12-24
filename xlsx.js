/* Small Excel helpers built on JSZip:
 *   Xlsx.open(data)          read the sheets of an .xlsx / .xlsm file (values only)
 *   Xlsx.registerFile(t, d)  fill the class register template (templates/class-register.xlsx), with CAT weeks as one
 *                            merged column reading "CAT 1" upwards, and a CATs sheet when there are CATs
 *   Xlsx.marksheetFile(t, d) fill the continuous assessment marksheet (templates/marksheet.xlsx)
 * The template keeps RVNP's layout exactly: crest, title block, 12 week blocks of 3 lessons,
 * Possible / Actual hours, the % formula, landscape A4 print setup and the comment rows. */
'use strict';

const Xlsx = (() => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const colNum = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml');
  const serialize = (doc) => new XMLSerializer().serializeToString(doc);
  const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const kids = (el, tag) => [...el.childNodes].filter((n) => n.nodeType === 1 && n.localName === tag);

  /* ---------- reading ---------- */
  async function open(data) {
    const zip = await JSZip.loadAsync(data);
    const file = (p) => zip.file(p) || zip.file(p.replace(/^\//, ''));
    const wbFile = file('xl/workbook.xml');
    if (!wbFile) throw new Error('This is not an Excel workbook');
    const wb = parse(await wbFile.async('string'));
    const rels = parse(await file('xl/_rels/workbook.xml.rels').async('string'));
    const target = {};
    for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
    const sheets = [...wb.getElementsByTagName('sheet')].map((s) => {
      const t = target[s.getAttribute('r:id')] || '';
      return { name: s.getAttribute('name'), path: t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '') };
    });
    let strings = [];
    const ssf = file('xl/sharedStrings.xml');
    if (ssf) {
      strings = [...parse(await ssf.async('string')).getElementsByTagName('si')]
        .map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
    }
    return {
      names: sheets.map((s) => s.name),
      /** Find a sheet by name, ignoring case, spaces and a trailing "s". */
      find(...wanted) {
        const key = (n) => norm(n).replace(/s$/, '');
        for (const w of wanted) { const s = sheets.find((x) => key(x.name) === key(w)); if (s) return s.name; }
        return null;
      },
      /** Rows of a sheet as arrays (index 0 = column A); strings and numbers as stored. */
      async rows(name) {
        const sh = sheets.find((s) => s.name === name);
        if (!sh) throw new Error(`No sheet called "${name}"`);
        const doc = parse(await file(sh.path).async('string'));
        const out = [];
        for (const row of doc.getElementsByTagName('row')) {
          const r = Number(row.getAttribute('r')) - 1;
          const vals = [];
          for (const c of kids(row, 'c')) {
            const ref = c.getAttribute('r') || '';
            const col = colNum(ref.replace(/\d+/g, '')) - 1;
            const t = c.getAttribute('t');
            const v = kids(c, 'v')[0]?.textContent ?? '';
            let val;
            if (t === 's') val = strings[Number(v)] ?? '';
            else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
            else if (t === 'b') val = v === '1';
            else if (t === 'str' || t === 'e') val = v;
            else val = v === '' ? '' : Number(v);
            vals[col] = val;
          }
          out[r] = vals;
        }
        return out;
      },
    };
  }

  /* ---------- writing the class register ---------- */
  function setCell(doc, row, ref, value) {
    let c = kids(row, 'c').find((x) => x.getAttribute('r') === ref);
    if (!c) {
      c = doc.createElementNS(NS, 'c');
      c.setAttribute('r', ref);
      const n = colNum(ref.replace(/\d+/g, ''));
      const after = kids(row, 'c').find((x) => colNum(x.getAttribute('r').replace(/\d+/g, '')) > n);
      row.insertBefore(c, after || null);
    }
    while (c.firstChild) c.removeChild(c.firstChild);
    c.removeAttribute('t');
    if (value === null || value === undefined || value === '') return c;
    if (typeof value === 'object' && value.f) {
      const f = doc.createElementNS(NS, 'f'); f.textContent = value.f; c.appendChild(f);
      const v = doc.createElementNS(NS, 'v'); v.textContent = String(value.v); c.appendChild(v);
      if (typeof value.v !== 'number') c.setAttribute('t', 'str');
    } else if (typeof value === 'number') {
      const v = doc.createElementNS(NS, 'v'); v.textContent = String(value); c.appendChild(v);
    } else {
      c.setAttribute('t', 'inlineStr');
      const is = doc.createElementNS(NS, 'is');
      const t = doc.createElementNS(NS, 't');
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      t.textContent = String(value);
      is.appendChild(t); c.appendChild(is);
    }
    return c;
  }
  function renumber(row, n) {
    row.setAttribute('r', String(n));
    for (const c of kids(row, 'c')) c.setAttribute('r', c.getAttribute('r').replace(/\d+$/, String(n)));
    return row;
  }
  const safeSheetName = (s) => String(s || 'Register').replace(/[[\]:*?/\\]/g, '-').slice(0, 31);
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /**
   * d = { lecturer, duration, classLabel, level, subject, filter, groups: [{ label: '5 - 9 Oct', cols: [{ label, cat }] }], sheetName,
   *       students: [{ admNo, name, cells: [36 × 'P'|'A'|'L'|'E'|''], possible, actual }],
   *       lecturerComment, hodComment,
   *       cats: [{ w (0-11), label: 'CAT 1', date }], catSheet: TermReport.catTable() result or null }
   */
  async function registerFile(templateData, d) {
    const zip = await JSZip.loadAsync(templateData);
    const path = 'xl/worksheets/sheet1.xml';
    const doc = parse(await zip.file(path).async('string'));
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    const byNum = {};
    for (const r of kids(sheetData, 'row')) byNum[r.getAttribute('r')] = r;
    const proto = { mid: byNum['9'], last: byNum['10'], lect: byNum['11'], hod: byNum['12'] };
    for (const k of ['9', '10', '11', '12']) sheetData.removeChild(byNum[k]);

    // The template has 36 lesson columns (D to AM); this register has its own number, so every row is laid out again. The heading's
    // fields share the width: about half for the lecturer and class, then DURATION / LEVEL and its value.
    const cols = d.groups.flatMap((g) => g.cols), N = cols.length, last = 3 + N + 3, end = colName(last);
    const [PO, AC, PC] = [4 + N, 5 + N, 6 + N].map(colName), a = Math.max(1, Math.round(N * 0.5)), b = Math.max(1, Math.round(N * 0.17));
    const lab = colName(4 + a), val = colName(4 + a + b);
    const from = (r, p) => {
      if (p <= 3) return colName(p);
      if (r === '2' || r === '3') return p < 4 + a ? (p === 4 ? 'D' : 'E') : p < 4 + a + b ? (p === 4 + a ? 'V' : 'W') : p === 4 + a + b ? 'AB' : 'AC';
      return p <= 3 + N ? (p === 4 && r === '4' ? 'D' : 'E') : colName(40 + p - 4 - N);
    };
    for (const r of [...kids(sheetData, 'row'), ...Object.values(proto)]) {
      const n = r.getAttribute('r'), old = new Map(kids(r, 'c').map((c) => [c.getAttribute('r').replace(/\d+/g, ''), c]));
      for (const c of old.values()) r.removeChild(c);
      r.removeAttribute('spans');
      for (let p = 1; p <= last; p++) { const c = old.get(from(n, p)).cloneNode(true); c.setAttribute('r', colName(p) + n); r.appendChild(c); }
    }
    byNum['7'].setAttribute('ht', '42');
    // The lesson columns fill the width the template's 36 took, and are never too narrow for the dates above them.
    const share = cols.reduce((n, c) => n + (c.cat ? 2 : 1), 0), unit = Math.max(3.7, 92 / share);
    const colsEl = doc.getElementsByTagName('cols')[0], widths = kids(colsEl, 'col');
    const colAt = (el, p, w) => { el.setAttribute('min', p); el.setAttribute('max', p); if (w) el.setAttribute('width', w.toFixed(2)); return el; };
    cols.forEach((c, k) => colsEl.insertBefore(colAt(widths[3].cloneNode(true), 4 + k, unit * (c.cat ? 2 : 1)), widths[3]));
    colsEl.removeChild(widths[3]);
    colsEl.insertBefore(colAt(widths[4].cloneNode(true), 4 + N), widths[4]);
    colAt(widths[4], 5 + N); colAt(widths[5], 6 + N);
    const mergeRefs = [`C1:${end}1`, `D4:${end}4`, `A5:${end}5`, `A6:${end}6`, `${PO}7:${PO}8`, `${AC}7:${AC}8`, `${PC}7:${PC}8`];
    for (const r of [2, 3]) mergeRefs.push(...[['D', colName(3 + a)], [lab, colName(3 + a + b)], [val, end]].filter(([x, y]) => x !== y).map(([x, y]) => `${x}${r}:${y}${r}`));
    let at = 4;
    for (const g of d.groups) {
      setCell(doc, byNum['7'], colName(at) + '7', g.label);
      if (g.cols.length > 1) mergeRefs.push(`${colName(at)}7:${colName(at + g.cols.length - 1)}7`);
      g.cols.forEach((c, k) => setCell(doc, byNum['8'], colName(at + k) + '8', c.cat ? c.label.replace(' ', '\n') : Number(c.label)));
      at += g.cols.length;
    }

    setCell(doc, byNum['2'], 'D2', d.lecturer || '');
    setCell(doc, byNum['2'], val + '2', d.duration || '');
    setCell(doc, byNum['3'], 'D3', d.classLabel || '');
    setCell(doc, byNum['3'], val + '3', d.level || '');
    setCell(doc, byNum['4'], 'D4', d.subject || '');
    setCell(doc, byNum['6'], 'A6', d.filter || '');
    const list = d.students.length ? d.students : [{ admNo: '', name: '', vals: [], possible: '', actual: '' }];
    list.forEach((s, i) => {
      const r = 9 + i;
      const row = renumber((i === list.length - 1 ? proto.last : proto.mid).cloneNode(true), r);
      if (s.admNo) {
        setCell(doc, row, 'A' + r, i + 1);
        setCell(doc, row, 'B' + r, s.admNo);
        setCell(doc, row, 'C' + r, s.name + (s.pending ? ' (pending)' : ''));
        s.vals.forEach((v, k) => setCell(doc, row, colName(4 + k) + r, v));
        setCell(doc, row, PO + r, s.possible);
        setCell(doc, row, AC + r, s.actual);
      }
      const ratio = Number(s.possible) ? Number(s.actual) / Number(s.possible) : '-';
      setCell(doc, row, PC + r, { f: `IF(N(${PO}${r})=0,"-",${AC}${r}/${PO}${r})`, v: ratio });
      sheetData.appendChild(row);
    });
    const lr = 9 + list.length, hr = lr + 1;
    const lect = renumber(proto.lect.cloneNode(true), lr);
    setCell(doc, lect, 'D' + lr, d.lecturerComment || '');
    const hod = renumber(proto.hod.cloneNode(true), hr);
    setCell(doc, hod, 'D' + hr, d.hodComment || '');
    sheetData.appendChild(lect);
    sheetData.appendChild(hod);

    const merges = doc.getElementsByTagName('mergeCells')[0];
    for (const m of kids(merges, 'mergeCell')) merges.removeChild(m);
    const addMerge = (ref) => { const m = doc.createElementNS(NS, 'mergeCell'); m.setAttribute('ref', ref); merges.appendChild(m); };
    for (const ref of [...mergeRefs, `A${lr}:C${lr}`, `D${lr}:${end}${lr}`, `A${hr}:C${hr}`, `D${hr}:${end}${hr}`]) addMerge(ref);
    merges.setAttribute('count', String(kids(merges, 'mergeCell').length));
    doc.getElementsByTagName('dimension')[0]?.setAttribute('ref', `A1:${end}${hr}`);
    doc.getElementsByTagName('selection')[0]?.setAttribute('sqref', 'C1');
    zip.file(path, serialize(doc));

    const name = safeSheetName(d.sheetName);
    const quoted = `'${name.replace(/'/g, "''")}'`;
    let wb = await zip.file('xl/workbook.xml').async('string');
    wb = wb.replace('name="Register"', `name="${xmlEsc(name)}"`).replace(/'Register'/g, xmlEsc(quoted)).replace('$A$1:$AP$12', `$A$1:$${end}$${hr}`);
    zip.file('xl/workbook.xml', wb);
    const app = zip.file('docProps/app.xml');
    if (app) zip.file('docProps/app.xml', (await app.async('string')).replace('<vt:lpstr>Register</vt:lpstr>', `<vt:lpstr>${xmlEsc(name)}</vt:lpstr>`));
    if (d.catSheet?.cols.length) await addCatSheet(zip, d);
    return zip.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
  }

  /** Adds a cell format to the workbook's styles and gives its index. */
  async function addStyle(zip, xfXml) {
    let st = await zip.file('xl/styles.xml').async('string');
    const m = /<cellXfs count="(\d+)">/.exec(st);
    const n = Number(m[1]);
    st = st.replace(m[0], `<cellXfs count="${n + 1}">`).replace('</cellXfs>', xfXml + '</cellXfs>');
    zip.file('xl/styles.xml', st);
    return n;
  }

  /** The CATs sheet: a column for each CAT and extra CAT attendance, its date, P / Ab / L / E per student, and totals. */
  async function addCatSheet(zip, d) {
    const cs = d.catSheet, X = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // Template formats: 22 bold title, 17 bold boxed heading (wrapped), 10 boxed centred, 11 boxed left, 3 boxed left (bold row label).
    const cell = (ref, v, s) => (typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>`
      : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`);
    // The heading copies the class register's (template formats 23 college, 14 field label, 18-20 field value, 22 right label, 5 title).
    const width = Math.max(cs.cols.length, 4), last = colName(3 + width), rows = [];
    const blanks = (r, from, to, s) => { let out = ''; for (let k = from; k <= to; k++) out += `<c r="${colName(k)}${r}" s="${s}"/>`; return out; };
    rows.push(`<row r="1" ht="28.95" customHeight="1">${cell('C1', 'RIFT VALLEY NATIONAL POLYTECHNIC', 23)}${blanks(1, 4, 3 + width, 23)}</row>`);
    rows.push(`<row r="2" ht="28.95" customHeight="1">${cell('C2', 'NAME OF LECTURER', 14)}${cell('D2', d.lecturer || '', 18)}${blanks(2, 5, 5, 18)}${cell('F2', 'DURATION', 22)}${cell('G2', d.duration || '', 18)}${blanks(2, 8, 3 + width, 18)}</row>`);
    rows.push(`<row r="3" ht="28.95" customHeight="1">${cell('C3', 'CLASS', 14)}${cell('D3', d.classLabel || '', 19)}${blanks(3, 5, 5, 19)}${cell('F3', 'LEVEL', 22)}${cell('G3', d.level || '', 19)}${blanks(3, 8, 3 + width, 19)}</row>`);
    rows.push(`<row r="4" ht="28.95" customHeight="1">${cell('C4', 'SUBJECT', 14)}${cell('D4', d.subject || '', 20)}${blanks(4, 5, 3 + width, 20)}</row>`);
    rows.push(`<row r="5" ht="28.95" customHeight="1">${cell('A5', 'CAT ATTENDANCE REGISTER', 5)}${blanks(5, 2, 3 + width, 5)}</row>`);
    rows.push(`<row r="6" ht="28.95" customHeight="1">${cell('A6', d.filter || '', 5)}${blanks(6, 2, 3 + width, 5)}</row>`);
    rows.push(`<row r="7" ht="45" customHeight="1">${cell('A7', 'S/NO', 17)}${cell('B7', 'ADMISSION NO', 17)}${cell('C7', 'NAMES', 17)}${cs.cols.map((c, k) => cell(colName(4 + k) + '7', `${c.label}\n${c.date}`, 17)).join('')}</row>`);
    cs.rows.forEach((r, i) => {
      const n = 8 + i;
      rows.push(`<row r="${n}">${cell('A' + n, i + 1, 10)}${cell('B' + n, r.admNo, 11)}${cell('C' + n, r.name, 11)}${r.vals.map((v, k) => cell(colName(4 + k) + n, v, 10)).join('')}</row>`);
    });
    const t0 = 8 + cs.rows.length;
    cs.totals.forEach((t, i) => {
      const n = t0 + i;
      rows.push(`<row r="${n}">${cell('A' + n, t.label, 3)}${cell('B' + n, '', 3)}${cell('C' + n, '', 3)}${t.vals.map((v, k) => cell(colName(4 + k) + n, v, 10)).join('')}</row>`);
    });
    const end = t0 + cs.totals.length - 1;
    const wide = cs.rows.some((r) => r.vals.some((v) => String(v).length > 4));
    const merges = [`C1:${last}1`, 'D2:E2', `G2:${last}2`, 'D3:E3', `G3:${last}3`, `D4:${last}4`, `A5:${last}5`, `A6:${last}6`, ...cs.totals.map((t, i) => `A${t0 + i}:C${t0 + i}`)];
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${end}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<sheetFormatPr defaultRowHeight="18"/><cols><col min="1" max="1" width="7" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/><col min="3" max="3" width="37" customWidth="1"/>`
      + `<col min="4" max="${3 + width}" width="${wide ? 22 : 14}" customWidth="1"/></cols>`
      + `<sheetData>${rows.join('')}</sheetData>`
      + `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      + `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${cs.cols.length > 4 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>`
      + `<drawing r:id="rIdCrest"/></worksheet>`;
    zip.file('xl/worksheets/sheet2.xml', sheet);
    // The crest: a copy of the register's drawing, pointing at the same picture.
    zip.file('xl/drawings/drawing2.xml', await zip.file('xl/drawings/drawing1.xml').async('string'));
    zip.file('xl/drawings/_rels/drawing2.xml.rels', await zip.file('xl/drawings/_rels/drawing1.xml.rels').async('string'));
    zip.file('xl/worksheets/_rels/sheet2.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rIdCrest" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing2.xml"/></Relationships>');
    const ct = await zip.file('[Content_Types].xml').async('string');
    zip.file('[Content_Types].xml', ct.replace('</Types>', '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/drawings/drawing2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'));
    const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    zip.file('xl/_rels/workbook.xml.rels', rels.replace('</Relationships>', '<Relationship Id="rIdCats" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'));
    const wb = await zip.file('xl/workbook.xml').async('string');
    zip.file('xl/workbook.xml', wb.replace('</sheets>', '<sheet name="CATs" sheetId="2" r:id="rIdCats"/></sheets>'));
    const app = zip.file('docProps/app.xml');
    if (app) {
      zip.file('docProps/app.xml', (await app.async('string'))
        .replace('<vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4>', '<vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4>')
        .replace(/<TitlesOfParts><vt:vector size="(\d+)" baseType="lpstr">((?:<vt:lpstr>[^<]*<\/vt:lpstr>))/, (m, n, firstName) => `<TitlesOfParts><vt:vector size="${Number(n) + 1}" baseType="lpstr">${firstName}<vt:lpstr>CATs</vt:lpstr>`));
    }
  }

  /**
   * The RVNP continuous assessment marks sheet per unit of competency.
   * d = { courseCode, courseName, unitCode, unitTitle, series, sheetName,
   *       students: [{ regCode, admNo, name, cat: [3 × number|''], prac: [3 × number|''] }],
   *       footer: { prepared, received, approved: { name, initials, date } } }
   * AVG only when all three marks are in; otherwise C.R.N.M. The heading is cells (the crest is the only picture) and the
   * Prepared / Received / Approved rows are written under the last student, with initials as the signatures.
   */
  async function marksheetFile(templateData, d) {
    const zip = await JSZip.loadAsync(templateData);
    const path = 'xl/worksheets/sheet1.xml';
    const doc = parse(await zip.file(path).async('string'));
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    const byNum = {};
    for (const r of kids(sheetData, 'row')) byNum[r.getAttribute('r')] = r;
    const proto = byNum['16'];
    for (const r of kids(sheetData, 'row')) if (Number(r.getAttribute('r')) >= 16) sheetData.removeChild(r);
    setCell(doc, byNum['10'], 'C10', d.courseCode || '');
    setCell(doc, byNum['10'], 'G10', d.courseName || '');
    setCell(doc, byNum['11'], 'C11', d.cdacc ? `${d.cdacc} (${d.unitCode})` : d.unitCode || '');
    setCell(doc, byNum['11'], 'G11', d.unitTitle || '');
    setCell(doc, byNum['12'], 'C12', d.series || '');
    const merges = doc.getElementsByTagName('mergeCells')[0];
    const addMerge = (ref) => { const m = doc.createElementNS(NS, 'mergeCell'); m.setAttribute('ref', ref); merges.appendChild(m); };
    // A theory unit has no practical columns: its three marks and average take the eight columns in pairs, so the form keeps its width.
    const PAIRS = [['E', 'F'], ['G', 'H'], ['I', 'J'], ['K', 'L']], one = !!d.theoryOnly;
    const pairUp = (r) => PAIRS.forEach(([a, b]) => addMerge(`${a}${r}:${b}${r}`));
    const styleOf = (row, ref, like) => { const at = (x) => kids(row, 'c').find((c) => c.getAttribute('r') === x), s = at(like)?.getAttribute('s'); if (at(ref) && s) at(ref).setAttribute('s', s); };
    const word = d.oral ? 'ORAL' : 'CAT';
    if (one) {
      for (const m of kids(merges, 'mergeCell')) if (['E14:H14', 'I14:L14'].includes(m.getAttribute('ref'))) merges.removeChild(m);
      addMerge('E14:L14'); pairUp(15);
      setCell(doc, byNum['14'], 'E14', 'Theory Marks (100%)'); setCell(doc, byNum['14'], 'I14', '');
      ['F', 'G', 'H', 'I', 'J', 'K'].forEach((c) => styleOf(byNum['14'], c + '14', 'F14'));
      PAIRS.forEach(([a, b], k) => { setCell(doc, byNum['15'], a + '15', ['CAT 1', 'CAT 2', 'CAT 3', 'AVG'][k]); setCell(doc, byNum['15'], b + '15', ''); });
      ['I', 'J', 'K', 'L'].forEach((c) => styleOf(byNum['15'], c + '15', 'E15'));
    } else if (d.oral) {
      setCell(doc, byNum['14'], 'E14', 'Oral Marks (100%)');
      ['E', 'F', 'G'].forEach((c, k) => setCell(doc, byNum['15'], c + '15', `${word} ${k + 1}`));
    }
    const avg = (xs) => (xs.filter((x) => x !== '' && x != null).length === 3 ? Math.round(xs.reduce((n, x) => n + Number(x), 0) / 3) : 'C.R.N.M');
    const list = d.students.length ? d.students : [{ admNo: '', name: '', cat: [], prac: [] }];
    list.forEach((s, i) => {
      const r = 16 + i, row = renumber(proto.cloneNode(true), r);
      if (s.admNo) {
        setCell(doc, row, 'A' + r, i + 1);
        setCell(doc, row, 'B' + r, s.regCode || '');
        setCell(doc, row, 'C' + r, s.admNo);
        setCell(doc, row, 'D' + r, s.name);
        (one ? ['E', 'G', 'I'] : ['E', 'F', 'G']).forEach((c, k) => setCell(doc, row, c + r, s.cat?.[k] ?? ''));
        if (!one) ['I', 'J', 'K'].forEach((c, k) => setCell(doc, row, c + r, s.prac?.[k] ?? ''));
      }
      if (one) {
        styleOf(row, 'K' + r, 'L' + r); styleOf(row, 'H' + r, 'G' + r);
        for (const c of ['H', 'L']) setCell(doc, row, c + r, '');
        if (s.admNo) setCell(doc, row, 'K' + r, { f: `IF(COUNT(E${r}:J${r})=3,ROUND(SUM(E${r}:J${r})/3,0),"C.R.N.M")`, v: avg(s.cat || []) });
        pairUp(r);
      } else if (s.admNo) {
        setCell(doc, row, 'H' + r, { f: `IF(COUNT(E${r}:G${r})=3,ROUND(SUM(E${r}:G${r})/3,0),"C.R.N.M")`, v: avg(s.cat || []) });
        setCell(doc, row, 'L' + r, { f: `IF(COUNT(I${r}:K${r})=3,ROUND(SUM(I${r}:K${r})/3,0),"C.R.N.M")`, v: avg(s.prac || []) });
      }
      sheetData.appendChild(row);
    });
    const last = 15 + list.length, footRow = last + 2, end = footRow + 4;
    // Prepared by / Received by / Approved by, two rows under the last student and a blank row between each.
    // Formats (template): 16 bold label, 17 value on a dotted line, 18 initials on a dotted line.
    const foot = d.footer || {};
    [['Prepared by:', foot.prepared], ['Received by:', foot.received], ['Approved by:', foot.approved]].forEach(([label, who], k) => {
      const r = footRow + k * 2, row = doc.createElementNS(NS, 'row');
      row.setAttribute('r', String(r)); row.setAttribute('ht', '21'); row.setAttribute('customHeight', '1');
      const put = (col, v, s) => setCell(doc, row, col + r, v).setAttribute('s', String(s));
      put('A', label, 16); put('B', '', 16);
      put('C', who?.name || '', 17); put('D', '', 17);
      put('E', 'Signature:', 16); put('F', '', 16);
      put('G', who?.initials || '', 18); put('H', '', 18);
      put('I', 'Date:', 16);
      put('J', who?.date || '', 17); put('K', '', 17); put('L', '', 17);
      sheetData.appendChild(row);
      for (const m of [`A${r}:B${r}`, `C${r}:D${r}`, `E${r}:F${r}`, `G${r}:H${r}`, `J${r}:L${r}`]) addMerge(m);
    });
    merges.setAttribute('count', String(kids(merges, 'mergeCell').length));
    doc.getElementsByTagName('dimension')[0]?.setAttribute('ref', `A1:L${end}`);
    zip.file(path, serialize(doc));
    const name = safeSheetName(d.sheetName || 'Marksheet');
    let wb = await zip.file('xl/workbook.xml').async('string');
    wb = wb.replace('name="Marksheet"', `name="${xmlEsc(name)}"`).replace(/'Marksheet'/g, xmlEsc(`'${name.replace(/'/g, "''")}'`)).replace('$A$1:$L$24', `$A$1:$L$${end}`);
    zip.file('xl/workbook.xml', wb);
    const app = zip.file('docProps/app.xml');
    if (app) zip.file('docProps/app.xml', (await app.async('string')).replace('<vt:lpstr>Marksheet</vt:lpstr>', `<vt:lpstr>${xmlEsc(name)}</vt:lpstr>`));
    return zip.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
  }

  /* ---------- writing a plain table ---------- */
  /** A one-sheet workbook from a header row and rows of text or numbers. */
  async function simple(title, head, rows) {
    const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cell = (v, r, c, style) => {
      const ref = colName(c + 1) + r;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    };
    const all = [head, ...rows];
    const widths = head.map((_, c) => Math.min(60, Math.max(8, ...all.map((r) => String(r[c] ?? '').length)) + 2));
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}">`
      + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${all.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c, i === 0 ? ' s="1"' : '')).join('')}</row>`).join('')}</sheetData></worksheet>`;
    const name = String(title || 'Sheet').replace(/[^A-Za-z0-9 _.-]/g, ' ').trim().slice(0, 31) || 'Sheet';
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
    zip.file('xl/worksheets/sheet1.xml', sheet);
    return zip.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
  }

  /* ---------- writing the CDACC summative practical forms (a styled replica of the printed sheet) ---------- */
  // Fixed cell formats, in the order they are referenced by s="" in the sheet XML (see SP_STYLE below).
  const SP_XF = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',                                                                                                       // 0 plain
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',     // 1 title
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',     // 2 org
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',                    // 3 form
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',                   // 4 formR
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',     // 5 lbl
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',                   // 6 val
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>', // 7 hdr
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',                // 8 sn
    '<xf numFmtId="2" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',        // 9 num2 (0.00)
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',                   // 10 txt
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>',                        // 11 note
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>',          // 12 noteB
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',   // 13 valC
  ];
  const SP_STYLE = { plain: 0, title: 1, org: 2, form: 3, formR: 4, lbl: 5, val: 6, hdr: 7, sn: 8, num2: 9, txt: 10, note: 11, noteB: 12, valC: 13 };
  const SP_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}">`
    + '<fonts count="4"><font><sz val="9"/><name val="Calibri"/></font><font><b/><sz val="9"/><name val="Calibri"/></font>'
    + '<font><b/><sz val="12"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>'
    + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
    + '<border><left style="thin"><color indexed="64"/></left><right style="thin"><color indexed="64"/></right><top style="thin"><color indexed="64"/></top><bottom style="thin"><color indexed="64"/></bottom><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${SP_XF.length}">${SP_XF.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  /**
   * A styled workbook mirroring the official SAMSP sheets, one worksheet per form.
   * sheets: [{ name, crest:boolean, cols:[width per column], heights:{rowIndex:points},
   *            grid:[ row, ... ] where row = [cell|null, ...], merges:[[r0,c0,r1,c1], ...] }] (0-based indices)
   *   cell = { v, s, n } : value v, style key s (SP_STYLE), n=true -> numeric cell. A null cell is empty and unstyled.
   * crestPng: a Uint8Array of the CDACC crest shared by every crest sheet, or null.
   */
  async function spWorkbook(sheets, crestPng) {
    const xmlT = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const used = [];
    const sheetName = (want, i) => {
      const base = (String(want || `Sheet ${i + 1}`).replace(/[[\]:*?/\\]/g, '-').slice(0, 31).trim()) || `Sheet ${i + 1}`;
      let n = base, k = 2;
      while (used.includes(n.toLowerCase())) { const suf = ` (${k++})`; n = base.slice(0, 31 - suf.length) + suf; }
      used.push(n.toLowerCase());
      return n;
    };
    const cellXml = (cell, ref) => {
      if (cell == null) return `<c r="${ref}"/>`;
      const s = cell.s != null ? ` s="${SP_STYLE[cell.s] ?? 0}"` : '';
      if (cell.n && cell.v !== '' && cell.v != null && Number.isFinite(Number(cell.v))) return `<c r="${ref}"${s}><v>${Number(cell.v)}</v></c>`;
      if (cell.v === '' || cell.v == null) return `<c r="${ref}"${s}/>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlT(cell.v)}</t></is></c>`;
    };
    const emu = (px) => Math.round(px * 9525);
    const colPx = (w) => Math.round(w * 7) + 5;                 // Excel column width (chars) -> pixels, roughly

    const zip = new JSZip();
    const specs = sheets.map((sh, i) => ({ ...sh, title: sheetName(sh.name, i) }));
    const anyCrest = specs.some((s) => s.crest) && !!crestPng;
    if (anyCrest) zip.file('xl/media/image1.png', crestPng);

    specs.forEach((sh, i) => {
      const k = i + 1, width = sh.cols.length, last = colName(width), maxRow = sh.grid.length || 1;
      const cols = `<cols>${sh.cols.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
      const rowsXml = sh.grid.map((row, r) => {
        const h = sh.heights && sh.heights[r];
        return `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${row.map((cell, c) => cellXml(cell, colName(c + 1) + (r + 1))).join('')}</row>`;
      }).join('');
      const merges = (sh.merges || []).filter((m) => m[0] !== m[2] || m[1] !== m[3])
        .map(([r0, c0, r1, c1]) => `<mergeCell ref="${colName(c0 + 1)}${r0 + 1}:${colName(c1 + 1)}${r1 + 1}"/>`);
      const hasCrest = sh.crest && crestPng;
      const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + `<worksheet xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
        + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
        + `<dimension ref="A1:${last}${maxRow}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
        + cols + `<sheetData>${rowsXml}</sheetData>`
        + (merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '')
        + '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>'
        + '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
        + (hasCrest ? '<drawing r:id="rIdDr"/>' : '') + '</worksheet>';
      zip.file(`xl/worksheets/sheet${k}.xml`, sheetXml);

      if (hasCrest) {
        const totalPx = sh.cols.reduce((t, w) => t + colPx(w), 0);
        const imgW = 150, imgH = Math.round(150 * 217 / 232), off = Math.max(0, Math.round((totalPx - imgW) / 2));
        zip.file(`xl/drawings/drawing${k}.xml`, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
          + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
          + `<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>${emu(off)}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${emu(4)}</xdr:rowOff></xdr:from>`
          + `<xdr:ext cx="${emu(imgW)}" cy="${emu(imgH)}"/>`
          + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="crest"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
          + '<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
          + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(imgW)}" cy="${emu(imgH)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`
          + '<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>');
        zip.file(`xl/drawings/_rels/drawing${k}.xml.rels`, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>');
        zip.file(`xl/worksheets/_rels/sheet${k}.xml.rels`, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          + `<Relationship Id="rIdDr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>`);
      }
    });

    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`
      + specs.map((sh, i) => `<sheet name="${xmlT(sh.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + specs.map((sh, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    zip.file('xl/styles.xml', SP_STYLES_XML);
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + (anyCrest ? '<Default Extension="png" ContentType="image/png"/>' : '')
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + specs.map((sh, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + specs.map((sh, i) => (sh.crest && crestPng ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : '')).join('')
      + '</Types>');
    return zip.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
  }

  return { open, registerFile, marksheetFile, simple, spWorkbook, colName, colNum };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Xlsx;
