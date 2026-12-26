/**
 * RVNP Attendance Register — Cloudflare Worker + D1 database (ICT Department).
 *
 * Same requests and replies as apps-script/Code.gs, so the phones work with either server.
 *
 * Set up (Cloudflare dashboard only, free plan, no card):
 *   1. Storage & Databases → D1 → Create database, name it rvnp-attendance.
 *   2. Workers & Pages → Create → Worker → name it rvnp-attendance → Deploy → Edit code:
 *      replace everything with this file → Deploy.
 *   3. The Worker → Settings → Bindings → Add → D1 database: variable name DB, database rvnp-attendance.
 *   4. The Worker → Settings → Variables and Secrets → Add → Secret: ADMIN_PIN = a 6-digit PIN of your choice.
 *      The first sign-in is staff code MIS with that PIN; you then choose your own PIN.
 * The tables are created automatically on the first request. To update later: Edit code, paste, Deploy.
 *
 * Who can do what: TRAINER marks and adds students (pending); HOD approves term registers and sees every
 * class; MIS sets up terms, uploads loading and class lists, approves students and manages staff.
 */

export const VERSION = '7.46.1';
const SCHEMA_VERSION = '35';
const WINDOW_SECONDS = 20;   // how often the lesson QR changes — must match QR_WINDOW in app.js
const CODE_LENGTH = 10;
const TERM_WEEKS = 12;       // every term has 12 teaching weeks
const PER_WEEK = 5, SHOWN_WEEK = 2;   // lessons a week in the term register: the most, and the columns a marked week always has (report.js)
const STATUS_CODE = { Present: 'P', Absent: 'A', Late: 'L', Excused: 'E' };
// IAO: Internal Assessment Officer (reads all evidence and registers; panels). EAO: External Assessment Officer (a visitor
// account with an end date; sees only the verification work given to them). GUEST: someone outside the staff who enters
// summative practical marks only (always with an end date; every other action is refused, see GUEST_ACTIONS).
const ROLES = ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'];
const GONE = "('withdrawn','rejected','inactive')";

// Summative practicals (TVET CDACC moderated practical marks): one sheet set per course of the CDACC nominal roll.
// Also made on first use (spReady), so a database already at this schema version gets them without a version bump.
const SP_SCHEMA = `CREATE TABLE IF NOT EXISTS sp_courses (id TEXT PRIMARY KEY, level TEXT, course TEXT, series TEXT, center_code TEXT, center_name TEXT, qual_code TEXT, assess_date TEXT, candidates INTEGER, updated_by TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS sp_units (course_id TEXT, unit_code TEXT, unit_name TEXT, seq INTEGER, assessor_code TEXT COLLATE NOCASE, assessor_name TEXT, assessor_reg TEXT, verifier_name TEXT, verifier_reg TEXT, manager_name TEXT, assess_date TEXT, n_cand INTEGER, n_int INTEGER, n_ext INTEGER, n_mod INTEGER, locked_at TEXT, locked_by TEXT, updated_at TEXT, modular INTEGER, PRIMARY KEY (course_id, unit_code));
CREATE INDEX IF NOT EXISTS sp_units_assessor ON sp_units (assessor_code);
CREATE TABLE IF NOT EXISTS sp_marks (course_id TEXT, unit_code TEXT, reg_no TEXT COLLATE NOCASE, adm_no TEXT, name TEXT, internal_mark INTEGER, external_mark INTEGER, moderated_mark INTEGER, int_by TEXT, ext_by TEXT, mod_by TEXT, updated_at TEXT, internal_t INTEGER, external_t INTEGER, moderated_t INTEGER, int_t_by TEXT, ext_t_by TEXT, PRIMARY KEY (course_id, unit_code, reg_no));`;
// Columns added after the tables first went live: spReady adds any a database is missing (no version bump, so nobody is signed out).
const SP_ADDED = { sp_units: ['modular INTEGER'], sp_marks: ['internal_t INTEGER', 'external_t INTEGER', 'moderated_t INTEGER', 'int_t_by TEXT', 'ext_t_by TEXT'] };

// One statement per line (D1 exec runs them in order).
const SCHEMA = `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS staff (code TEXT PRIMARY KEY COLLATE NOCASE, name TEXT, roles TEXT, responsibility TEXT, active INTEGER DEFAULT 1, pin_hash TEXT, pin_salt TEXT, pin_version INTEGER DEFAULT 0, must_change INTEGER DEFAULT 1, late_pct INTEGER, excused_pct INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS login_fails (code TEXT PRIMARY KEY COLLATE NOCASE, fails INTEGER, until TEXT);
CREATE TABLE IF NOT EXISTS terms (id TEXT PRIMARY KEY, name TEXT, duration TEXT, start_date TEXT, weeks INTEGER, breaks TEXT, status TEXT, updated_at TEXT, cat_weeks TEXT);
CREATE TABLE IF NOT EXISTS classes (code TEXT PRIMARY KEY, name TEXT, level TEXT, mis_class TEXT, population INTEGER);
CREATE TABLE IF NOT EXISTS units (class_code TEXT, code TEXT, name TEXT, PRIMARY KEY (class_code, code));
CREATE TABLE IF NOT EXISTS loading (term_id TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, trainer_code TEXT COLLATE NOCASE, trainer_name TEXT, lessons_per_week REAL, hours_per_week REAL, population INTEGER, updated_at TEXT, joint TEXT, v INTEGER DEFAULT 1, by_hand INTEGER, by_name TEXT, PRIMARY KEY (term_id, class_code, unit_code));
CREATE TABLE IF NOT EXISTS trainees (adm_no TEXT PRIMARY KEY COLLATE NOCASE, name TEXT, class_code TEXT, status TEXT DEFAULT 'active', mis_class TEXT, added_by TEXT, added_at TEXT, updated_by TEXT, updated_at TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS trainees_class ON trainees (class_code);
CREATE INDEX IF NOT EXISTS trainees_mis ON trainees (mis_class);
${SP_SCHEMA}
CREATE INDEX IF NOT EXISTS classes_mis ON classes (mis_class);
CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, adm_no TEXT, name TEXT, class_code TEXT, reason TEXT, requested_by TEXT, requested_name TEXT, requested_at TEXT, status TEXT, decided_by TEXT, decided_at TEXT, merged_into TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, date TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, period TEXT, trainer_id TEXT, trainer_name TEXT, present INTEGER, absent INTEGER, late INTEGER, excused INTEGER, total INTEGER, pct REAL, updated_at TEXT, synced_at TEXT, term_id TEXT, week INTEGER, data TEXT, kind TEXT, slots INTEGER);
CREATE INDEX IF NOT EXISTS sessions_cu ON sessions (class_code, unit_code, date);
CREATE INDEX IF NOT EXISTS sessions_term ON sessions (term_id);
CREATE TABLE IF NOT EXISTS checkins (session_id TEXT, adm_no TEXT, device_id TEXT, name TEXT, w TEXT, code TEXT, scanned_at TEXT, updated_at TEXT, status TEXT, reason TEXT, PRIMARY KEY (session_id, adm_no, device_id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS checkins_updated ON checkins (updated_at);
CREATE INDEX IF NOT EXISTS checkins_adm ON checkins (adm_no, status);
CREATE TABLE IF NOT EXISTS devices (device_id TEXT PRIMARY KEY, adm_no TEXT COLLATE NOCASE, name TEXT, class_code TEXT, registered_at TEXT, last_seen TEXT);
CREATE INDEX IF NOT EXISTS devices_adm ON devices (adm_no);
CREATE TABLE IF NOT EXISTS signoffs (id TEXT PRIMARY KEY, term_id TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, trainer_code TEXT, trainer_name TEXT, lecturer_comment TEXT, submitted_at TEXT, status TEXT, hod_code TEXT, hod_name TEXT, hod_comment TEXT, decided_at TEXT);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, staff_code TEXT, name TEXT, action TEXT, details TEXT);
CREATE INDEX IF NOT EXISTS audit_action ON audit (action, id);
CREATE INDEX IF NOT EXISTS sessions_synced ON sessions (synced_at);
CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, adm_no TEXT COLLATE NOCASE, name TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, item TEXT, version INTEGER, file_id TEXT, file_name TEXT, bytes INTEGER, pages INTEGER, submitted_at TEXT, status TEXT, decided_by TEXT, decided_name TEXT, decided_at TEXT, comment TEXT, received_at TEXT, updated_at TEXT, seen_at TEXT);
CREATE INDEX IF NOT EXISTS evidence_adm ON evidence (adm_no, unit_code, item);
CREATE INDEX IF NOT EXISTS evidence_cu ON evidence (class_code, unit_code);
CREATE INDEX IF NOT EXISTS evidence_upd ON evidence (updated_at);
CREATE INDEX IF NOT EXISTS evidence_status ON evidence (status, submitted_at);
CREATE INDEX IF NOT EXISTS evidence_sub ON evidence (submitted_at);
CREATE TABLE IF NOT EXISTS poe_links (beneficiary_adm TEXT PRIMARY KEY COLLATE NOCASE, host_adm TEXT COLLATE NOCASE, class_code TEXT, beneficiary_email TEXT, authorised_by TEXT, created_at TEXT, status TEXT DEFAULT 'active', removed_at TEXT, removed_by TEXT);
CREATE INDEX IF NOT EXISTS poe_links_host ON poe_links (host_adm, status);
CREATE TABLE IF NOT EXISTS marks (term_id TEXT, class_code TEXT, unit_code TEXT, adm_no TEXT COLLATE NOCASE, cat1 REAL, cat2 REAL, cat3 REAL, prac1 REAL, prac2 REAL, prac3 REAL, updated_at TEXT, updated_by TEXT, synced_at TEXT, PRIMARY KEY (term_id, class_code, unit_code, adm_no));
CREATE INDEX IF NOT EXISTS marks_synced ON marks (synced_at);
CREATE TABLE IF NOT EXISTS unit_marks (class_code TEXT, unit_code TEXT, adm_no TEXT COLLATE NOCASE, cat1 REAL, cat2 REAL, cat3 REAL, prac1 REAL, prac2 REAL, prac3 REAL, meta TEXT, updated_at TEXT, updated_by TEXT, synced_at TEXT, PRIMARY KEY (class_code, unit_code, adm_no));
CREATE INDEX IF NOT EXISTS unit_marks_synced ON unit_marks (synced_at);
CREATE TABLE IF NOT EXISTS unlocks (term_id TEXT, class_code TEXT, unit_code TEXT, by_code TEXT, by_name TEXT, at TEXT, until TEXT, PRIMARY KEY (term_id, class_code, unit_code));
CREATE INDEX IF NOT EXISTS sessions_trainer ON sessions (trainer_id, synced_at, id);
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, adm_no TEXT COLLATE NOCASE, device_id TEXT, created_at TEXT, last_ok_at TEXT, fail_count INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS push_adm ON push_subs (adm_no);
CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, term_id TEXT, name TEXT, chair TEXT, members TEXT, status TEXT, note TEXT, created_by TEXT, created_at TEXT, decided_by TEXT, decided_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS verifications (id TEXT PRIMARY KEY, panel_id TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, trainer_code TEXT, trainer_name TEXT, verifier TEXT, external TEXT, population INTEGER, risk REAL, size INTEGER, seed TEXT, sample TEXT, reasons TEXT, round INTEGER DEFAULT 1, status TEXT, result TEXT, actions TEXT, response TEXT, responded_at TEXT, submitted_at TEXT, signed_by TEXT, signed_at TEXT, ext_result TEXT, ext_note TEXT, ext_at TEXT, log TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS verifications_panel ON verifications (panel_id);
CREATE INDEX IF NOT EXISTS verifications_upd ON verifications (updated_at);
CREATE TABLE IF NOT EXISTS approvals (ref TEXT PRIMARY KEY, kind TEXT, subject TEXT, title TEXT, info TEXT, fingerprint TEXT, by_code TEXT, by_name TEXT, by_role TEXT, at TEXT, sig TEXT, status TEXT, replaced_by TEXT);
CREATE INDEX IF NOT EXISTS approvals_subject ON approvals (kind, subject);
CREATE TABLE IF NOT EXISTS marksheets (id TEXT PRIMARY KEY, class_code TEXT, unit_code TEXT, unit_name TEXT, status TEXT, prepared_code TEXT, prepared_name TEXT, prepared_at TEXT, received_code TEXT, received_name TEXT, received_at TEXT, approved_code TEXT, approved_name TEXT, approved_at TEXT, comment TEXT, approval_ref TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS marksheets_upd ON marksheets (updated_at);
CREATE TABLE IF NOT EXISTS enrolments (term_id TEXT, adm_no TEXT COLLATE NOCASE, class_code TEXT, status TEXT, at TEXT, PRIMARY KEY (term_id, adm_no));
CREATE TABLE IF NOT EXISTS verify_list (term_id TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, trainer_code TEXT, trainer_name TEXT, students INTEGER, added_by TEXT, added_at TEXT, PRIMARY KEY (term_id, class_code, unit_code));
CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, at TEXT, by_code TEXT, by_name TEXT, title TEXT, body TEXT, audience TEXT, channels TEXT, staff TEXT, students TEXT, groups TEXT, counts TEXT, board INTEGER, priority TEXT, pinned_until TEXT, need_ack INTEGER);
CREATE INDEX IF NOT EXISTS notices_at ON notices (at);
CREATE TABLE IF NOT EXISTS notice_reads (notice_id TEXT, who TEXT COLLATE NOCASE, at TEXT, PRIMARY KEY (notice_id, who));
CREATE TABLE IF NOT EXISTS notice_acks (notice_id TEXT, who TEXT COLLATE NOCASE, at TEXT, PRIMARY KEY (notice_id, who));
CREATE TABLE IF NOT EXISTS mail_groups (key TEXT PRIMARY KEY, email TEXT, name TEXT, group_name TEXT, added TEXT, want_hash TEXT, synced_at TEXT, error TEXT, failed TEXT);
CREATE TABLE IF NOT EXISTS mail_out (id TEXT PRIMARY KEY, notice_id TEXT, bcc TEXT, reply_to TEXT, subject TEXT, body TEXT, status TEXT, tries INTEGER DEFAULT 0, error TEXT, at TEXT, sent_at TEXT);
CREATE TABLE IF NOT EXISTS deleted_sessions (id TEXT PRIMARY KEY, trainer_id TEXT COLLATE NOCASE, class_code TEXT, unit_code TEXT, by_code TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS deleted_sessions_trainer ON deleted_sessions (trainer_id, at);
CREATE TABLE IF NOT EXISTS sys_stats (day TEXT, action TEXT, n INTEGER DEFAULT 0, refused INTEGER DEFAULT 0, errors INTEGER DEFAULT 0, ms INTEGER DEFAULT 0, max_ms INTEGER DEFAULT 0, reads INTEGER DEFAULT 0, writes INTEGER DEFAULT 0, PRIMARY KEY (day, action)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sys_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, source TEXT, action TEXT, message TEXT, detail TEXT, who TEXT);
CREATE TABLE IF NOT EXISTS verify_checks (verification_id TEXT, adm_no TEXT COLLATE NOCASE, who TEXT, valid INTEGER, authentic INTEGER, current INTEGER, sufficient INTEGER, agree INTEGER, comment TEXT, by_code TEXT, at TEXT, PRIMARY KEY (verification_id, adm_no, who));
CREATE TABLE IF NOT EXISTS trainer_poe (id TEXT PRIMARY KEY, term_id TEXT, trainer_code TEXT COLLATE NOCASE, trainer_name TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, slot TEXT, file_id TEXT, file_name TEXT, mime TEXT, bytes INTEGER, version INTEGER, uploaded_by TEXT, uploaded_name TEXT, uploaded_at TEXT, status TEXT, note TEXT, decided_by TEXT, decided_name TEXT, decided_at TEXT, replaced_at TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS trainer_poe_t ON trainer_poe (term_id, trainer_code);
CREATE TABLE IF NOT EXISTS trainer_poe_signoff (term_id TEXT, trainer_code TEXT COLLATE NOCASE, status TEXT, hod_code TEXT, hod_name TEXT, note TEXT, at TEXT, PRIMARY KEY (term_id, trainer_code));
CREATE TABLE IF NOT EXISTS tpoe_grant (id TEXT PRIMARY KEY, eao_code TEXT COLLATE NOCASE, eao_name TEXT, trainers TEXT, granted_by TEXT, granted_name TEXT, at TEXT, expires TEXT, revoked_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS tools (id TEXT PRIMARY KEY, term_id TEXT, trainer_code TEXT COLLATE NOCASE, trainer_name TEXT, unit_code TEXT, unit_name TEXT, kind TEXT, part TEXT, week INTEGER, classes TEXT, details TEXT, files TEXT, version INTEGER, uploaded_at TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS tools_t ON tools (term_id, trainer_code);
CREATE TABLE IF NOT EXISTS tool_checks (id TEXT PRIMARY KEY, term_id TEXT, trainer_code TEXT COLLATE NOCASE, unit_code TEXT, unit_name TEXT, kind TEXT, status TEXT, note TEXT, sent_at TEXT, by_code TEXT, by_name TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS tool_checks_t ON tool_checks (term_id, status);
CREATE TABLE IF NOT EXISTS unit_list (code TEXT COLLATE NOCASE PRIMARY KEY, name TEXT, type TEXT, updated_by TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS unit_courses (code TEXT COLLATE NOCASE, course TEXT COLLATE NOCASE, type TEXT, cdacc_code TEXT, updated_by TEXT, updated_at TEXT, PRIMARY KEY (code, course));
CREATE INDEX IF NOT EXISTS loading_trainer ON loading (term_id, trainer_code);
CREATE INDEX IF NOT EXISTS requests_status ON requests (status);
CREATE TABLE IF NOT EXISTS taught (id INTEGER PRIMARY KEY AUTOINCREMENT, term_id TEXT, class_code TEXT, unit_code TEXT, unit_name TEXT, trainer_code TEXT COLLATE NOCASE, trainer_name TEXT, lessons_per_week REAL, hours_per_week REAL, from_date TEXT, at TEXT, by_name TEXT);
CREATE INDEX IF NOT EXISTS taught_cu ON taught (term_id, class_code, unit_code);
CREATE INDEX IF NOT EXISTS taught_trainer ON taught (trainer_code);
CREATE TABLE IF NOT EXISTS saves (id TEXT PRIMARY KEY, by_code TEXT, at TEXT, reply TEXT);
CREATE TABLE IF NOT EXISTS roster_log (n INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT, prev TEXT, classes TEXT, at TEXT);`;

const MIGRATIONS = ['ALTER TABLE terms ADD COLUMN cat_weeks TEXT', 'ALTER TABLE sessions ADD COLUMN kind TEXT', 'ALTER TABLE sessions ADD COLUMN slots INTEGER',
  'ALTER TABLE staff ADD COLUMN drive_folder TEXT', 'ALTER TABLE trainees ADD COLUMN reg_code TEXT', 'ALTER TABLE terms ADD COLUMN series TEXT',
  'ALTER TABLE evidence ADD COLUMN seen_at TEXT', 'ALTER TABLE classes ADD COLUMN status TEXT', 'ALTER TABLE classes ADD COLUMN archived_at TEXT',
  'ALTER TABLE classes ADD COLUMN archived_by TEXT', 'ALTER TABLE terms ADD COLUMN lesson_hours REAL',
  // Evidence kept in the student's own Google Drive (source 'drive'), checked by its fingerprint (md5).
  'ALTER TABLE staff ADD COLUMN email TEXT', 'ALTER TABLE trainees ADD COLUMN email TEXT', 'ALTER TABLE evidence ADD COLUMN source TEXT',
  'ALTER TABLE evidence ADD COLUMN owner_email TEXT', 'ALTER TABLE evidence ADD COLUMN md5 TEXT', 'ALTER TABLE evidence ADD COLUMN modified_at TEXT',
  'ALTER TABLE evidence ADD COLUMN shared TEXT', 'ALTER TABLE evidence ADD COLUMN changed_at TEXT',
  // The backup copy of an approved document in the backup account's Drive.
  'ALTER TABLE evidence ADD COLUMN archived_at TEXT', 'ALTER TABLE evidence ADD COLUMN archive_id TEXT', 'ALTER TABLE evidence ADD COLUMN archive_tries INTEGER',
  'ALTER TABLE evidence ADD COLUMN archive_error TEXT',
  // A host-submitted file, once copied into the device-less beneficiary's own Google Drive (owner transferred).
  'ALTER TABLE evidence ADD COLUMN owner_copy_at TEXT', 'ALTER TABLE evidence ADD COLUMN owner_copy_id TEXT',
  // Classes taught one unit together ("ICT L6ICT-26J, ICT L6ICT-26M-CT" in the loading): each class's row names them all.
  'ALTER TABLE loading ADD COLUMN joint TEXT',
  // An External Assessment Officer's account stops working after this date.
  'ALTER TABLE staff ADD COLUMN ends_on TEXT',
  // A class representative (in the class reps' email group).
  'ALTER TABLE trainees ADD COLUMN rep INTEGER',
  // The approval (stamp, name and QR on the outputs) of an approved register or piece of evidence.
  'ALTER TABLE signoffs ADD COLUMN approval_ref TEXT', 'ALTER TABLE evidence ADD COLUMN approval_ref TEXT',
  // Two verifiers for each class-unit, each with their own result; the external officer's own sample.
  'ALTER TABLE verifications ADD COLUMN verifier2 TEXT', 'ALTER TABLE verifications ADD COLUMN v1_result TEXT', 'ALTER TABLE verifications ADD COLUMN v1_actions TEXT',
  'ALTER TABLE verifications ADD COLUMN v1_at TEXT', 'ALTER TABLE verifications ADD COLUMN v2_result TEXT', 'ALTER TABLE verifications ADD COLUMN v2_actions TEXT',
  'ALTER TABLE verifications ADD COLUMN v2_at TEXT', 'ALTER TABLE verifications ADD COLUMN ext_sample TEXT',
  // Panels are numbered; the name follows ("Term 3 2026 - Panel 1").
  'ALTER TABLE panels ADD COLUMN number INTEGER',
  // Google connected once: the long-lived permission Google gives (kept encrypted), so nobody signs in again.
  'ALTER TABLE trainees ADD COLUMN g_refresh TEXT', 'ALTER TABLE staff ADD COLUMN g_refresh TEXT',
  // Trainer personal Drive "The Ark" folder ID (for Option 2 OAuth handoff).
  'ALTER TABLE staff ADD COLUMN personal_drive_folder TEXT',
  // A newer version of the same item was sent: this one leaves the lists and can no longer be decided.
  'ALTER TABLE evidence ADD COLUMN replaced_at TEXT',
  // Notice board: a message can be pinned to a board, given a priority, and require readers to confirm they have read it.
  'ALTER TABLE notices ADD COLUMN board INTEGER', 'ALTER TABLE notices ADD COLUMN priority TEXT',
  'ALTER TABLE notices ADD COLUMN pinned_until TEXT', 'ALTER TABLE notices ADD COLUMN need_ack INTEGER',
  // POE host: a classmate may submit POE on a device-less student's behalf; the item is still the student's, but we record who sent it.
  'ALTER TABLE evidence ADD COLUMN submitted_by_adm TEXT', 'ALTER TABLE evidence ADD COLUMN submitted_by_name TEXT',
  'ALTER TABLE evidence ADD COLUMN submitted_device TEXT',
  // A class unit's version (raised by every save, so a second person never overwrites the first), whether it was set in the app
  // rather than by the loading file, and who saved it last.
  'ALTER TABLE loading ADD COLUMN v INTEGER DEFAULT 1', 'ALTER TABLE loading ADD COLUMN by_hand INTEGER', 'ALTER TABLE loading ADD COLUMN by_name TEXT'];
/* Data moved once when the schema version changes (each is one statement, safe to run again). */
const MARK_CELLS = ['cat1', 'cat2', 'cat3', 'prac1', 'prac2', 'prac3'];
const SAME_ROW = 'x.class_code=m.class_code AND x.unit_code=m.unit_code AND x.adm_no=m.adm_no';
const DATA_MIGRATIONS = [
  // Force relogin for all trainers: clear Google refresh tokens so they reconnect with new scopes (Option 2). Once only:
  // the marker written next keeps a later schema version from signing everyone out of Google again (ran at schema 31).
  `UPDATE staff SET g_refresh=NULL, personal_drive_folder=NULL WHERE g_refresh IS NOT NULL AND NOT EXISTS (SELECT 1 FROM meta WHERE key='google_relogin_v1')`,
  `INSERT OR IGNORE INTO meta (key, value) VALUES ('google_relogin_v1', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
  // Marks used to be kept per term; a unit now has one marksheet for its whole life. Each cell keeps the
  // newest value it had in any term, and remembers the term it was entered in (for the end-of-term lock).
  `INSERT OR IGNORE INTO unit_marks (class_code, unit_code, adm_no, ${MARK_CELLS.join(', ')}, meta, updated_at, updated_by, synced_at)
   SELECT m.class_code, m.unit_code, m.adm_no,
   ${MARK_CELLS.map((c) => `(SELECT x.${c} FROM marks x WHERE ${SAME_ROW} AND x.${c} IS NOT NULL ORDER BY x.updated_at DESC LIMIT 1)`).join(', ')},
   json_object(${MARK_CELLS.map((c) => `'${c}', json((SELECT json_object('term', x.term_id, 'by', x.updated_by, 'at', x.updated_at) FROM marks x WHERE ${SAME_ROW} AND x.${c} IS NOT NULL ORDER BY x.updated_at DESC LIMIT 1))`).join(', ')}),
   MAX(m.updated_at), (SELECT x.updated_by FROM marks x WHERE ${SAME_ROW} ORDER BY x.updated_at DESC LIMIT 1), MAX(m.synced_at)
   FROM marks m GROUP BY m.class_code, m.unit_code, m.adm_no`,
  // Older versions sent before replacing came in: any not approved is replaced by the newest one (its file stays in Drive).
  `UPDATE evidence SET replaced_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE replaced_at IS NULL AND status<>'approved' AND EXISTS (SELECT 1 FROM evidence n WHERE n.adm_no=evidence.adm_no
   AND n.unit_code=evidence.unit_code AND n.item=evidence.item AND n.version>evidence.version)`,
];

/* ---------- small helpers ---------- */
const nowIso = () => new Date().toISOString();
const EAT_OFFSET_MS = 3 * 3600e3; // East Africa Time (UTC+3), no DST
const todayIso = () => new Date(Date.now() + EAT_OFFSET_MS).toISOString().slice(0, 10);
const lower = (s) => String(s ?? '').trim().toLowerCase();
class Fail extends Error { constructor(message, extra) { super(message); Object.assign(this, extra || {}); } }
const fail = (message, extra) => { throw new Fail(message, extra); };
const rolesList = (roles) => { const have = String(roles || '').toUpperCase().split(/[\s,;]+/); return ROLES.filter((r) => have.includes(r)); };
const hasRole = (roles, role) => rolesList(roles).includes(role);
const levelOf = (code) => { const m = /L(\d)/i.exec(String(code)); return m ? m[1] : ''; };
const classFromSession = (id) => String(id).split(':')[2] || '';
/** Streams of one class differ only in a last letter ("ICT L6CS-26S-A" / "-B", "ICT L6CS-25SA" / "SB"): the shared part, or null. */
const streamBase = (code) => { const m = /^(.*\d{2}-?[A-Z])-?([A-H])$/.exec(String(code || '')); return m ? m[1].replace(/-$/, '') : null; };
/** Two students are in the same class when their class codes match, or are two streams of one class (same base). */
const sameClass = (a, c) => { if (lower(a) === lower(c)) return true; const ba = streamBase(a), bc = streamBase(c); return !!ba && !!bc && lower(ba) === lower(bc); };
const unitFromSession = (id) => String(id).split(':')[3] || '';
/** The loading's two ways of joining classes: "ICT L5LIS-26S/L6LIM-26S" is one class taught together for every unit;
 * "ICT L6ICT-26J, ICT L6ICT-26M-CT" is two classes taught together for that one unit. jointParts gives the classes of the second. */
export function jointParts(code) {
  const parts = String(code || '').split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const prefix = (parts[0].match(/^([A-Z]+)\s/) || [])[1];
  return [...new Set(parts.map((x) => (prefix && !/\s/.test(x) ? `${prefix} ${x}` : x)))];
}
/** A combined lesson ("ICT L6ICT-26J, ICT L6ICT-26M-CT") belongs to each class it names. */
export function classParts(code) {
  const parts = String(code).split(/\s*[,/]\s*/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return [code];
  const prefix = (parts[0].match(/^([A-Z]+)\s/) || [])[1];
  return [code, ...parts.map((x) => (prefix && !/\s/.test(x) ? `${prefix} ${x}` : x))];
}
/** The courses a class code names: "ICT L6ICT-25SA" is L6ICT, "ICT L5LIS-26S/L6LIM-26S" is L5LIS and L6LIM, "ICT DICT-25M-RS2" is DICT. */
export function coursesOf(code) {
  return [...new Set(String(code || '').toUpperCase().split(/[,/]/).map((x) => x.trim().replace(/^[A-Z]{2,4}\s+/, '').replace(/-\d{2}.*$/, '')).filter((x) => /[A-Z]{2}/.test(x)))];
}
// "inactive": the term ended and the student is not on a class list for the new term yet (the list's upload brings them back).
const active = (t) => t && !['withdrawn', 'rejected', 'inactive'].includes(String(t.status || 'active').toLowerCase());
const JSONH = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const reply = (obj) => new Response(JSON.stringify(obj), { headers: JSONH });

/* ---------- database helpers ---------- */
const q = (env, sql, ...p) => env.DB.prepare(sql).bind(...p);
const all = async (env, sql, ...p) => { const r = await q(env, sql, ...p).all(); dbMeta(r.meta); return r.results || []; };
const one = async (env, sql, ...p) => (await all(env, sql, ...p))[0] ?? null;
const run = async (env, sql, ...p) => { const r = await q(env, sql, ...p).run(); dbMeta(r.meta); return r; };
const IN = '(SELECT value FROM json_each(?))';
/** Several statements in ONE trip to the database (each item: [sql, ...params]); returns each one's rows. */
async function many(env, ...items) {
  items = items.filter(Boolean);
  if (!items.length) return [];
  const res = await env.DB.batch(items.map(([sql, ...p]) => env.DB.prepare(sql).bind(...p)));
  res.forEach((r) => dbMeta(r.meta));
  return res.map((r) => r.results || []);
}
const ACTIVE_TERM = "(SELECT id FROM terms WHERE status='active' ORDER BY updated_at DESC LIMIT 1)";

/** Statements that insert or update many rows, one per ~900 KB (well under D1's 2 MB value limit). */
/* Names are shown with each word starting with a capital letter ("JOHN KAMAU" -> "John Kamau"); short forms like ICT stay. */
const KEEP_UPPER = new Set(['ICT', 'IT', 'CAT', 'POE', 'HOD', 'MIS', 'PC', 'CCTV', 'HTML', 'CSS', 'SQL', 'PHP', 'ID', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
  'AI', 'IOT', 'LAN', 'WAN', 'UI', 'UX', 'OS', 'CAD', 'GIS', 'KCSE', 'TVET', 'CDACC', 'RVNP', 'ICDL', 'DTP', 'ERP', 'GPS', 'API', 'CBET', 'KNEC', 'NITA', 'ICTS']);
const nameCase = (s) => (s === null || s === undefined ? s : String(s).replace(/\s+/g, ' ').trim().toLowerCase()
  .replace(/(^|[\s\-'’(./])([a-z])/g, (m, p, c) => p + c.toUpperCase())
  .split(' ').map((w) => (KEEP_UPPER.has(w.toUpperCase().replace(/[^A-Z]/g, '')) ? w.toUpperCase() : w)).join(' '));
const NAME_COLS = { trainees: ['name'], staff: ['name'], requests: ['name', 'requested_name'], loading: ['unit_name', 'trainer_name'], units: ['name'] };
function upsertStmts(table, cols, rows, key, update = cols.filter((c) => !(key || []).includes(c))) {
  const named = (NAME_COLS[table] || []).filter((c) => cols.includes(c));
  if (named.length) rows = rows.map((r) => { const o = { ...r }; for (const c of named) o[c] = nameCase(o[c]); return o; });
  const conflict = key ? ` ON CONFLICT(${key.join(',')}) DO ${update.length ? 'UPDATE SET ' + update.map((c) => `${c}=excluded.${c}`).join(',') : 'NOTHING'}` : '';
  const sql = `INSERT INTO ${table} (${cols.join(',')}) SELECT ${cols.map((_, j) => `json_extract(value,'$[${j}]')`).join(',')} FROM json_each(?) WHERE true${conflict}`;
  const out = [];
  let part = [], size = 2;
  const flush = () => { if (part.length) out.push([sql, '[' + part.join(',') + ']']); part = []; size = 2; };
  for (const r of rows) {
    const item = JSON.stringify(cols.map((c) => (r[c] === undefined ? null : r[c])));
    if (size + item.length > 900000) flush();
    part.push(item); size += item.length + 1;
  }
  flush();
  return out;
}
const upsertMany = (env, ...a) => many(env, ...upsertStmts(...a));

/* ---------- KV cache (optional) ----------
 * A Workers KV namespace bound as CACHE lets us answer the hottest, rarely-changing reads
 * (the "anything changed?" markers, the signed-in staff's status, the roster) without touching
 * D1, and, once the D1 daily read budget is spent, serve the last good copy instead of failing.
 * D1 stays the source of truth: every KV path falls back to D1 on a miss, and with no CACHE
 * binding the Worker behaves exactly as before. KV's minimum expiry is 60s. */
const kvOn = (env) => !!(env && env.CACHE);
async function kvGet(env, key, type) {
  try { return env.CACHE ? await env.CACHE.get(key, type || 'text') : null; } catch { return null; }
}
async function kvPut(env, key, val, ttl) {
  try {
    if (!env.CACHE) return;
    const body = typeof val === 'string' ? val : JSON.stringify(val);
    await env.CACHE.put(key, body, ttl ? { expirationTtl: Math.max(60, ttl) } : undefined);
  } catch { /* cache write is best-effort */ }
}
async function kvDel(env, ...keys) {
  try { if (env.CACHE) for (const k of keys) await env.CACHE.delete(k); } catch { /* best-effort */ }
}
const KV_META_TTL = 300;      // version markers: short, and refreshed on every write anyway
const KV_STAFF_TTL = 60;     // a signed-in staff member's status; cleared at once on any staff write
const KV_ROSTER_TTL = 86400;  // a built roster; the key carries roster_v, so a change just makes a new key
const KV_BUDGET_TTL = 60;     // how long a read of today's D1 total is trusted before re-reading it

/* ---------- daily read budget (cross-isolate) ----------
 * STATS.reads is per-isolate and resets on flush, so it cannot tell how close the whole Worker is to
 * D1's daily limit. The authoritative daily total lives in the sys_stats `_db` row (summed across all
 * isolates). budgetState reads that once a minute (cached in KV so every isolate shares it) and maps it
 * to soft/hard bands. Degraded serving needs KV, so without a CACHE binding the bands stay 'ok'. */
const READ_SOFT_FRAC = 0.80;   // start shedding the heaviest optional reads here
const READ_HARD_FRAC = 0.95;   // serve the last good copy and refuse non-essential reads here
async function budgetState(env) {
  if (!kvOn(env)) return { reads: 0, band: 'ok', over: false, near: false };
  const day = utcDay();
  const cached = await kvGet(env, `budget:${day}`);
  let reads = cached === null || cached === '' ? NaN : Number(cached);
  if (!Number.isFinite(reads)) {
    try {
      const r = await one(env, "SELECT reads FROM sys_stats WHERE day=? AND action='_db'", day);
      reads = Number(r?.reads) || 0;
      await kvPut(env, `budget:${day}`, String(reads), KV_BUDGET_TTL);
    } catch {
      // Could not read the counter (D1 may itself be over its limit): fall back to this isolate's own
      // tally so the gate still errs toward shedding rather than throwing and breaking the request.
      reads = STATS.reads;
    }
  }
  const soft = LIMITS.reads * READ_SOFT_FRAC, hard = LIMITS.reads * READ_HARD_FRAC;
  const band = reads >= hard ? 'hard' : reads >= soft ? 'soft' : 'ok';
  return { reads, band, over: band === 'hard', near: band !== 'ok' };
}

let schemaReady = false;
async function ready(env) {
  if (schemaReady) return;
  try {
    const r = await one(env, "SELECT value FROM meta WHERE key='schema'");
    if (r && r.value === SCHEMA_VERSION) { schemaReady = true; return; }
  } catch { /* first run: no tables yet */ }
  await env.DB.exec(SCHEMA);
  // Columns added after a database was first created (fail harmlessly when already there).
  for (const sql of MIGRATIONS) { try { await env.DB.exec(sql); } catch { /* column exists */ } }
  for (const sql of DATA_MIGRATIONS) { try { await env.DB.prepare(sql).run(); } catch (e) { console.error('data migration', e); } }
  try { await caseNames(env); } catch (e) { console.error('names', e); }
  try { await syncUnits(env); } catch (e) { console.error('units', e); }
  await setMeta(env, 'schema', SCHEMA_VERSION);
  schemaReady = true;
}
/** Once: names already in the database get a capital letter at the start of each word. */
const CASE_COLS = [['trainees', 'name'], ['staff', 'name'], ['requests', 'name'], ['requests', 'requested_name'], ['loading', 'unit_name'], ['loading', 'trainer_name'],
  ['units', 'name'], ['evidence', 'name'], ['evidence', 'decided_name'], ['signoffs', 'trainer_name'], ['signoffs', 'hod_name'], ['signoffs', 'unit_name'], ['devices', 'name'],
  ['sessions', 'trainer_name'], ['sessions', 'unit_name'], ['verifications', 'trainer_name'], ['verifications', 'unit_name'], ['notices', 'by_name'], ['approvals', 'by_name']];
async function caseNames(env) {
  if (await getMeta(env, 'names_cased')) return;
  for (const [t, c] of CASE_COLS) {
    const rows = await all(env, `SELECT rowid AS k, ${c} AS v FROM ${t} WHERE ${c} IS NOT NULL AND ${c} <> ''`);
    const changed = rows.map((r) => ({ k: r.k, v: nameCase(r.v) })).filter((r, i) => r.v !== rows[i].v);
    for (let i = 0; i < changed.length; i += 500) {
      const part = JSON.stringify(changed.slice(i, i + 500));
      await run(env, `UPDATE ${t} SET ${c} = (SELECT json_extract(value,'$.v') FROM json_each(?1) WHERE json_extract(value,'$.k') = ${t}.rowid) WHERE rowid IN (SELECT json_extract(value,'$.k') FROM json_each(?1))`, part);
    }
  }
  await setMeta(env, 'names_cased', nowIso());
  await bumpRoster(env);   // staff phones fetch the lists again
}
const getMeta = async (env, key) => (await one(env, 'SELECT value FROM meta WHERE key=?', key))?.value ?? null;
const metaStmt = (key, value) => ['INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)];
// The three markers the KV cache mirrors (see the KV section): auth checks and pulse read them from KV
// when it is on, so every write of one is also pushed to KV here, keeping KV at least as fresh as D1.
const KV_MIRROR = { last_change: 'm:last_change', roster_v: 'm:roster_v', auth_secret: 'm:auth_secret' };
async function setMeta(env, key, value) {
  await many(env, metaStmt(key, String(value)));
  if (KV_MIRROR[key]) await kvPut(env, KV_MIRROR[key], String(value), KV_META_TTL);
}
const changedStmt = () => metaStmt('last_change', nowIso());
/** Call right after a batch that included changedStmt(), so KV's last_change never lags D1's. */
const mirrorChanged = (env) => kvPut(env, KV_MIRROR.last_change, nowIso(), KV_META_TTL);
const markChanged = async (env) => { const iso = nowIso(); await many(env, metaStmt('last_change', iso)); await kvPut(env, KV_MIRROR.last_change, iso, KV_META_TTL); };
const newRosterV = () => nowIso() + '#' + Math.random().toString(36).slice(2, 6);
/** The class lists changed. With the classes it touched, phones fetch only those (see changedSince); without, everything. */
const bumpStmts = (v, classes) => [classes && classes.length <= 60 && ["INSERT INTO roster_log (v,prev,classes,at) SELECT ?, value, ?, ? FROM meta WHERE key='roster_v'", v, JSON.stringify(classes), nowIso()], metaStmt('roster_v', v)];
async function bumpRoster(env, classes) {
  const v = newRosterV();
  await many(env, ...bumpStmts(v, classes));
  await kvPut(env, KV_MIRROR.roster_v, v, KV_META_TTL);
}
const termOut = (r) => (r ? { id: r.id, name: r.name, duration: r.duration, startDate: r.start_date, weeks: TERM_WEEKS, breaks: String(r.breaks || '').split(/[\s,;]+/).filter(Boolean),
  series: r.series || '', lessonHours: Number(r.lesson_hours) || null } : null);
const auditStmt = (me, action, details) => ['INSERT INTO audit (at,staff_code,name,action,details) VALUES (?,?,?,?,?)', nowIso(), me.code, me.name, action, String(details || '').slice(0, 2000)];
const audit = (env, me, action, details) => many(env, auditStmt(me, action, details));

/* ---------- crypto ---------- */
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const keys = new Map();
async function hmacHex(msg, secret) {
  let k = keys.get(secret);
  if (!k) { k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); keys.set(secret, k); }
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
const randomPin = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b % 10).join('');
let secretCache = null;
async function authSecret(env) {
  if (secretCache) return secretCache;
  // Created once: if two requests race on a new database, both end up with the one that was stored first.
  const [, rows] = await many(env, ["INSERT INTO meta (key,value) VALUES ('auth_secret',?) ON CONFLICT(key) DO NOTHING", crypto.randomUUID() + crypto.randomUUID()],
    ["SELECT value FROM meta WHERE key='auth_secret'"]);
  secretCache = rows[0].value;
  // Never changes once set; cache it in KV (no TTL) so other isolates can verify tokens without this read.
  await kvPut(env, KV_MIRROR.auth_secret, secretCache);
  return secretCache;
}

/* ---------- web requests ---------- */
export default {
  async fetch(request, env, ctx) {
    const t0 = Date.now(), reads0 = STATS.reads, info = { action: '', kind: '' };
    const res = await handle(request, env, ctx, info);
    if (info.action) {
      // Rows read by this request = the growth in the shared counter while it ran (a concurrent flush can
      // reset it mid-request, so this is clamped at 0 and treated as an approximation for the breakdown).
      countRequest(info.action, Date.now() - t0, info.kind, STATS.reads - reads0);
      if (info.error && ctx?.waitUntil) ctx.waitUntil(logError(env, 'server', info.action, info.error, info.stack || '', info.who || '').catch(() => {}));
      if (env.DB && Date.now() - STATS.flushedAt > STATS_EVERY && ctx?.waitUntil) ctx.waitUntil(flushStats(env).catch((e) => console.error('stats', e)));
    }
    return res;
  },
};
// Shown whenever the system is standing down: the D1 read/write cap is spent, or a deliberate maintenance lock.
const MAINT_MSG = 'The system is under maintenance and will be back by about 3.00 am (EAT). Your saved work is safe — please try again then.';
async function handle(request, env, ctx, info) {
  {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    try {
      // A deliberate maintenance lock set in KV (auto-expires). Checked before any D1 access, so it holds even
      // while D1 is unavailable. The value is the epoch-ms "open again" time; set/cleared out of band (wrangler kv).
      if (kvOn(env)) {
        const until = Number(await kvGet(env, 'm:maint_until')) || 0;
        if (until > Date.now()) { info.action = 'maintenance'; info.kind = 'refused'; return reply({ ok: false, maintenance: true, error: MAINT_MSG }); }
      }
      if (!env.DB) fail('The database is not connected: add a D1 binding called DB to this Worker (Settings → Bindings).');
      await ready(env);
      if (request.method === 'GET') {
        const p = Object.fromEntries(new URL(request.url).searchParams);
        info.action = 'GET ' + String(p.action || '').slice(0, 30);
        if (p.action === 'classes') return reply(await publicClasses(env));
        if (p.action === 'check') return reply(await checkApproval(env, p.ref));
        if (p.action === 'classlist') return reply(await classList(env, p.class));
        if (p.action === 'units') return reply(await classUnits(env, p.class));
        if (p.action === 'staffsearch') return reply(await staffSearch(env, p.q));
        if (p.action === 'ping') return reply({ ok: true, version: VERSION, server: 'cloudflare', time: nowIso(), push: !!env.VAPID_PRIVATE_KEY, googleConnect: googleReady(env), requireGoogle: await requireGoogle(env) });
        if (p.action === 'toolfile') return await toolFile(env, p.t);
        return reply({ ok: false, error: 'Unknown action' });
      }
      const b = JSON.parse((await request.text()) || '{}');
      info.action = String(b.action || '?').slice(0, 40);
      if (b.action === 'appError') return reply(await appError(env, b));
      if (b.action === 'checkin') return reply(await receiveCheckins(env, b.checkins || []));
      if (b.action === 'register') return reply(await registerDevice(env, b));
      if (b.action === 'login') return reply(await login(env, b));
      // After a change the Drive bridge cares about, poke it (never from the bridge's own requests: no loops).
      const nudge = () => { if (ctx?.waitUntil && NUDGE_ACTIONS.has(b.action)) ctx.waitUntil(nudgeDrive(env).catch((e) => console.error('nudge', e))); };
      // Student phones (checked against their registration) and the Drive bridge (signed with BRIDGE_SECRET).
      // A request with a staff sign-in is always a staff one (googleConnect / googleToken exist for both apps).
      if (STUDENT_ACTIONS[b.action] && !b.auth) { const out = await STUDENT_ACTIONS[b.action](env, b, ctx); nudge(); return reply(out); }
      if (BRIDGE_ACTIONS[b.action]) return reply(await BRIDGE_ACTIONS[b.action](env, b));
      const h = ACTIONS[b.action];
      // The sign-in check and the action's first reads go to the database together, in one trip.
      const [me, pre] = await auth(env, b.auth, h && h.pre ? h.pre(b) : []);
      info.who = me?.code || '';
      if (b.as === 'trainer' && VIEW_ACTIONS.has(b.action) && me.roles.includes('TRAINER')) me.roles = ['TRAINER'];
      if (!h) return reply({ ok: false, error: 'Unknown action' });
      if (h.role && !me.roles.some((r) => h.role.includes(r))) fail(`This needs the ${h.role.join(' or ')} role. Ask the MIS Officer.`);
      if (guestOnly(me) && !GUEST_ACTIONS.has(b.action)) fail('A guest account is only for entering summative practical marks.');
      if (me.mustChange && b.action !== 'setPin') fail('Choose a new PIN first', { mustChange: true });
      // Daily read budget (only checked where it matters, so most requests pay nothing for it). Over the hard
      // band, the heavy optional reads stand aside so the essentials (served largely from KV) keep working;
      // near either band, the response carries a `degraded` marker the apps use to show a quiet notice.
      let band = 'ok';
      if (kvOn(env) && (SHEDDABLE.has(b.action) || b.action === 'pulse' || b.action === 'roster')) {
        band = (await budgetState(env)).band;
        if (band === 'hard' && SHEDDABLE.has(b.action)) {
          return reply({ ok: false, busy: true, degraded: 'hard', error: 'The system has reached today’s database read limit. Your saved work is safe — please try again later.' });
        }
      }
      const out = await h.fn(env, b, me, pre, ctx);
      nudge();
      if (band !== 'ok' && out && typeof out === 'object' && out.degraded === undefined) out.degraded = band;
      if (b.action === 'roster' && ctx?.waitUntil) ctx.waitUntil(foldOldCheckins(env).catch((e) => console.error('fold', e)));
      return reply(out);
    } catch (err) {
      const out = { ok: false, error: String(err && err.message || err) };
      // D1's free-tier daily read/write cap is spent (resets 00:00 UTC = 3.00 am EAT). Don't show the raw
      // "exceeded D1's free tier..." text; hand the apps a maintenance marker so they show a calm notice.
      if (/D1's free tier daily|daily row (read|write) limit/i.test(out.error)) {
        info.kind = 'refused';
        return reply({ ok: false, maintenance: true, error: MAINT_MSG });
      }
      if (err && err.authError) out.authError = true;
      if (err && err.mustChange) out.mustChange = true;
      if (err && err.needPin) out.needPin = true;
      if (err && err.needGoogle) out.needGoogle = true;
      if (err && err.more) Object.assign(out, err.more);
      if (!(err instanceof Fail)) { console.error(err); info.kind = 'error'; info.error = out.error; info.stack = String(err?.stack || '').slice(0, 1500); }
      else info.kind = 'refused';
      return reply(out);
    }
  }
}

/** The lists that follow the Trainer | Admin switch: asked for `as: 'trainer'`, someone who also holds office roles gets what a trainer
 * gets. It can only take roles away. Saves are left out, so work queued in one view is not refused in the other. */
const VIEW_ACTIONS = new Set(['report', 'signoffs', 'termUnits', 'marksAnalysis', 'poeList', 'poeStats', 'tpoeList', 'toolsList', 'toolsCount', 'verifyData', 'msList', 'noticeOptions', 'sendNotice']);
/** A guest (GUEST role only) can sign in, keep their PIN and see messages, and work on summative practicals - nothing else. */
const guestOnly = (me) => me.roles.length > 0 && me.roles.every((r) => r === 'GUEST');
const GUEST_ACTIONS = new Set(['setPin', 'me', 'roster', 'pulse', 'myNotices', 'noticeAck', 'mySettings', 'spCourses', 'spMarks', 'spSave', 'spUnitSave', 'spSheet']);
const ACTIONS = {
  setPin: { fn: (env, b, me) => setPin(env, b, me) },
  me: { fn: async (env, b, me) => ({ ok: true, staff: me }) },
  roster: { fn: (env, b, me, pre) => readRoster(env, b, me, pre) },
  pulse: { fn: async (env, b, me, pre) => ({ ok: true, last: pre.meta.last_change || '' }) },
  push: { role: ['TRAINER', 'HOD'], pre: (b) => pushPre(b.sessions || []), fn: (env, b, me, pre) => pushSessions(env, b.sessions || [], me, pre) },
  mySessions: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => mySessions(env, b, me) },
  deleteSessions: { role: ['TRAINER', 'HOD', 'MIS'], fn: (env, b, me) => deleteSessions(env, b, me) },
  sessionList: { role: ['HOD', 'MIS'], fn: (env, b) => sessionList(env, b) },
  checkins: { role: ['TRAINER', 'HOD'], pre: (b) => [checkinsQuery(b.sessionIds || [], b.since || '')], fn: (env, b, me, pre) => acceptedCheckins(b.sessionIds || [], pre.rows[0]) },
  addStudents: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => addStudents(env, b.students || [], me) },
  mySettings: { fn: (env, b, me) => saveMySettings(env, b, me) },
  report: { pre: (b) => reportPre(b), fn: (env, b, me, pre) => reportData(env, b, me, pre) },
  submitSignoff: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => submitSignoff(env, b, me) },
  signoffs: { fn: (env, b, me) => listSignoffs(env, b, me) },
  decideSignoff: { role: ['HOD'], fn: (env, b, me) => decideSignoff(env, b, me) },
  decideSignoffs: { role: ['HOD'], fn: (env, b, me) => decideSignoffs(env, b, me) },
  overview: { role: ['HOD', 'MIS'], pre: (b) => overviewPre(b), fn: (env, b, me, pre) => overview(pre) },
  termUnits: { fn: (env, b, me) => termUnits(env, b, me) },
  marksAnalysis: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me) => marksAnalysis(env, b, me) },
  unlock: { role: ['HOD', 'MIS'], fn: (env, b, me) => setUnlock(env, b, me, true) },
  relock: { role: ['HOD', 'MIS'], fn: (env, b, me) => setUnlock(env, b, me, false) },
  archiveClasses: { role: ['MIS'], fn: (env, b, me) => archiveClasses(env, b, me) },
  classExport: { role: ['MIS'], fn: (env, b, me) => classExport(env, b, me) },
  deleteClasses: { role: ['MIS'], fn: (env, b, me) => deleteClasses(env, b, me) },
  saveTerm: { role: ['MIS'], fn: (env, b, me) => saveTerm(env, b, me) },
  uploadLoading: { role: ['MIS'], fn: (env, b, me) => uploadLoading(env, b, me) },
  classData: { role: ['HOD', 'MIS'], fn: (env) => classData(env) },
  unitPeople: { role: ['HOD', 'MIS'], fn: (env, b) => unitPeople(env, b) },
  classSave: { role: ['HOD', 'MIS'], fn: (env, b, me) => classSave(env, b, me) },
  allocate: { role: ['HOD', 'MIS'], fn: (env, b, me) => allocate(env, b, me) },
  trainerAdd: { role: ['HOD', 'MIS'], fn: (env, b, me) => trainerAdd(env, b, me) },
  importClassList: { role: ['MIS'], fn: (env, b, me) => importClassList(env, b, me) },
  students: { role: ['MIS', 'HOD'], fn: (env, b) => studentsOf(env, b.misClass || '', b.classCode || '') },
  updateStudent: { role: ['MIS'], fn: (env, b, me) => updateStudent(env, b, me) },
  studentRecord: { role: ['HOD', 'MIS'], fn: (env, b) => studentRecord(env, b) },
  history: { role: ['HOD', 'MIS'], fn: (env, b) => history(env, b) },
  phones: { role: ['HOD', 'MIS'], fn: (env) => listPhones(env) },
  resetPhone: { role: ['HOD', 'MIS'], fn: (env, b, me) => resetPhone(env, b, me) },
  requests: { role: ['MIS', 'HOD'], fn: (env) => listRequests(env) },
  decideRequest: { role: ['MIS', 'HOD'], fn: (env, b, me) => decideRequest(env, b, me) },
  staff: { role: ['MIS'], fn: (env) => listStaff(env) },
  updateStaff: { role: ['MIS'], fn: (env, b, me) => updateStaff(env, b, me) },
  poeList: { fn: (env, b, me) => poeList(env, b, me) },
  poeStats: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me) => poeStats(env, me, b) },
  poeView: { fn: (env, b, me) => poeView(env, b, me) },
  poeChanged: { fn: (env, b, me) => poeChanged(env, b, me) },
  setGoogle: { fn: (env, b, me) => setGoogle(env, b, me) },
  googleConnect: { fn: (env, b, me) => googleConnect(env, 'staff', me.code, b.code) },
  googleToken: { fn: (env, b, me) => googleToken(env, 'staff', me.code) },
  setArchiveEmail: { role: ['MIS'], fn: (env, b, me) => setArchiveEmail(env, b, me) },
  backupStatus: { role: ['MIS', 'HOD'], fn: (env) => backupStatus(env) },
  setBackup: { role: ['MIS', 'HOD'], fn: (env, b, me) => setBackup(env, b, me) },
  poeDecide: { role: ['TRAINER', 'HOD'], fn: (env, b, me, pre, ctx) => poeDecide(env, b, me, ctx) },
  poeDecideMany: { role: ['TRAINER', 'HOD'], fn: (env, b, me, pre, ctx) => poeDecideMany(env, b, me, ctx) },
  poeReceive: { role: ['MIS'], fn: (env, b, me) => poeReceive(env, b, me) },
  driveStatus: { role: ['MIS', 'HOD'], fn: (env) => driveStatus(env) },
  poeClass: { role: ['MIS', 'HOD', 'IAO'], fn: (env, b) => poeClass(env, b) },
  poeLinks: { role: ['MIS', 'HOD'], fn: (env, b, me) => poeLinks(env, b, me) },
  poeLinkSave: { role: ['MIS', 'HOD'], fn: (env, b, me) => poeLinkSave(env, b, me) },
  poeLinkRemove: { role: ['MIS', 'HOD'], fn: (env, b, me) => poeLinkRemove(env, b, me) },
  tpoeList: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO'], fn: (env, b, me) => tpoeList(env, b, me) },
  tpoeTicket: { role: ['TRAINER'], fn: (env, b, me) => tpoeTicket(env, b, me) },
  tpoeDone: { role: ['TRAINER'], fn: (env, b, me) => tpoeDone(env, b, me) },
  tpoeView: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO'], fn: (env, b, me) => tpoeView(env, b, me) },
  tpoeDelete: { role: ['TRAINER'], fn: (env, b, me) => tpoeDelete(env, b, me) },
  tpoeSign: { role: ['HOD'], fn: (env, b, me) => tpoeSign(env, b, me) },
  tpoeGrant: { role: ['HOD', 'MIS'], fn: (env, b, me) => tpoeGrant(env, b, me) },
  tpoeGrants: { role: ['HOD', 'MIS'], fn: (env, b, me) => tpoeGrants(env, b, me) },
  tpoeRevoke: { role: ['HOD', 'MIS'], fn: (env, b, me) => tpoeRevoke(env, b, me) },
  toolsList: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me) => toolsList(env, b, me) },
  toolsCount: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me) => toolsCount(env, me) },
  toolSave: { role: ['TRAINER'], fn: (env, b, me) => toolSave(env, b, me) },
  toolRemove: { role: ['TRAINER'], fn: (env, b, me) => toolRemove(env, b, me) },
  toolSend: { role: ['TRAINER'], fn: (env, b, me) => toolSend(env, b, me) },
  toolUnsend: { role: ['TRAINER'], fn: (env, b, me) => toolUnsend(env, b, me) },
  toolsQueue: { role: ['IAO'], fn: (env) => toolsQueue(env) },
  toolDecide: { role: ['IAO'], fn: (env, b, me) => toolDecide(env, b, me) },
  toolOpen: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO'], fn: (env, b, me) => toolOpen(env, b, me) },
  tarchiveList: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO'], fn: (env, b, me) => tarchiveList(env, b, me) },
  tarchiveTicket: { role: ['TRAINER'], fn: (env, b, me) => tarchiveTicket(env, b, me) },
  tarchiveDone: { role: ['TRAINER'], fn: (env, b, me) => tarchiveDone(env, b, me) },
  tarchiveView: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO'], fn: (env, b, me) => tarchiveView(env, b, me) },
  trainerBackupNow: { role: ['MIS'], fn: (env, b, me) => trainerBackupNow(env, b, me) },
  verifyData: { fn: (env, b, me) => verifyData(env, b, me) },
  savePanel: { role: ['MIS', 'IAO'], fn: (env, b, me) => savePanel(env, b, me) },
  assignVerification: { role: ['MIS', 'IAO'], fn: (env, b, me) => assignVerification(env, b, me) },
  verifyListSave: { role: ['MIS', 'IAO'], fn: (env, b, me) => verifyListSave(env, b, me) },
  deletePanel: { role: ['MIS', 'IAO'], fn: (env, b, me) => deletePanel(env, b, me) },
  deleteVerification: { role: ['MIS', 'IAO'], fn: (env, b, me) => deleteVerification(env, b, me) },
  clearVerification: { role: ['MIS', 'IAO'], fn: (env, b, me) => clearVerification(env, b, me) },
  deleteStaff: { role: ['MIS'], fn: (env, b, me) => deleteStaff(env, b, me) },
  deleteStudent: { role: ['MIS'], fn: (env, b, me) => deleteStudent(env, b, me) },
  allocateVerification: { role: ['MIS', 'IAO'], fn: (env, b, me) => allocateVerification(env, b, me) },
  setupVerification: { role: ['MIS', 'IAO'], fn: (env, b, me) => setupVerification(env, b, me) },
  verifyPool: { role: ['EAO', 'IAO', 'HOD', 'MIS'], fn: (env, b, me) => verifyPool(env, b, me) },
  externalSample: { role: ['EAO'], fn: (env, b, me) => externalSample(env, b, me) },
  setExternal: { role: ['MIS', 'IAO'], fn: (env, b, me) => setExternal(env, b, me) },
  redrawSample: { role: ['HOD', 'MIS', 'IAO'], fn: (env, b, me) => redrawSample(env, b, me) },
  moreSample: { role: ['EAO', 'IAO'], fn: (env, b, me) => moreSample(env, b, me) },
  saveCheck: { fn: (env, b, me) => saveCheck(env, b, me) },
  saveChecks: { fn: (env, b, me) => saveChecks(env, b, me) },
  submitVerification: { fn: (env, b, me) => submitVerification(env, b, me) },
  respondVerification: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => respondVerification(env, b, me) },
  signVerification: { fn: (env, b, me) => signVerification(env, b, me) },
  externalVerdict: { role: ['EAO'], fn: (env, b, me) => externalVerdict(env, b, me) },
  noticeOptions: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me) => noticeOptions(env, me) },
  sendNotice: { role: ['TRAINER', 'HOD', 'MIS', 'IAO'], fn: (env, b, me, pre, ctx) => sendNotice(env, b, me, ctx) },
  myNotices: { fn: (env, b, me) => myNotices(env, b, me) },
  noticeAck: { fn: (env, b, me) => ackNotice(env, b.id, me.code) },
  setRep: { role: ['MIS', 'HOD', 'TRAINER'], fn: (env, b, me) => setRep(env, b, me) },
  marksPull: { fn: (env, b, me) => marksPull(env, b, me) },
  marksPush: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => marksPush(env, b, me) },
  msList: { fn: (env, b, me) => msList(env, b, me) },
  candidates: { role: ['IAO', 'HOD', 'MIS'], fn: (env, b, me) => candidates(env, b, me) },
  // Summative practicals: any trainer, guest or external officer enters the internal and external marks of any unit; the
  // moderated marks are worked out by the server (spRemoderate); the office uploads the roll.
  spUpload: { role: ['MIS', 'HOD'], fn: (env, b, me) => spUpload(env, b, me) },
  spCourses: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'], fn: (env, b, me) => spCourses(env, b, me) },
  spCourseSave: { role: ['MIS', 'HOD'], fn: (env, b, me) => spCourseSave(env, b, me) },
  spCourseDelete: { role: ['MIS', 'HOD'], fn: (env, b, me) => spCourseDelete(env, b, me) },
  spUnitSave: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'], fn: (env, b, me) => spUnitSave(env, b, me) },
  spMarks: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'], fn: (env, b, me) => spMarks(env, b, me) },
  spSave: { role: ['TRAINER', 'HOD', 'EAO', 'GUEST'], fn: (env, b, me) => spSave(env, b, me) },
  spSheet: { role: ['TRAINER', 'HOD', 'MIS', 'IAO', 'EAO', 'GUEST'], fn: (env, b, me) => spSheet(env, b, me) },
  bulkTicket: { role: ['MIS', 'HOD'], fn: (env, b, me) => bulkTicket(env, b, me) },
  msSubmit: { role: ['TRAINER', 'HOD'], fn: (env, b, me) => msSubmit(env, b, me) },
  msReceive: { role: ['IAO', 'HOD'], fn: (env, b, me) => msReceive(env, b, me) },
  msDecide: { role: ['HOD'], fn: (env, b, me) => msDecide(env, b, me) },
  importRegCodes: { role: ['MIS'], fn: (env, b, me) => importRegCodes(env, b, me) },
  unitsList: { role: ['HOD', 'MIS'], fn: (env) => unitsList(env) },
  saveUnits: { role: ['HOD', 'MIS'], fn: (env, b, me) => saveUnits(env, b, me) },
  setDefaultPin: { role: ['MIS'], fn: (env, b, me) => setDefaultPin(env, b, me) },
  absences: { role: ['HOD', 'MIS'], fn: (env, b, me) => absences(env, b, me) },
  setAbsenceLimit: { role: ['HOD', 'MIS'], fn: (env, b, me) => setAbsenceLimit(env, b, me) },
  systemHealth: { role: ['MIS'], fn: (env) => systemHealth(env) },
  setRequireGoogle: { role: ['MIS'], fn: async (env, b, me) => { await setMeta(env, 'require_google', b.on ? '1' : '0'); await audit(env, me, 'students must connect Google', b.on ? 'on' : 'off'); return driveStatus(env); } },
  clearErrors: { role: ['MIS'], fn: async (env, b, me) => { await run(env, 'DELETE FROM sys_errors'); await audit(env, me, 'errors cleared', ''); return { ok: true }; } },
};

/* ---------- system health (MIS Officer only): requests, speed, errors and the free-plan limits ----------
 * Each running copy of the Worker counts its requests in memory and adds them to sys_stats about once a minute (one
 * database write then, not one per request). Rows read and written come from D1's own figures on every query.
 * Days are UTC days: Cloudflare's daily limits reset at 00:00 UTC (03:00 in Nairobi). The gauges warn well before.
 * These are the Workers Paid included amounts (the account is on the $5/mo plan): 10M requests, 25B rows read and
 * 50M rows written a day, 5 GB D1 storage. (Free was 100k / 5M / 100k / 500 MB.) The read-budget shedding and the
 * maintenance screen stay as safety nets but will not fire at these levels. mail is Google's cap, not Cloudflare's. */
const LIMITS = { requests: 10000000, reads: 25000000000, writes: 50000000, dbBytes: 5 * 1024 ** 3, mail: 1500 };
const STATS_EVERY = 60e3;
const STATS = { acts: new Map(), reads: 0, writes: 0, size: 0, flushedAt: Date.now(), errorsAt: [] };
const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
function dbMeta(m) {
  if (!m) return;
  STATS.reads += Number(m.rows_read) || 0; STATS.writes += Number(m.rows_written) || 0;
  if (Number(m.size_after)) STATS.size = Number(m.size_after);
}
function countRequest(action, ms, kind, reads) {
  const k = utcDay() + '|' + action;
  let a = STATS.acts.get(k);
  if (!a) STATS.acts.set(k, (a = { n: 0, refused: 0, errors: 0, ms: 0, max: 0, reads: 0 }));
  a.n++; a.ms += ms; if (ms > a.max) a.max = ms;
  a.reads += Math.max(0, Number(reads) || 0);
  if (kind === 'error') a.errors++; else if (kind === 'refused') a.refused++;
}
async function flushStats(env) {
  STATS.flushedAt = Date.now();
  // Per-action rows carry the rows read attributed to that action (approximate: measured as the delta in
  // STATS.reads across each request, which can interleave under load). The `_db` row keeps the authoritative
  // grand total; the health view sums day totals from `_db` only, so the per-action reads never double-count.
  const rows = [...STATS.acts].map(([k, a]) => { const [day, action] = k.split('|'); return [day, action, a.n, a.refused, a.errors, a.ms, a.max, a.reads || 0, 0]; });
  const reads = STATS.reads, writes = STATS.writes, size = STATS.size;
  STATS.acts = new Map(); STATS.reads = 0; STATS.writes = 0;
  if (reads || writes) rows.push([utcDay(), '_db', 0, 0, 0, 0, 0, reads, writes]);
  if (!rows.length) return;
  const cols = ['day', 'action', 'n', 'refused', 'errors', 'ms', 'max_ms', 'reads', 'writes'];
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO sys_stats (${cols.join(',')}) SELECT ${cols.map((_, j) => `json_extract(value,'$[${j}]')`).join(',')} FROM json_each(?) WHERE true
        ON CONFLICT(day, action) DO UPDATE SET n=n+excluded.n, refused=refused+excluded.refused, errors=errors+excluded.errors, ms=ms+excluded.ms,
        max_ms=MAX(max_ms, excluded.max_ms), reads=reads+excluded.reads, writes=writes+excluded.writes`).bind(JSON.stringify(rows)),
      ...(size ? [env.DB.prepare(metaStmt('db_size', size)[0]).bind(...metaStmt('db_size', size).slice(1))] : []),
      // Kept for 90 days; the error list keeps the last 1,000.
      ...(Math.random() < 0.05 ? [env.DB.prepare('DELETE FROM sys_stats WHERE day < ?').bind(utcDay(Date.now() - 90 * 864e5)),
        env.DB.prepare('DELETE FROM sys_errors WHERE id <= (SELECT MAX(id) - 1000 FROM sys_errors)'),
        // The audit log has no natural cap; keep the most recent ~100,000 entries so scans of it stay cheap.
        env.DB.prepare('DELETE FROM audit WHERE id <= (SELECT MAX(id) - 100000 FROM audit)')] : []),
    ]);
    // Our own write just moved today's total; drop the cached budget so the next check re-reads the real number.
    if (reads) await kvDel(env, 'budget:' + utcDay());
  } catch (e) {
    // Not saved (the database is busy or over its limit): the counts are kept for the next try.
    for (const r of rows) {
      if (r[1] === '_db') { STATS.reads += r[7]; STATS.writes += r[8]; continue; }
      countMerge(r);
    }
    throw e;
  }
}
function countMerge([day, action, n, refused, errors, ms, max, reads]) {
  const k = day + '|' + action, a = STATS.acts.get(k) || { n: 0, refused: 0, errors: 0, ms: 0, max: 0, reads: 0 };
  Object.assign(a, { n: a.n + n, refused: a.refused + refused, errors: a.errors + errors, ms: a.ms + ms, max: Math.max(a.max, max), reads: a.reads + (reads || 0) });
  STATS.acts.set(k, a);
}
/** One error in the list. At most 30 a minute from one copy of the Worker, so a fault that repeats cannot flood it. */
async function logError(env, source, action, message, detail, who) {
  const now = Date.now();
  STATS.errorsAt = STATS.errorsAt.filter((t) => now - t < 60e3);
  if (STATS.errorsAt.length >= 30) return;
  STATS.errorsAt.push(now);
  await env.DB.prepare('INSERT INTO sys_errors (at, source, action, message, detail, who) VALUES (?,?,?,?,?,?)')
    .bind(nowIso(), source, String(action || '').slice(0, 60), String(message || '').slice(0, 400), String(detail || '').slice(0, 1500), String(who || '').slice(0, 80)).run();
}
/** A phone reports an error the app ran into (staff or student app). Anyone can send one, so it is short and capped. */
async function appError(env, b) {
  const today = utcDay();
  const n = (await one(env, "SELECT COUNT(*) AS n FROM sys_errors WHERE at >= ? AND source IN ('app','student')", today))?.n || 0;
  if (n >= 300) return { ok: true, kept: false };
  const src = b.app === 'student' ? 'student' : 'app';
  await logError(env, src, `${src} ${String(b.version || '').slice(0, 12)} ${String(b.where || '').slice(0, 30)}`.trim(), b.message, b.detail, b.who);
  return { ok: true, kept: true };
}
async function systemHealth(env) {
  await flushStats(env).catch(() => {});
  const day = utcDay(), from = utcDay(Date.now() - 13 * 864e5);
  const [stats, errs, metaRows, counts, mail, push] = await many(env,
    ['SELECT * FROM sys_stats WHERE day >= ? ORDER BY day', from],
    ['SELECT at, source, action, message, detail, who FROM sys_errors ORDER BY id DESC LIMIT 60'],
    ["SELECT key, value FROM meta WHERE key IN ('db_size','drive_report','backup_report','backup_quota_gb','bridge_health')"],
    ['SELECT (SELECT COUNT(*) FROM sessions) AS registers, (SELECT COUNT(*) FROM trainees) AS students, (SELECT COUNT(*) FROM staff) AS staff, (SELECT COUNT(*) FROM evidence) AS evidence, (SELECT COUNT(*) FROM devices) AS phones'],
    ["SELECT SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS today, SUM(CASE WHEN status='queued' THEN 1 ELSE 0 END) AS waiting, SUM(CASE WHEN status NOT IN ('queued','sent') THEN 1 ELSE 0 END) AS failed FROM mail_out", day],
    ['SELECT COUNT(*) AS n, SUM(CASE WHEN fail_count > 0 THEN 1 ELSE 0 END) AS failing FROM push_subs']);
  const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
  const byDay = new Map();
  for (const r of stats) {
    const d = byDay.get(r.day) || { day: r.day, requests: 0, refused: 0, errors: 0, ms: 0, reads: 0, writes: 0 };
    d.requests += r.n; d.refused += r.refused; d.errors += r.errors; d.ms += r.ms;
    // Day totals for reads/writes come from the authoritative `_db` row only, so the per-action reads
    // (also stored now, for the breakdown below) are not counted twice.
    if (r.action === '_db') { d.reads += r.reads; d.writes += r.writes; }
    byDay.set(r.day, d);
  }
  const days = [...byDay.values()].map((d) => ({ ...d, avgMs: d.requests ? Math.round(d.ms / d.requests) : 0 }));
  const today = days.find((d) => d.day === day) || { day, requests: 0, refused: 0, errors: 0, avgMs: 0, reads: 0, writes: 0 };
  const actions = stats.filter((r) => r.day === day && r.action !== '_db')
    .map((r) => ({ action: r.action, n: r.n, avgMs: r.n ? Math.round(r.ms / r.n) : 0, maxMs: r.max_ms, errors: r.errors, refused: r.refused, reads: r.reads || 0 }))
    .sort((a, b) => b.reads - a.reads || b.n - a.n);
  const drive = readJson(meta.drive_report, null), backup = readJson(meta.backup_report, {}), bridge = readJson(meta.bridge_health, null);
  // Which read-budget band today sits in, and whether the KV cache/fallback is actually wired up.
  const readsBand = today.reads >= LIMITS.reads * 0.95 ? 'hard' : today.reads >= LIMITS.reads * 0.80 ? 'soft' : 'ok';
  return { ok: true, now: nowIso(), day, version: VERSION, limits: LIMITS, today, days, actions,
    cache: { on: kvOn(env), readsBand },
    errors: errs, db: { bytes: Number(meta.db_size) || 0, counts: counts[0] || {} },
    google: { driveUsed: Number(backup.used) || 0, driveLimit: (Number(meta.backup_quota_gb) || 50) * 1024 ** 3, driveAt: backup.checkedAt || '',
      bridgeAt: drive?.at || '', bridgeVersion: drive?.bridge || '', bridgeMs: bridge?.ms || 0, bridgeErrors: bridge?.errors || [], mailLeft: bridge?.mailLeft ?? null,
      mailToday: mail[0]?.today || 0, mailWaiting: mail[0]?.waiting || 0, mailFailed: mail[0]?.failed || 0 },
    push: { phones: push[0]?.n || 0, failing: push[0]?.failing || 0 } };
}

/* Changes the Google Drive bridge needs to see: registers, marks, evidence, sign-offs, and anything
 * that alters the class lists, the loading, the term or a trainer's settings or Drive folder. */
const NUDGE_ACTIONS = new Set(['push', 'deleteSessions', 'marksPush', 'msSubmit', 'msReceive', 'msDecide', 'poeDone', 'poeDecide', 'poeDecideMany', 'poeReceive', 'submitSignoff', 'decideSignoff', 'decideSignoffs',
  'saveTerm', 'uploadLoading', 'classSave', 'allocate', 'trainerAdd', 'saveUnits', 'importClassList', 'importRegCodes', 'addStudents', 'decideRequest',
  'updateStudent', 'updateStaff', 'deleteStaff', 'deleteStudent', 'mySettings', 'archiveClasses', 'deleteClasses', 'unlock', 'relock', 'setBackup', 'setRep']);

// Heavy, non-urgent admin and reporting reads that stand aside only in the hard budget band, so the
// live path (marking attendance, pulse, roster, check-ins, marks) keeps its remaining read allowance.
const SHEDDABLE = new Set(['sessionList', 'verifyData', 'verifyPool', 'msList', 'candidates',
  'absences', 'students', 'phones', 'poeList', 'poeStats', 'poeClass', 'tpoeList', 'tpoeGrants', 'poeLinks',
  'spSheet', 'marksAnalysis']);

/* ---------- staff sign-in ---------- */
function staffPublic(r) {
  return { code: r.code, name: r.name, roles: rolesList(r.roles), responsibility: r.responsibility || '', active: !!r.active,
    hasPin: !!r.pin_hash, mustChange: !!r.must_change, latePct: r.late_pct ?? 50, excusedPct: r.excused_pct ?? 100, driveFolder: r.drive_folder || '', email: r.email || '',
    endsOn: r.ends_on || '' };
}
// An account with an end date (External Assessment Officer visitor, a guest, or a Trainer given timed access) stops working after that date.
const accountEnded = (r) => !!(r && r.ends_on && ['EAO', 'TRAINER', 'GUEST'].some((x) => hasRole(r.roles, x)) && todayIso() > r.ends_on);
const getStaff = (env, code) => one(env, 'SELECT * FROM staff WHERE code=?', String(code || '').trim());

/** Sets a PIN (creating the account when `create` is given). Bumps pin_version, which signs out old sessions. */
export async function setStaffPin(env, code, pin, mustChange, create) {
  let row = await getStaff(env, code);
  if (!row) {
    if (!create) fail('No staff member with code ' + code);
    row = { code: String(code).trim().toUpperCase(), name: create.name || code, roles: create.roles || 'TRAINER', responsibility: create.resp || '', pin_version: 0, late_pct: null, excused_pct: null };
  }
  let roles = row.roles;
  if (create?.roles && !hasRole(roles, create.roles)) roles = rolesList(roles + ',' + create.roles).join(', ');
  const salt = crypto.randomUUID().slice(0, 12);
  const next = { ...row, roles, active: 1, pin_salt: salt, pin_hash: await sha256Hex(salt + '|' + pin), pin_version: (Number(row.pin_version) || 0) + 1, must_change: mustChange ? 1 : 0, updated_at: nowIso() };
  await run(env, `INSERT INTO staff (code,name,roles,responsibility,active,pin_hash,pin_salt,pin_version,must_change,late_pct,excused_pct,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET name=excluded.name, roles=excluded.roles, active=1, pin_hash=excluded.pin_hash, pin_salt=excluded.pin_salt, pin_version=excluded.pin_version, must_change=excluded.must_change, updated_at=excluded.updated_at`,
  next.code, next.name, next.roles, next.responsibility || '', 1, next.pin_hash, next.pin_salt, next.pin_version, next.must_change, next.late_pct ?? null, next.excused_pct ?? null, next.updated_at);
  await kvDel(env, 'staff:' + lower(next.code));
  return next;
}

async function makeToken(env, row) {
  const payload = `${row.code}|${row.pin_version}|${Date.now()}`;
  return payload + '|' + (await hmacHex(payload, await authSecret(env))).slice(0, 32);
}

/** The sign-in screen's name search. Public, so it needs three letters and gives a few names and codes, nothing else. */
async function staffSearch(env, q) {
  q = String(q || '').trim().slice(0, 40);
  const code = q;
  q = q.replace(/^ict\b\s*/i, '');   // every name starts with "ICT", so that alone finds nobody
  if ((q.match(/[\p{L}\d]/gu) || []).length < 3) fail('Type at least 3 letters');
  const rows = await all(env, "SELECT code, name, roles, ends_on FROM staff WHERE active=1 AND (name LIKE ?1 ESCAPE '\\' OR code = ?2) ORDER BY name LIMIT 20", `%${q.replace(/[\\%_]/g, '\\$&')}%`, code);
  return { ok: true, staff: rows.filter((r) => !accountEnded(r)).slice(0, 8).map((r) => ({ code: r.code, name: r.name || r.code })) };
}

async function login(env, b) {
  const code = String(b.staff || '').trim(), pin = String(b.pin || '').trim();
  if (!code || !pin) fail('Enter your staff code and PIN');
  const [lfRows, staffRows, misRows, secretRows, defRows] = await many(env, ['SELECT * FROM login_fails WHERE code=?', code], ['SELECT * FROM staff WHERE code=?', code],
    ["SELECT 1 AS x FROM staff WHERE active=1 AND upper(roles) LIKE '%MIS%' LIMIT 1"], ["SELECT value FROM meta WHERE key='auth_secret'"], ["SELECT value FROM meta WHERE key='default_pin'"]);
  if (!secretCache && secretRows[0]) secretCache = secretRows[0].value;
  const lf = lfRows[0];
  if (lf && lf.fails >= 5 && lf.until > nowIso()) fail('Too many wrong PINs. Try again in 15 minutes.');
  let row = staffRows[0];
  // First sign-in on a new database: staff code MIS with the ADMIN_PIN secret set on the Worker.
  if (!row && lower(code) === 'mis' && env.ADMIN_PIN && !misRows.length) {
    row = await setStaffPin(env, 'MIS', String(env.ADMIN_PIN), true, { name: 'MIS Officer', roles: 'MIS' });
  }
  if (!row && lower(code) === 'mis' && !env.ADMIN_PIN) fail('First sign-in: add the ADMIN_PIN secret to the Worker (Settings → Variables and Secrets), then try again.');
  // Someone who has no PIN of their own yet may use the first-time PIN the MIS Officer set; they then choose their own.
  let firstTime = false;
  if (row && row.active && !row.pin_hash && defRows[0]) {
    const d = JSON.parse(defRows[0].value || '{}');
    firstTime = !!d.hash && (await sha256Hex(d.salt + '|' + pin)) === d.hash;
  }
  if (!firstTime && (!row || !row.active || !row.pin_hash || (await sha256Hex(row.pin_salt + '|' + pin)) !== row.pin_hash)) {
    const fails = lf && lf.until > nowIso() ? lf.fails + 1 : 1;
    await run(env, 'INSERT INTO login_fails (code,fails,until) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET fails=excluded.fails, until=excluded.until',
      code, fails, new Date(Date.now() + 15 * 6e4).toISOString());
    fail(row && !row.pin_hash && !defRows[0] ? 'No PIN has been set for this staff code yet. Ask the MIS Officer.' : 'Wrong staff code or PIN');
  }
  if (lf) await run(env, 'DELETE FROM login_fails WHERE code=?', code);
  if (accountEnded(row)) fail(`This account ended on ${row.ends_on}. Ask the MIS Officer if you need it again.`);
  if (firstTime && !row.must_change) { await run(env, 'UPDATE staff SET must_change=1 WHERE code=?', row.code); row.must_change = 1; await kvDel(env, 'staff:' + lower(row.code)); }
  return { ok: true, token: await makeToken(env, row), staff: staffPublic(row), mustChange: firstTime || !!row.must_change };
}

/** Approving asks for the PIN again (the app remembers it for a few minutes). Wrong PINs count towards the sign-in lock. */
async function confirmPin(env, me, pin) {
  pin = String(pin || '').trim();
  if (!pin) fail('Enter your PIN to approve', { needPin: true });
  const [lfRows, rows] = await many(env, ['SELECT * FROM login_fails WHERE code=?', me.code], ['SELECT pin_salt, pin_hash FROM staff WHERE code=?', me.code]);
  const lf = lfRows[0], r = rows[0];
  if (lf && lf.fails >= 5 && lf.until > nowIso()) fail('Too many wrong PINs. Try again in 15 minutes.', { needPin: true });
  if (!r || !r.pin_hash || (await sha256Hex(r.pin_salt + '|' + pin)) !== r.pin_hash) {
    const fails = lf && lf.until > nowIso() ? lf.fails + 1 : 1;
    await run(env, 'INSERT INTO login_fails (code,fails,until) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET fails=excluded.fails, until=excluded.until',
      me.code, fails, new Date(Date.now() + 15 * 6e4).toISOString());
    fail('Wrong PIN', { needPin: true });
  }
  if (lf) await run(env, 'DELETE FROM login_fails WHERE code=?', me.code);
}
/** What an approval says when the approver leaves the comment empty: the copy is taken as good. */
const OK_SAID = { register: 'Checked - complete and in order.', poe: 'Checked - complete and acceptable.', marksheet: 'Checked - marks complete and in order.' };
const BATCH_MAX = 50;

/** A staff member's status, small enough to cache in KV, holding everything auth and `me` need.
 * It carries no PIN hash, so the cache cannot be used to check a PIN — only to read status. */
const staffSnap = (r) => ({ code: r.code, name: r.name, roles: r.roles, active: r.active ? 1 : 0, ends_on: r.ends_on || '',
  pin_version: r.pin_version, must_change: r.must_change ? 1 : 0, late_pct: r.late_pct ?? null, excused_pct: r.excused_pct ?? null, responsibility: r.responsibility || '' });

/** Checks a sign-in token: genuine, staff still active, PIN not changed or reset since.
 * With a KV cache on, the change markers, the signing secret and the staff member's status are served
 * from KV, so the common authenticated request reads nothing from D1 for the sign-in check; whatever KV
 * cannot supply, plus any action-specific `extra`, still goes to D1 in one trip. A staff change clears the
 * cached status at once (kvDel on every staff write); KV is eventually consistent, so a deactivation or
 * PIN reset can take up to ~60s to lock out a token that was already issued. Returns [me, { meta, rows }]
 * where rows are the results of `extra`. */
async function auth(env, token, extra = []) {
  const parts = String(token || '').split('|');
  if (parts.length !== 4) fail('Sign in to continue', { authError: true });
  const code = parts[0];
  const meta = {};
  let secret = secretCache, snap = null;
  if (kvOn(env)) {
    const [lc, rv, sec, st] = await Promise.all([
      kvGet(env, KV_MIRROR.last_change), kvGet(env, KV_MIRROR.roster_v),
      secret ? null : kvGet(env, KV_MIRROR.auth_secret), kvGet(env, 'staff:' + lower(code), 'json')]);
    if (lc !== null) meta.last_change = lc;
    if (rv !== null) meta.roster_v = rv;
    if (!secret && sec) secret = secretCache = sec;
    if (st) snap = st;
  }
  // Build the D1 trip from only what KV could not answer, plus the caller's `extra` statements.
  const metaKeys = [];
  if (meta.last_change === undefined) metaKeys.push('last_change');
  if (meta.roster_v === undefined) metaKeys.push('roster_v');
  if (!secret) metaKeys.push('auth_secret');
  const head = [];
  if (!snap) head.push(['SELECT * FROM staff WHERE code=?', code]);
  if (metaKeys.length) head.push([`SELECT key, value FROM meta WHERE key IN (${metaKeys.map(() => '?').join(',')})`, ...metaKeys]);
  const results = (head.length || extra.length) ? await many(env, ...head, ...extra) : [];
  let i = 0;
  if (!snap) {
    const row = results[i++][0];
    if (row) { snap = staffSnap(row); await kvPut(env, 'staff:' + lower(code), snap, KV_STAFF_TTL); }
  }
  if (metaKeys.length) { for (const r of results[i++]) meta[r.key] = r.value; if (!secret && meta.auth_secret) secret = secretCache = meta.auth_secret; }
  const rows = results.slice(i);
  if (!secret) secret = await authSecret(env);
  const payload = parts.slice(0, 3).join('|');
  if ((await hmacHex(payload, secret)).slice(0, 32) !== parts[3]) fail('Sign in again', { authError: true });
  if (!snap || !snap.active || accountEnded(snap) || String(snap.pin_version) !== String(Number(parts[1]))) {
    fail('Your sign-in has ended (PIN changed or account switched off). Sign in again.', { authError: true });
  }
  const p = staffPublic(snap);
  return [{ code: p.code, name: p.name, roles: p.roles, mustChange: p.mustChange, latePct: p.latePct, excusedPct: p.excusedPct }, { meta, rows }];
}

async function setPin(env, b, me) {
  const pin = String(b.newPin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) fail('Use 4 to 8 digits for your PIN');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) fail('Choose a PIN that is harder to guess');
  const row = await setStaffPin(env, me.code, pin, false);
  return { ok: true, token: await makeToken(env, row), staff: staffPublic(row) };
}

async function saveMySettings(env, b, me) {
  const clamp = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(100, Math.round(Number(v)))) : null);
  await run(env, 'UPDATE staff SET late_pct=COALESCE(?,late_pct), excused_pct=COALESCE(?,excused_pct), updated_at=? WHERE code=?', clamp(b.latePct), clamp(b.excusedPct), nowIso(), me.code);
  await kvDel(env, 'staff:' + lower(me.code));
  await bumpRoster(env);
  return { ok: true, staff: staffPublic(await getStaff(env, me.code)) };
}

/* ---------- terms ---------- */
const TERM_SQL = "SELECT * FROM terms WHERE status='active' ORDER BY updated_at DESC LIMIT 1";
const activeTerm = async (env) => termOut(await one(env, TERM_SQL));
function mondayOf(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
/** Monday of each of the 10 teaching weeks, skipping break weeks. */
function teachingWeeks(term) {
  if (!term || !term.startDate) return [];
  const breaks = new Set(term.breaks.map(mondayOf));
  const out = [];
  const d = new Date(mondayOf(term.startDate) + 'T00:00:00Z');
  for (let guard = 0; out.length < TERM_WEEKS && guard < 60; guard++) {
    const iso = d.toISOString().slice(0, 10);
    if (!breaks.has(iso)) out.push(iso);
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}
const weekOf = (term, date) => { const i = teachingWeeks(term).indexOf(mondayOf(date)); return i === -1 ? null : i + 1; };

/** A term ends (closed, or a new term started): who was in which class is kept for that term, and every student is marked
 *  inactive until the class lists for the next term are uploaded (the upload brings back everyone on them). */
async function endTerm(env, term, me) {
  const now = nowIso(), live = `(status IS NULL OR status NOT IN ${GONE})`;
  const n = (await one(env, `SELECT COUNT(*) AS n FROM trainees WHERE ${live}`))?.n || 0;
  await many(env,
    [`INSERT OR IGNORE INTO enrolments (term_id, adm_no, class_code, status, at) SELECT ?, adm_no, class_code, 'active', ? FROM trainees WHERE ${live}`, term.id, now],
    ["UPDATE enrolments SET status='completed', at=? WHERE term_id=? AND status='active'", now, term.id],
    [`UPDATE trainees SET status='inactive', updated_by=?, updated_at=? WHERE ${live}`, me.code, now]);
  await audit(env, me, 'end of term', `${term.id} ${term.name}: ${n} students inactive until the next class lists`);
  return n;
}
async function saveTerm(env, b, me) {
  if (!b.name || !/^\d{4}-\d{2}-\d{2}$/.test(b.startDate || '')) fail('Give the term a name and a start date');
  const id = String(b.termId || '').trim() || 'T' + b.startDate;
  const before = await activeTerm(env);
  const ending = before && (before.id !== id || b.close) ? before : null;
  const breaks = (b.breaks || []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).map(mondayOf);
  await run(env, "UPDATE terms SET status='closed' WHERE status='active' AND id<>?", id);
  const hours = Number(b.lessonHours) > 0 && Number(b.lessonHours) <= 8 ? Math.round(Number(b.lessonHours) * 100) / 100 : null;
  await run(env, `INSERT INTO terms (id,name,duration,start_date,weeks,breaks,status,updated_at,series,lesson_hours) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, duration=excluded.duration, start_date=excluded.start_date, breaks=excluded.breaks, status=excluded.status, updated_at=excluded.updated_at, series=excluded.series, lesson_hours=excluded.lesson_hours`,
  id, b.name, b.duration || '', b.startDate, TERM_WEEKS, breaks.join(', '), b.close ? 'closed' : 'active', nowIso(), String(b.series || '').trim().slice(0, 60), hours);
  await audit(env, me, b.close ? 'close term' : 'save term', `${id} ${b.name} from ${b.startDate}${breaks.length ? ' breaks ' + breaks.join(' ') : ''}`);
  const inactive = ending ? await endTerm(env, ending, me) : 0;
  await bumpRoster(env);
  const term = await activeTerm(env);
  return { ok: true, term, weeks: teachingWeeks(term), ended: ending ? ending.name : '', inactive };
}

/* ---------- saving a class, its units, trainers and students (from 4.90) ----------
 * Each save is one database transaction: everything in it is kept, or nothing is. Three things go with it:
 *   - a save number from the app (`op`): the same save sent twice (a second tap, a lost answer) is done once and answered the same;
 *   - guards: a row somebody else changed since it was read stops the whole save (class units have a version, `v`);
 *   - the classes it touched, so phones fetch only those. */
/** A statement that stops the transaction it is in unless the condition holds. */
const guard = (cond, ...p) => [`SELECT json(CASE WHEN ${cond} THEN '1' ELSE 'stale' END) AS ok`, ...p];
const isStale = (e) => /malformed JSON|UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(String(e?.message || e));
const saveId = (b) => (/^[\w-]{8,64}$/.test(String(b.op || '')) ? String(b.op) : '');
async function savedBefore(env, b, me) {
  const id = saveId(b), r = id && await one(env, 'SELECT reply FROM saves WHERE id=? AND by_code=?', id, me.code);
  return r ? { ...JSON.parse(r.reply), again: true } : null;
}
async function saveTogether(env, b, me, { items, classes, log, reply, stale }) {
  const v = newRosterV(), id = saveId(b), old = new Date(Date.now() - 30 * 864e5).toISOString();
  try {
    await many(env, id && ['INSERT INTO saves (id,by_code,at,reply) VALUES (?,?,?,?)', id, me.code, nowIso(), JSON.stringify(reply)], ...items, ...log.map(([a, d]) => auditStmt(me, a, d)),
      ...bumpStmts(v, classes), Math.random() < 0.02 && ['DELETE FROM saves WHERE at<?', old], Math.random() < 0.02 && ['DELETE FROM roster_log WHERE at<?', old]);
  } catch (e) {
    const done = await savedBefore(env, b, me); if (done) return done;
    if (!isStale(e)) throw e;
    return stale();
  }
  await kvPut(env, KV_MIRROR.roster_v, v, KV_META_TTL);
  return reply;
}
const LCOLS = ['term_id', 'class_code', 'unit_code', 'unit_name', 'trainer_code', 'trainer_name', 'lessons_per_week', 'hours_per_week', 'population', 'updated_at', 'joint', 'v', 'by_hand', 'by_name'];
const LKEY = ['term_id', 'class_code', 'unit_code'];
const cuKey = (r) => `${lower(r.class_code)}|${lower(r.unit_code)}`;
const cuList = (rows) => JSON.stringify(rows.map((r) => ({ c: r.class_code, u: r.unit_code, v: Number(r.v) || 1 })));
/** None of these class units has been saved, or removed, since it was read. */
const sameVersions = (term, rows) => guard(`NOT EXISTS (SELECT 1 FROM json_each(?1) w LEFT JOIN loading l ON l.term_id=?2 AND l.class_code=json_extract(w.value,'$.c') AND l.unit_code=json_extract(w.value,'$.u')
  WHERE COALESCE(l.v,-1)<>json_extract(w.value,'$.v'))`, cuList(rows), term);
/** Who had these units until now joins the record of who taught what, if they are not in it yet (units from before 4.90, or from the loading file). */
const keepTaught = (term, rows) => [`INSERT INTO taught (term_id,class_code,unit_code,unit_name,trainer_code,trainer_name,lessons_per_week,hours_per_week,from_date,at,by_name)
  SELECT l.term_id,l.class_code,l.unit_code,l.unit_name,l.trainer_code,l.trainer_name,l.lessons_per_week,l.hours_per_week,'',l.updated_at,COALESCE(l.by_name,'Loading file') FROM json_each(?1) w
  JOIN loading l ON l.term_id=?2 AND l.class_code=json_extract(w.value,'$.c') AND l.unit_code=json_extract(w.value,'$.u')
  WHERE NOT EXISTS (SELECT 1 FROM taught t WHERE t.term_id=l.term_id AND t.class_code=l.class_code AND t.unit_code=l.unit_code)`, cuList(rows), term];
const taughtStmts = (rows, from, by) => upsertStmts('taught', ['term_id', 'class_code', 'unit_code', 'unit_name', 'trainer_code', 'trainer_name', 'lessons_per_week', 'hours_per_week', 'from_date', 'at', 'by_name'],
  rows.map((r) => ({ ...r, trainer_code: r.trainer_code || '', from_date: from, at: nowIso(), by_name: by })), null);
const loadOut = (r) => ({ classCode: r.class_code, code: r.unit_code, name: r.unit_name || r.unit_code, trainerCode: r.trainer_code || '', trainerName: r.trainer_name || '', lessonsPerWeek: Number(r.lessons_per_week) || 2,
  hoursPerWeek: Number(r.hours_per_week) || 3, joint: r.joint ? r.joint.split(/\s*,\s*/) : null, v: Number(r.v) || 1 });
const theTerm = async (env) => (await activeTerm(env)) || fail('Set up the term first (Manage, Setup, Term)');
const lessonsIn = (n) => { n = Number(n); if (!(n >= 1 && n <= 40)) fail('Give the lessons a week as a number from 1 to 40'); return Math.round(n * 2) / 2; };
const dateIn = (d) => { d = String(d || ''); return /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayIso() ? d : todayIso(); };
const canTeach = (r) => r.active && !accountEnded(r) && (hasRole(r.roles, 'TRAINER') || hasRole(r.roles, 'HOD'));
async function trainersIn(env, codes) {
  codes = [...new Set(codes.map((c) => String(c || '').trim()).filter(Boolean))];
  const map = new Map((codes.length ? await all(env, `SELECT code, name, roles, active, ends_on FROM staff WHERE code IN ${IN}`, JSON.stringify(codes)) : []).map((r) => [lower(r.code), r]));
  for (const c of codes) if (!canTeach(map.get(lower(c)) || {})) fail(map.has(lower(c)) ? `${map.get(lower(c)).name} cannot be given units: their account is off, or they are not a trainer` : `${c} is not on the staff list`);
  return map;
}

/** What the class pages choose from: who can teach, and every unit with the courses that take it. */
async function classData(env) {
  const [staff, units, courses] = await many(env, ['SELECT code, name, roles, active, ends_on FROM staff WHERE active=1 ORDER BY name'], ['SELECT code, name, type FROM unit_list ORDER BY name'], ['SELECT code, course FROM unit_courses']);
  const by = new Map(); for (const c of courses) { const k = lower(c.code); if (!by.has(k)) by.set(k, []); by.get(k).push(c.course); }
  return { ok: true, staff: staff.filter(canTeach).map((r) => ({ code: r.code, name: r.name || r.code })), units: units.map((u) => ({ code: u.code, name: u.name || u.code, type: u.type || '', courses: by.get(lower(u.code)) || [] })) };
}
/** One class unit: who has taught it this term, and how many registers each of them saved. */
async function unitPeople(env, b) {
  const c = String(b.classCode || ''), u = String(b.unitCode || ''), term = await theTerm(env);
  const [now, taught, regs] = await many(env, ['SELECT * FROM loading WHERE term_id=? AND class_code=? AND unit_code=?', term.id, c, u],
    ['SELECT trainer_code, trainer_name, from_date, at, by_name FROM taught WHERE term_id=? AND class_code=? AND unit_code=? ORDER BY id DESC LIMIT 20', term.id, c, u],
    ['SELECT trainer_id, MAX(trainer_name) AS name, COUNT(*) AS n FROM sessions WHERE class_code=? AND unit_code=? GROUP BY lower(trainer_id)', c, u]);
  return { ok: true, unit: now[0] ? loadOut(now[0]) : null, registers: regs.map((r) => ({ code: r.trainer_id || '', name: r.name || r.trainer_id || '', n: r.n })),
    taught: taught.map((r) => ({ code: r.trainer_code || '', name: r.trainer_name || r.trainer_code || '', from: r.from_date || '', at: r.at || '', by: r.by_name || '' })) };
}

/** A new class with its units, trainers and students; or units and students added to classes that exist.
 *  { op, isNew, classCodes, units: [{ code, trainerCode, lessons }], newUnits: [{ code, name, type }], students: [{ admNo, name, from }] }
 *  A student already in another class is moved only when `from` says that class, so nobody is moved without being asked about. */
async function classSave(env, b, me) {
  const again = await savedBefore(env, b, me); if (again) return again;
  const term = await theTerm(env), now = nowIso(), today = todayIso(), fresh = !!b.isNew;
  let codes = [...new Set((b.classCodes || []).map((c) => String(c || '').replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 12);
  if (fresh) codes = codes.slice(0, 1).map((c) => c.toUpperCase());
  if (!codes.length) fail('Type the class code');
  if (fresh && !/^[A-Z]{2,5} [A-Z0-9][A-Z0-9/-]{2,40}$/.test(codes[0])) fail('Write the class code like ICT L6CS-27J');
  const newUnits = new Map((b.newUnits || []).slice(0, 60).map((u) => [lower(u.code), { code: String(u.code || '').trim().toUpperCase(), name: nameCase(u.name), type: String(u.type || '').toUpperCase() }]).filter(([k]) => k));
  for (const u of newUnits.values()) if (!u.name || !/^[A-Z0-9/().&-]{2,40}$/.test(u.code) || (u.type && !UNIT_TYPES.has(u.type))) fail('Give the new unit a name and a code');
  const want = new Map((b.units || []).slice(0, 60).map((u) => [lower(u.code), u]).filter(([k]) => k));
  const studs = new Map((b.students || []).slice(0, 1000).map((s) => [lower(s.admNo), { admNo: String(s.admNo || '').trim(), name: nameCase(s.name), from: String(s.from || '') }]).filter(([k]) => k));
  if (studs.size && codes.length > 1) fail('Choose one class for the students');
  if (!fresh && !want.size && !studs.size) fail('Nothing to save');
  const WANT = JSON.stringify([...want.values()].map((u) => String(u.code)));
  const J = JSON.stringify(codes), A = JSON.stringify([...studs.values()].map((s) => s.admNo));
  const [classRows, listRows, loadRows, stuRows, reqRows] = await many(env, [`SELECT * FROM classes WHERE lower(code) IN (SELECT lower(value) FROM json_each(?))`, J],
    [`SELECT unit_code AS code, MAX(unit_name) AS name FROM loading WHERE term_id=? AND unit_code IN ${IN} GROUP BY unit_code UNION ALL SELECT code, name FROM unit_list WHERE code IN ${IN}`, term.id, WANT, WANT], [`SELECT * FROM loading WHERE term_id=? AND class_code IN ${IN}`, term.id, J],
    [`SELECT * FROM trainees WHERE adm_no IN ${IN}`, A], [`SELECT id FROM requests WHERE status='pending' AND class_code IN ${IN} AND adm_no IN ${IN}`, J, A]);
  if (fresh && classRows.length) fail(classRows[0].status === 'archived' ? `${classRows[0].code} is there already, but archived. Bring it back instead.` : `${classRows[0].code} is already there`, { more: { taken: classRows[0].code } });
  if (!fresh) { const lost = codes.find((c) => !classRows.some((r) => r.code === c)); if (lost) fail(`${lost} is no longer there`); const off = classRows.find((r) => r.status === 'archived'); if (off) fail(`${off.code} is archived. Bring it back first.`); }
  const have = new Set(loadRows.map(cuKey)), names = new Map(listRows.map((r) => [lower(r.code), r]));
  const people = await trainersIn(env, [...want.values()].map((u) => u.trainerCode)), hours = Number(term.lessonHours) || 1.5;
  const rows = [];
  for (const [k, u] of want) {
    const info = names.get(k) || newUnits.get(k); if (!info) fail(`${u.code} is not in the unit list`);
    const t = people.get(lower(u.trainerCode)), lessons = lessonsIn(u.lessons || 2);
    for (const c of codes) if (!have.has(`${lower(c)}|${k}`)) rows.push({ term_id: term.id, class_code: c, unit_code: info.code, unit_name: info.name || info.code, trainer_code: t?.code || '', trainer_name: t?.name || '',
      lessons_per_week: lessons, hours_per_week: lessons * hours, population: null, updated_at: now, joint: null, v: 1, by_hand: 1, by_name: me.name });
  }
  // Students: new ones are added, ones on this list already are left, ones elsewhere move only when that was agreed.
  const cls = codes[0], mis = fresh ? cls : classRows[0].mis_class || '', by = new Map(stuRows.map((r) => [lower(r.adm_no), r])), add = [], move = [], elsewhere = [];
  for (const [k, s] of studs) {
    const r = by.get(k);
    if (!r) { if (!s.name) fail(`Give ${s.admNo} a name`); add.push(s); } else if (r.class_code === cls) { if (!active(r)) move.push(r); } else if (s.from && s.from === r.class_code) move.push(r); else elsewhere.push({ admNo: r.adm_no, name: r.name, from: r.class_code });
  }
  if (elsewhere.length) fail(`${elsewhere.length === 1 ? `${elsewhere[0].name} is` : `${elsewhere.length} students are`} in another class. Choose whether to move them.`, { more: { elsewhere } });
  if (!fresh && !rows.length && !add.length && !move.length) fail('They are already in the class');
  const mv = JSON.stringify(move.map((r) => ({ a: r.adm_no, c: r.class_code }))), touched = [...new Set([...codes, ...move.map((r) => r.class_code)].filter(Boolean))];
  const label = codes.join(', '), log = [], given = rows.filter((r) => r.trainer_code).length, n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  if (fresh) log.push(['class added', `${cls}: ${n(rows.length, 'unit')}, ${given} with a trainer, ${n(add.length + move.length, 'student')}`]);
  else { if (rows.length) log.push(['units added', `${label}: ${[...new Set(rows.map((r) => r.unit_name))].join(', ')}`]); if (add.length + move.length) log.push(['students added', `${cls}: ${n(add.length, 'new student')}${move.length ? `, ${move.length} moved in` : ''}`]); }
  const coursesNow = [...new Set(codes.flatMap(coursesOf))];
  return saveTogether(env, b, me, { classes: touched, log, reply: { ok: true, classCode: cls, units: rows.length, added: add.length, moved: move.filter((r) => r.class_code !== cls).length, back: move.filter((r) => r.class_code === cls).length },
    items: [
      // A plain insert: if someone added the same class or unit a moment ago, nothing here is saved.
      fresh && ['INSERT INTO classes (code,name,level,mis_class,status) VALUES (?,?,?,?,?)', cls, cls, levelOf(cls), cls, 'active'],
      move.length && guard(`NOT EXISTS (SELECT 1 FROM json_each(?) w LEFT JOIN trainees t ON t.adm_no=json_extract(w.value,'$.a') WHERE t.class_code IS NOT json_extract(w.value,'$.c'))`, mv),
      ...upsertStmts('unit_list', ['code', 'name', 'type', 'updated_by', 'updated_at'], [...newUnits.values()].filter((u) => want.has(lower(u.code)) && !names.has(lower(u.code))).map((u) => ({ ...u, type: u.type || null, updated_by: me.code, updated_at: now })), ['code'], []),
      ...upsertStmts('unit_courses', ['code', 'course'], [...new Set(rows.map((r) => r.unit_code))].flatMap((code) => coursesNow.map((course) => ({ code, course }))), ['code', 'course'], []),
      ...upsertStmts('loading', LCOLS, rows, null), ...taughtStmts(rows.filter((r) => r.trainer_code), today, me.name),
      ...upsertStmts('trainees', TCOLS, add.map((s) => ({ adm_no: s.admNo, name: s.name, class_code: cls, status: 'active', mis_class: mis, added_by: me.code, added_at: now, updated_by: me.code, updated_at: now, note: '' })), null),
      move.length && [`UPDATE trainees SET class_code=?, status='active', mis_class=COALESCE(NULLIF(?,''),mis_class), updated_by=?, updated_at=? WHERE adm_no IN ${IN}`, cls, mis, me.code, now, JSON.stringify(move.map((r) => r.adm_no))],
      ...upsertStmts('enrolments', ['term_id', 'adm_no', 'class_code', 'status', 'at'], [...add.map((s) => s.admNo), ...move.map((r) => r.adm_no)].map((a) => ({ term_id: term.id, adm_no: a, class_code: cls, status: 'active', at: now })), ['term_id', 'adm_no']),
      reqRows.length && [`UPDATE requests SET status='approved', decided_by=?, decided_at=?, note=? WHERE id IN ${IN}`, me.code, now, `Added to ${cls}`, JSON.stringify(reqRows.map((r) => r.id))]],
    stale: async () => {
      const [c, l] = await many(env, ['SELECT code FROM classes WHERE code=?', cls], [`SELECT by_name FROM loading WHERE term_id=? AND class_code IN ${IN} ORDER BY updated_at DESC LIMIT 1`, term.id, J]);
      fail(fresh && c[0] ? `${cls} was just added by ${l[0]?.by_name || 'someone else'}. Nothing was saved.` : 'Someone else changed this class just now. Nothing was saved. Look again, then save.', { more: { conflict: true, ...(fresh && c[0] ? { taken: cls } : {}) } });
    } });
}

/** A change to one class unit: { op, classCode, unitCode, v, trainerCode, lessons, together, from, remove }. What is left out stays as it is.
 *  Classes taught the unit together have one trainer and one number of lessons, so the change is made for each of them. */
async function allocate(env, b, me) {
  const again = await savedBefore(env, b, me); if (again) return again;
  const term = await theTerm(env), c = String(b.classCode || ''), u = String(b.unitCode || '');
  const peers = await all(env, 'SELECT * FROM loading WHERE term_id=? AND unit_code=?', term.id, u), row = peers.find((r) => r.class_code === c);
  const changed = async () => {
    const r = (await all(env, 'SELECT * FROM loading WHERE term_id=? AND class_code=? AND unit_code=?', term.id, c, u))[0];
    fail(r ? `${r.by_name || 'Someone else'} changed this first. Nothing was saved.` : 'This unit was taken off the class. Nothing was saved.', { more: { conflict: true, now: r ? { ...loadOut(r), by: r.by_name || '', at: r.updated_at || '' } : null } });
  };
  if (!row || (b.v !== undefined && Number(b.v) !== (Number(row.v) || 1))) await changed();
  const byCode = (code) => peers.find((r) => r.class_code === code), names = (r) => (r.joint ? r.joint.split(/\s*,\s*/) : []);
  const group = (r) => [...new Set([r.class_code, ...names(r)])].map(byCode).filter(Boolean);
  const was = group(row), next = new Map(), put = (r, x) => next.set(r.class_code, { ...(next.get(r.class_code) || r), ...x });
  let cls = was;
  if (b.remove) cls = [row];
  else if (b.together !== undefined) {
    // '' = on its own. Otherwise the class (or classes) it is taught with.
    const others = String(b.together || '').split(/\s*,\s*/).filter((x) => x && x !== c).map((x) => byCode(x) || fail(`${x} does not take this unit`));
    cls = [row, ...new Set(others.flatMap(group))].filter((r, i, l) => l.findIndex((x) => x.class_code === r.class_code) === i);
    if (!others.length) cls = [row];
  }
  // A class that leaves the others, or whose partner does, no longer names it.
  const inNow = new Set(b.remove ? [] : cls.map((r) => r.class_code)), rest = was.filter((r) => !inNow.has(r.class_code) && !(b.remove && r === row)), left = rest.length > 1 ? rest.map((r) => r.class_code).join(', ') : null;
  if (rest.length) for (const r of rest) if ((r.joint || null) !== left) put(r, { joint: left });
  const people = b.trainerCode ? await trainersIn(env, [b.trainerCode]) : null, t = people?.get(lower(b.trainerCode));
  const lessons = b.lessons !== undefined ? lessonsIn(b.lessons) : null;
  const newTrainer = [];
  if (!b.remove) for (const r of cls) {
    const x = { joint: cls.length > 1 ? cls.map((k) => k.class_code).join(', ') : null };
    const who = b.trainerCode !== undefined ? { trainer_code: t?.code || '', trainer_name: t?.name || '' } : { trainer_code: row.trainer_code, trainer_name: row.trainer_name };
    if (lower(who.trainer_code) !== lower(r.trainer_code)) { Object.assign(x, who, { by_hand: 1 }); newTrainer.push(r.class_code); }
    const l = lessons ?? (r === row ? null : Number(row.lessons_per_week));
    if (l && l !== Number(r.lessons_per_week)) Object.assign(x, { lessons_per_week: l, hours_per_week: Math.round((l * (Number(r.hours_per_week) || 3) / (Number(r.lessons_per_week) || 2)) * 100) / 100, by_hand: 1 });
    if (Object.keys(x).some((k) => (r[k] ?? null) !== x[k] && !(k === 'joint' && (r.joint || null) === x.joint))) put(r, x);
  }
  if (!b.remove && !next.size) return { ok: true, same: true, rows: [loadOut(row)] };
  const now = nowIso(), out = [...next.values()].map((r) => ({ ...r, v: (Number(r.v) || 1) + 1, updated_at: now, by_name: me.name })), read = [...new Set([...(b.remove ? [row] : []), ...[...next.keys()].map(byCode)])];
  const gave = out.filter((r) => newTrainer.includes(r.class_code)), log = [], say = (action, list, what) => { for (const r of list) log.push([action, `${r.class_code} ${u}: ${what(r)}`]); };
  if (b.remove) log.push(['unit removed', `${c} ${u}`]);
  say('trainer changed', gave, (r) => `${byCode(r.class_code).trainer_name || 'no trainer'} → ${r.trainer_name || 'no trainer'}`);
  if (!b.remove && lessons && lessons !== Number(row.lessons_per_week)) say('class unit', cls, () => `${lessons} lessons a week`);
  if (!b.remove && b.together !== undefined && (row.joint || null) !== (next.get(c)?.joint ?? null)) log.push(['class unit', `${c} ${u}: ${cls.length > 1 ? `taught together with ${cls.slice(1).map((r) => r.class_code).join(', ')}` : 'taught on its own'}`]);
  if (!log.length) log.push(['class unit', `${c} ${u}: changed`]);
  return saveTogether(env, b, me, { classes: [...new Set(read.map((r) => r.class_code))], log, stale: changed, reply: { ok: true, removed: !!b.remove, rows: out.map(loadOut) },
    items: [sameVersions(term.id, read), (gave.length || b.remove) && keepTaught(term.id, b.remove ? [row] : gave.map((r) => byCode(r.class_code))),
      ...taughtStmts(gave, dateIn(b.from), me.name), ...upsertStmts('loading', LCOLS, out, LKEY),
      b.remove && ['DELETE FROM loading WHERE term_id=? AND class_code=? AND unit_code=?', term.id, c, u]] });
}

/** A trainer who is not on the staff list yet: an account with no PIN, so they start with the first-time PIN. Never changes an account that exists. */
async function trainerAdd(env, b, me) {
  const again = await savedBefore(env, b, me); if (again) return again;
  const code = String(b.code || '').trim().toUpperCase(), name = nameCase(b.name);
  if (!name || !/^[A-Z0-9/-]{2,20}$/.test(code)) fail('Type the name and the staff code');
  const had = async () => { const r = await getStaff(env, code); if (r) fail(`${r.code} is already ${r.name}`); };
  await had();
  return saveTogether(env, b, me, { classes: [], log: [['staff', `${code} added as a trainer`]], reply: { ok: true, trainer: { code, name } }, stale: async () => { await had(); fail('Not saved. Try again.'); },
    items: [["INSERT INTO staff (code,name,roles,responsibility,active,pin_version,must_change,updated_at) VALUES (?,?,'TRAINER','',1,0,1,?)", code, name, nowIso()]] });
}

/* ---------- trainer loading: the department's workbook ----------
 * The file is compared with what is there, and only what differs is saved, together. Units and trainers set in the app stay unless the
 * MIS Officer ticks them. `dryRun` gives the differences; the save sends back their keys: `skip` (new or changed ones to leave) and `remove`. */
async function uploadLoading(env, b, me) {
  const again = b.dryRun ? null : await savedBefore(env, b, me); if (again) return again;
  const term = await theTerm(env), now = nowIso(), seen = new Map();
  for (const r of b.rows || []) {
    if (!r || !r.classCode || !r.unitCode) continue;
    // "A, B": the classes are taught this unit together. Each class gets the unit, and its row names the classes taught
    // together, so the trainer marks them as one lesson. ("A/B" is one class for every unit and stays as it is.)
    const parts = jointParts(r.classCode);
    for (const cls of parts || [r.classCode]) {
      const k = lower(cls) + '|' + lower(r.unitCode), had = seen.get(k);
      if (!had) seen.set(k, { ...r, classCode: cls, joint: parts ? parts.join(', ') : '', population: parts ? null : r.population });
      else if (parts && !had.joint && lower(had.trainerCode) === lower(r.trainerCode)) had.joint = parts.join(', ');
    }
  }
  if (!seen.size) fail('No loading rows found in that file');
  const [nowRows, earlier, lastTerm] = await many(env, ['SELECT * FROM loading WHERE term_id=?', term.id], ['SELECT DISTINCT class_code, unit_code FROM loading WHERE term_id<>?', term.id],
    ['SELECT l.class_code, l.unit_code, l.unit_name FROM loading l WHERE l.term_id = (SELECT t.id FROM terms t WHERE t.id<>? AND EXISTS (SELECT 1 FROM loading x WHERE x.term_id=t.id) ORDER BY t.start_date DESC LIMIT 1)', term.id]);
  const have = new Map(nowRows.map((r) => [cuKey(r), r])), before = new Set(earlier.map(cuKey)), stamp = `${nowRows.length}:${nowRows.reduce((n, r) => n + (Number(r.v) || 1), 0)}:${nowRows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), '')}`;
  const file = new Map([...seen].map(([k, r]) => [k, { term_id: term.id, class_code: r.classCode, unit_code: r.unitCode, unit_name: nameCase(r.unitName || r.unitCode), trainer_code: r.trainerCode || '', trainer_name: nameCase(r.trainerName || ''),
    lessons_per_week: Number(r.lessonsPerWeek) || 2, hours_per_week: Number(r.hoursPerWeek) || 3, population: Number(r.population) || null, joint: r.joint || null }]));
  const other = (a, x) => lower(a.trainer_code) !== lower(x.trainer_code);
  const small = (a, x) => a.unit_name !== x.unit_name || Number(a.lessons_per_week) !== x.lessons_per_week || Number(a.hours_per_week) !== x.hours_per_week || (a.joint || null) !== x.joint || (!other(a, x) && nameCase(a.trainer_name) !== x.trainer_name);
  const add = [], trainer = [], detail = [], hand = [], gone = [];
  for (const [k, x] of file) { const r = have.get(k); if (!r) add.push(k); else if (other(r, x)) trainer.push(k); else if (small(r, x)) detail.push(k); }
  for (const [k, r] of have) if (!file.has(k)) (r.by_hand ? hand : gone).push(k);
  if (b.dryRun) {
    const show = (k) => { const r = have.get(k), x = file.get(k), y = x || r; return { k, classCode: y.class_code, unitCode: y.unit_code, unitName: y.unit_name || y.unit_code, now: r?.trainer_name || '', to: x?.trainer_name || '', ...(r?.by_hand ? { byHand: true } : {}),
      ...(r && x ? { lessons: Number(r.lessons_per_week) === x.lessons_per_week ? null : [Number(r.lessons_per_week), x.lessons_per_week] } : {}) }; };
    return { ok: true, dryRun: true, stamp, first: !nowRows.length, same: file.size - add.length - trainer.length - detail.length, add: add.map(show), trainer: trainer.map(show), detail: detail.map(show), hand: hand.map(show), gone: gone.map(show) };
  }
  if (b.stamp && b.stamp !== stamp) fail('Someone changed the units while you were checking. Look at the changes again.', { more: { conflict: true } });
  const skip = new Set(b.skip || []), drop = (b.remove || []).filter((k) => have.has(k) && !file.has(k)).map((k) => have.get(k));
  const write = [...add, ...trainer, ...detail].filter((k) => !skip.has(k)).map((k) => { const r = have.get(k); return { ...file.get(k), v: r ? (Number(r.v) || 1) + 1 : 1, by_hand: null, by_name: 'Loading file', updated_at: now }; });
  const moved = write.filter((x) => { const r = have.get(cuKey(x)); return r && other(r, x); }), touch = [...write.map(cuKey), ...drop.map(cuKey)].map((k) => have.get(k)).filter(Boolean);
  // Classes: new codes join, archived ones that are back in the loading return; a class left with no units is archived (nothing of it is deleted).
  const codes = [...new Set(write.map((r) => r.class_code))], full = [...new Set([...file.values()].map((r) => r.class_code))], stay = new Set([...have.keys()].filter((k) => !drop.some((r) => cuKey(r) === k)).map((k) => lower(have.get(k).class_code)));
  const emptied = [...new Set(drop.map((r) => r.class_code))].filter((c) => !stay.has(lower(c)) && !codes.some((x) => lower(x) === lower(c)));
  const pop = new Map([...file.values()].map((r) => [r.class_code, r.population]));
  // Staff: every trainer in the loading gets an account (no PIN until the MIS Officer issues one).
  const info = new Map(), extra = new Map();
  for (const r of file.values()) if (r.trainer_code) info.set(lower(r.trainer_code), { code: r.trainer_code, name: r.trainer_name });
  for (const t of b.trainers || []) if (t.code) { extra.set(lower(t.code), t); if (!info.has(lower(t.code))) info.set(lower(t.code), { code: t.code, name: t.name }); }
  const existing = new Map((await all(env, `SELECT * FROM staff WHERE code IN ${IN}`, JSON.stringify([...info.values()].map((x) => x.code)))).map((r) => [lower(r.code), r]));
  let newStaff = 0;
  const staffRows = [...info.entries()].map(([k, x]) => {
    const e = extra.get(k) || {}, old = existing.get(k), isHod = /^HOD$/i.test(String(e.responsibility || '').trim());
    if (!old) newStaff++;
    return { code: old ? old.code : String(x.code).trim().toUpperCase(), name: e.name || x.name || old?.name || x.code, roles: rolesList((old ? old.roles + ',' : '') + 'TRAINER' + (isHod ? ',HOD' : '')).join(', '),
      responsibility: e.responsibility || old?.responsibility || '', active: old ? old.active : 1, must_change: old ? old.must_change : 1, pin_version: old ? old.pin_version : 0, updated_at: now };
  }).filter((r) => { const o = existing.get(lower(r.code)); return !o || nameCase(r.name) !== o.name || r.roles !== o.roles || r.responsibility !== (o.responsibility || ''); });
  const units = new Map(write.map((r) => [lower(r.unit_code), { code: r.unit_code, name: r.unit_name }])), courses = new Map();
  for (const r of write) for (const course of coursesOf(r.class_code)) courses.set(lower(r.unit_code) + '|' + course, { code: r.unit_code, course });
  const continuing = [...file.keys()].filter((k) => before.has(k)).length, finished = lastTerm.filter((r) => !file.has(cuKey(r))).map((r) => ({ classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name || r.unit_code }));
  const unused = (t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.class_code = classes.code)`, touched = [...new Set([...codes, ...drop.map((r) => r.class_code)])], stale = () => fail('Someone changed the units while you were saving. Nothing was saved. Look at the changes again.', { more: { conflict: true } });
  const res = await saveTogether(env, b, me, { classes: emptied.length ? null : touched, stale,
    log: [['upload loading', `${term.id}: ${add.filter((k) => !skip.has(k)).length} units added, ${moved.length} with another trainer, ${write.length - moved.length - add.filter((k) => !skip.has(k)).length} other changes, ${drop.length} removed${emptied.length ? `, archived ${emptied.join(', ')}` : ''}`]],
    reply: { ok: true, term: term.id, rows: file.size, saved: write.length + drop.length, trainers: info.size, newStaff, classes: full.length, continuing, newUnits: file.size - continuing, finished, archivedClasses: emptied },
    items: [touch.length && sameVersions(term.id, touch), guard('(SELECT COUNT(*) FROM loading WHERE term_id=?)=?', term.id, nowRows.length),
      (moved.length || drop.length) && keepTaught(term.id, [...moved.map((x) => have.get(cuKey(x))), ...drop]), ...taughtStmts(moved, todayIso(), 'Loading file'),
      ...upsertStmts('loading', LCOLS, write.map((x) => { const r = have.get(cuKey(x)); return r ? { ...x, class_code: r.class_code, unit_code: r.unit_code } : x; }), LKEY),
      drop.length && [`DELETE FROM loading WHERE term_id=? AND lower(class_code)||'|'||lower(unit_code) IN ${IN}`, term.id, JSON.stringify(drop.map(cuKey))],
      // Earlier loadings made a class out of each "A, B" code: remove those that nothing uses any more.
      [`DELETE FROM classes WHERE code LIKE '%,%' AND ${['loading', 'trainees', 'sessions', 'unit_marks', 'marks', 'evidence', 'signoffs', 'requests'].map(unused).join(' AND ')}`],
      ...upsertStmts('classes', ['code', 'name', 'level', 'mis_class', 'population'], codes.map((c) => ({ code: c, name: c, level: levelOf(c), mis_class: null, population: pop.get(c) || null })), ['code'], []),
      emptied.length && [`UPDATE classes SET status='archived', archived_at=?, archived_by=? WHERE code IN ${IN} AND COALESCE(status,'')<>'archived'`, now, me.name, JSON.stringify(emptied)],
      codes.length && [`UPDATE classes SET status='active', archived_at=NULL, archived_by=NULL WHERE code IN ${IN} AND status='archived'`, JSON.stringify(codes)],
      ...upsertStmts('staff', ['code', 'name', 'roles', 'responsibility', 'active', 'must_change', 'pin_version', 'updated_at'], staffRows, ['code'], ['name', 'roles', 'responsibility', 'updated_at']),
      ...upsertStmts('unit_list', ['code', 'name'], [...units.values()], ['code'], ['name']), ...upsertStmts('unit_courses', ['code', 'course'], [...courses.values()], ['code', 'course'], [])] });
  if (kvOn(env) && staffRows.length) await kvDel(env, ...staffRows.map((r) => 'staff:' + lower(r.code)));
  return res;
}


/* ---------- roster for staff phones ---------- */
/** The classes that changed between the version a phone has and the one now, or null when that is not known (it then gets everything). */
async function changedSince(env, had, now) {
  const log = new Map((await all(env, 'SELECT v, prev, classes FROM roster_log ORDER BY n DESC LIMIT 80')).map((r) => [r.v, r])), out = new Set();
  for (let v = now; v !== had;) { const r = log.get(v); if (!r) return null; log.delete(v); for (const c of JSON.parse(r.classes)) out.add(c); v = r.prev; }
  return out.size <= 60 ? out : null;
}
async function readRoster(env, b, me, pre) {
  const version = pre.meta.roster_v || 'none';
  if (b.version && b.version === version) return { ok: true, unchanged: true, version, me };
  // Everything in the roster except `me` depends only on the data (keyed by roster_v) and the viewer's
  // scope — the whole school for the HOD/MIS, a trainer's own classes for a trainer, nothing for a visitor.
  // So one build per (roster_v, scope) is cached in KV and shared: the N-th trainer or HOD to pull a new
  // version is served from KV instead of scanning trainees/loading/classes again. A roster change makes a
  // new roster_v, hence a new key, so the cache never serves stale lists.
  const scope = visitorOnly(me) ? 'v' : seesAll(me) ? (me.roles.includes('MIS') ? 'mis' : 'all') : 't:' + lower(me.code);
  const cacheKey = `roster:${version}:${scope}`;
  if (kvOn(env)) { const hit = await kvGet(env, cacheKey, 'json'); if (hit) return { ...hit, me }; }
  // A phone that says which version it has gets only the classes that changed since then.
  const only = b.parts && b.version ? await changedSince(env, b.version, version) : null, J = JSON.stringify([...(only || [])]);
  const [termRows, loading, unitRows, classRows, reqs, staffRows] = await many(env, [TERM_SQL], only ? [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM} AND class_code IN ${IN} UNION SELECT * FROM loading WHERE term_id=${ACTIVE_TERM} AND trainer_code=?`, J, me.code]
    : [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`], ['SELECT * FROM units'],
    ['SELECT * FROM classes'], ["SELECT adm_no, name, class_code, requested_name, reason, status, merged_into FROM requests WHERE status IN ('pending','rejected','merged')"],
    ['SELECT code, name, late_pct, excused_pct FROM staff']);
  const [termList, unlockRows, earlierRows, taughtRows] = await many(env, ['SELECT * FROM terms ORDER BY start_date DESC'], [`SELECT term_id, class_code, unit_code, until FROM unlocks WHERE ${UNLOCK_LIVE}`],
    [`SELECT DISTINCT class_code, unit_code FROM loading WHERE term_id <> COALESCE(${ACTIVE_TERM}, '')${only ? ` AND class_code IN ${IN}` : ''}`, ...(only ? [J] : [])],
    [`SELECT class_code, unit_code, unit_name, trainer_code, trainer_name, lessons_per_week, hours_per_week FROM taught WHERE term_id=${ACTIVE_TERM} ORDER BY id`]);
  const carried = new Set(earlierRows.map((r) => r.class_code + '|' + r.unit_code)), kinds = await unitKinds(env);
  const term = termOut(termRows[0]);
  // Archived classes are kept but left out of everything a trainer works with day to day.
  const gone = new Set(classRows.filter((r) => r.status === 'archived').map((r) => r.code));
  const keep = (code) => !classParts(code).some((c) => gone.has(c)) && !gone.has(code);
  loading.splice(0, loading.length, ...loading.filter((r) => keep(r.class_code)));
  // Whoever taught a unit earlier this term can still open its registers; so can the HOD and MIS Officer once the unit has left its class.
  const cu = (r) => r.class_code + '|' + r.unit_code, before = new Map(), last = new Map(), here = new Map(loading.map((r) => [cu(r), r]));
  for (const r of taughtRows) if (keep(r.class_code)) { last.set(cu(r), r); if (!before.has(cu(r))) before.set(cu(r), new Set()); if (r.trainer_code) before.get(cu(r)).add(r.trainer_code); }
  const wasMine = (r) => [...(before.get(cu(r)) || [])].some((c) => lower(c) === lower(me.code));
  const earlierOf = (r) => { const l = [...(before.get(cu(r)) || [])].filter((c) => lower(c) !== lower(r.trainer_code)); return l.length ? { before: l } : {}; };
  let stillHere = here;
  if (only) stillHere = new Map((await all(env, `SELECT class_code, unit_code FROM loading WHERE term_id=${ACTIVE_TERM} AND class_code IN ${IN}`, JSON.stringify([...last.values()].map((r) => r.class_code)))).map((r) => [cu(r), r]));
  const ended = [...last.values()].filter((r) => !stillHere.has(cu(r)) && (seesAll(me) || wasMine(r))).map((r) => ({ classCode: r.class_code, code: r.unit_code, name: r.unit_name || r.unit_code,
    trainerCode: r.trainer_code || '', trainerName: r.trainer_name || '', lessonsPerWeek: Number(r.lessons_per_week) || 2, hoursPerWeek: Number(r.hours_per_week) || 3, before: [...before.get(cu(r))], ended: true }));
  const shown = only ? loading.filter((r) => only.has(r.class_code)) : loading;
  const units = loading.length || only
    ? shown.map((r) => ({ classCode: r.class_code, code: r.unit_code, name: r.unit_name || r.unit_code, trainerCode: r.trainer_code, trainerName: r.trainer_name,
      lessonsPerWeek: Number(r.lessons_per_week) || 2, hoursPerWeek: Number(r.hours_per_week) || 3, ...(r.joint ? { joint: r.joint.split(/\s*,\s*/) } : {}),
      ...(carried.has(r.class_code + '|' + r.unit_code) ? { continuing: true } : {}), ...earlierOf(r), ...(Number(r.v) > 1 ? { v: Number(r.v) } : {}), ...kindOut(kinds, r.class_code, r.unit_code) }))
    : unitRows.filter((r) => keep(r.class_code)).map((r) => ({ classCode: r.class_code, code: r.code, name: r.name || r.code, lessonsPerWeek: 2, hoursPerWeek: 3 }));
  // Trainers get only the class lists of the classes they teach; the HOD and MIS Officer get all.
  const mine = new Set();
  if (!seesAll(me)) {
    for (const u of loading) if (lower(u.trainer_code) === lower(me.code)) classParts(u.class_code).forEach((c) => mine.add(c));
  }
  const mates = new Set(mine);   // the classes they teach now (not the ones they used to)
  if (!seesAll(me)) for (const r of last.values()) if (wasMine(r)) classParts(r.class_code).forEach((c) => mine.add(c));
  const lists = only ? [...only].filter((c) => !mine.size || mine.has(c)) : [...mine];
  const everyone = visitorOnly(me) ? [] : mine.size || only ? await all(env, `SELECT adm_no, name, class_code, status, reg_code FROM trainees WHERE class_code IN ${IN}`, JSON.stringify(lists))
    : await all(env, 'SELECT adm_no, name, class_code, status, reg_code FROM trainees');
  const trainees = everyone.filter((r) => !gone.has(r.class_code));
  // A trainer also gets the names in the other streams of the classes they teach, so a student placed in the
  // wrong stream can be added to theirs (marked at once, pending until the MIS Officer moves them).
  let streamMates = [];
  if (mates.size) {
    const bases = new Set([...mates].map(streamBase).filter(Boolean));
    const others = classRows.map((r) => r.code).filter((c) => !mates.has(c) && !gone.has(c) && bases.has(streamBase(c)));
    if (others.length) streamMates = (await all(env, `SELECT adm_no, name, class_code, status FROM trainees WHERE class_code IN ${IN}`, JSON.stringify(others)))
      .filter(active).map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, classCode: r.class_code }));
  }
  const staff = {};
  for (const r of staffRows) staff[r.code] = { name: r.name, latePct: r.late_pct ?? 50, excusedPct: r.excused_pct ?? 100 };
  const payload = {
    ok: true, version, ...(only ? { partial: [...only] } : {}), term, weeks: teachingWeeks(term),
    classes: classRows.filter((r) => !gone.has(r.code)).map((r) => ({ code: r.code, name: r.name || r.code, level: r.level || levelOf(r.code), misClass: r.mis_class || '' })),
    units, ended,
    terms: termList.map((r) => ({ id: r.id, name: r.name, duration: r.duration || '', startDate: r.start_date || '', status: r.status || '' })),
    unlocks: unlockRows.map((r) => ({ termId: r.term_id, classCode: r.class_code, unitCode: r.unit_code, until: r.until || '' })),
    ...(only ? {} : { archived: me.roles.includes('MIS') ? classRows.filter((r) => gone.has(r.code)).map((r) => ({ code: r.code, misClass: r.mis_class || '', archivedAt: r.archived_at || '',
      archivedBy: r.archived_by || '', students: everyone.filter((x) => x.class_code === r.code && active(x)).length })) : [] }),
    trainees: trainees.map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, classCode: r.class_code, active: active(r), regCode: r.reg_code || '' })),
    pending: reqs.filter((r) => r.status === 'pending').map((r) => ({ admNo: r.adm_no, name: r.name, classCode: r.class_code, requestedBy: r.requested_name, reason: r.reason })),
    rejected: reqs.filter((r) => r.status === 'rejected').map((r) => ({ admNo: r.adm_no, classCode: r.class_code })),
    aliases: reqs.filter((r) => r.status === 'merged' && r.merged_into).map((r) => ({ from: r.adm_no, to: r.merged_into, classCode: r.class_code })),
    streamMates, staff,
    // Set when the MIS Officer starts afresh: phones drop their registers and marks from before this moment.
    resetAt: (await getMeta(env, 'data_reset')) || '',
  };
  // Cache the built roster for this (roster_v, scope); `me` is added per request and never cached.
  if (kvOn(env) && !only) await kvPut(env, cacheKey, payload, KV_ROSTER_TTL);
  return { ...payload, me };
}

/* ---------- student app: setup lists and phone registration ---------- */
const GROUP = "COALESCE(NULLIF(t.mis_class,''), NULLIF(c.mis_class,''), t.class_code)";
/** The class dropdown: worked out once and kept until the class lists change (1–2 rows read per phone). */
async function publicClasses(env) {
  const [cache, ver] = await many(env, ["SELECT value FROM meta WHERE key='pub_classes'"], ["SELECT value FROM meta WHERE key='roster_v'"]);
  const v = ver[0]?.value || 'none';
  if (cache[0]) { const c = JSON.parse(cache[0].value); if (c.v === v) return { ok: true, classes: c.classes }; }
  const rows = await all(env, `SELECT DISTINCT ${GROUP} AS g FROM trainees t LEFT JOIN classes c ON c.code=t.class_code WHERE t.status NOT IN ${GONE} ORDER BY g`);
  const classes = rows.map((r) => ({ code: r.g, name: r.g }));
  await setMeta(env, 'pub_classes', JSON.stringify({ v, classes }));
  return { ok: true, classes };
}
/** The name dropdown for one class: found through indexes, so only that class's students are read. */
async function classList(env, group) {
  if (!group) fail('Choose a class');
  const rows = await all(env, `SELECT t.adm_no, t.name, t.class_code, t.status, t.mis_class, c.mis_class AS cm FROM trainees t LEFT JOIN classes c ON c.code=t.class_code
    WHERE t.mis_class=?1 OR t.class_code=?1 OR t.class_code IN (SELECT code FROM classes WHERE mis_class=?1)`, group);
  const list = rows.filter((r) => active(r) && (r.mis_class || r.cm || r.class_code) === group).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { ok: true, classCode: group, trainees: list.map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, classCode: r.class_code })) };
}

/** First login on a student phone: ties the phone to the chosen student, once. */
async function registerDevice(env, b) {
  const adm = String(b.admNo || '').trim();
  const [tRows, devRows, admRows] = await many(env, ['SELECT t.*, c.name AS class_name FROM trainees t LEFT JOIN classes c ON c.code=t.class_code WHERE t.adm_no=?', adm],
    ['SELECT d.*, t.name AS tname FROM devices d LEFT JOIN trainees t ON t.adm_no=d.adm_no WHERE d.device_id=?', String(b.deviceId || '')],
    ['SELECT * FROM devices WHERE adm_no=?', adm]);
  const t = tRows[0], dev = devRows[0], byAdm = admRows[0];
  if (!t || !active(t)) return { ok: false, error: 'That student is not on the class list' };
  if (!b.deviceId) return { ok: false, error: 'Missing phone ID' };
  if (dev && lower(dev.adm_no) !== lower(t.adm_no)) return { ok: false, error: `This phone is already registered to ${dev.tname || dev.adm_no}. Ask the HOD or MIS Officer to reset it.` };
  if (byAdm && byAdm.device_id !== b.deviceId) return { ok: false, error: `${t.name} is already registered on another phone or browser. Ask the HOD or MIS Officer to reset it.` };
  const now = nowIso();
  await run(env, 'INSERT INTO devices (device_id,adm_no,name,class_code,registered_at,last_seen) VALUES (?,?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET last_seen=excluded.last_seen',
    b.deviceId, t.adm_no, t.name, t.class_code, now, now);
  return { ok: true, admNo: t.adm_no, name: t.name, classCode: t.class_code, className: t.class_name || t.class_code,
    needGoogle: !t.g_refresh && (await requireGoogle(env)) };
}

/** HOD and MIS: the students whose phone is registered (classes not archived), newest first. */
async function listPhones(env) {
  const rows = await all(env, `SELECT d.adm_no, COALESCE(t.name, d.name) AS name, COALESCE(t.class_code, d.class_code) AS class_code, d.registered_at, d.last_seen
    FROM devices d LEFT JOIN trainees t ON t.adm_no=d.adm_no LEFT JOIN classes c ON c.code=COALESCE(t.class_code, d.class_code)
    WHERE COALESCE(c.status,'') <> 'archived' ORDER BY d.registered_at DESC`);
  return { ok: true, phones: rows.map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, classCode: r.class_code || '', registeredAt: r.registered_at || '', lastSeen: r.last_seen || '' })) };
}

/* ---------- one student, and what was changed (Manage: record pages and History) ---------- */
/** One student in one answer: their list details, and for each unit of their class this term the attendance (worked out as the
 *  term register does), the marks and the POE sent. Only this student's own marks are taken out of the registers. */
async function studentRecord(env, b) {
  const t = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', String(b.admNo || '').trim());
  if (!t) fail('No student with admission number ' + b.admNo);
  const [termRows, allLoad, cls, links, terms, dev, merged, rejected, ev] = await many(env, [TERM_SQL], [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`],
    ['SELECT code, mis_class, status FROM classes WHERE code=?', t.class_code],
    ["SELECT l.host_adm, l.beneficiary_email, h.name FROM poe_links l LEFT JOIN trainees h ON h.adm_no=l.host_adm WHERE l.beneficiary_adm=? AND l.status='active'", t.adm_no],
    ['SELECT e.class_code, e.status, t.name FROM enrolments e LEFT JOIN terms t ON t.id=e.term_id WHERE e.adm_no=? ORDER BY t.start_date DESC', t.adm_no],
    ['SELECT registered_at, last_seen FROM devices WHERE adm_no=? ORDER BY registered_at DESC LIMIT 1', t.adm_no],
    ["SELECT adm_no FROM requests WHERE merged_into=? AND class_code=? AND status='merged'", t.adm_no, t.class_code],
    ["SELECT adm_no FROM requests WHERE adm_no=? AND class_code=? AND status='rejected'", t.adm_no, t.class_code],
    ['SELECT unit_code, item, status, version FROM evidence WHERE adm_no=?', t.adm_no]);
  const term = termOut(termRows[0]), load = allLoad.filter((u) => classParts(u.class_code).includes(t.class_code));
  const codes = JSON.stringify([...new Set(load.map((u) => u.class_code))]), alias = Object.fromEntries(merged.map((r) => [r.adm_no, t.adm_no]));
  const weeks = teachingWeeks(term), end = weeks.length ? new Date(weeks[weeks.length - 1] + 'T00:00:00Z') : null;
  if (end) end.setUTCDate(end.getUTCDate() + 6);
  const from = weeks[0] || '9999', to = end ? end.toISOString().slice(0, 10) : '0000', adms = [t.adm_no, ...merged.map((r) => r.adm_no)], A = JSON.stringify(adms.map(lower));
  const [sess, said, scans, marks, staffPct] = load.length ? await many(env,
    [`SELECT id, date, period, class_code, unit_code, slots, json_extract(data,'$.qrFolded') AS folded FROM sessions WHERE class_code IN ${IN} AND COALESCE(kind,'lesson')='lesson' AND date BETWEEN ? AND ?`, codes, from, to],
    [`SELECT s.id, json_extract(m.value,'$.admNo') AS adm, json_extract(m.value,'$.status') AS st, json_extract(m.value,'$.explicit') AS explicit FROM sessions s, json_each(s.data,'$.marks') m
      WHERE s.class_code IN ${IN} AND COALESCE(s.kind,'lesson')='lesson' AND s.date BETWEEN ? AND ? AND lower(json_extract(m.value,'$.admNo')) IN ${IN}`, codes, from, to, A],
    [`SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND adm_no IN ${IN}`, JSON.stringify(adms)],
    [`SELECT * FROM unit_marks WHERE adm_no=? AND class_code IN ${IN}`, t.adm_no, codes], ['SELECT code, late_pct, excused_pct FROM staff']) : [[], [], [], [], []];
  const accepted = acceptedOf(scans), own = new Set(adms.map(lower)), marksOf = new Map();
  for (const m of said) { if (!marksOf.has(m.id)) marksOf.set(m.id, []); marksOf.get(m.id).push({ admNo: m.adm, name: t.name, status: m.st, explicit: !!m.explicit }); }
  const latest = new Map();
  for (const e of ev) { const k = lower(e.unit_code) + '|' + e.item, had = latest.get(k); if (!had || e.version > had.version) latest.set(k, e); }
  const kinds = await unitKinds(env);
  const units = load.map((u) => {
    const lessons = sess.filter((s) => s.class_code === u.class_code && s.unit_code === u.unit_code).map((s) => {
      const folded = Object.fromEntries(Object.entries(readJson(s.folded, {})).filter(([a]) => own.has(lower(a)))), out = {}, names = {};
      for (const m of finalMarks({ marks: marksOf.get(s.id) || [], qrFolded: folded }, accepted[s.id])) { const k = STATUS_CODE[m.status]; if (k) { const a = lower(m.admNo) === lower(t.adm_no) ? t.adm_no : m.admNo; out[a] = k; names[a] = m.name; } }
      return { id: s.id, date: s.date, period: s.period, slots: s.slots, marks: out, names };
    });
    const pct = staffPct.find((s) => lower(s.code) === lower(u.trainer_code)) || {}, h = term?.lessonHours || (Number(u.hours_per_week) || 3) / (Number(u.lessons_per_week) || 2);
    const row = buildRegister({ weeks, lessons, roster: [{ admNo: t.adm_no, name: t.name }], alias, rejected: new Set(rejected.map((r) => r.adm_no)), h, latePct: pct.late_pct ?? 50, excPct: pct.excused_pct ?? 100 }).find((r) => r.admNo === t.adm_no);
    const { type } = unitKindOf(kinds, t.class_code, u.unit_code), mk = marks.find((m) => lower(m.unit_code) === lower(u.unit_code) && m.class_code === u.class_code) || marks.find((m) => lower(m.unit_code) === lower(u.unit_code)) || {};
    return { classCode: u.class_code, unitCode: u.unit_code, unitName: u.unit_name || u.unit_code, trainerName: u.trainer_name || '', ...(type ? { type } : {}),
      att: row && row.pct !== null ? Math.round(row.pct * 100) : null, marks: Object.fromEntries(markColsOf(type).map((c) => [c, mk[c] ?? null])),
      poe: Object.fromEntries(POE_ITEMS.map((i) => [i, latest.get(lower(u.unit_code) + '|' + i)?.status || '']).filter(([, st]) => st)) };
  });
  return { ok: true, student: { admNo: t.adm_no, name: t.name, classCode: t.class_code, misClass: cls[0]?.mis_class || t.mis_class || '', status: active(t) ? 'active' : (t.status || 'withdrawn'), regCode: t.reg_code || '', rep: !!t.rep,
    connected: !!t.g_refresh, terms: terms.map((e) => ({ term: e.name || '', classCode: e.class_code, status: e.status })),
    phone: dev[0] ? { registeredAt: dev[0].registered_at || '', lastSeen: dev[0].last_seen || '' } : null, helper: links[0] ? { name: links[0].name || links[0].host_adm, email: links[0].beneficiary_email || '' } : null }, units };
}

const HISTORY_PAGE = 30;
/** Which entries of the log can be about a student, a class unit, a class or a member of staff, and the groups History can be narrowed to. */
const HISTORY_OF = {
  student: ['student', 'student request', 'reset phone', 'class rep', 'POE host link', 'POE host link removed', 'student deleted'],
  unit: ['trainer changed', 'class unit', 'unit removed', 'sign-off', 'marksheet', 'marksheet received', 'marks', 'unlock', 'relock', 'registers deleted'],
  class: ['class added', 'units added', 'students added', 'trainer changed', 'class unit', 'unit removed', 'class list', 'archive class', 'restore class', 'class export', 'student', 'student request'],
  staff: ['staff', 'staff deleted', 'assessor access granted', 'assessor access revoked'],
};
const HISTORY_KINDS = {
  approvals: ['sign-off', 'marksheet', 'marksheet received', 'evidence', 'tools approved', 'tools returned', 'POE signed off', 'POE sign-off removed'],
  students: ['student', 'student request', 'student deleted', 'reset phone', 'class rep', 'POE host link', 'POE host link removed', 'registration codes'],
  staff: ['staff', 'staff deleted', 'first-time PIN', 'assessor access granted', 'assessor access revoked'],
  classes: ['class added', 'units added', 'students added', 'trainer changed', 'class unit', 'unit removed', 'class list', 'archive class', 'restore class', 'delete class', 'class export', 'upload loading', 'save term', 'close term', 'end of term', 'units', 'registers deleted', 'unlock', 'relock'],
  setup: ['backup', 'backup account', 'students must connect Google', 'errors cleared', 'absence limit'],
};
/** Looking at something or saving marks is not a change worth a line on Home. */
const HISTORY_QUIET = ['marks', 'summative candidates', 'reports in bulk', 'assessor viewed POE', 'evidence', 'evidence received', 'class export', 'summative practical marks', 'message'];
async function history(env, b) {
  const before = Math.max(0, Math.floor(Number(b.before) || 0)) || Number.MAX_SAFE_INTEGER, size = Math.max(1, Math.min(HISTORY_PAGE, Math.floor(Number(b.limit) || HISTORY_PAGE)));
  const about = HISTORY_OF[b.about] ? String(b.about) : '', where = [], args = [];
  // The codes looked for, whole: DICT-25M A is not DICT-25M AB, and 304001 is not 1304001.
  const ids = about ? [...new Set((b.ids || []).map((x) => lower(x).trim()).filter(Boolean))].slice(0, 12) : [];
  if (about && !ids.length) fail('Choose what to show the history of');
  const acts = about ? HISTORY_OF[about] : HISTORY_KINDS[b.kind];
  if (acts) { where.push(`action IN ${IN}`); args.push(JSON.stringify(acts)); }
  if (b.quiet) { where.push(`action NOT IN ${IN}`); args.push(JSON.stringify(HISTORY_QUIET)); }
  if (ids.length) { where.push(`(${ids.map(() => 'instr(lower(details), ?) > 0').join(' OR ')})`); args.push(...ids); }
  for (const w of lower(b.q).split(/\s+/).filter(Boolean).slice(0, 5)) { where.push("instr(lower(COALESCE(name,'') || ' ' || action || ' ' || COALESCE(details,'')), ?) > 0"); args.push(w); }
  // With kinds to look for, the index on them is used (the + keeps the whole log from being walked to find a few).
  const id = acts ? '+id' : 'id', rows = await all(env, `SELECT id, at, name, action, details FROM audit WHERE ${id} < ?${where.map((w) => ` AND ${w}`).join('')} ORDER BY ${id} DESC LIMIT ?`, before, ...args, size + 1);
  const word = (c) => !!c && /[a-z0-9]/.test(c), whole = (d, x) => { for (let i = d.indexOf(x); i >= 0; i = d.indexOf(x, i + 1)) if (!word(d[i - 1]) && !word(d[i + x.length])) return true; return false; };
  const page = rows.slice(0, size);
  return { ok: true, more: rows.length > size, next: page.at(-1)?.id || 0,
    list: page.filter((r) => !ids.length || ids.some((x) => whole(lower(r.details), x))).map((r) => ({ id: r.id, at: r.at, by: r.name || '', action: r.action, details: r.details || '' })) };
}

/** HOD and MIS: frees a student from their registered phone (lost, changed or reset phone, another browser).
 *  The next phone they set up becomes theirs. Their check-ins, evidence and attendance stay. */
async function resetPhone(env, b, me) {
  const adm = String(b.admNo || '').trim();
  const rows = await all(env, 'SELECT * FROM devices WHERE adm_no=?', adm);
  if (!rows.length) return { ok: true, reset: 0 };
  const ids = JSON.stringify(rows.map((r) => r.device_id));
  await many(env, ['DELETE FROM devices WHERE adm_no=?', adm], [`DELETE FROM push_subs WHERE device_id IN (SELECT value FROM json_each(?))`, ids]);
  await audit(env, me, 'reset phone', `${rows[0].adm_no} ${rows[0].name || ''}`.trim());
  return { ok: true, reset: rows.length };
}

/* ---------- class lists (MIS Officer) ---------- */
const TCOLS = ['adm_no', 'name', 'class_code', 'status', 'mis_class', 'added_by', 'added_at', 'updated_by', 'updated_at', 'note'];

/** Applies (or, with dryRun, previews) one MIS class register: new students are added, nobody is removed. */
async function importClassList(env, b, me) {
  const mis = String(b.misClass || '').trim();
  let streams = [...new Set((b.streams || []).map((s) => String(s).trim()).filter(Boolean))];
  if (!mis) fail('The class code is missing');
  if (!streams.length) streams = [mis];
  const students = [], seenAdm = new Set();
  for (const s of b.students || []) {
    const adm = String(s.admNo || '').trim(), name = String(s.name || '').replace(/\s+/g, ' ').trim();
    if (!adm || seenAdm.has(lower(adm))) continue;
    seenAdm.add(lower(adm));
    students.push({ admNo: adm, name: name || adm });
  }
  if (!students.length) fail('No students found in that list');
  // The MIS Officer's placement from the preview: { admNo: stream }. Anything else follows the rules below.
  const assign = new Map(Object.entries(b.assign || {}).map(([k, v]) => [lower(k), String(v)]).filter(([, v]) => streams.includes(v)));
  const now = nowIso();
  const [rows, pend] = await many(env, [`SELECT * FROM trainees WHERE class_code IN ${IN} OR adm_no IN ${IN}`, JSON.stringify(streams), JSON.stringify(students.map((s) => s.admNo))],
    [`SELECT * FROM requests WHERE status='pending' AND adm_no IN ${IN}`, JSON.stringify(students.map((s) => s.admNo))]);
  const byAdm = new Map(rows.map((r) => [lower(r.adm_no), r]));
  const inStream = Object.fromEntries(streams.map((s) => [s, 0]));
  for (const r of rows) if (inStream[r.class_code] !== undefined && active(r)) inStream[r.class_code]++;
  const firstUpload = streams.every((s) => !inStream[s]);
  const out = { added: [], unchanged: 0, renamed: [], moved: [], confirmed: [], missing: [], back: [], byStream: {}, plan: [] };
  // First upload: the whole list is divided into equal parts, in list order. Later: students already in one of
  // these streams stay there, and newcomers go to the smallest stream. The preview lets the MIS Officer move anyone.
  const smallest = () => [...streams].sort((a, c) => inStream[a] - inStream[c] || (a < c ? -1 : 1))[0];
  const writes = [];
  students.forEach((s, idx) => {
    const old = byAdm.get(lower(s.admNo));
    const here = old && streams.includes(old.class_code) ? old.class_code : '';
    let to = assign.get(lower(s.admNo));
    // Equal parts: 82 students in 3 streams are 28, 27 and 27.
    if (!to) to = here || (firstUpload ? streams[Math.floor((idx * streams.length) / students.length)] : smallest());
    if (here && active(old)) inStream[here]--;
    inStream[to]++;
    out.plan.push({ admNo: s.admNo, name: s.name, from: old ? old.class_code : '', fromActive: old ? active(old) : false, to, isNew: !old });
    if (!old) {
      out.added.push({ admNo: s.admNo, name: s.name, classCode: to });
      writes.push({ adm_no: s.admNo, name: s.name, class_code: to, status: 'active', mis_class: mis, added_by: me.code, added_at: now, updated_by: me.code, updated_at: now, note: '' });
      return;
    }
    const row = { ...old };
    let changed = false;
    if (row.name !== s.name) { out.renamed.push({ admNo: row.adm_no, old: row.name, name: s.name }); if (b.useNewNames) { row.name = s.name; changed = true; } }
    if (row.class_code !== to) { out.moved.push({ admNo: row.adm_no, name: row.name, from: row.class_code, to, within: !!here }); row.class_code = to; changed = true; }
    if (!active(row)) { if (row.status === 'inactive') out.back.push({ admNo: row.adm_no, name: row.name }); row.status = 'active'; changed = true; }
    if (row.mis_class !== mis) { row.mis_class = mis; changed = true; }
    if (changed) writes.push({ ...row, updated_by: me.code, updated_at: now });
    else out.unchanged++;
  });
  // Students added by trainers while marking are confirmed when the official list includes them.
  for (const r of pend) out.confirmed.push({ admNo: r.adm_no, name: r.name, requestedBy: r.requested_name });
  // Anyone on these streams who is not on this list is reported, never removed automatically.
  const withdraw = new Set((b.withdraw || []).map(lower));
  for (const r of rows) {
    if (seenAdm.has(lower(r.adm_no)) || inStream[r.class_code] === undefined || !active(r)) continue;
    if (r.mis_class && r.mis_class !== mis) continue;     // from another MIS list (a class like "ICT L5LIS-26S/L6LIM-26S" takes two)
    out.missing.push({ admNo: r.adm_no, name: r.name, classCode: r.class_code });
    if (withdraw.has(lower(r.adm_no))) {
      writes.push({ ...r, status: 'withdrawn', updated_by: me.code, updated_at: now, note: `Not on the ${mis} list ${todayIso()}` });
      inStream[r.class_code]--;
    }
  }
  for (const s of streams) out.byStream[s] = inStream[s];
  if (!b.dryRun) {
    const term = await activeTerm(env);
    await many(env, ...upsertStmts('trainees', TCOLS, writes, ['adm_no']),
      // This term's record: the student is in this class for this term.
      ...(term ? upsertStmts('enrolments', ['term_id', 'adm_no', 'class_code', 'status', 'at'], out.plan.map((p) => ({ term_id: term.id, adm_no: p.admNo, class_code: p.to, status: 'active', at: now })), ['term_id', 'adm_no']) : []),
      pend.length && [`UPDATE requests SET status='approved', decided_by=?, decided_at=?, note=? WHERE id IN ${IN}`, me.code, now, 'On the MIS list for ' + mis, JSON.stringify(pend.map((r) => r.id))],
      // Link the streams to this MIS class so the student app groups them and reports show the MIS code.
      ...upsertStmts('classes', ['code', 'name', 'level', 'mis_class'], streams.map((s) => ({ code: s, name: s, level: levelOf(s) || levelOf(mis), mis_class: mis })), ['code'], ['mis_class']));
    await audit(env, me, 'class list', `${mis} → ${streams.join(', ')}: ${out.added.length} added, ${out.back.length} back for the term, ${out.moved.length} moved, ${(b.withdraw || []).length} withdrawn, ${out.confirmed.length} trainer additions confirmed`);
    await bumpRoster(env, [...new Set([...streams, ...out.plan.map((p) => p.from)].filter(Boolean))]);
  }
  return { ...out, ok: true, dryRun: !!b.dryRun, misClass: mis, streams, total: students.length };
}

async function studentsOf(env, misClass, classCode) {
  const rows = classCode
    ? await all(env, 'SELECT * FROM trainees WHERE class_code=?', classCode)
    : await all(env, 'SELECT t.* FROM trainees t LEFT JOIN classes c ON c.code=t.class_code WHERE t.mis_class=? OR c.mis_class=?', misClass, misClass);
  // The terms each student was on a class list for, newest first.
  const terms = await all(env, `SELECT e.adm_no, e.class_code, e.status, t.name FROM enrolments e LEFT JOIN terms t ON t.id=e.term_id WHERE e.adm_no IN ${IN} ORDER BY t.start_date DESC`, JSON.stringify(rows.map((r) => r.adm_no)));
  const byAdm = new Map();
  for (const e of terms) { const k = lower(e.adm_no); if (!byAdm.has(k)) byAdm.set(k, []); byAdm.get(k).push({ term: e.name || '', classCode: e.class_code, status: e.status }); }
  return { ok: true, students: rows.map((r) => ({ admNo: r.adm_no, name: r.name, classCode: r.class_code, status: active(r) ? 'active' : (r.status || 'withdrawn'), note: r.note, rep: !!r.rep, email: !!r.email,
    connected: !!r.g_refresh, terms: byAdm.get(lower(r.adm_no)) || [] })) };
}

/** MIS: move a student to another stream, withdraw them, or bring them back. Only what changed is written, so two people can work on one student. */
async function updateStudent(env, b, me) {
  const r = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', String(b.admNo || '').trim());
  if (!r) fail('No student with admission number ' + b.admNo);
  const what = [], sets = [], vals = [], set = (c, v) => { sets.push(`${c}=?`); vals.push(v); r[c] = v; }, was = r.class_code;
  if (b.classCode && b.classCode !== was) {
    if (b.from && b.from !== was) fail(`${r.name} is now in ${was}: someone moved them first`);
    what.push(`moved ${was} → ${b.classCode}`); set('class_code', b.classCode);
    sets.push("mis_class=COALESCE(NULLIF((SELECT mis_class FROM classes WHERE code=?),''), mis_class)"); vals.push(b.classCode);
  }
  if (b.status === 'withdrawn' || b.status === 'active') { what.push(b.status); set('status', b.status); }
  if (b.name) { what.push('renamed'); set('name', nameCase(b.name)); }
  if (b.note !== undefined) set('note', String(b.note));
  if (!sets.length) return { ok: true, student: { admNo: r.adm_no, name: r.name, classCode: r.class_code, status: r.status || 'active' } };
  const done = await run(env, `UPDATE trainees SET ${sets.join(', ')}, updated_by=?, updated_at=? WHERE adm_no=? AND class_code IS ?`, ...vals, me.code, nowIso(), r.adm_no, was);
  if (!done.meta?.changes) fail(`${r.name} was changed by someone else just now. Look again.`);
  await audit(env, me, 'student', `${r.adm_no} ${what.join(', ')}`);
  await bumpRoster(env, [was, r.class_code].filter(Boolean));
  return { ok: true, student: { admNo: r.adm_no, name: r.name, classCode: r.class_code, status: r.status || 'active' } };
}

/* ---------- students added by trainers (pending until the MIS Officer decides) ---------- */
async function addStudents(env, list, me) {
  list = list.slice(0, 100).filter((s) => s && s.admNo && s.classCode);
  const adms = list.map((s) => String(s.admNo).trim());
  const trainees = new Map((await all(env, `SELECT * FROM trainees WHERE adm_no IN ${IN}`, JSON.stringify(adms))).map((r) => [lower(r.adm_no), r]));
  const reqs = new Map((await all(env, `SELECT * FROM requests WHERE id IN ${IN}`, JSON.stringify(list.map((s) => s.classCode + '|' + String(s.admNo).trim())))).map((r) => [r.id, r]));
  const now = nowIso(), results = [], writes = [];
  for (const s of list) {
    const adm = String(s.admNo).trim(), cls = String(s.classCode).trim();
    const t = trainees.get(lower(adm));
    if (t && t.class_code === cls && active(t)) { results.push({ admNo: adm, classCode: cls, status: 'on-list' }); continue; }
    const id = cls + '|' + adm, old = reqs.get(id);
    if (old && old.status !== 'rejected') { results.push({ admNo: adm, classCode: cls, status: old.status }); continue; }
    writes.push({ id, adm_no: adm, name: String(s.name || adm).trim(), class_code: cls, reason: String(s.reason || '').slice(0, 300), requested_by: me.code, requested_name: me.name,
      requested_at: s.addedAt || now, status: 'pending', decided_by: null, decided_at: null, merged_into: null, note: t ? `On the list of ${t.class_code}${active(t) ? '' : ' (withdrawn)'}` : '' });
    results.push({ admNo: adm, classCode: cls, status: 'pending' });
  }
  if (writes.length) {
    await upsertMany(env, 'requests', ['id', 'adm_no', 'name', 'class_code', 'reason', 'requested_by', 'requested_name', 'requested_at', 'status', 'decided_by', 'decided_at', 'merged_into', 'note'], writes, ['id']);
    await bumpRoster(env, [...new Set(writes.map((w) => w.class_code))]);
  }
  return { ok: true, results };
}

async function listRequests(env) {
  const reqs = await all(env, 'SELECT * FROM requests ORDER BY requested_at DESC LIMIT 500');
  const trainees = new Map((await all(env, `SELECT * FROM trainees WHERE adm_no IN ${IN}`, JSON.stringify(reqs.map((r) => r.adm_no)))).map((r) => [lower(r.adm_no), r]));
  return {
    ok: true,
    requests: reqs.map((r) => {
      const t = trainees.get(lower(r.adm_no));
      return { id: r.id, admNo: r.adm_no, name: r.name, classCode: r.class_code, reason: r.reason, requestedBy: r.requested_name, requestedAt: r.requested_at,
        status: r.status, decidedAt: r.decided_at, mergedInto: r.merged_into, note: r.note, existing: t ? { classCode: t.class_code, name: t.name, active: active(t) } : null };
    }),
  };
}

/** approve: add (or move) the student to the class; reject: drop from reports; merge: it was a typo for an existing student. */
async function decideRequest(env, b, me) {
  const r = await one(env, 'SELECT * FROM requests WHERE id=?', b.id);
  if (!r) fail('That request no longer exists');
  // The HOD decides moves between streams of one class; everything else is the MIS Officer's.
  if (!me.roles.includes('MIS')) {
    const t = await one(env, 'SELECT class_code FROM trainees WHERE adm_no=?', r.adm_no);
    const base = streamBase(r.class_code);
    if (!t || !base || t.class_code === r.class_code || streamBase(t.class_code) !== base || b.decision === 'merge') fail('Only the MIS Officer can decide this one');
  }
  const now = nowIso();
  let left = '';
  if (b.decision === 'approve') {
    const t = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', r.adm_no);
    const cls = await one(env, 'SELECT mis_class FROM classes WHERE code=?', r.class_code);
    const row = t ? { ...t } : { adm_no: r.adm_no, name: b.name || r.name, mis_class: cls?.mis_class || '', added_by: r.requested_by, added_at: r.requested_at, note: 'Added by ' + r.requested_name };
    Object.assign(row, { class_code: r.class_code, status: 'active', updated_by: me.code, updated_at: now });
    if (b.name) row.name = b.name;
    await upsertMany(env, 'trainees', TCOLS, [row], ['adm_no'], ['class_code', 'status', 'updated_by', 'updated_at', ...(b.name ? ['name'] : [])]);
    if (t && t.class_code !== r.class_code) left = t.class_code;
    r.status = 'approved';
  } else if (b.decision === 'reject') r.status = 'rejected';
  else if (b.decision === 'merge') {
    const target = await one(env, 'SELECT adm_no FROM trainees WHERE adm_no=?', String(b.mergeInto || '').trim());
    if (!target) fail('No student with admission number ' + b.mergeInto);
    r.status = 'merged'; r.merged_into = target.adm_no;
  } else fail('Choose approve, reject or merge');
  await run(env, 'UPDATE requests SET status=?, merged_into=?, decided_by=?, decided_at=?, note=COALESCE(?,note) WHERE id=?', r.status, r.merged_into || null, me.code, now, b.note || null, r.id);
  await audit(env, me, 'student request', `${r.adm_no} in ${r.class_code}: ${r.status}${r.merged_into ? ' into ' + r.merged_into : ''}`);
  await bumpRoster(env, [r.class_code, left].filter(Boolean));
  return { ok: true, status: r.status };
}

/* ---------- staff (MIS Officer) ---------- */
async function listStaff(env) {
  const [rows, def] = await many(env, ['SELECT * FROM staff ORDER BY name'], ["SELECT value FROM meta WHERE key='default_pin'"]);
  const d = def[0] ? JSON.parse(def[0].value || '{}') : null;
  return { ok: true, staff: rows.map(staffPublic), defaultPin: d ? { at: d.at || '', by: d.by || '' } : null };
}
/** The MIS Officer's first-time PIN (kept only as a salted hash). An empty PIN removes it. */
async function setDefaultPin(env, b, me) {
  const pin = String(b.pin || '').trim();
  if (!pin) { await run(env, "DELETE FROM meta WHERE key='default_pin'"); await audit(env, me, 'first-time PIN', 'removed'); return { ok: true, set: false }; }
  if (!/^\d{4,8}$/.test(pin)) fail('Use 4 to 8 digits for the first-time PIN');
  const salt = crypto.randomUUID().slice(0, 12);
  await setMeta(env, 'default_pin', JSON.stringify({ salt, hash: await sha256Hex(salt + '|' + pin), at: nowIso(), by: me.name }));
  await audit(env, me, 'first-time PIN', 'set');
  return { ok: true, set: true };
}
async function updateStaff(env, b, me) {
  const code = String(b.code || '').trim().toUpperCase();
  if (!code) fail('Enter a staff code');
  let row = await getStaff(env, code);
  if (!row) {
    if (!b.name) fail("Enter the staff member's name");
    row = { code, name: nameCase(b.name), roles: 'TRAINER', responsibility: '', active: 1, pin_version: 0, must_change: 1 };
  }
  if (b.name) row.name = nameCase(b.name);
  if (b.roles) {
    const roles = rolesList(Array.isArray(b.roles) ? b.roles.join(',') : b.roles);
    if (lower(code) === lower(me.code) && !roles.includes('MIS')) fail('You cannot remove your own MIS role');
    // Internal or external, never both: the External Assessment Officer is a visitor with no other role.
    if (roles.includes('EAO') && roles.length > 1) fail('An External Assessment Officer is a visitor and has no other role. Choose either External, or the internal roles.');
    if (roles.includes('GUEST') && roles.length > 1) fail('A guest only enters practical marks and has no other role. Choose either Guest, or the staff roles.');
    if (roles.includes('GUEST') && !(b.endsOn !== undefined ? String(b.endsOn || '').trim() : row.ends_on)) fail('Give the guest account an end date');
    row.roles = roles.join(', ');
    // A timed account (EAO visitor, guest, or a Trainer the MIS Officer gave time-limited access) keeps its end date.
    if (!['EAO', 'TRAINER', 'GUEST'].some((x) => roles.includes(x)) && row.ends_on) { row.ends_on = null; await run(env, 'UPDATE staff SET ends_on=NULL WHERE code=?', row.code); }
  }
  if (b.driveFolder !== undefined) {
    // A Drive folder link or ID chosen by the MIS Officer when the name match does not find it.
    const id = (String(b.driveFolder).match(/[-\w]{20,}/) || [''])[0];
    await run(env, 'UPDATE staff SET drive_folder=?, updated_at=? WHERE code=?', id || null, nowIso(), code);
    if (!b.roles && b.active === undefined && !b.resetPin && !b.name) return { ok: true, staff: staffPublic(await getStaff(env, code)) };
  }
  if (b.endsOn !== undefined) {
    const d = String(b.endsOn || '').trim();
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('Give the end date as a date');
    if (!d && hasRole(row.roles, 'GUEST')) fail('A guest account needs an end date');
    row.ends_on = d || null;
    if (row.pin_version !== undefined && !b.roles && b.active === undefined && !b.resetPin && !b.name) {
      await run(env, 'UPDATE staff SET ends_on=?, updated_at=? WHERE code=?', row.ends_on, nowIso(), code);
      await kvDel(env, 'staff:' + lower(code));
      return { ok: true, staff: staffPublic(await getStaff(env, code)) };
    }
  }
  if (b.active !== undefined) {
    if (lower(code) === lower(me.code) && !b.active) fail('You cannot switch off your own account');
    row.active = b.active ? 1 : 0;
    row.pin_version = (Number(row.pin_version) || 0) + 1; // signs them out everywhere
  }
  await run(env, `INSERT INTO staff (code,name,roles,responsibility,active,pin_version,must_change,updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET name=excluded.name, roles=excluded.roles, active=excluded.active, pin_version=excluded.pin_version, updated_at=excluded.updated_at`,
  row.code, row.name, row.roles, row.responsibility || '', row.active ? 1 : 0, Number(row.pin_version) || 0, row.must_change ? 1 : 0, nowIso());
  if (b.endsOn !== undefined) await run(env, 'UPDATE staff SET ends_on=?, updated_at=? WHERE code=?', row.ends_on, nowIso(), row.code);
  let pin = null, toDefault = false;
  if (b.resetPin && b.toDefault && (await getMeta(env, 'default_pin'))) {
    // Back to the first-time PIN: their own PIN stops working and they choose a new one at their next sign-in.
    await run(env, 'UPDATE staff SET pin_hash=NULL, pin_salt=NULL, must_change=1, pin_version=COALESCE(pin_version,0)+1, updated_at=? WHERE code=?', nowIso(), code);
    toDefault = true;
  } else if (b.resetPin) { pin = randomPin(); row = await setStaffPin(env, code, pin, true); }
  await kvDel(env, 'staff:' + lower(code));
  await audit(env, me, 'staff', `${code}${b.roles ? ' roles ' + row.roles : ''}${b.active !== undefined ? (b.active ? ' switched on' : ' switched off') : ''}${pin ? ' PIN reset' : ''}${toDefault ? ' back to the first-time PIN' : ''}`);
  await bumpRoster(env);
  return { ok: true, staff: staffPublic(await getStaff(env, code)), pin, toDefault };
}

/* ---------- trainer registers ---------- */
function finalMarks(s, accepted) {
  const out = {};
  for (const m of s.marks || []) out[m.admNo] = { admNo: m.admNo, name: m.name, status: m.status, source: m.explicit ? 'trainer' : 'default' };
  // qrFolded: accepted check-ins of old lessons, moved into the lesson itself to keep the database small.
  for (const [adm, c] of Object.entries({ ...(s.qrFolded || {}), ...(accepted || {}) })) {
    if (out[adm]?.source === 'trainer') continue;
    out[adm] = { admNo: adm, name: out[adm]?.name || c.name, status: 'Present', source: 'qr' };
  }
  return Object.values(out);
}
/** {sessionId: {admNo: {name, scannedAt}}} from check-in rows (only accepted ones count). */
function acceptedOf(rows) {
  const map = {};
  for (const r of rows) if (r.status === undefined || r.status === 'accepted') (map[r.session_id] = map[r.session_id] || {})[r.adm_no] = { name: r.name, scannedAt: r.scanned_at };
  return map;
}
async function acceptedMap(env, ids) {
  const map = {};
  if (!ids.length) return map;
  for (const r of await all(env, `SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND session_id IN ${IN}`, JSON.stringify(ids))) {
    (map[r.session_id] = map[r.session_id] || {})[r.adm_no] = { name: r.name, scannedAt: r.scanned_at };
  }
  return map;
}
function sessionRow(s, accepted, term, now) {
  const c = { P: 0, A: 0, L: 0, E: 0 };
  for (const m of finalMarks(s, accepted)) { const k = STATUS_CODE[m.status]; if (k) c[k]++; }
  const counted = c.P + c.L + c.A;
  return {
    id: s.sessionId, date: s.date, class_code: s.classCode, unit_code: s.unitCode, unit_name: s.unitName, period: s.period,
    trainer_id: s.trainerId, trainer_name: s.trainerName, present: c.P, absent: c.A, late: c.L, excused: c.E, total: c.P + c.A + c.L + c.E,
    pct: counted ? Math.round(((c.P + c.L) / counted) * 1000) / 10 : null, updated_at: s.updatedAt || '', synced_at: now,
    term_id: s.termId || term?.id || '', week: Number(s.week) || (term ? weekOf(term, s.date) : null), data: JSON.stringify(s),
    kind: ['cat', 'extra'].includes(s.kind) ? s.kind : 'lesson', slots: Number(s.slots) === 2 ? 2 : 1,
  };
}
const SCOLS = ['id', 'date', 'class_code', 'unit_code', 'unit_name', 'period', 'trainer_id', 'trainer_name', 'present', 'absent', 'late', 'excused', 'total', 'pct', 'updated_at', 'synced_at', 'term_id', 'week', 'data', 'kind', 'slots'];

const pushList = (sessions) => sessions.filter((s) => s && s.sessionId).slice(0, 50);
/** Read together with the sign-in check: the stored copies, the term, and check-ins for these lessons. */
function pushPre(sessions) {
  const J = JSON.stringify(pushList(sessions).map((s) => s.sessionId));
  return [[`SELECT id, updated_at, term_id, data FROM sessions WHERE id IN ${IN}`, J], [TERM_SQL],
    [`SELECT * FROM checkins WHERE session_id IN ${IN} AND status IN ('accepted','pending')`, J],
    [`SELECT term_id, class_code, unit_code FROM unlocks WHERE ${UNLOCK_LIVE}`], [`SELECT id, at FROM deleted_sessions WHERE id IN ${IN}`, J]];
}
async function pushSessions(env, sessions, me, pre) {
  sessions = pushList(sessions);
  const [old, termRows, cis, unlockRows, gone] = pre.rows;
  const dead = new Map((gone || []).map((r) => [r.id, r.at]));
  const prev = new Map(old.map((r) => [r.id, r]));
  const activeId = termRows[0]?.id || '';
  const open = new Set(unlockRows.map((r) => `${r.term_id}|${r.class_code}|${r.unit_code}`));
  const results = [], fresh = [];
  const revived = [];
  for (const s of sessions) {
    // A deleted register comes back only when it was made again after the deletion (the same slot marked afresh).
    if (dead.has(s.sessionId)) {
      if (!(String(s.createdAt || '') > dead.get(s.sessionId))) { results.push({ sessionId: s.sessionId, status: 'deleted' }); continue; }
      revived.push(s.sessionId);
    }
    const had = prev.get(s.sessionId);
    // A register from a term that has ended stays as it was, unless the HOD or MIS Officer unlocked it. One the
    // server has never seen (a device that was offline when the term ended) is still taken in: that is not a change.
    const termId = had?.term_id || s.termId || '';
    if (had && termId && activeId && termId !== activeId && !open.has(`${termId}|${s.classCode}|${s.unitCode}`)) {
      results.push({ sessionId: s.sessionId, status: 'locked' }); continue;
    }
    // Two devices (or a device that was offline a long time) can both have changed this register: every
    // student keeps the mark that was set last, wherever it was set, so neither copy undoes the other.
    const out = had ? mergeRegisters(JSON.parse(had.data), s) : s;
    out.uploadedBy = me.code;
    fresh.push(out);
    const differs = had && registerKey(out) !== registerKey(s);
    results.push({ sessionId: s.sessionId, status: !had ? 'added' : differs ? 'merged' : 'updated', ...(differs ? { session: out } : {}) });
  }
  if (!fresh.length) return { ok: true, results };
  // Student check-ins that arrived before this register can be verified now.
  const byId = new Map(fresh.map((s) => [s.sessionId, s]));
  const now = nowIso(), ciWrites = [];
  for (const r of cis) {
    if (r.status !== 'pending' || !byId.has(r.session_id)) continue;
    const v = await verifyCode({ sessionId: r.session_id, w: r.w, token: r.code }, byId.get(r.session_id));
    if (v === null) continue;
    Object.assign(r, { status: v ? 'accepted' : 'rejected', reason: v ? '' : 'invalid-code', updated_at: now });
    ciWrites.push(r);
  }
  const accepted = acceptedOf(cis.filter((r) => r.status === 'accepted'));
  const term = termOut(termRows[0]);
  const anyAccepted = ciWrites.some((r) => r.status === 'accepted');
  await many(env, ...upsertStmts('sessions', SCOLS, fresh.map((s) => sessionRow(s, accepted[s.sessionId], term, now)), ['id']),
    ...upsertStmts('checkins', CICOLS, ciWrites, CIKEY), anyAccepted && changedStmt(),
    revived.length && [`DELETE FROM deleted_sessions WHERE id IN ${IN}`, JSON.stringify(revived)]);
  if (anyAccepted) await mirrorChanged(env);
  return { ok: true, results };
}

/** Two copies of one register made one: each student's latest mark wins; the edit history of both is kept. */
function mergeRegisters(a, b) {
  const newer = String(b.updatedAt || '') >= String(a.updatedAt || '') ? b : a, older = newer === b ? a : b;
  const best = new Map();
  [older, newer].forEach((s, rank) => {
    for (const m of s.marks || []) {
      const at = m.at || s.createdAt || '', deviceId = m.deviceId || '', k = lower(m.admNo), had = best.get(k);
      if (!had || at > had.at || (at === had.at && deviceId > had.deviceId)) best.set(k, { m: { ...m, at }, at, deviceId });
    }
  });
  const logs = new Map();
  for (const l of [...(a.editLog || []), ...(b.editLog || [])]) logs.set(`${l.at}|${l.device || ''}|${l.reason || ''}`, l);
  const marks = [...best.values()].map((x) => x.m);
  const counts = { P: 0, A: 0, L: 0, E: 0 };
  for (const m of marks) { const k = STATUS_CODE[m.status]; if (k) counts[k]++; }
  const created = [a.createdAt, b.createdAt].filter(Boolean).sort()[0] || '';
  // Detect conflicts in non-mark fields
  const conflictFields = ['slots', 'kind', 'title', 'period', 'date', 'qr', 'viaQr', 'qrFolded'];
  const conflicts = conflictFields.filter((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
  return { ...older, ...newer, marks, counts, createdAt: created, updatedAt: newer.updatedAt || older.updatedAt || '',
    editLog: [...logs.values()].sort((x, y) => String(x.at).localeCompare(String(y.at))), edits: logs.size,
    viaQr: { ...(older.viaQr || {}), ...(newer.viaQr || {}) }, qrFolded: { ...(older.qrFolded || {}), ...(newer.qrFolded || {}) },
    qr: newer.qr || older.qr, notes: newer.notes || older.notes || '', _conflicts: conflicts };
}
/** What a trainer sees of a register: whether the merged copy differs from the one a device sent. */
const registerKey = (s) => JSON.stringify([
  (s.marks || []).map((m) => `${lower(m.admNo)}=${m.status}`).sort(),
  s.notes || '',
  s.slots || 1, s.kind || 'lesson', s.period || '', s.date || '',
  s.qr ? 'qr' : '', s.viaQr ? 'viaQr' : '', s.qrFolded ? 'qrFolded' : ''
]);

/** Every register this trainer has on the server, a page at a time (in the order they reached it), for their other devices. */
async function mySessions(env, b, me) {
  const at = String(b.cursor?.at || ''), id = String(b.cursor?.id || '');
  const rows = await all(env, `SELECT id, data, synced_at FROM sessions WHERE trainer_id=? AND (synced_at > ? OR (synced_at = ? AND id > ?))
    ORDER BY synced_at, id LIMIT ${PULL_PAGE}`, me.code, at, at, id);
  const last = rows[rows.length - 1];
  // This trainer's registers deleted since the device last asked (on another device, or by the HOD or MIS Officer).
  const delSince = String(b.delSince || '');
  const gone = await all(env, 'SELECT id, at FROM deleted_sessions WHERE trainer_id=? AND at > ? ORDER BY at LIMIT 500', me.code, delSince);
  return { ok: true, sessions: rows.map((r) => r.data), cursor: last ? { at: last.synced_at, id: last.id } : { at, id }, more: rows.length === PULL_PAGE,
    deleted: gone.map((r) => ({ id: r.id, at: r.at })), delSince: gone.length ? gone[gone.length - 1].at : delSince };
}

/* ---------- deleting registers (a lesson marked by mistake, twice, or in the wrong slot) ----------
 * A trainer deletes their own; the HOD and the MIS Officer any. Never one in a term register the HOD has approved (it is
 * returned first). A trainer cannot delete one waiting for the HOD, or from a term that has ended (unless unlocked).
 * The id is remembered so the trainer's other devices drop their copy and do not send it back. */
const DEL_MAX = 100;
async function deleteSessions(env, b, me) {
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => x.startsWith('session:')))].slice(0, DEL_MAX);
  if (!ids.length) fail('Choose the registers to delete');
  const J = JSON.stringify(ids), boss = me.roles.includes('HOD') || me.roles.includes('MIS');
  const [rows, termRows, unlockRows, so] = await many(env,
    [`SELECT id, date, class_code, unit_code, trainer_id, term_id FROM sessions WHERE id IN ${IN}`, J], [TERM_SQL],
    [`SELECT term_id, class_code, unit_code FROM unlocks WHERE ${UNLOCK_LIVE}`],
    [`SELECT term_id, class_code, unit_code, status FROM signoffs WHERE status IN ('approved','submitted') AND class_code IN (SELECT class_code FROM sessions WHERE id IN ${IN})`, J]);
  const byId = new Map(rows.map((r) => [r.id, r])), activeId = termRows[0]?.id || '';
  const open = new Set(unlockRows.map((r) => `${r.term_id}|${r.class_code}|${r.unit_code}`));
  const signed = new Map(so.map((r) => [`${r.term_id}|${r.class_code}|${r.unit_code}`, r.status]));
  const ok = [], failed = [], now = nowIso();
  for (const id of ids) {
    const r = byId.get(id);
    // Never reached the server (or already deleted): nothing to remove here, but other devices still drop it.
    if (!r) { const p = id.split(':'); ok.push({ id, trainer_id: me.code, class_code: p[2] || '', unit_code: p[3] || '', date: p[1] || '' }); continue; }
    const key = `${r.term_id}|${r.class_code}|${r.unit_code}`, st = signed.get(key);
    if (!boss && lower(r.trainer_id) !== lower(me.code)) failed.push({ id, error: 'This register belongs to another trainer' });
    else if (st === 'approved') failed.push({ id, error: 'The HOD approved this term register - it has to be returned first' });
    else if (st === 'submitted' && !boss) failed.push({ id, error: 'This term register is waiting for the HOD - ask for it back first' });
    else if (!boss && r.term_id && activeId && r.term_id !== activeId && !open.has(key)) failed.push({ id, error: 'The term has ended - the HOD or MIS Officer can unlock it' });
    else ok.push(r);
  }
  if (ok.length) {
    const D = JSON.stringify(ok.map((r) => r.id));
    await many(env, [`DELETE FROM checkins WHERE session_id IN ${IN}`, D], [`DELETE FROM sessions WHERE id IN ${IN}`, D],
      ...upsertStmts('deleted_sessions', ['id', 'trainer_id', 'class_code', 'unit_code', 'by_code', 'at'],
        ok.map((r) => ({ id: r.id, trainer_id: r.trainer_id || me.code, class_code: r.class_code, unit_code: r.unit_code, by_code: me.code, at: now })), ['id']),
      changedStmt());
    await mirrorChanged(env);
    const what = ok.map((r) => `${r.class_code} ${r.unit_code} ${r.date}`);
    await audit(env, me, 'registers deleted', `${ok.length}: ${what.slice(0, 40).join(', ')}${what.length > 40 ? ' and more' : ''}`);
  }
  return { ok: true, deleted: ok.map((r) => r.id), failed };
}
/** HOD and MIS: the registers of one class (one unit, or all its units) in a term, newest first, for deleting. */
async function sessionList(env, b) {
  const cls = String(b.classCode || '').trim(), unit = String(b.unitCode || '').trim();
  if (!cls) fail('Choose a class');
  const termId = String(b.termId || '') || (await one(env, TERM_SQL))?.id || '';
  const rows = await all(env, `SELECT s.id, s.date, s.class_code, s.unit_code, s.unit_name, s.period, s.kind, s.trainer_name, s.present, s.late, s.total, g.status AS signoff
    FROM sessions s LEFT JOIN signoffs g ON g.term_id=s.term_id AND g.class_code=s.class_code AND g.unit_code=s.unit_code
    WHERE s.class_code=? AND (?='' OR s.unit_code=?) AND s.term_id=? ORDER BY s.date DESC, s.period LIMIT 2000`, cls, unit, unit, termId);
  return { ok: true, termId, sessions: rows.map((r) => ({ id: r.id, date: r.date, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name || '',
    period: r.period || '', kind: r.kind || 'lesson', trainerName: r.trainer_name || '', present: (r.present || 0) + (r.late || 0), total: r.total || 0,
    signoff: r.signoff || '' })) };
}
const PULL_PAGE = 120;

/* ---------- terms that have ended: locked, unless the HOD or MIS Officer unlocks a class and unit ---------- */
const UNLOCK_LIVE = "(until IS NULL OR until = '' OR until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
async function setUnlock(env, b, me, on) {
  const termId = String(b.termId || ''), cls = String(b.classCode || ''), unit = String(b.unitCode || '');
  if (!termId || !cls || !unit) fail('Choose the term, class and unit');
  const term = await one(env, 'SELECT id, status FROM terms WHERE id=?', termId);
  if (!term) fail('That term does not exist');
  if (on) {
    const days = Math.min(60, Math.max(1, Number(b.days) || 7));
    const until = new Date(Date.now() + days * 864e5).toISOString();
    await run(env, `INSERT INTO unlocks (term_id,class_code,unit_code,by_code,by_name,at,until) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(term_id,class_code,unit_code) DO UPDATE SET by_code=excluded.by_code, by_name=excluded.by_name, at=excluded.at, until=excluded.until`,
    termId, cls, unit, me.code, me.name, nowIso(), until);
    await audit(env, me, 'unlock', `${termId} ${cls} ${unit} for ${days} day(s)`);
  } else {
    await run(env, 'DELETE FROM unlocks WHERE term_id=? AND class_code=? AND unit_code=?', termId, cls, unit);
    await audit(env, me, 'relock', `${termId} ${cls} ${unit}`);
  }
  await bumpRoster(env);
  return { ok: true };
}
const unlockedSet = async (env) => new Set((await all(env, `SELECT term_id, class_code, unit_code FROM unlocks WHERE ${UNLOCK_LIVE}`))
  .map((r) => `${r.term_id}|${r.class_code}|${r.unit_code}`));

/** The class-units of any term: the trainer's own (or, for the HOD and MIS Officer, all), for looking back at earlier terms. */
async function termUnits(env, b, me) {
  const termId = String(b.termId || '');
  const term = termOut(termId ? await one(env, 'SELECT * FROM terms WHERE id=?', termId) : await one(env, TERM_SQL));
  if (!term) fail('That term does not exist');
  const rows = await all(env, 'SELECT * FROM loading WHERE term_id=? ORDER BY class_code, unit_code', term.id);
  const mine = seesAll(me) ? rows : rows.filter((r) => lower(r.trainer_code) === lower(me.code));
  return { ok: true, term, weeks: teachingWeeks(term),
    units: mine.map((r) => ({ classCode: r.class_code, code: r.unit_code, name: r.unit_name || r.unit_code, trainerCode: r.trainer_code, trainerName: r.trainer_name,
      lessonsPerWeek: Number(r.lessons_per_week) || 2, hoursPerWeek: Number(r.hours_per_week) || 3 })) };
}

/* ---------- marks analysis: for the units loaded in a term, how many trainees reached each competency level in
 * each CAT and PRAC, per class and unit. Levels (CDACC CBET): Mastery 80+, Proficient 65-79, Competent 50-64,
 * Not Yet Competent below 50. A trainer sees only their own loaded units; HOD, MIS and IAO see every unit. ---------- */
const LEVEL_OF = (v) => (v >= 80 ? 'm' : v >= 65 ? 'p' : v >= 50 ? 'c' : 'n');
async function marksAnalysis(env, b, me) {
  const termId = String(b.termId || '');
  const term = termOut(termId ? await one(env, 'SELECT * FROM terms WHERE id=?', termId) : await one(env, TERM_SQL));
  if (!term) fail('That term does not exist');
  const isActive = (await one(env, TERM_SQL))?.id === term.id;
  let loading = await all(env, 'SELECT class_code, unit_code, unit_name, trainer_code, trainer_name FROM loading WHERE term_id=? ORDER BY class_code, unit_code', term.id);
  if (!seesAll(me)) loading = loading.filter((r) => lower(r.trainer_code) === lower(me.code));
  // A combined lesson ("A, B") is loaded once but each class has its own marksheet.
  const pairs = new Map();
  for (const r of loading) {
    const parts = classParts(r.class_code), streams = parts.length > 1 ? parts.slice(1) : parts;
    for (const c of streams) {
      const k = lower(c) + '|' + lower(r.unit_code);
      if (!pairs.has(k)) pairs.set(k, { classCode: c, unitCode: r.unit_code, unitName: r.unit_name || r.unit_code, trainerName: r.trainer_name || '' });
    }
  }
  // A class's department is the first word of its code (ICT, BCE, HT…), as when the loading is uploaded.
  const deptOf = (code) => String(code || '').trim().split(/\s+/)[0].toUpperCase();
  const allClasses = [...new Set([...pairs.values()].map((p) => p.classCode))].sort();
  const depts = [...new Set(allClasses.map(deptOf))].sort();
  const dept = depts.includes(String(b.dept || '').toUpperCase()) ? String(b.dept).toUpperCase() : '';
  const classes = allClasses.filter((c) => !dept || deptOf(c) === dept);
  // No class chosen: the first one ('*' = every class, of the department when one is chosen).
  const cls = b.classCode === '*' ? '*' : classes.find((c) => c === b.classCode) || classes[0] || '';
  const want = [...pairs.values()].filter((p) => (cls === '*' ? classes.includes(p.classCode) : p.classCode === cls));
  const inClasses = JSON.stringify([...new Set(want.map((p) => p.classCode))]);
  // The term's class: students still in it (for an ended term, those its end made inactive count too).
  const [roster, marks] = want.length ? await many(env,
    [`SELECT adm_no, name, class_code FROM trainees WHERE class_code IN (SELECT value FROM json_each(?)) AND COALESCE(status,'') NOT IN ${isActive ? GONE : "('withdrawn','rejected')"}`, inClasses],
    [`SELECT class_code, unit_code, adm_no, ${MARK_COLS.join(', ')}, meta FROM unit_marks WHERE class_code IN (SELECT value FROM json_each(?))`, inClasses]) : [[], []];
  // Each class's students (by admission number), so the phone can list who has no mark in an assessment.
  const members = new Map(), students = {};
  for (const t of roster.sort((x, y) => String(x.adm_no).localeCompare(String(y.adm_no)))) {
    const k = lower(t.class_code); if (!members.has(k)) members.set(k, new Set()); members.get(k).add(lower(t.adm_no));
    (students[t.class_code] = students[t.class_code] || []).push([t.adm_no, t.name || '']);
  }
  const thisTerm = !!b.thisTermOnly, kinds = await unitKinds(env);
  const rows = want.map((p) => {
    const inClass = members.get(lower(p.classCode)) || new Set();
    // An assessment the unit does not have is never missing (marks already in it still count).
    const type = unitKindOf(kinds, p.classCode, p.unitCode).type, has = markColsOf(type);
    const cols = Object.fromEntries(MARK_COLS.map((c) => [c, { m: 0, p: 0, c: 0, n: 0, none: has.includes(c) ? inClass.size : 0 }]));
    const got = {};   // admission no. (lower case) -> which assessments have a mark, one bit each in MARK_COLS order
    for (const r of marks) {
      if (lower(r.class_code) !== lower(p.classCode) || lower(r.unit_code) !== lower(p.unitCode) || !inClass.has(lower(r.adm_no))) continue;
      const meta = thisTerm ? metaOf(r) : null;
      MARK_COLS.forEach((c, i) => {
        if (r[c] === null || r[c] === undefined || (thisTerm && meta[c]?.term !== term.id)) return;
        cols[c][LEVEL_OF(Number(r[c]))]++; if (has.includes(c)) cols[c].none--;
        got[lower(r.adm_no)] = (got[lower(r.adm_no)] || 0) | (1 << i);
      });
    }
    return { ...p, ...(type ? { type } : {}), students: inClass.size, cols, got };
  });
  return { ok: true, term: { id: term.id, name: term.name, duration: term.duration }, depts, dept, classes, classCode: cls, thisTermOnly: thisTerm, rows, students };
}

/* ---------- absences: students who have missed more lessons of a unit than the limit ---------- */
async function absenceLimit(env) { return Math.max(0, Math.round(Number(await getMeta(env, 'absence_limit')) || 3)); }
async function setAbsenceLimit(env, b, me) {
  const n = Math.max(0, Math.min(60, Math.round(Number(b.limit))));
  if (!Number.isFinite(n)) fail('Enter a number of lessons');
  await setMeta(env, 'absence_limit', String(n));
  await audit(env, me, 'absence limit', String(n));
  return { ok: true, limit: n };
}
/** Counted in the database from the registers' marks (a double counts as two lessons), so the Worker does little work. */
async function absences(env, b, me) {
  const term = termOut(b.termId ? await one(env, 'SELECT * FROM terms WHERE id=?', String(b.termId)) : await one(env, TERM_SQL));
  if (!term) return { ok: true, term: null, limit: await absenceLimit(env), rows: [] };
  const limit = b.limit !== undefined && b.limit !== '' ? Math.max(0, Math.round(Number(b.limit) || 0)) : await absenceLimit(env);
  const [missed, held, loading, archived] = await many(env,
    [`SELECT s.class_code, s.unit_code, MAX(s.unit_name) AS unit_name, json_extract(m.value,'$.admNo') AS adm, MAX(json_extract(m.value,'$.name')) AS name,
      SUM(CASE WHEN json_extract(m.value,'$.status')='Absent' THEN COALESCE(s.slots,1) ELSE 0 END) AS missed,
      SUM(CASE WHEN json_extract(m.value,'$.status') IN ('Present','Late') THEN COALESCE(s.slots,1) ELSE 0 END) AS attended
      FROM sessions s, json_each(s.data, '$.marks') m
      WHERE s.term_id=? AND COALESCE(s.kind,'lesson')='lesson'
      GROUP BY s.class_code, s.unit_code, adm HAVING missed > ?`, term.id, limit],
    [`SELECT class_code, unit_code, SUM(COALESCE(slots,1)) AS held FROM sessions WHERE term_id=? AND COALESCE(kind,'lesson')='lesson' GROUP BY class_code, unit_code`, term.id],
    ['SELECT class_code, unit_code, unit_name, trainer_name FROM loading WHERE term_id=?', term.id], ["SELECT code FROM classes WHERE status='archived'"]);
  const gone = new Set(archived.map((r) => r.code));
  const heldOf = new Map(held.map((r) => [r.class_code + '|' + r.unit_code, r.held]));
  const load = new Map(loading.map((r) => [r.class_code + '|' + r.unit_code, r]));
  const rows = missed.filter((r) => r.adm && !gone.has(r.class_code)).map((r) => {
    const k = r.class_code + '|' + r.unit_code, l = load.get(k) || {}, h = Number(heldOf.get(k)) || 0;
    return { classCode: r.class_code, unitCode: r.unit_code, unitName: l.unit_name || r.unit_name || r.unit_code, trainerName: l.trainer_name || '',
      admNo: r.adm, name: r.name || r.adm, missed: Number(r.missed) || 0, held: h, pct: h ? Math.round(((Number(r.attended) || 0) / h) * 100) : null };
  });
  return { ok: true, term, limit, rows };
}

/* ---------- archiving and deleting a class (the MIS Officer) ---------- */
const codesOf = (b) => [...new Set((b.codes || []).map((c) => String(c || '').trim()).filter(Boolean))].slice(0, 50);
async function archiveClasses(env, b, me) {
  const codes = codesOf(b);
  if (!codes.length) fail('Choose a class');
  const on = b.archive !== false, J = JSON.stringify(codes), now = nowIso();
  await many(env, [`INSERT OR IGNORE INTO classes (code, name, level) SELECT value, value, '' FROM json_each(?)`, J],
    [`UPDATE classes SET status=?, archived_at=?, archived_by=? WHERE code IN ${IN}`, on ? 'archived' : 'active', on ? now : null, on ? me.name : null, J]);
  await audit(env, me, on ? 'archive class' : 'restore class', codes.join(', '));
  await bumpRoster(env);
  return { ok: true, codes, archived: on };
}
/** Everything kept about these classes, for a file the MIS Officer saves before deleting them. */
async function classExport(env, b, me) {
  const codes = codesOf(b);
  if (!codes.length) fail('Choose a class');
  const J = JSON.stringify(codes);
  const [classes, trainees, loading, sessions, checkins, marks, oldMarks, signoffs, evidence, requests, devices] = await many(env,
    [`SELECT * FROM classes WHERE code IN ${IN}`, J], [`SELECT * FROM trainees WHERE class_code IN ${IN}`, J], [`SELECT * FROM loading WHERE class_code IN ${IN}`, J],
    [`SELECT * FROM sessions WHERE class_code IN ${IN}`, J], [`SELECT * FROM checkins WHERE session_id IN (SELECT id FROM sessions WHERE class_code IN ${IN})`, J],
    [`SELECT * FROM unit_marks WHERE class_code IN ${IN}`, J], [`SELECT * FROM marks WHERE class_code IN ${IN}`, J], [`SELECT * FROM signoffs WHERE class_code IN ${IN}`, J],
    [`SELECT * FROM evidence WHERE class_code IN ${IN}`, J], [`SELECT * FROM requests WHERE class_code IN ${IN}`, J], [`SELECT * FROM devices WHERE class_code IN ${IN}`, J]);
  await audit(env, me, 'class export', codes.join(', '));
  return { ok: true, app: 'rvnp-class-export', exportedAt: nowIso(), by: me.name, codes,
    tables: { classes, trainees, loading, sessions, checkins, marks, oldMarks, signoffs, evidence, requests, devices } };
}
async function deleteClasses(env, b, me) {
  const codes = codesOf(b);
  if (!codes.length) fail('Choose a class');
  const J = JSON.stringify(codes);
  const rows = await all(env, `SELECT code, status FROM classes WHERE code IN ${IN}`, J);
  if (rows.length !== codes.length || rows.some((r) => r.status !== 'archived')) fail('Archive a class before deleting it');
  if (String(b.confirm || '').trim().toLowerCase() !== String(b.label || codes[0]).trim().toLowerCase()) fail('Type the class name exactly to confirm');
  const SESS = `(SELECT id FROM sessions WHERE class_code IN ${IN})`, ADMS = `(SELECT adm_no FROM trainees WHERE class_code IN ${IN})`;
  // The Google Drive copies (attendance sheets, marksheets, students' evidence files) are never touched.
  await many(env, [`DELETE FROM checkins WHERE session_id IN ${SESS}`, J], [`DELETE FROM sessions WHERE class_code IN ${IN}`, J],
    [`DELETE FROM unit_marks WHERE class_code IN ${IN}`, J], [`DELETE FROM marks WHERE class_code IN ${IN}`, J], [`DELETE FROM signoffs WHERE class_code IN ${IN}`, J],
    [`DELETE FROM unlocks WHERE class_code IN ${IN}`, J], [`DELETE FROM taught WHERE class_code IN ${IN}`, J], [`DELETE FROM loading WHERE class_code IN ${IN}`, J], [`DELETE FROM units WHERE class_code IN ${IN}`, J],
    [`DELETE FROM push_subs WHERE adm_no IN ${ADMS}`, J], [`DELETE FROM devices WHERE class_code IN ${IN}`, J], [`DELETE FROM evidence WHERE class_code IN ${IN}`, J],
    [`DELETE FROM requests WHERE class_code IN ${IN}`, J], [`DELETE FROM trainees WHERE class_code IN ${IN}`, J], [`DELETE FROM classes WHERE code IN ${IN}`, J],
    ["DELETE FROM meta WHERE key='pub_classes'"]);
  await audit(env, me, 'delete class', codes.join(', '));
  await bumpRoster(env);
  return { ok: true, deleted: codes };
}

/* ---------- reports, sign-off and overview ---------- */
async function teachesUnit(env, me, classCode, unitCode, term) {
  if (me.roles.includes('HOD') || me.roles.includes('MIS')) return true;
  if (!term) return true;
  const any = await one(env, 'SELECT 1 FROM loading WHERE term_id=? LIMIT 1', term.id);
  if (!any) return true; // no loading yet: trainers can see the lessons they marked
  return !!(await one(env, 'SELECT 1 FROM loading WHERE term_id=? AND class_code=? AND unit_code=? AND trainer_code=?', term.id, classCode, unitCode, me.code));
}

/** Whether they taught this unit earlier: its registers stay open to them, to read. */
const taughtBefore = async (env, me, cls, unit) => !!(await one(env, 'SELECT 1 FROM taught WHERE class_code=? AND unit_code=? AND trainer_code=? LIMIT 1', cls, unit, me.code));
/** Read together with the sign-in check: everything one term register needs. */
function reportPre(b) {
  const c = String(b.classCode || ''), u = String(b.unitCode || ''), tid = String(b.termId || '');
  // An earlier term when one is asked for, otherwise the term that is running.
  const TERM = tid ? ['SELECT * FROM terms WHERE id=?', tid] : [TERM_SQL], T = tid ? '?' : ACTIVE_TERM, tp = tid ? [tid] : [];
  return [TERM, [`SELECT 1 AS x FROM loading WHERE term_id=${T} LIMIT 1`, ...tp], [`SELECT * FROM loading WHERE term_id=${T} AND class_code=? AND unit_code=?`, ...tp, c, u],
    ['SELECT id, date, data FROM sessions WHERE class_code=? AND unit_code=?', c, u],
    ["SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND session_id IN (SELECT id FROM sessions WHERE class_code=? AND unit_code=?)", c, u],
    ['SELECT * FROM signoffs WHERE class_code=? AND unit_code=?', c, u],
    [TERM_SQL], [`SELECT 1 AS x FROM loading WHERE term_id=${ACTIVE_TERM} AND class_code=? AND unit_code=?`, c, u],
    [`SELECT 1 AS x FROM unlocks WHERE term_id=${T} AND class_code=? AND unit_code=? AND ${UNLOCK_LIVE}`, ...tp, c, u]];
}
/** Every lesson of one class and unit this term, with final marks, for the term register. */
async function reportData(env, b, me, pre) {
  if (!b.classCode || !b.unitCode) fail('Choose a class and a unit');
  const [termRows, anyLoading, loadRows, sessRows, acc, soRows, activeRows, nowLoad, unlockRow] = pre.rows;
  const term = termOut(termRows[0]), load = loadRows[0] || null;
  if (b.termId && !term) fail('That term does not exist');
  const staffOnly = !seesAll(me);
  const ended = !!(term && activeRows[0] && term.id !== activeRows[0].id);
  // A trainer sees the units they taught that term; whoever teaches the unit now also sees its earlier terms.
  const teachesNow = ended && nowLoad.length && !!(await one(env, `SELECT 1 FROM loading WHERE term_id=${ACTIVE_TERM} AND class_code=? AND unit_code=? AND trainer_code=?`, b.classCode, b.unitCode, me.code));
  if (staffOnly && term && anyLoading.length && !(load && lower(load.trainer_code) === lower(me.code)) && !teachesNow && !(await taughtBefore(env, me, b.classCode, b.unitCode))) fail('You can only see reports for the units in your loading');
  const weeks = teachingWeeks(term);
  let from = '0000-00-00', to = '9999-12-31';
  if (weeks.length) { from = weeks[0]; const e = new Date(weeks[weeks.length - 1] + 'T00:00:00Z'); e.setUTCDate(e.getUTCDate() + 6); to = e.toISOString().slice(0, 10); }
  const accepted = acceptedOf(acc);
  const lessons = sessRows.filter((r) => r.date >= from && r.date <= to).map((r) => {
    const s = JSON.parse(r.data);
    const marks = {}, names = {};
    for (const m of finalMarks(s, accepted[r.id])) { const k = STATUS_CODE[m.status]; if (k) { marks[m.admNo] = k; names[m.admNo] = m.name; } }
    return { id: r.id, date: s.date, period: s.period, slots: Number(s.slots) === 2 ? 2 : 1, kind: s.kind || 'lesson', title: s.title || '',
      trainerId: s.trainerId, trainerName: s.trainerName, updatedAt: s.updatedAt, marks, names };
  });
  const so = soRows.find((r) => r.id === signoffId(term, b.classCode, b.unitCode));
  return { ok: true, term, weeks, lessons, serverTime: nowIso(), signoff: so ? signoffOut(so) : null, ended, unlocked: unlockRow.length > 0,
    loading: load ? { trainerCode: load.trainer_code, trainerName: load.trainer_name, unitName: load.unit_name, lessonsPerWeek: Number(load.lessons_per_week) || 2, hoursPerWeek: Number(load.hours_per_week) || 3 } : null };
}

const signoffId = (term, c, u) => `${term ? term.id : 'no-term'}|${c}|${u}`;
const signoffOut = (r) => ({ id: r.id, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, trainerCode: r.trainer_code, trainerName: r.trainer_name,
  lecturerComment: r.lecturer_comment, submittedAt: r.submitted_at, status: r.status, hodName: r.hod_name, hodComment: r.hod_comment, decidedAt: r.decided_at,
  approvalRef: r.status === 'approved' ? r.approval_ref || '' : '' });

async function submitSignoff(env, b, me) {
  const term = await activeTerm(env);
  if (!(await teachesUnit(env, me, b.classCode, b.unitCode, term))) fail('You can only submit registers for the units in your loading');
  const id = signoffId(term, b.classCode, b.unitCode);
  const old = await one(env, 'SELECT * FROM signoffs WHERE id=?', id);
  if (old && old.status === 'approved' && !b.resubmit) fail('The HOD has already approved this register');
  await run(env, `INSERT INTO signoffs (id,term_id,class_code,unit_code,unit_name,trainer_code,trainer_name,lecturer_comment,submitted_at,status,hod_code,hod_name,hod_comment,decided_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,NULL) ON CONFLICT(id) DO UPDATE SET trainer_code=excluded.trainer_code, trainer_name=excluded.trainer_name,
    lecturer_comment=excluded.lecturer_comment, submitted_at=excluded.submitted_at, status='submitted', hod_code=NULL, hod_name=NULL, decided_at=NULL`,
  id, term ? term.id : '', b.classCode, b.unitCode, b.unitName || '', me.code, me.name, String(b.comment || '').slice(0, 1000), nowIso(), 'submitted', old?.hod_comment || null);
  await audit(env, me, 'sign-off', `${id} submitted`);
  return { ok: true, signoff: signoffOut(await one(env, 'SELECT * FROM signoffs WHERE id=?', id)) };
}

async function decideSignoff(env, b, me, pinDone = false) {
  const old = await one(env, 'SELECT * FROM signoffs WHERE id=?', b.id);
  if (!old) fail('That register has not been submitted');
  if (b.decision !== 'approved' && b.decision !== 'returned') fail('Choose approve or return');
  if (b.decision === 'returned' && !String(b.comment || '').trim()) fail('Say what needs fixing when returning a register');
  if (b.decision === 'approved' && !pinDone) await confirmPin(env, me, b.pin);
  const said = String(b.comment || '').trim() || (b.decision === 'approved' ? OK_SAID.register : '');
  await run(env, 'UPDATE signoffs SET status=?, hod_code=?, hod_name=?, hod_comment=?, decided_at=? WHERE id=?', b.decision, me.code, me.name, said.slice(0, 1000), nowIso(), b.id);
  if (b.decision === 'approved') {
    const ref = await makeApproval(env, me, 'HOD', 'register', old.id, `Term register - ${old.unit_code} ${old.unit_name || ''}`.trim(),
      { classCode: old.class_code, unitCode: old.unit_code, unitName: old.unit_name, trainer: old.trainer_name, termId: old.term_id }, await registerPrint(env, old));
    await run(env, 'UPDATE signoffs SET approval_ref=? WHERE id=?', ref, old.id);
  } else await withdrawApprovals(env, 'register', old.id);
  await audit(env, me, 'sign-off', `${b.id} ${b.decision}`);
  return { ok: true, signoff: signoffOut(await one(env, 'SELECT * FROM signoffs WHERE id=?', b.id)) };
}

/** The HOD approves several registers at once (one PIN). Each gets its own approval. */
async function decideSignoffs(env, b, me) {
  const ids = [...new Set((b.ids || []).map(String))].slice(0, BATCH_MAX);
  if (!ids.length) fail('Choose the registers to approve');
  await confirmPin(env, me, b.pin);
  const out = [], failed = [];
  for (const id of ids) {
    try { out.push((await decideSignoff(env, { id, decision: 'approved', comment: b.comment }, me, true)).signoff); } catch (e) { failed.push({ id, error: e.message }); }
  }
  return { ok: true, signoffs: out, failed };
}
async function listSignoffs(env, b, me) {
  const term = b.termId ? termOut(await one(env, 'SELECT * FROM terms WHERE id=?', String(b.termId))) : await activeTerm(env);
  const mine = !me.roles.includes('HOD') && !me.roles.includes('MIS');
  const rows = await all(env, `SELECT * FROM signoffs WHERE (? IS NULL OR term_id=?) ${mine ? 'AND trainer_code=?' : ''} ORDER BY submitted_at DESC`,
    ...(mine ? [term?.id ?? null, term?.id ?? null, me.code] : [term?.id ?? null, term?.id ?? null]));
  return { ok: true, signoffs: rows.map(signoffOut) };
}

/** HOD view: for each class and unit in the loading, how many lessons are marked against how many were due. */
function overviewPre(b = {}) {
  const tid = String(b.termId || '');
  if (tid) {
    return [['SELECT * FROM terms WHERE id=?', tid],
      [`SELECT class_code, unit_code, SUM(COALESCE(slots,1)) AS lessons, MAX(date) AS last, SUM(present+late) AS att, SUM(present+late+absent) AS counted FROM sessions
        WHERE COALESCE(kind,'lesson')='lesson' AND term_id=? GROUP BY class_code, unit_code`, tid],
      ['SELECT class_code, unit_code, status FROM signoffs WHERE term_id=?', tid], ['SELECT * FROM loading WHERE term_id=?', tid], ["SELECT code FROM classes WHERE status='archived'"]];
  }
  return [[TERM_SQL],
    [`SELECT class_code, unit_code, SUM(COALESCE(slots,1)) AS lessons, MAX(date) AS last, SUM(present+late) AS att, SUM(present+late+absent) AS counted FROM sessions
      WHERE COALESCE(kind,'lesson')='lesson' AND (term_id=${ACTIVE_TERM} OR ((term_id IS NULL OR term_id='') AND date >= date((SELECT start_date FROM terms WHERE status='active' ORDER BY updated_at DESC LIMIT 1), '-6 days')))
      GROUP BY class_code, unit_code`],
    [`SELECT class_code, unit_code, status FROM signoffs WHERE term_id=${ACTIVE_TERM}`], [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`], ["SELECT code FROM classes WHERE status='archived'"]];
}
function overview(pre) {
  const [termRows, statRows, soRows, allLoading, archivedRows] = pre.rows;
  const archived = new Set(archivedRows.map((r) => r.code));
  const loading = allLoading.filter((r) => !archived.has(r.class_code));
  const term = termOut(termRows[0]);
  if (!term) return { ok: true, term: null, rows: [] };
  const weeks = teachingWeeks(term), today = todayIso();
  const elapsed = weeks.filter((w) => w <= today).length;
  const stats = new Map(statRows.map((r) => [r.class_code + '|' + r.unit_code, r]));
  const so = new Map(soRows.map((r) => [r.class_code + '|' + r.unit_code, r.status]));
  const rows = loading.map((r) => {
    const k = r.class_code + '|' + r.unit_code, s = stats.get(k) || { lessons: 0, last: '', att: 0, counted: 0 };
    return { classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, trainerCode: r.trainer_code, trainerName: r.trainer_name,
      lessons: s.lessons, due: elapsed * (Number(r.lessons_per_week) || 2), last: s.last || '', pct: s.counted ? Math.round((s.att / s.counted) * 100) : null, signoff: so.get(k) || '' };
  });
  return { ok: true, term, week: elapsed, rows };
}

/* ---------- QR check-ins from student phones ---------- */
/** true = code genuine, false = fake or expired, null = cannot tell yet (trainer has not synced that lesson). */
async function verifyCode(c, s) {
  if (!s || !s.qr || !s.qr.secret) return null;
  const w = Number(c.w);
  if (!Number.isFinite(w)) return false;
  const intervals = s.qr.intervals || [];
  const inRange = intervals.some((iv) => w >= iv[0] - 1 && w <= iv[1] + 1);
  const genuine = (await hmacHex(`${c.sessionId}|${w}`, s.qr.secret)).slice(0, CODE_LENGTH) === String(c.token || '').toLowerCase();
  if (!inRange) {
    const lastEnd = intervals.reduce((m, iv) => Math.max(m, iv[1]), -Infinity);
    if (w <= lastEnd + 1) return false;
    // Trainer has not uploaded this lesson's QR intervals yet: cannot verify, mark pending.
    return null;
  }
  return genuine;
}

const CICOLS = ['session_id', 'adm_no', 'device_id', 'name', 'w', 'code', 'scanned_at', 'updated_at', 'status', 'reason'];
const CIKEY = ['session_id', 'adm_no', 'device_id'];
const ciId = (r) => `${r.session_id}|${r.adm_no}|${r.device_id}`;

async function receiveCheckins(env, list) {
  list = list.filter((c) => c && c.sessionId && c.admNo && c.deviceId).slice(0, 200);
  if (!list.length) return { ok: true, results: [] };
  const now = nowIso();
  const adms = JSON.stringify(list.map((c) => String(c.admNo))), sids = JSON.stringify([...new Set(list.map((c) => c.sessionId))]);
  // Everything needed is read in one trip, and everything changed is written in one more.
  const [tRows, dRows, aRows, cRows, sRows, termRows] = await many(env, [`SELECT * FROM trainees WHERE adm_no IN ${IN}`, adms],
    [`SELECT * FROM devices WHERE device_id IN ${IN}`, JSON.stringify(list.map((c) => c.deviceId))], [`SELECT * FROM devices WHERE adm_no IN ${IN}`, adms],
    [`SELECT * FROM checkins WHERE session_id IN ${IN}`, sids], [`SELECT id, data FROM sessions WHERE id IN ${IN}`, sids], [TERM_SQL]);
  const trainees = new Map(tRows.map((r) => [lower(r.adm_no), r]));
  const devById = new Map(dRows.map((r) => [r.device_id, r]));
  const devByAdm = new Map(aRows.map((r) => [lower(r.adm_no), r]));
  const ids = list.map((c) => { const t = trainees.get(lower(c.admNo)); return `${c.sessionId}|${t ? t.adm_no : c.admNo}|${c.deviceId}`; });
  const existing = new Map(cRows.map((r) => [ciId(r), r]));
  const sessions = new Map(sRows.map((r) => [r.id, JSON.parse(r.data)]));
  const results = [], ciWrites = [], devWrites = new Map(), touched = new Set();
  for (let i = 0; i < list.length; i++) {
    const c = list[i], t = trainees.get(lower(c.admNo)), adm = t ? t.adm_no : String(c.admNo), id = ids[i];
    const row = existing.get(id) || { session_id: c.sessionId, adm_no: adm, device_id: c.deviceId, name: t ? t.name : '',
      w: String(c.w), code: String(c.token || ''), scanned_at: c.scannedAt || '', updated_at: '', status: '', reason: '' };
    if (row.status !== 'accepted') {
      let status, reason = '';
      if (!t || !active(t)) { status = 'rejected'; reason = 'unknown-student'; }
      else if (!classParts(classFromSession(c.sessionId)).includes(t.class_code)) { status = 'rejected'; reason = 'wrong-class'; }
      else {
        const di = devById.get(c.deviceId), ai = devByAdm.get(lower(adm));
        if (di && lower(di.adm_no) !== lower(adm)) { status = 'rejected'; reason = 'device-other-student'; }
        else if (ai && ai.device_id !== c.deviceId) { status = 'rejected'; reason = 'student-other-device'; }
        else if (!di) {
          // Device not registered: student must use the register flow first (pick class + name).
          status = 'rejected'; reason = 'device-not-registered';
        } else {
          const v = await verifyCode({ sessionId: c.sessionId, w: row.w, token: row.code }, sessions.get(c.sessionId));
          status = v === null ? 'pending' : (v ? 'accepted' : 'rejected');
          if (v === false) reason = 'invalid-code';
          // Update last_seen for registered device
          devWrites.set(c.deviceId, { ...di, last_seen: now });
        }
      }
      if (!existing.has(id) || row.status !== status || row.reason !== reason) { Object.assign(row, { status, reason, updated_at: now }); ciWrites.push(row); existing.set(id, row); }
    }
    if (row.status === 'accepted') touched.add(c.sessionId);
    results.push({ id, status: row.status, reason: row.reason, name: t ? t.name : '', classCode: t ? t.class_code : '' });
  }
  // Lessons with newly accepted check-ins get their counts updated in the same write.
  const newly = [...new Set(ciWrites.filter((r) => r.status === 'accepted').map((r) => r.session_id))].filter((id) => sessions.has(id));
  const accepted = acceptedOf([...existing.values()].filter((r) => r.status === 'accepted'));
  const term = termOut(termRows[0]);
  await many(env, ...upsertStmts('checkins', CICOLS, ciWrites, CIKEY),
    ...upsertStmts('devices', ['device_id', 'adm_no', 'name', 'class_code', 'registered_at', 'last_seen'], [...devWrites.values()], ['device_id'], ['last_seen']),
    newly.length && changedStmt(), ...upsertStmts('sessions', SCOLS, newly.map((id) => sessionRow(sessions.get(id), accepted[id], term, now)), ['id']));
  if (newly.length) await mirrorChanged(env);
  return { ok: true, results };
}



/**
 * Keeps the database small for years: once a lesson is 5 months old (trainer phones stop asking about
 * check-ins after 4), its accepted QR check-ins are written into the lesson itself and the rows removed.
 * Runs at most once a day, in small batches, after a class list request.
 */
const FOLD_DAYS = 150;
export async function foldOldCheckins(env, force = false) {
  const last = await getMeta(env, 'fold_at');
  if (!force && last && last > new Date(Date.now() - 864e5).toISOString()) return 0;
  const cutoff = new Date(Date.now() - FOLD_DAYS * 864e5).toISOString();
  const ids = (await all(env, "SELECT DISTINCT session_id FROM checkins INDEXED BY checkins_updated WHERE updated_at < ? AND status IN ('accepted','rejected') LIMIT 100", cutoff)).map((r) => r.session_id);
  if (ids.length < 100) await setMeta(env, 'fold_at', nowIso()); // otherwise carry on next time
  if (!ids.length) return 0;
  const J = JSON.stringify(ids);
  const sessions = await all(env, `SELECT id, data FROM sessions WHERE id IN ${IN}`, J);
  const accepted = await acceptedMap(env, ids);
  const writes = [];
  for (const r of sessions) {
    if (!accepted[r.id]) continue;
    const s = JSON.parse(r.data);
    s.qrFolded = { ...(s.qrFolded || {}), ...accepted[r.id] };
    writes.push({ id: r.id, data: JSON.stringify(s) });
  }
  if (writes.length) await upsertMany(env, 'sessions', ['id', 'data'], writes, ['id'], ['data']);
  // Pending check-ins stay: their lesson has not reached the server yet.
  await run(env, `DELETE FROM checkins WHERE session_id IN ${IN} AND updated_at < ? AND status IN ('accepted','rejected')`, J, cutoff);
  return ids.length;
}

/** For the trainer's phone: check-ins accepted since its last check (all of them when since is empty).
 * With "since", only the recent check-ins are read (a few rows) instead of every check-in of these lessons. */
function checkinsQuery(ids, since) {
  if (!ids.length) return ['SELECT 1 AS x WHERE 0'];
  return since ? ["SELECT session_id, adm_no, name, scanned_at FROM checkins INDEXED BY checkins_updated WHERE updated_at > ? AND status='accepted'", since]
    : [`SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND session_id IN ${IN}`, JSON.stringify(ids.slice(0, 2000))];
}
function acceptedCheckins(ids, rows) {
  const want = new Set(ids.slice(0, 2000));
  const out = {};
  let count = 0;
  for (const r of rows) {
    if (!want.has(r.session_id)) continue;
    (out[r.session_id] = out[r.session_id] || []).push({ admNo: r.adm_no, name: r.name, scannedAt: r.scanned_at });
    count++;
  }
  return { ok: true, serverTime: nowIso(), count, checkins: out };
}

/* ====================== Google Drive bridge and POE evidence ======================
 * The Drive bridge is a small Apps Script web app (apps-script/DriveBridge.gs) running under the school's
 * Google Workspace account. It is the only part that touches Drive:
 *   - every few minutes it asks this Worker what changed (bridgeFeed) and updates each trainer's attendance
 *     sheet and the index of approved evidence;
 *   - student phones send their evidence PDFs straight to it, with an upload ticket signed here;
 *   - trainers' phones fetch a file to preview with a view ticket signed here.
 * Both sides share the BRIDGE_SECRET (a Worker secret, and a Script Property on the bridge). */
const ITEMS = ['CAT1', 'CAT2', 'CAT3', 'CAT4', 'PRAC1', 'PRAC2', 'PRAC3'];
const MAX_EVIDENCE_BYTES = 20 * 1024 * 1024;
const b64u = (str) => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (t) => decodeURIComponent(escape(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4))));
function bridgeSecret(env) {
  if (!env.BRIDGE_SECRET) fail('The Google Drive link is not set up yet: the MIS Officer adds the BRIDGE_SECRET to the Worker (README → Google Drive).');
  return String(env.BRIDGE_SECRET);
}
async function signTicket(env, payload) {
  const body = b64u(JSON.stringify(payload));
  return body + '.' + (await hmacHex(body, bridgeSecret(env)));
}
async function readTicket(env, ticket, kind, { late = false } = {}) {
  const [body, sig] = String(ticket || '').split('.');
  if (!body || !sig || (await hmacHex(body, bridgeSecret(env))) !== sig) fail('That upload ticket is not valid');
  const t = JSON.parse(unb64u(body));
  if (t.k !== kind) fail('That ticket is for something else');
  if (!late && t.exp < Date.now()) fail('That ticket has expired; try again');
  return t;
}
// Folder names keep the admission number as written (L6CS/25S/304001 - Name); Drive allows "/" in names.
const folderName = (s) => String(s || '').replace(/[\\:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

/* ---------- requests from the bridge ---------- */
async function verifyBridge(env, b) {
  const ts = Number(b.ts) || 0;
  if (Math.abs(Date.now() - ts) > 15 * 6e4) fail('Bridge request is too old (check the clock)');
  if ((await hmacHex(`${b.action}|${ts}|${b.body || ''}`, bridgeSecret(env))) !== b.sig) fail('Bridge signature does not match: the BRIDGE_SECRET differs');
  return JSON.parse(b.body || '{}');
}
const BRIDGE_ACTIONS = {
  bridgeFeed: async (env, b) => bridgeFeed(env, await verifyBridge(env, b)),
  bridgeReport: async (env, b) => {
    const r = await verifyBridge(env, b);
    await many(env, metaStmt('drive_report', JSON.stringify({ ...r, at: nowIso() })), r.url && metaStmt('drive_url', r.url));
    return { ok: true };
  },
  backupJob: async (env, b) => backupJob(env, await verifyBridge(env, b)),
  backupDone: async (env, b) => backupDone(env, await verifyBridge(env, b)),
  trainerBackupJob: async (env, b) => { await verifyBridge(env, b); return trainerBackupJob(env); },
  trainerBackupDone: async (env, b) => trainerBackupDone(env, await verifyBridge(env, b)),
  /** How much room the backup account may use (the MIS Officer sets it). */
  backupLimit: async (env, b) => { await verifyBridge(env, b); return { ok: true, limit: (Number(await getMeta(env, 'backup_quota_gb')) || 50) * 1024 ** 3, stopAt: BACKUP_STOP }; },
  toolsBackedUp: async (env, b) => toolsBackedUp(env, await verifyBridge(env, b)),
  groupsJob: async (env, b) => { await verifyBridge(env, b); return groupsJob(env); },
  groupsDone: async (env, b) => groupsDone(env, await verifyBridge(env, b)),
  /** Bridge fetches fresh access tokens for trainers with connected Google (OAuth handoff). */
  getTrainerAccessTokens: async (env, b) => {
    const parsed = await verifyBridge(env, b);
    return getTrainerAccessTokens(env, parsed);
  },
  /** After each run: how long it took, what went wrong, and the email allowance left today. */
  bridgeHealth: async (env, b) => {
    const r = await verifyBridge(env, b), errors = (Array.isArray(r.errors) ? r.errors : []).slice(0, 10).map((e) => String(e).slice(0, 400));
    await setMeta(env, 'bridge_health', JSON.stringify({ at: nowIso(), ms: Number(r.ms) || 0, errors, mailLeft: r.mailLeft ?? null }));
    for (const e of errors) await logError(env, 'bridge', 'Drive bridge ' + String(r.bridge || ''), e, '', '');
    return { ok: true };
  },
};

/* ---------- backup: approved documents copied into the backup account's Drive ----------
 * The bridge runs as the backup account (ictpoe), which every student file is shared with. On each run it asks
 * whether a backup is due (the HOD or MIS Officer tapped "Back up now", or the repeat setting says so), copies
 * a batch, and reports. It also reports the account's storage: from 80% the HOD and MIS Officer are warned, and at
 * 95% backups pause so the Drive never fills up halfway through. */
const BACKUP_WARN = 0.8, BACKUP_STOP = 0.95, BACKUP_BATCH = 60, BACKUP_TRIES = 3;
const nairobi = (iso) => new Date((iso ? Date.parse(iso) : Date.now()) + EAT_OFFSET_MS);   // East Africa Time, no daylight saving
const readJson = (v, d) => { try { return JSON.parse(v || '') || d; } catch { return d; } };
function backupDue(plan, rep) {
  if (plan.nowAt && plan.nowAt > (rep.startedAt || '')) return true;
  if (rep.running) return true;
  const repeat = plan.repeat || 'off';
  if (repeat === 'off') return false;
  const now = nairobi(), hour = Number(plan.hour ?? 18);
  if (now.getUTCHours() < hour) return false;
  if (!rep.startedAt) return true;
  const last = nairobi(rep.startedAt);
  if (repeat === 'daily') return last.toISOString().slice(0, 10) < now.toISOString().slice(0, 10);
  if (repeat === 'weekly') return Date.now() - Date.parse(rep.startedAt) > 6.5 * 86400e3;
  if (repeat === 'monthly') return last.toISOString().slice(0, 7) < now.toISOString().slice(0, 7);
  return false;
}
const WAITING_SQL = `SELECT COUNT(*) AS n FROM evidence WHERE status='approved' AND source='drive' AND archived_at IS NULL AND COALESCE(archive_tries,0) < ${BACKUP_TRIES}`;
async function backupJob(env, q) {
  const [planRow, repRow, archive, quota] = await many(env, ["SELECT value FROM meta WHERE key='backup_plan'"], ["SELECT value FROM meta WHERE key='backup_report'"],
    ["SELECT value FROM meta WHERE key='archive_email'"], ["SELECT value FROM meta WHERE key='backup_quota_gb'"]);
  const plan = readJson(planRow[0]?.value, {}), rep = readJson(repRow[0]?.value, {});
  // The storage reading is kept every time, so the gauge stays current even when nothing is due. The limit is the
  // space the college gave the account (typed in Manage): with pooled storage Google only reports the college's total.
  const limit = (Number(quota[0]?.value) || 50) * 1024 ** 3;
  Object.assign(rep, { email: lower(q.email || ''), used: Number(q.used) || 0, limit, checkedAt: nowIso() });
  const full = rep.limit > 0 && rep.used / rep.limit >= BACKUP_STOP;
  const wrongAccount = archive[0]?.value && rep.email && lower(archive[0].value) !== rep.email;
  rep.wrongAccount = wrongAccount ? archive[0].value : '';
  let out = { ok: true, due: false, stopAt: BACKUP_STOP, limit };
  if (backupDue(plan, rep)) {
    if (full) { rep.paused = true; rep.running = false; }
    else if (wrongAccount) { rep.running = false; rep.lastError = `The Drive bridge runs as ${rep.email}, but students share their files with ${archive[0].value}.`; }
    else {
      if (!rep.running) Object.assign(rep, { running: true, startedAt: nowIso(), finishedAt: '', copied: 0, changed: 0, failed: 0, paused: false, lastError: '' });
      const rows = await all(env, `SELECT id, adm_no, name, class_code, unit_name, item, version, file_id, file_name, md5 FROM evidence
        WHERE status='approved' AND source='drive' AND archived_at IS NULL AND COALESCE(archive_tries,0) < ${BACKUP_TRIES} ORDER BY decided_at LIMIT ${BACKUP_BATCH}`);
      if (!rows.length) Object.assign(rep, { running: false, finishedAt: nowIso() });
      out = { ok: true, due: rows.length > 0, stopAt: BACKUP_STOP, limit, files: rows.map((r) => ({ id: r.id, fileId: r.file_id, md5: r.md5 || '',
        name: r.file_name || `${safeName(r.unit_name)} - ${r.item} - v${r.version}.pdf`, folders: [safeName(r.class_code), folderName(`${r.adm_no} - ${r.name}`)] })) };
    }
  }
  if (!full) rep.paused = false;
  await setMeta(env, 'backup_report', JSON.stringify(rep));
  return out;
}
async function backupDone(env, q) {
  const now = nowIso(), results = (q.results || []).slice(0, 200);
  const rows = new Map((await all(env, `SELECT id, md5, changed_at FROM evidence WHERE id IN ${IN}`, JSON.stringify(results.map((r) => String(r.id))))).map((r) => [r.id, r]));
  const stmts = [];
  let copied = 0, changed = 0, failed = 0;
  for (const r of results) {
    const row = rows.get(String(r.id)); if (!row) continue;
    if (r.archiveId) {
      copied++;
      const differs = r.md5 && row.md5 && r.md5 !== row.md5;
      if (differs) changed++;
      stmts.push(['UPDATE evidence SET archived_at=?, archive_id=?, archive_error=NULL, changed_at=COALESCE(changed_at, ?) WHERE id=?', now, String(r.archiveId), differs ? now : null, row.id]);
    } else {
      failed++;
      stmts.push(['UPDATE evidence SET archive_tries=COALESCE(archive_tries,0)+1, archive_error=? WHERE id=?', String(r.error || 'Could not copy').slice(0, 300), row.id]);
    }
  }
  const rep = readJson(await getMeta(env, 'backup_report'), {});
  Object.assign(rep, { copied: (rep.copied || 0) + copied, changed: (rep.changed || 0) + changed, failed: (rep.failed || 0) + failed,
    used: Number(q.used) || rep.used || 0, checkedAt: now });
  if (q.paused) Object.assign(rep, { paused: true, running: false });
  if (q.finished && !q.paused) Object.assign(rep, { running: false, finishedAt: now });
  await many(env, ...stmts, metaStmt('backup_report', JSON.stringify(rep)));
  return { ok: true };
}
/* Trainers' files (each trainer's Drive folder and the Reports folder) are copied at the same times as the evidence:
 * the same plan and "Back up now", with their own progress in backup_report.trainers. */
async function trainerBackupJob(env) {
  const [planRow, repRow, quota] = await many(env, ["SELECT value FROM meta WHERE key='backup_plan'"], ["SELECT value FROM meta WHERE key='backup_report'"],
    ["SELECT value FROM meta WHERE key='backup_quota_gb'"]);
  const plan = readJson(planRow[0]?.value, {}), rep = readJson(repRow[0]?.value, {}), t = rep.trainers || {};
  const limit = (Number(quota[0]?.value) || 50) * 1024 ** 3;
  if (!backupDue(plan, t)) return { ok: true, due: false };
  if (rep.used && rep.used / limit >= BACKUP_STOP) {
    if (t.running || !t.paused) { rep.trainers = { ...t, running: false, paused: true }; await setMeta(env, 'backup_report', JSON.stringify(rep)); }
    return { ok: true, due: false, full: true };
  }
  if (!t.running) {
    rep.trainers = { running: true, startedAt: nowIso(), finishedAt: '', copied: 0, same: 0, failed: 0, errors: [], paused: false, lastAt: t.finishedAt || t.lastAt || '' };
    await setMeta(env, 'backup_report', JSON.stringify(rep));
  }
  return { ok: true, due: true, limit, stopAt: BACKUP_STOP };
}
async function trainerBackupDone(env, q) {
  const rep = readJson(await getMeta(env, 'backup_report'), {}), t = rep.trainers || {}, now = nowIso();
  const errors = [...(t.errors || []), ...(Array.isArray(q.errors) ? q.errors : []).map((e) => String(e).slice(0, 300))].slice(-10);
  Object.assign(t, { copied: (t.copied || 0) + (Number(q.copied) || 0), same: Number(q.same) || t.same || 0, failed: (t.failed || 0) + (Number(q.failed) || 0), errors, checkedAt: now });
  if (q.paused) Object.assign(t, { paused: true, running: false });
  else if (q.finished) Object.assign(t, { running: false, paused: false, finishedAt: now });
  rep.trainers = t;
  if (Number(q.used)) rep.used = Number(q.used);
  await setMeta(env, 'backup_report', JSON.stringify(rep));
  return { ok: true };
}
async function backupStatus(env) {
  const [planRow, repRow, archive, waiting, failedRows, quota] = await many(env, ["SELECT value FROM meta WHERE key='backup_plan'"], ["SELECT value FROM meta WHERE key='backup_report'"],
    ["SELECT value FROM meta WHERE key='archive_email'"], [WAITING_SQL],
    [`SELECT adm_no, name, unit_name, item, version, archive_error FROM evidence WHERE status='approved' AND source='drive' AND archived_at IS NULL AND COALESCE(archive_tries,0) >= ${BACKUP_TRIES} LIMIT 50`], ["SELECT value FROM meta WHERE key='backup_quota_gb'"]);
  const rep = readJson(repRow[0]?.value, {});
  rep.limit = (Number(quota[0]?.value) || 50) * 1024 ** 3;      // the allowance as it is now, even before the bridge's next run
  const share = rep.limit ? rep.used / rep.limit : 0;
  return { ok: true, plan: { repeat: 'off', hour: 18, ...readJson(planRow[0]?.value, {}) }, report: rep, archiveEmail: archive[0]?.value || '', waiting: waiting[0]?.n || 0,
    gaveUp: failedRows.map((r) => ({ admNo: r.adm_no, name: r.name, what: `${r.unit_name} ${r.item} v${r.version}`, error: r.archive_error || '' })),
    level: share >= BACKUP_STOP ? 'full' : share >= BACKUP_WARN ? 'warn' : 'ok', warnAt: BACKUP_WARN, stopAt: BACKUP_STOP };
}
async function setBackup(env, b, me) {
  const plan = { repeat: 'off', hour: 18, ...readJson(await getMeta(env, 'backup_plan'), {}) };
  if (b.repeat !== undefined) { if (!['off', 'daily', 'weekly', 'monthly'].includes(b.repeat)) fail('Choose off, daily, weekly or monthly'); plan.repeat = b.repeat; }
  if (b.hour !== undefined) { const h = Number(b.hour); if (!(h >= 0 && h <= 23)) fail('Choose an hour from 0 to 23'); plan.hour = h; }
  if (b.now) plan.nowAt = nowIso();
  if (b.retry) await run(env, "UPDATE evidence SET archive_tries=0, archive_error=NULL WHERE archived_at IS NULL AND source='drive'");
  await setMeta(env, 'backup_plan', JSON.stringify(plan));
  await audit(env, me, 'backup', b.now ? 'back up now' : `repeat ${plan.repeat} at ${plan.hour}:00`);
  return { ...(await backupStatus(env)) };
}

/** The register's columns, as report.js columns(): only the weeks marked, headed with their dates, the latest first; in each its
 * lessons, then a column for each CAT and practical done in it. */
const catShort = (a) => { const t = String(a.title || ''), m = /(CAT|Oral|Practical)\s*(\d+)/i.exec(t); return m ? `${/^p/i.test(m[1]) ? 'PRAC' : m[1].toUpperCase()} ${m[2]}` : /^Supplementary/i.test(t) ? (/Oral/i.test(t) ? 'SUPP ORAL' : 'SUPP CAT') : 'CAT'; };
function weekSpan(monday) {
  const f = new Date(monday + 'T00:00:00Z'); f.setUTCDate(f.getUTCDate() + 4);
  const to = f.toISOString().slice(0, 10);
  return `${monday.slice(5, 7) === to.slice(5, 7) ? Number(monday.slice(8)) : shortDate(monday)} - ${shortDate(to)}`;
}
const registerColumns = (weeks, used, cats) => weeks.map((monday, w) => ({ label: weekSpan(monday), cols: [
  ...Array.from({ length: used[w] ? Math.max(SHOWN_WEEK, used[w]) : 0 }, (_, k) => ({ label: String(k + 1), i: w * PER_WEEK + k })),
  ...cats.filter((a) => mondayOf(a.date) === monday).sort((a, c) => a.date.localeCompare(c.date)).map((a) => ({ label: catShort(a), marks: a.marks }))] }))
  .filter((g) => g.cols.length).reverse();
/** Term register rows for one class and unit, the same way the app's Reports work them out. `groups` on the result is its columns. */
const PERIOD_NO = (p) => { const m = /(\d+)/.exec(p || ''); return m ? Number(m[1]) : 9; };
function buildRegister({ cats = [], weeks, lessons, roster, alias, rejected, h, latePct, excPct }) {
  const late = latePct / 100, exc = excPct / 100;
  const list = [...lessons].sort((a, c) => (a.date + PERIOD_NO(a.period)).localeCompare(c.date + PERIOD_NO(c.period)));
  const used = weeks.map(() => 0), cellsOf = new Map();
  for (const l of list) {
    const w = weeks.indexOf(mondayOf(l.date));
    if (w === -1 || used[w] >= PER_WEEK) continue;
    const n = Math.min(Number(l.slots) === 2 ? 2 : 1, PER_WEEK - used[w]);
    cellsOf.set(l.id, Array.from({ length: n }, (_, k) => w * PER_WEEK + used[w] + k));
    used[w] += n;
  }
  const rows = new Map();
  const ensure = (adm, name, pending = false) => {
    if (!rows.has(adm)) rows.set(adm, { admNo: adm, name: name || adm, pending, cells: Array(TERM_WEEKS * PER_WEEK).fill(''), P: 0, A: 0, L: 0, E: 0, held: 0 });
    return rows.get(adm);
  };
  for (const t of roster) if (!rejected.has(t.admNo)) ensure(t.admNo, t.name, t.pending);
  for (const l of list) {
    const cells = cellsOf.get(l.id); if (!cells) continue;
    const marks = {};
    for (const [adm, st] of Object.entries(l.marks)) { const to = alias[adm] || adm; if (marks[to] && to !== adm) continue; marks[to] = st; }
    for (const [adm, st] of Object.entries(marks)) {
      if (!'PALE'.includes(st) || rejected.has(adm)) continue;
      const r = ensure(adm, l.names[adm]);
      for (const c of cells) { r.cells[c] = st; r[st]++; r.held++; }
    }
  }
  const groups = registerColumns(weeks, used, cats), typo = (marks, adm) => { const from = Object.keys(alias).find((k) => alias[k] === adm && marks[k]); return from && marks[from]; };
  return Object.assign([...rows.values()].sort((a, c) => a.admNo.localeCompare(c.admNo, undefined, { numeric: true })).map((r) => {
    const possible = Math.round(r.held * h * 100) / 100, actual = Math.round((r.P + r.L * late + r.E * exc) * h * 100) / 100;
    const cell = (c) => { const m = c.marks ? (c.marks[r.admNo] || typo(c.marks, r.admNo)) : r.cells[c.i]; return c.marks && m === 'A' ? 'Ab' : m || ''; };
    return { admNo: r.admNo, name: r.name, pending: r.pending, vals: groups.flatMap((g) => g.cols.map(cell)),
      cells: weeks.flatMap((_, w) => r.cells.slice(w * PER_WEEK, w * PER_WEEK + 3)),   // 3 a week, for a bridge older than 1.17.0
      possible, actual, pct: possible ? actual / possible : null };
  }), { groups });
}

/** What changed since the bridge last asked, one page of class-units at a time (keeps each request small). */
const FEED_PAGE = 12;
async function bridgeFeed(env, q) {
  const since = String(q.since || ''), offset = Math.max(0, Number(q.offset) || 0), now = nowIso();
  const [termRows, loading] = await many(env, [TERM_SQL], [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`]);
  const term = termOut(termRows[0]);
  const unitKey = (u) => u.class_code + '|' + u.unit_code;
  let keys;
  if (!since) keys = loading.map(unitKey);
  else {
    const [sess, tr, rq, so, st, ld, tm, mk, uk] = await many(env, ['SELECT DISTINCT class_code, unit_code FROM sessions WHERE synced_at > ? UNION SELECT class_code, unit_code FROM deleted_sessions WHERE at > ?', since, since],
      ['SELECT DISTINCT class_code FROM trainees WHERE updated_at > ? OR added_at > ?', since, since],
      ['SELECT DISTINCT class_code FROM requests WHERE requested_at > ? OR decided_at > ?', since, since],
      ['SELECT DISTINCT class_code, unit_code FROM signoffs WHERE submitted_at > ? OR decided_at > ?', since, since],
      ['SELECT code FROM staff WHERE updated_at > ?', since], ['SELECT 1 AS x FROM loading WHERE updated_at > ? LIMIT 1', since], ['SELECT 1 AS x FROM terms WHERE updated_at > ? LIMIT 1', since],
      ['SELECT DISTINCT class_code, unit_code FROM unit_marks WHERE synced_at > ? UNION SELECT class_code, unit_code FROM marksheets WHERE updated_at > ?', since, since],
      ['SELECT code FROM unit_list WHERE updated_at > ? UNION SELECT code FROM unit_courses WHERE updated_at > ?', since, since]);
    const all = ld.length || tm.length;
    const want = new Set([...sess, ...so, ...mk].map(unitKey));
    const classes = new Set([...tr, ...rq].map((r) => r.class_code)), staffSet = new Set(st.map((r) => lower(r.code))), typed = new Set(uk.map((r) => lower(r.code)));
    keys = loading.filter((u) => all || want.has(unitKey(u)) || classParts(u.class_code).some((c) => classes.has(c)) || staffSet.has(lower(u.trainer_code)) || typed.has(lower(u.unit_code))).map(unitKey);
  }
  keys = [...new Set(keys)].sort();
  const page = keys.slice(offset, offset + FEED_PAGE);
  const out = { ok: true, now, term, total: keys.length, next: offset + FEED_PAGE < keys.length ? offset + FEED_PAGE : null, units: [] };
  if (offset === 0) {
    const [staffRows, ev] = await many(env, ['SELECT code, name, drive_folder, email, g_refresh, personal_drive_folder FROM staff WHERE active=1'],
      ['SELECT * FROM evidence WHERE updated_at > ? ORDER BY updated_at LIMIT 1000', since]);
    const codes = new Set(loading.map((u) => lower(u.trainer_code)));
    out.trainers = staffRows.filter((r) => codes.has(lower(r.code))).map((r) => ({
      code: r.code,
      name: r.name,
      folder: r.drive_folder || '',
      email: r.email || '',
      hasRefresh: !!r.g_refresh,
      personalDriveFolder: r.personal_drive_folder || ''
    }));
    out.evidence = ev.map(evidenceOut);
  }
  if (!page.length || !term) return out;
  const units = page.map((k) => loading.find((u) => unitKey(u) === k));
  const classSet = [...new Set(units.flatMap((u) => classParts(u.class_code)))];
  const stmts = units.flatMap((u) => [
    ['SELECT id, data FROM sessions WHERE class_code=? AND unit_code=?', u.class_code, u.unit_code],
    ["SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND session_id IN (SELECT id FROM sessions WHERE class_code=? AND unit_code=?)", u.class_code, u.unit_code],
  ]);
  const res = await many(env, ...stmts, [`SELECT adm_no, name, class_code, status, reg_code FROM trainees WHERE class_code IN ${IN}`, JSON.stringify(classSet)],
    [`SELECT adm_no, name, class_code, status, merged_into FROM requests WHERE class_code IN ${IN} AND status IN ('pending','rejected','merged')`, JSON.stringify(units.map((u) => u.class_code))],
    [`SELECT * FROM signoffs WHERE term_id=?`, term.id], [`SELECT code, late_pct, excused_pct FROM staff`], [`SELECT code, name, mis_class FROM classes WHERE code IN ${IN}`, JSON.stringify(classSet.concat(units.map((u) => u.class_code)))],
    [`SELECT * FROM unit_marks WHERE class_code IN ${IN}`, JSON.stringify(units.map((u) => u.class_code))],
    [`SELECT * FROM marksheets WHERE class_code IN ${IN}`, JSON.stringify(units.map((u) => u.class_code))]);
  const [trainees, reqs, signoffs, staffPct, classes, markRows, sheetRows] = res.slice(units.length * 2), kinds = await unitKinds(env);
  const weeks = teachingWeeks(term);
  const from = weeks[0], to = (() => { const e = new Date(weeks[weeks.length - 1] + 'T00:00:00Z'); e.setUTCDate(e.getUTCDate() + 6); return e.toISOString().slice(0, 10); })();
  units.forEach((u, i) => {
    const accepted = acceptedOf(res[i * 2 + 1]);
    const all = res[i * 2].map((r) => {
      const s = JSON.parse(r.data), marks = {}, names = {};
      for (const m of finalMarks(s, accepted[r.id])) { const k = STATUS_CODE[m.status]; if (k) { marks[m.admNo] = k; names[m.admNo] = m.name; } }
      return { id: r.id, date: s.date, period: s.period, slots: s.slots, kind: s.kind || 'lesson', title: s.title || '', marks, names };
    }).filter((l) => l.date >= from && l.date <= to);
    const parts = classParts(u.class_code);
    const roster = trainees.filter((t) => parts.includes(t.class_code) && active(t)).map((t) => ({ admNo: t.adm_no, name: t.name }));
    const mine = reqs.filter((r) => r.class_code === u.class_code);
    for (const r of mine) if (r.status === 'pending' && !roster.some((t) => lower(t.admNo) === lower(r.adm_no))) roster.push({ admNo: r.adm_no, name: r.name, pending: true });
    const rejected = new Set(mine.filter((r) => r.status === 'rejected').map((r) => r.adm_no));
    const alias = Object.fromEntries(mine.filter((r) => r.status === 'merged' && r.merged_into).map((r) => [r.adm_no, r.merged_into]));
    const pct = staffPct.find((x) => lower(x.code) === lower(u.trainer_code)) || {};
    const h = term.lessonHours || (Number(u.hours_per_week) || 3) / (Number(u.lessons_per_week) || 2);
    const so = signoffs.find((x) => x.class_code === u.class_code && x.unit_code === u.unit_code);
    const lessons = all.filter((l) => l.kind === 'lesson');
    const catItems = all.filter((l) => l.kind !== 'lesson');
    const regRows = buildRegister({ cats: catItems, weeks, lessons, roster, alias, rejected, h, latePct: pct.late_pct ?? 50, excPct: pct.excused_pct ?? 100 });
    out.units.push({
      key: unitKey(u), trainerCode: u.trainer_code, trainerName: u.trainer_name, classCode: u.class_code, unitCode: u.unit_code, unitName: u.unit_name,
      misClass: (classes.find((c) => c.code === u.class_code) || {}).mis_class || u.class_code, level: levelOf(u.class_code), termName: term.name, duration: term.duration || '',
      weeks, lessonHours: h, lessonsHeld: lessons.length,
      rows: regRows, weekCols: regRows.groups.map((g) => ({ label: g.label, cols: g.cols.map((c) => ({ label: c.label, cat: !!c.marks })) })), catTable: catItems.length ? catTable(regRows, catItems) : null,
      lecturerComment: so?.lecturer_comment || '', hodComment: so?.hod_comment || '', signoff: so?.status || '',
      cats: all.filter((l) => l.kind !== 'lesson').sort((a, c) => a.date.localeCompare(c.date)).map((l) => ({ title: l.title || (l.kind === 'cat' ? 'CAT' : 'Extra'), date: l.date, kind: l.kind, marks: l.marks })),
      marksheet: { ...marksheetOf(u, roster, trainees, markRows, classes, term, unitKindOf(kinds, u.class_code, u.unit_code)), footer: marksheetFooter(u, sheetRows.find((m) => m.class_code === u.class_code && m.unit_code === u.unit_code)) },
    });
  });
  return out;
}

const shortDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** The CATs tab: the same rules as report.js catTable(), so keep the two in step. */
export function catTable(rows, items) {
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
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
    return sup ? `Ab (Supplementary${/^Practical/i.test(tidy(a)) ? '' : /^Oral/i.test(tidy(a)) ? ' Oral' : ' CAT'} - Sat ${shortDate(sup.date)})` : v === 'A' ? 'Ab' : v;
  };
  const label = (a, i) => tidy(a).replace(/^cat\b/i, 'CAT') || `CAT ${i + 1}`;
  const out = rows.map((r) => cats.map((a) => cell(a, r.admNo)));
  const count = (k, test) => out.filter((v) => test(v[k])).length;
  return {
    cols: cats.map((a, i) => ({ label: label(a, i), date: shortDate(a.date), kind: 'cat' })), vals: out,
    totals: [['Sat', cats.map((a, k) => count(k, sat))], ['Absent', cats.map((a, k) => count(k, (v) => v.startsWith('Ab')))],
      ['Sat the supplementary', cats.map((a, k) => count(k, (v) => v.startsWith('Ab (')))]],
  };
}

/** The marksheet footer: Prepared by (the unit's trainer), Received by (the Assessment Officer), Approved by; initials sign. */
const initialsOf = (name) => String(name || '').replace(/[^A-Za-z\s'-]/g, ' ').split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + '.').join('');
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' }) : '');
function marksheetFooter(u, m) {
  const who = (name, at) => ({ name: name || '', initials: at ? initialsOf(name) : '', date: dayOf(at) });
  return { prepared: who(m?.prepared_name || u.trainer_name, m?.prepared_at), received: who(m?.received_name, m?.received_at),
    approved: who(m?.status === 'approved' ? m.approved_name : '', m?.status === 'approved' ? m.approved_at : ''), status: m?.status || '' };
}
/** The marksheet for one class-unit, students in admission number order (as the register). */
function marksheetOf(u, roster, trainees, markRows, classes, term, kind = {}) {
  const mine = markRows.filter((m) => m.class_code === u.class_code && m.unit_code === u.unit_code);
  const byAdm = new Map(mine.map((m) => [lower(m.adm_no), m])), reg = new Map(trainees.map((t) => [lower(t.adm_no), t.reg_code || '']));
  const cls = classes.find((c) => c.code === u.class_code) || classes.find((c) => classParts(u.class_code).includes(c.code)) || {};
  const rows = [...roster].sort((a, c) => String(a.admNo).localeCompare(String(c.admNo))).map((t) => {
    const m = byAdm.get(lower(t.admNo)) || {};
    return { admNo: t.admNo, name: t.name, regCode: reg.get(lower(t.admNo)) || '', cat: ['cat1', 'cat2', 'cat3'].map((c) => m[c] ?? ''), prac: ['prac1', 'prac2', 'prac3'].map((c) => m[c] ?? '') };
  });
  return { courseCode: cls.mis_class || u.class_code, courseName: cls.name && cls.name !== cls.code ? cls.name : (cls.mis_class || u.class_code), series: term.series || '', entered: mine.length, rows,
    // From 4.84: the CDACC code, the ORAL headings, and no practical columns on a theory unit (unless some marks are in them).
    cdacc: kind.cdacc || '', oral: kind.type === 'PO', theoryOnly: kind.type === 'T' && !rows.some((x) => x.prac.some((v) => v !== '')) };
}

/* ---------- poking the Drive bridge when something changes ---------- */
/* The bridge used to ask every 10 minutes whether anything had changed. Now the Worker pokes it right
 * after a change and it syncs about two minutes later; an hourly trigger on its side is the safety net.
 * At most one poke a minute, it happens after the reply has gone out (ctx.waitUntil), and a poke that
 * fails is simply forgotten - nothing here can slow down or break the request that caused it. */
const NUDGE_EVERY_MS = 60e3;
let nudgedAt = 0;   // this isolate's last poke, so most requests never even read the database
async function nudgeDrive(env) {
  const now = Date.now();
  if (!env.BRIDGE_SECRET || now - nudgedAt < NUDGE_EVERY_MS) return 'skipped';
  nudgedAt = now;
  const url = await getMeta(env, 'drive_url');
  if (!url) return 'no-bridge';                              // the bridge has not reported in yet
  // One statement settles it, so two Workers at once cannot both poke: the marker only moves on when it
  // is already a minute old, and whoever moves it is the one that sends.
  const claim = await run(env, `INSERT INTO meta (key,value) VALUES ('drive_nudged_at', ?1)
    ON CONFLICT(key) DO UPDATE SET value=?1 WHERE CAST(meta.value AS INTEGER) < ?2`, String(now), now - NUDGE_EVERY_MS);
  if (!claim.meta?.changes) return 'skipped';                // another Worker poked it a moment ago
  const ts = now, body = '{}';
  const payload = JSON.stringify({ action: 'nudge', ts, body, sig: await hmacHex(`nudge|${ts}|${body}`, bridgeSecret(env)) });
  // Apps Script answers a web app POST with a redirect to script.googleusercontent.com, so follow it.
  const res = await fetch(url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: payload });
  if (!res.ok) { console.error(`nudge: the Drive bridge answered ${res.status}`); return 'error'; }
  return 'sent';
}

/* ====================== free notifications for students (Web Push with VAPID) ======================
 * Standard browser push: no Firebase, no other service, nothing to pay for. The public key sits in
 * config.js and the private key is the Worker secret VAPID_PRIVATE_KEY (README -> "Notifications").
 * A push carries NO message ("a tickle"), so the Worker never has to encrypt anything: the phone's
 * service worker is woken, asks for `notices`, and shows what it finds. Signing the token is the slow
 * part, so each push service's token is reused for 12 hours. */
const PUSH_MAX = 8;        // phones poked per change (a student normally has one)
const MAX_SUBS = 4;        // kept per student, newest first
const PUSH_GIVE_UP = 10;   // failures in a row before an address is dropped
const bytesB64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uBytes = (s) => { const x = String(s || '').replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(x + '='.repeat((4 - (x.length % 4)) % 4)), (c) => c.charCodeAt(0)); };

let vapidKey = null;
/** The signing key, from VAPID_PRIVATE_KEY: either the whole JWK, or just `d` with VAPID_PUBLIC_KEY beside it. */
async function vapidKeys(env) {
  if (vapidKey) return vapidKey;
  const raw = String(env.VAPID_PRIVATE_KEY || '').trim();
  if (!raw) fail('Notifications are not set up on the server yet (the Worker has no VAPID_PRIVATE_KEY).');
  let jwk;
  if (raw.startsWith('{')) jwk = JSON.parse(raw);
  else {
    const pub = b64uBytes(env.VAPID_PUBLIC_KEY || '');
    if (pub.length !== 65 || pub[0] !== 4) fail('Notifications: with a plain private key, add VAPID_PUBLIC_KEY to the Worker as well.');
    jwk = { d: raw.replace(/=+$/, ''), x: bytesB64u(pub.slice(1, 33)), y: bytesB64u(pub.slice(33)) };
  }
  if (!jwk.d || !jwk.x || !jwk.y) fail('Notifications: VAPID_PRIVATE_KEY is not a P-256 key (see the README).');
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return (vapidKey = { key, pub: bytesB64u(new Uint8Array([4, ...b64uBytes(jwk.x), ...b64uBytes(jwk.y)])) });
}
const vapidTokens = new Map();   // push service origin -> { token, until }
async function vapidAuth(env, origin) {
  const { key, pub } = await vapidKeys(env);
  const have = vapidTokens.get(origin);
  if (have && have.until > Date.now()) return { token: have.token, pub };
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claim = b64u(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 23 * 3600, sub: String(env.VAPID_SUBJECT || 'mailto:ict@rvnp.ac.ke') }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claim));
  const token = `${head}.${claim}.${bytesB64u(new Uint8Array(sig))}`;
  vapidTokens.set(origin, { token, until: Date.now() + 12 * 3600e3 });
  return { token, pub };
}

/** Wakes one student's phones. Addresses the browser has thrown away (404 / 410) are deleted. */
async function pushToStudent(env, admNo) {
  const subs = await all(env, 'SELECT endpoint FROM push_subs WHERE adm_no=? ORDER BY last_ok_at DESC LIMIT ?', admNo, PUSH_MAX);
  if (!subs.length) return 0;
  const now = nowIso(), gone = [], good = [], bad = [];
  for (const s of subs) {
    try {
      const { token, pub } = await vapidAuth(env, new URL(s.endpoint).origin);
      const res = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: `vapid t=${token}, k=${pub}`, TTL: '86400', Urgency: 'normal' } });
      if (res.status === 404 || res.status === 410) gone.push(s.endpoint);          // unsubscribed or expired
      else if (res.ok) good.push(s.endpoint);
      else { bad.push(s.endpoint); console.error(`push: ${new URL(s.endpoint).host} answered ${res.status}`); }
    } catch (e) { bad.push(s.endpoint); console.error('push', e); }
  }
  await many(env,
    good.length && [`UPDATE push_subs SET last_ok_at=?, fail_count=0 WHERE endpoint IN ${IN}`, now, JSON.stringify(good)],
    bad.length && [`UPDATE push_subs SET fail_count=COALESCE(fail_count,0)+1 WHERE endpoint IN ${IN}`, JSON.stringify(bad)],
    gone.length && [`DELETE FROM push_subs WHERE endpoint IN ${IN}`, JSON.stringify(gone)],
    bad.length && ['DELETE FROM push_subs WHERE fail_count >= ?', PUSH_GIVE_UP]);
  return good.length;
}
/** Sends after the reply has gone out, and never lets a push get in the way of the real work.
 *  Other events can use this too: call it wherever a student should hear about something. */
function pushLater(ctx, env, admNo) {
  if (!ctx?.waitUntil || !env.VAPID_PRIVATE_KEY || !admNo) return;
  ctx.waitUntil(pushToStudent(env, admNo).catch((e) => console.error('push', e)));
}
const noticeOut = (r) => ({ kind: 'evidence', id: r.id, item: r.item, unitCode: r.unit_code, unitName: r.unit_name || r.unit_code,
  version: r.version, status: r.status, comment: r.comment || '', decidedName: r.decided_name || '', decidedAt: r.decided_at || '' });

/* ---------- the student phone: units, upload tickets, my evidence ---------- */
/** The student this registered phone belongs to. Unless `google` is false, the student must have connected their college
 *  Google account first (when the MIS Officer requires it): the server keeps their Google permission (g_refresh). */
async function studentOf(env, b, { google = true } = {}) {
  const [tRows, dRows, req] = await many(env, ['SELECT * FROM trainees WHERE adm_no=?', String(b.admNo || '').trim()], ['SELECT * FROM devices WHERE device_id=?', String(b.deviceId || '')],
    ["SELECT value FROM meta WHERE key='require_google'"]);
  const t = tRows[0], d = dRows[0];
  if (!t || !active(t)) fail('That student is not on the class list');
  if (!d || lower(d.adm_no) !== lower(t.adm_no)) fail('This phone is not registered to that student. Set up the phone first.');
  if (google && !t.g_refresh && googleReady(env) && req[0]?.value !== '0') fail('Connect your college Google account to use the app. You do this once.', { needGoogle: true });
  return t;
}
/** The student a POE action acts on. Normally the device's own student; but when forAdm is given and this device's
 *  owner is an active MIS-authorised POE host for that student, the action acts on the beneficiary instead. The file
 *  still comes from the host's own Google Drive, so the host is validated (incl. Google) and the beneficiary is not.
 *  Returns { t: subject, host: device owner, via: host adm when proxied else '', email: beneficiary's own email }. */
async function poeSubject(env, b, opts) {
  const host = await studentOf(env, b, opts);
  const forAdm = String(b.forAdm || '').trim();
  if (!forAdm || lower(forAdm) === lower(host.adm_no)) return { t: host, host, via: '', email: '' };
  const link = await one(env, "SELECT * FROM poe_links WHERE beneficiary_adm=? AND status='active'", forAdm);
  if (!link || lower(link.host_adm) !== lower(host.adm_no)) fail('You are not linked to submit POE for that student.');
  const b2 = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', forAdm);
  if (!b2 || !active(b2)) fail('That student is not on the class list');
  if (lower(b2.class_code) !== lower(host.class_code)) fail('That student is not in your class');
  return { t: b2, host, via: host.adm_no, email: link.beneficiary_email || '' };
}
/** Students must connect Google before using the app: on unless the MIS Officer switched it off (and only when the server can keep Google sign-ins). */
const requireGoogle = async (env) => googleReady(env) && (await getMeta(env, 'require_google')) !== '0';
const unitsForClass = (loading, cls) => loading.filter((u) => classParts(u.class_code).includes(cls) || u.class_code === cls);
/** The version of the lists, for keys in KV. The KV marker lasts only KV_META_TTL; once it lapses, the real version is read from D1
 * (one tiny row) and put back: a constant key would let an old cached list be served after the loading changed. */
async function rosterVersion(env) {
  let v = await kvGet(env, KV_MIRROR.roster_v);
  if (v === null && kvOn(env)) { v = await getMeta(env, 'roster_v'); if (v) await kvPut(env, KV_MIRROR.roster_v, v, KV_META_TTL); }
  return v;
}
/* Every loading row across all terms, newest term first - the superset the public unit lookups and file-share
 * targeting need. It is read on nearly every student/evidence request and scans the whole table, so cache it in
 * KV keyed by the roster version (bumped on every loading or class change, so it never serves stale rows). With
 * no KV it just reads D1 as before. This is the single biggest D1-read saving. */
async function loadingAll(env) {
  const v = await rosterVersion(env);
  const key = 'loadall:' + (v || 'none');
  if (kvOn(env)) { const hit = await kvGet(env, key, 'json'); if (hit) return hit; }
  const rows = await all(env, `SELECT l.class_code, l.unit_code, l.unit_name, l.trainer_code, l.term_id FROM loading l LEFT JOIN terms t ON t.id=l.term_id ORDER BY t.start_date DESC`);
  if (kvOn(env)) await kvPut(env, key, rows, KV_ROSTER_TTL);
  return rows;
}
/** The class_code strings this student's lessons can carry: their own stream plus any merged/joint lesson code that
 *  includes it. Lets a lesson lookup use the class_code index instead of scanning every session. Loading (all terms)
 *  is the source of every code a session can carry, and classParts() is the same membership rule used elsewhere.
 *  The distinct loading codes are cached until the lists change (roster_v), so a call reads 1–2 rows, not all loading. */
async function classCodesFor(env, cls) {
  const [cache, ver] = await many(env, ["SELECT value FROM meta WHERE key='loading_codes'"], ["SELECT value FROM meta WHERE key='roster_v'"]);
  const v = ver[0]?.value || 'none';
  let codes;
  if (cache[0]) { const c = JSON.parse(cache[0].value); if (c.v === v) codes = c.codes; }
  if (!codes) {
    codes = (await all(env, 'SELECT DISTINCT class_code FROM loading')).map((r) => r.class_code);
    await setMeta(env, 'loading_codes', JSON.stringify({ v, codes }));
  }
  const set = new Set([cls]);
  for (const code of codes) if (classParts(code).includes(cls)) set.add(code);
  return [...set];
}
async function classUnits(env, cls) {
  if (!cls) fail('Choose a class');
  // Every unit the class has had in any term (a unit can span terms): this term's first, then the earlier ones.
  const [url, now] = await many(env, ["SELECT value FROM meta WHERE key='drive_url'"], [TERM_SQL]);
  const loading = await loadingAll(env), kinds = await unitKinds(env);
  const activeId = now[0]?.id || '', seen = new Map(), units = [];
  for (const u of unitsForClass(loading, cls)) {
    const current = u.term_id === activeId, had = seen.get(u.unit_code);
    if (had) { if (current && !had.current) { had.current = true; had.name = u.unit_name || had.name; } continue; }
    const { type } = unitKindOf(kinds, cls, u.unit_code), x = { code: u.unit_code, name: u.unit_name || u.unit_code, current, ...(type ? { type } : {}) };
    seen.set(u.unit_code, x); units.push(x);
  }
  units.sort((a, b) => (b.current - a.current) || a.name.localeCompare(b.name));
  return { ok: true, classCode: cls, units, items: ITEMS, driveReady: !!url[0], pushReady: !!env.VAPID_PRIVATE_KEY };
}
const evidenceOut = (r) => ({ approvalRef: r.status === 'approved' ? r.approval_ref || '' : '', id: r.id, admNo: r.adm_no, name: r.name, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, item: r.item,
  version: r.version, fileId: r.file_id, fileName: r.file_name, bytes: r.bytes, pages: r.pages, submittedAt: r.submitted_at, status: r.replaced_at ? 'replaced' : r.status,
  decidedName: r.decided_name || '', decidedAt: r.decided_at || '', comment: r.comment || '', receivedAt: r.received_at || '', updatedAt: r.updated_at,
  source: r.source || 'bridge', ownerEmail: r.owner_email || '', changedAt: r.changed_at || '',
  submittedByAdm: r.submitted_by_adm || '', submittedByName: r.submitted_by_name || '' });

/* ---------- evidence in the student's own Google Drive ----------
 * The student's phone saves the PDF in the student's college Drive and shares it (view only) with the unit's trainer,
 * the HOD(s), the MIS Officer(s) and the backup account. The Worker checks the file with Google itself, using the
 * student's short-lived Google access (never stored), and keeps its fingerprint (md5) so a later change shows. */
const GOOGLE_API = 'https://www.googleapis.com';
async function google(env, path, token, { method = 'GET', body } = {}) {
  // GOOGLE_API_TEST points the local test harness at a stand-in for Google; never set on Cloudflare.
  const res = await fetch((env.GOOGLE_API_TEST || GOOGLE_API) + path, { method, headers: { Authorization: 'Bearer ' + String(token || ''),
    ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 401) fail('Your Google sign-in has expired. Sign in to Google again.');
  if (!res.ok) fail(`Google said no (${res.status}). Try again.`);
  return res.json();
}
/* ---------- Google connected once ----------
 * The app sends the one-time code from Google's sign-in window; the server swaps it for a refresh token (kept encrypted with
 * the server's own key) and from then on hands the device a fresh access token (an hour long) whenever it needs one. Needs
 * GOOGLE_CLIENT_ID (a plain variable) and the secret GOOGLE_CLIENT_SECRET on the Worker; without them the app keeps the
 * old sign-in window. */
const googleReady = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
/** Read auth_secret directly from DB (bypass KV cache) to guarantee consistent seal/unseal across isolates. */
async function getAuthSecretFromDB(env) {
  const row = await one(env, "SELECT value FROM meta WHERE key='auth_secret'");
  return row?.value;
}
async function sealKey(env) {
  const secret = await getAuthSecretFromDB(env);
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode('g_refresh|' + secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env), enc.encode(text)));
  return bytesB64u(iv) + '.' + bytesB64u(out);
}
async function unseal(env, s) {
  const [iv, data] = String(s || '').split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uBytes(iv) }, await sealKey(env), b64uBytes(data)));
}
async function googleOauth(env, params) {
  const res = await fetch((env.GOOGLE_OAUTH_TEST || 'https://oauth2.googleapis.com') + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Fail(out.error_description || out.error || 'Google did not accept that'), { grant: out.error });
  return out;
}
/** Swaps the code for tokens, checks the account is a college one, keeps the refresh token. table: 'trainees' | 'staff'. */
async function googleConnect(env, table, key, code) {
  if (!googleReady(env)) fail('Connecting Google once is not set up on the server yet');
  if (!code) fail('Google did not send a code');
  const t = await googleOauth(env, { code: String(code), grant_type: 'authorization_code', redirect_uri: 'postmessage' });
  const u = await google(env, '/oauth2/v3/userinfo', t.access_token);
  const email = lower(u.email || '');
  if (!okDomain(env, email)) fail(`Use your college Google account (@${env.GOOGLE_DOMAIN}), not ${email}.`);
  const col = table === 'staff' ? 'code' : 'adm_no';
  // Google gives the refresh token only the first time someone allows the app; a reconnect without one keeps the old one.
  if (t.refresh_token) await run(env, `UPDATE ${table} SET g_refresh=?, email=?, updated_at=? WHERE ${col}=?`, await seal(env, t.refresh_token), email, nowIso(), key);
  else await run(env, `UPDATE ${table} SET email=?, updated_at=? WHERE ${col}=?`, email, nowIso(), key);
  if (table === 'staff') await markChanged(env);
  return { ok: true, accessToken: t.access_token, expiresIn: Number(t.expires_in) || 3600, email, kept: !!t.refresh_token };
}
/** A fresh access token from the kept refresh token; needConnect when there is none or Google no longer accepts it. */
async function googleToken(env, table, key) {
  if (!googleReady(env)) return { ok: false, needConnect: true, error: 'Connecting Google once is not set up on the server yet' };
  const col = table === 'staff' ? 'code' : 'adm_no';
  const row = await one(env, `SELECT g_refresh, email FROM ${table} WHERE ${col}=?`, key);
  if (!row?.g_refresh) return { ok: false, needConnect: true, error: 'Connect Google first' };
  try {
    const refreshToken = await unseal(env, row.g_refresh);
    const t = await googleOauth(env, { refresh_token: refreshToken, grant_type: 'refresh_token' });
    return { ok: true, accessToken: t.access_token, expiresIn: Number(t.expires_in) || 3600, email: row.email || '' };
  } catch (e) {
    const isDecryptFail = e instanceof DOMException && e.name === 'OperationError';
    if (e.grant === 'invalid_grant' || isDecryptFail) {
      await run(env, `UPDATE ${table} SET g_refresh=NULL WHERE ${col}=?`, key);
      return { ok: false, needConnect: true, error: isDecryptFail ? 'Refresh token cannot be decrypted — please reconnect Google' : 'Google asks you to connect again' };
    }
    throw e;
  }
}
const okDomain = (env, email) => !env.GOOGLE_DOMAIN || lower(String(email || '').split('@')[1]) === lower(env.GOOGLE_DOMAIN);
/** Signed with the database's own key (no Drive bridge needed): what the phone may save, and as which version. */
async function signPlan(env, payload) { const body = b64u(JSON.stringify(payload)); return body + '.' + (await hmacHex('plan|' + body, await authSecret(env))); }
async function readPlan(env, plan) {
  const [body, sig] = String(plan || '').split('.');
  if (!body || !sig || (await hmacHex('plan|' + body, await authSecret(env))) !== sig) fail('That upload plan is not valid');
  return JSON.parse(unb64u(body));
}
/** Who should see a student's file: the unit's trainer now (earlier ones are never removed), HODs, MIS Officers and
 *  the backup account. Only people who have connected Google in the staff app have an address to share with. */
async function shareTargets(env, classCode, unitCode, ctx = {}) {
  let loading, staff, archive;
  if (ctx.loading) { loading = ctx.loading; staff = ctx.staff; archive = ctx.archive; }
  else {
    [staff, archive] = await many(env, ["SELECT code, roles, email FROM staff WHERE active=1 AND email IS NOT NULL AND email<>''"], ["SELECT value FROM meta WHERE key='archive_email'"]);
    loading = await loadingAll(env);
  }
  Object.assign(ctx, { loading, staff, archive });
  const byCode = new Map(staff.map((s) => [lower(s.code), s]));
  // The trainer this term; if the unit is not taught this term, whoever had it last.
  const trainer = unitsForClass(loading.filter((u) => u.unit_code === unitCode), classCode)[0];
  const out = new Set();
  if (trainer && byCode.get(lower(trainer.trainer_code))) out.add(lower(byCode.get(lower(trainer.trainer_code)).email));
  for (const s of staff) if (hasRole(s.roles, 'HOD') || hasRole(s.roles, 'MIS')) out.add(lower(s.email));
  if (archive[0]?.value) out.add(lower(archive[0].value));
  return [...out];
}
/** A new version replaces the older ones of the same item still with the trainer or returned: they leave the lists, cannot
 *  be decided, and with the student's Google access their files in the student's Drive go to the bin. An approved version
 *  stays as it is, with its approval and backup copy. */
async function replaceOlder(env, adm, unit, item, version, token) {
  const old = await all(env, "SELECT id, file_id, source FROM evidence WHERE adm_no=? AND unit_code=? AND item=? AND version<? AND status<>'approved' AND replaced_at IS NULL",
    adm, unit, item, Number(version) || 0);
  if (!old.length) return;
  const now = nowIso();
  await run(env, `UPDATE evidence SET replaced_at=?, updated_at=? WHERE id IN ${IN}`, now, now, JSON.stringify(old.map((r) => r.id)));
  if (!token) return;
  for (const r of old) {
    if (r.source !== 'drive' || !r.file_id) continue;
    try { await google(env, `/drive/v3/files/${encodeURIComponent(r.file_id)}?fields=id`, token, { method: 'PATCH', body: { trashed: true } }); }
    catch (e) { console.error('trash old version', r.id, e.message); }   // the record is replaced either way
  }
}
const sharedOf = (r) => { try { return JSON.parse(r.shared || '[]') || []; } catch { return []; } };
const STUDENT_ACTIONS = {
  async googleConnect(env, b) { const t = await studentOf(env, b, { google: false }); return googleConnect(env, 'trainees', t.adm_no, b.code); },
  async googleToken(env, b) { const t = await studentOf(env, b, { google: false }); return googleToken(env, 'trainees', t.adm_no); },
  /** Every lesson of this student's class with their mark, so the student keeps a copy of their own attendance. */
  async myAttendance(env, b) {
    const t = await studentOf(env, b);
    const codes = await classCodesFor(env, t.class_code);
    const [rows, acc] = await many(env,
      [`SELECT s.id, s.date, s.unit_code, s.unit_name, s.period, COALESCE(s.kind,'lesson') AS kind, s.slots, json_extract(m.value,'$.status') AS status
        FROM sessions s, json_each(s.data, '$.marks') m
        WHERE s.class_code IN ${IN} AND lower(json_extract(m.value,'$.admNo'))=lower(?)
        ORDER BY s.date DESC, s.period LIMIT 800`, JSON.stringify(codes), t.adm_no],
      ["SELECT session_id FROM checkins WHERE adm_no=? AND status='accepted'", t.adm_no]);
    const qr = new Set(acc.map((r) => r.session_id));
    return { ok: true, serverTime: nowIso(), lessons: rows.map((r) => ({ id: r.id, date: r.date, unitCode: r.unit_code, unitName: r.unit_name || r.unit_code,
      period: r.period, kind: r.kind, slots: Number(r.slots) === 2 ? 2 : 1, status: qr.has(r.id) && r.status !== 'Late' ? 'Present' : r.status || '' })) };
  },
  async poeTicket(env, b) {
    const { t, host, via } = await poeSubject(env, b);
    // Students connect their college Google account and save POE in their own Drive; nothing new goes through the college
    // Drive (an upload already under way can still be confirmed with poeDone).
    if (googleReady(env)) fail('Connect your college Google account to send POE. Your file is safe on this device.', { needGoogle: true });
    const item = String(b.item || '').toUpperCase();
    if (!ITEMS.includes(item)) fail('Choose CAT1–CAT4 or PRAC1–PRAC3');
    if (Number(b.bytes) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB. Scan fewer pages or use the Document filter.');
    const [ver, url] = await many(env, ['SELECT MAX(version) AS v FROM evidence WHERE adm_no=? AND unit_code=? AND item=?', t.adm_no, String(b.unitCode || ''), item], ["SELECT value FROM meta WHERE key='drive_url'"]);
    const loading = (await loadingAll(env)).filter((u) => u.unit_code === String(b.unitCode || ''));
    const unit = unitsForClass(loading, t.class_code)[0];
    if (!unit) fail('That unit has not been taught to your class');
    if (!url[0]) fail('Evidence uploads are not switched on yet (the Google Drive link is not set up). Your scan is kept on this phone.');
    const v = (Number(ver[0]?.v) || 0) + 1, unitName = unit.unit_name || unit.unit_code;
    const fileName = `${safeName(unitName)} - ${item} - v${v}.pdf`;
    const ticket = await signTicket(env, { k: 'up', id: crypto.randomUUID(), adm: t.adm_no, sname: t.name, cls: t.class_code, unit: unit.unit_code, unitName, item, v, name: fileName,
      by: via || '', byName: via ? host.name : '', byDevice: via ? String(b.deviceId || '') : '',
      folders: [safeName(t.class_code), folderName(`${t.adm_no} - ${t.name}`)], bytes: Number(b.bytes) || 0, pages: Number(b.pages) || 0, exp: Date.now() + 6 * 3600e3 });
    return { ok: true, ticket, driveUrl: url[0].value, fileName, version: v };
  },
  /** After the bridge saved the file: it signed what it saved, so the record cannot be made up. */
  async poeDone(env, b) {
    // Late is fine here: the bridge's signature proves the file was saved while the ticket was valid.
    const t = await readTicket(env, b.ticket, 'up', { late: true });
    if ((await hmacHex(`done|${t.id}|${b.fileId}|${b.version}|${b.fileName}`, bridgeSecret(env))) !== b.sig) fail('The Drive bridge did not confirm this file');
    const now = nowIso();
    await run(env, `INSERT INTO evidence (id,adm_no,name,class_code,unit_code,unit_name,item,version,file_id,file_name,bytes,pages,submitted_at,status,updated_at,submitted_by_adm,submitted_by_name,submitted_device)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?,?,?) ON CONFLICT(id) DO NOTHING`, t.id, t.adm, t.sname, t.cls, t.unit, t.unitName, t.item, Number(b.version) || t.v,
    String(b.fileId), String(b.fileName), t.bytes, t.pages, now, now, t.by || null, t.byName || null, t.byDevice || null);
    await replaceOlder(env, t.adm, t.unit, t.item, Number(b.version) || t.v);
    return { ok: true, evidence: evidenceOut(await one(env, 'SELECT * FROM evidence WHERE id=?', t.id)) };
  },
  async poeMine(env, b) {
    const { t } = await poeSubject(env, b);
    const rows = await all(env, 'SELECT * FROM evidence WHERE adm_no=? AND replaced_at IS NULL ORDER BY submitted_at DESC', t.adm_no);
    // For files in the student's Drive: anyone who should see it but has not been given access yet (a new trainer,
    // a new HOD). The phone shares it and reports back; nobody is ever removed.
    const ctx = {};
    const out = [];
    for (const r of rows) {
      const e = evidenceOut(r);
      if (r.source === 'drive') { const have = new Set(sharedOf(r)); e.share = (await shareTargets(env, r.class_code, r.unit_code, ctx)).filter((x) => !have.has(x) && x !== lower(r.owner_email)); }
      out.push(e);
    }
    return { ok: true, evidence: out };
  },
  /** Before saving to the student's Drive: the file name, the version, and who to share it with. */
  async poeDrivePlan(env, b) {
    const { t, host, via, email } = await poeSubject(env, b);
    const item = String(b.item || '').toUpperCase();
    if (!ITEMS.includes(item)) fail('Choose CAT1–CAT4 or PRAC1–PRAC3');
    if (Number(b.bytes) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB. Scan fewer pages or use the Document filter.');
    const ver = await many(env, ['SELECT MAX(version) AS v FROM evidence WHERE adm_no=? AND unit_code=? AND item=?', t.adm_no, String(b.unitCode || ''), item]).then((r) => r[0]);
    const loading = (await loadingAll(env)).filter((u) => u.unit_code === String(b.unitCode || ''));
    const unit = unitsForClass(loading, t.class_code)[0];
    if (!unit) fail('That unit has not been taught to your class');
    const v = (Number(ver[0]?.v) || 0) + 1, unitName = unit.unit_name || unit.unit_code;
    const fileName = `${safeName(unitName)} - ${item} - v${v}.pdf`;
    const plan = await signPlan(env, { id: crypto.randomUUID(), adm: t.adm_no, sname: t.name, cls: t.class_code, unit: unit.unit_code, unitName, item, v, name: fileName,
      by: via || '', byName: via ? host.name : '', byDevice: via ? String(b.deviceId || '') : '', pages: Number(b.pages) || 0, exp: Date.now() + 24 * 3600e3 });
    const share = [...(await shareTargets(env, t.class_code, unit.unit_code)), ...(via && email ? [email] : [])];
    return { ok: true, plan, fileName, version: v, folder: 'The ARK - POE', subfolder: safeName(unitName),
      description: `POE evidence ${item} for ${unitName}, ${t.name} (${t.adm_no}), sent from The ARK`, share };
  },
  /** After the phone saved the file: the Worker reads it from Google with the student's access and records it. */
  async poeDriveDone(env, b) {
    const host = await studentOf(env, b);
    const p = await readPlan(env, b.plan);
    // The plan is this host's own upload, or one they are the active POE host for (p.by holds the host's adm).
    if (lower(p.adm) !== lower(host.adm_no) && lower(p.by || '') !== lower(host.adm_no)) fail('That upload plan is for another student');
    if (p.by) { const link = await one(env, "SELECT host_adm FROM poe_links WHERE beneficiary_adm=? AND status='active'", p.adm);
      if (!link || lower(link.host_adm) !== lower(host.adm_no)) fail('You are no longer linked to submit POE for that student.'); }
    const f = await google(env, `/drive/v3/files/${encodeURIComponent(String(b.fileId || ''))}?fields=id,name,mimeType,size,md5Checksum,modifiedTime,trashed,owners(emailAddress)`, b.accessToken);
    const owner = lower(f.owners?.[0]?.emailAddress || '');
    if (f.trashed) fail('That file is in the bin in Google Drive');
    if (f.mimeType !== 'application/pdf') fail('Only PDF files can be sent');
    if (!okDomain(env, owner)) fail(`Use your college Google account (@${env.GOOGLE_DOMAIN}), not ${owner}.`);
    if (Number(f.size) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB');
    const now = nowIso(), shared = (b.shared || []).map((x) => lower(String(x))).filter(Boolean).slice(0, 50);
    // The evidence is keyed to the student it belongs to (p.adm); the owner's email update only touches the host's own record.
    await many(env, [`INSERT INTO evidence (id,adm_no,name,class_code,unit_code,unit_name,item,version,file_id,file_name,bytes,pages,submitted_at,status,updated_at,source,owner_email,md5,modified_at,shared,submitted_by_adm,submitted_by_name,submitted_device)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'submitted',?,'drive',?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`, p.id, p.adm, p.sname, p.cls, p.unit, p.unitName, p.item, p.v,
    f.id, f.name || p.name, Number(f.size) || 0, p.pages, now, now, owner, f.md5Checksum || '', f.modifiedTime || '', JSON.stringify(shared), p.by || null, p.byName || null, p.byDevice || null],
    ['UPDATE trainees SET email=? WHERE adm_no=?', owner, host.adm_no], changedStmt());
    await mirrorChanged(env);
    await replaceOlder(env, p.adm, p.unit, p.item, p.v, b.accessToken);
    return { ok: true, evidence: evidenceOut(await one(env, 'SELECT * FROM evidence WHERE id=?', p.id)) };
  },
  /** The phone shared a file with more people (a new trainer or HOD): remember them, so they are not asked for again. */
  async poeShared(env, b) {
    const { t } = await poeSubject(env, b);
    const r = await one(env, "SELECT * FROM evidence WHERE id=? AND adm_no=? AND source='drive'", String(b.id || ''), t.adm_no);
    if (!r) fail('That submission no longer exists');
    const all2 = [...new Set([...sharedOf(r), ...(b.emails || []).map((x) => lower(String(x))).filter(Boolean)])].slice(0, 100);
    await run(env, 'UPDATE evidence SET shared=? WHERE id=?', JSON.stringify(all2), r.id);
    return { ok: true };
  },
  /** The device-less classmates this student is the standing POE host for (set up by the MIS Officer). POE only. */
  async poeBeneficiaries(env, b) {
    const host = await studentOf(env, b, { google: false });
    const links = await all(env, `SELECT l.beneficiary_adm, l.beneficiary_email, t.name FROM poe_links l LEFT JOIN trainees t ON t.adm_no=l.beneficiary_adm
      WHERE l.host_adm=? AND l.status='active' ORDER BY t.name`, host.adm_no);
    return { ok: true, admNo: host.adm_no, name: host.name, classCode: host.class_code,
      beneficiaries: links.map((r) => ({ admNo: r.beneficiary_adm, name: r.name || r.beneficiary_adm, email: r.beneficiary_email || '' })) };
  },
  /** Copy each POE file the host submitted for a beneficiary into that beneficiary's own Google Drive and hand it
   *  over (ownership transfer), so the work lives in the student's own Drive. Only the file's owner can transfer it,
   *  so it runs with the host's Google token. A copy is made first (the original stays with the host for the
   *  trainer and approval), then the copy is transferred. If the Workspace blocks student-to-student transfer, the
   *  copy is shared with the beneficiary as an editor instead, so they still get it. A few at a time, per call. */
  async poeOwnerCopy(env, b) {
    const host = await studentOf(env, b, { google: false });
    const token = String(b.accessToken || '');
    if (!token) return { ok: true, copied: 0 };
    const pending = await all(env, `SELECT e.id, e.file_id, e.file_name, l.beneficiary_email AS email
      FROM evidence e JOIN poe_links l ON lower(l.beneficiary_adm)=lower(e.adm_no) AND l.status='active' AND lower(l.host_adm)=lower(e.submitted_by_adm)
      WHERE lower(e.submitted_by_adm)=lower(?) AND e.source='drive' AND e.file_id IS NOT NULL AND e.replaced_at IS NULL
        AND e.owner_copy_at IS NULL AND COALESCE(l.beneficiary_email,'')<>'' LIMIT 10`, host.adm_no);
    let copied = 0;
    for (const r of pending) {
      try {
        const copy = await google(env, `/drive/v3/files/${encodeURIComponent(r.file_id)}/copy?fields=id`, token, { method: 'POST', body: { name: r.file_name } });
        const copyId = copy?.id;
        if (!copyId) continue;   // leave owner_copy_at null so it is retried on the host's next open
        try {
          await google(env, `/drive/v3/files/${encodeURIComponent(copyId)}/permissions?transferOwnership=true&moveToNewOwnersRoot=true&sendNotificationEmail=false&fields=id`,
            token, { method: 'POST', body: { role: 'owner', type: 'user', emailAddress: r.email } });
        } catch (e) {
          // Same-domain transfer may be switched off; share the copy with the beneficiary as an editor instead.
          try { await google(env, `/drive/v3/files/${encodeURIComponent(copyId)}/permissions?sendNotificationEmail=false&fields=id`, token, { method: 'POST', body: { role: 'writer', type: 'user', emailAddress: r.email } }); }
          catch (e2) { console.error('poeOwnerCopy share', r.id, e2.message); }
        }
        await run(env, 'UPDATE evidence SET owner_copy_at=?, owner_copy_id=? WHERE id=?', nowIso(), copyId, r.id);
        copied++;
      } catch (e) { console.error('poeOwnerCopy', r.id, e.message); }   // retried on the host's next open
    }
    return { ok: true, copied };
  },
  /** The student turned notifications on. The address comes from the browser and is only an address:
   *  nothing private is kept, and only this student's registered phone can add or remove one. */
  async pushSubscribe(env, b) {
    const t = await studentOf(env, b);
    const endpoint = String(b.endpoint || '').trim();
    // Real push services are always https; http is allowed only for localhost, which is the test harness.
    if (!/^https:\/\/\S{10,900}$/.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(endpoint)) {
      fail('That notification address does not look right');
    }
    const now = nowIso();
    await many(env,
      ['INSERT INTO push_subs (endpoint,adm_no,device_id,created_at,last_ok_at,fail_count) VALUES (?,?,?,?,?,0) ON CONFLICT(endpoint) DO UPDATE SET adm_no=excluded.adm_no, device_id=excluded.device_id, fail_count=0',
        endpoint, t.adm_no, String(b.deviceId || ''), now, now],
      // Only the newest few are kept, so changing phone or browser does not leave old addresses behind.
      ['DELETE FROM push_subs WHERE adm_no=? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE adm_no=? ORDER BY created_at DESC LIMIT ?)', t.adm_no, t.adm_no, MAX_SUBS]);
    return { ok: true, on: true };
  },
  async pushUnsubscribe(env, b) {
    const t = await studentOf(env, b);
    await run(env, 'DELETE FROM push_subs WHERE endpoint=? AND adm_no=?', String(b.endpoint || ''), t.adm_no);
    return { ok: true, on: false };
  },
  /** What to tell this student, and nothing they have already been told. `seen` marks notices read,
   *  so the same decision is never shown twice. More kinds can be added to the list later (each one
   *  carries its own `kind`), for example a warning when attendance falls below the minimum. */
  /** Messages to this student (from a trainer, the HOD, the MIS Officer or the Internal Assessment Officer), newest first;
   *  `read` marks some read. */
  async messages(env, b) {
    const t = await studentOf(env, b);
    return { ok: true, messages: await noticesFor(env, t.adm_no, 'students', b.read) };
  },
  /** The student confirms they have read a board notice (the proof their trainer/HOD can see). */
  async noticeAck(env, b) {
    const t = await studentOf(env, b);
    return ackNotice(env, b.id, t.adm_no);
  },
  async notices(env, b) {
    const t = await studentOf(env, b);
    const seen = (b.seen || []).map(String).filter(Boolean).slice(0, 50);
    if (seen.length) await run(env, `UPDATE evidence SET seen_at=? WHERE adm_no=? AND seen_at IS NULL AND id IN ${IN}`, nowIso(), t.adm_no, JSON.stringify(seen));
    const rows = await all(env, "SELECT * FROM evidence WHERE adm_no=? AND status IN ('approved','returned') AND seen_at IS NULL ORDER BY decided_at DESC LIMIT 20", t.adm_no);
    const msgs = (await noticesFor(env, t.adm_no, 'students')).filter((m) => !m.read).slice(0, 5).map((m) => ({ kind: 'message', id: m.id, title: m.title, body: m.body, from: m.from, at: m.at }));
    return { ok: true, notices: [...rows.map(noticeOut), ...msgs] };
  },
};

/* ---------- trainers, HOD and MIS ---------- */
async function myUnitPairs(env, me) {
  const loading = await all(env, `SELECT class_code, unit_code, unit_name, trainer_code FROM loading WHERE term_id=${ACTIVE_TERM}`);
  const mine = loading.filter((u) => lower(u.trainer_code) === lower(me.code));
  return { loading, pairs: new Set(mine.flatMap((u) => classParts(u.class_code).map((c) => c + '|' + u.unit_code))) };
}
const seesAll = (me) => me.roles.includes('HOD') || me.roles.includes('MIS') || me.roles.includes('IAO');
/** Only an External Assessment Officer (no other role): sees nothing but the verification work given to them. */
const visitorOnly = (me) => me.roles.length > 0 && me.roles.every((r) => r === 'EAO' || r === 'GUEST');
/** Class-units a trainer taught in any term: they can still look at that evidence, but only this term's trainer decides. */
async function everTaught(env, me) {
  const rows = await all(env, 'SELECT class_code, unit_code FROM loading WHERE trainer_code=?1 UNION SELECT class_code, unit_code FROM taught WHERE trainer_code=?1', me.code);
  return new Set(rows.flatMap((u) => classParts(u.class_code).map((c) => c + '|' + u.unit_code)));
}
async function poeList(env, b, me) {
  const { pairs: now, loading } = await myUnitPairs(env, me);
  // This term's class-units for the Class / Unit pickers (all of them for the HOD, MIS and IAO), so a unit where no one
  // has sent anything can still be opened. Already read above: no extra reads.
  const units = [], seenU = new Set();
  for (const u of loading) for (const c of classParts(u.class_code)) {
    const k = c + '|' + u.unit_code;
    if (seenU.has(k) || (!seesAll(me) && !now.has(k))) continue;
    seenU.add(k); units.push({ classCode: c, unitCode: u.unit_code, unitName: u.unit_name || u.unit_code });
  }
  const pairs = seesAll(me) ? now : new Set([...now, ...(await everTaught(env, me))]);
  const status = ['submitted', 'approved', 'returned'].includes(b.status) ? b.status : '';
  let list = [], capped = false, waiting;
  const cls = String(b.classCode || '');
  if (seesAll(me)) {
    // One class (the screen shows one class at a time): read through the class/unit index, nothing cut off. With no class
    // picked, the newest 3000 of the department, and `capped` says when older ones were left out.
    const lim = cls ? 10000 : 3000;
    list = await all(env, `SELECT * FROM evidence WHERE ${cls ? 'class_code=? AND ' : ''}${status ? 'status=? AND ' : ''}replaced_at IS NULL ORDER BY submitted_at DESC LIMIT ${lim}`,
      ...(cls ? [cls] : []), ...(status ? [status] : []));
    capped = list.length >= lim;
    // The tab's dot counts the whole department, whichever class is open (the status index keeps this cheap).
    waiting = Number((await one(env, "SELECT COUNT(*) AS n FROM evidence WHERE status='submitted' AND replaced_at IS NULL"))?.n) || 0;
  } else {
    // Only this trainer's class-units are read (through the class/unit index), a few dozen at a time.
    const keys = [...pairs].map((k) => k.split('|'));
    for (let i = 0; i < keys.length; i += 40) {
      const part = keys.slice(i, i + 40);
      const rows = await all(env, `SELECT * FROM evidence WHERE (${part.map(() => '(class_code=? AND unit_code=?)').join(' OR ')}) AND replaced_at IS NULL${status ? ' AND status=?' : ''}`,
        ...part.flat(), ...(status ? [status] : []));
      list.push(...rows);
    }
    list.sort((a, c) => String(c.submitted_at).localeCompare(String(a.submitted_at)));
  }
  // A panel member sees the approved evidence of the class-units given to them; an External Assessment Officer, only the
  // students in the sample of the ones given to them.
  if (!seesAll(me)) {
    const mineV = await all(env, "SELECT class_code, unit_code, sample, verifier, external FROM verifications WHERE lower(verifier)=lower(?) OR (lower(external)=lower(?) AND status IN ('submitted','signed'))", me.code, me.code);
    const have = new Set(list.map((r) => r.id));
    for (const v of mineV) {
      const rows = await all(env, "SELECT * FROM evidence WHERE class_code=? AND unit_code=? AND status='approved'", v.class_code, v.unit_code);
      const only = lower(v.verifier) === lower(me.code) ? null : new Set(JSON.parse(v.sample || '[]').map(lower));
      for (const r of rows) if (!have.has(r.id) && (!only || only.has(lower(r.adm_no)))) { have.add(r.id); list.push(r); }
    }
  }
  // Class roster: all active students in the class (for roster view, incl. students with no evidence yet)
  let roster = [];
  if (b.classCode) {
    roster = await all(env, "SELECT adm_no AS admNo, name, class_code AS classCode FROM trainees WHERE class_code=? AND status='active' ORDER BY name", b.classCode);
  }
  // Links into Drive: the trainer's own attendance sheet; the evidence index for the HOD and MIS Officer.
  const rep = JSON.parse((await getMeta(env, 'drive_report')) || 'null') || {};
  const sheetUrl = Object.entries(rep.sheets || {}).find(([c]) => lower(c) === lower(me.code))?.[1] || '';
  return { ok: true, evidence: list.map(evidenceOut), marks: await marksFor(env, list), mine: [...now], sheetUrl, indexUrl: seesAll(me) ? rep.indexUrl || '' : '', driveReady: !!rep.url, roster, units, capped, ...(waiting === undefined ? {} : { waiting }) };
}
/* POE Statistics: who has submitted and who has not, per class and per student. Aggregated in SQL in one
 * trip (no full evidence pull) so a department-wide view stays cheap on D1 reads. "Submitted" = a student
 * has at least one current (not replaced) evidence item in a unit. Verification: submitted = still to check,
 * approved = verified, returned = sent back. Seen by every staff role except an EAO (an external visitor). */
/* POE statistics, scoped to who is asking:
 *  - HOD / MIS / IAO: the whole department, per class (the default), and may also ask for one trainer's units
 *    (b.trainer = a staff code) or every trainer's units (b.trainer = 'all'), which is mainly for export.
 *  - a trainer: only the class-units they are loaded to teach this term, per unit - what they must review.
 * Per-unit rows carry the trainer, class and unit; each row's detail lists the roster so "not submitted" shows. */
async function poeStats(env, me, b) {
  b = b || {};
  if (!seesAll(me)) {
    const loading = await all(env, `SELECT class_code, unit_code, unit_name, trainer_code, trainer_name FROM loading WHERE term_id=${ACTIVE_TERM} AND lower(trainer_code)=lower(?)`, me.code);
    return { ok: true, scope: 'trainer', ...(await poeStatsUnits(env, loading)), generatedAt: nowIso() };
  }
  if (b.trainer) {
    const loading = b.trainer === 'all'
      ? await all(env, `SELECT class_code, unit_code, unit_name, trainer_code, trainer_name FROM loading WHERE term_id=${ACTIVE_TERM} AND trainer_code IS NOT NULL AND trainer_code<>''`)
      : await all(env, `SELECT class_code, unit_code, unit_name, trainer_code, trainer_name FROM loading WHERE term_id=${ACTIVE_TERM} AND lower(trainer_code)=lower(?)`, b.trainer);
    return { ok: true, scope: 'trainer', byTrainer: b.trainer, trainers: await trainerList(env), ...(await poeStatsUnits(env, loading)), generatedAt: nowIso() };
  }
  return { ...(await poeStatsAll(env)), trainers: await trainerList(env) };
}
/** The trainers loaded this term, for the HOD/MIS/IAO picker. */
async function trainerList(env) {
  const rows = await all(env, `SELECT DISTINCT trainer_code AS code, trainer_name AS name FROM loading WHERE term_id=${ACTIVE_TERM} AND trainer_code IS NOT NULL AND trainer_code<>'' ORDER BY trainer_name`);
  return rows.map((r) => ({ code: r.code, name: r.name || r.code }));
}
/** Per class-unit stats for a set of loading rows (one row per class-unit a trainer teaches). */
async function poeStatsUnits(env, rows) {
  if (!rows.length) return { classes: [], detail: {} };
  // All-trainers can span hundreds of class-units, so bind the classes and units as two JSON arrays (two
  // variables, not two per pair, which overflowed SQLite's ~999-variable limit) and keep only the real pairs.
  const allClasses = new Set(), allUnits = new Set(), pairKeys = new Set();
  for (const r of rows) for (const c of classParts(r.class_code)) {
    allClasses.add(c); allUnits.add(r.unit_code); pairKeys.add(lower(c) + '|' + lower(r.unit_code));
  }
  const [roster, evRaw] = await many(env,
    [`SELECT adm_no, name, class_code FROM trainees WHERE status='active' AND class_code IN (SELECT value FROM json_each(?))`, JSON.stringify([...allClasses])],
    [`SELECT class_code, unit_code, adm_no, status FROM evidence WHERE replaced_at IS NULL
        AND class_code IN (SELECT value FROM json_each(?1)) AND unit_code IN (SELECT value FROM json_each(?2))`,
      JSON.stringify([...allClasses]), JSON.stringify([...allUnits])]);
  const ev = evRaw.filter((e) => pairKeys.has(lower(e.class_code) + '|' + lower(e.unit_code)));
  const rosterByClass = new Map();
  for (const t of roster) { const ck = lower(t.class_code); if (!rosterByClass.has(ck)) rosterByClass.set(ck, []); rosterByClass.get(ck).push(t); }
  const cell = new Map();   // class|unit|adm -> counts
  for (const e of ev) {
    const k = lower(e.class_code) + '|' + lower(e.unit_code) + '|' + lower(e.adm_no);
    const o = cell.get(k) || { pending: 0, approved: 0, returned: 0, items: 0 };
    o.items++; if (e.status === 'submitted') o.pending++; else if (e.status === 'approved') o.approved++; else if (e.status === 'returned') o.returned++;
    cell.set(k, o);
  }
  const classes = [], detail = {};
  for (const r of rows) {
    const parts = classParts(r.class_code), seen = new Set(), rosterR = [];
    for (const c of parts) for (const t of (rosterByClass.get(lower(c)) || [])) { if (!seen.has(lower(t.adm_no))) { seen.add(lower(t.adm_no)); rosterR.push(t); } }
    let submitted = 0, pending = 0, approved = 0, returned = 0, items = 0;
    const list = rosterR.map((t) => {
      let agg = null;
      for (const c of parts) { const e = cell.get(lower(c) + '|' + lower(r.unit_code) + '|' + lower(t.adm_no)); if (e) { agg = agg || { pending: 0, approved: 0, returned: 0, items: 0 }; agg.pending += e.pending; agg.approved += e.approved; agg.returned += e.returned; agg.items += e.items; } }
      const sub = !!agg; if (sub) { submitted++; pending += agg.pending; approved += agg.approved; returned += agg.returned; items += agg.items; }
      return { admNo: t.adm_no, name: t.name || t.adm_no, submitted: sub, units: sub ? 1 : 0, pending: agg ? agg.pending : 0, approved: agg ? agg.approved : 0, returned: agg ? agg.returned : 0, items: agg ? agg.items : 0 };
    });
    const key = [r.trainer_code || '', r.class_code, r.unit_code].join('|');
    detail[key] = list;
    classes.push({ key, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name || r.unit_code, trainerCode: r.trainer_code || '', trainerName: r.trainer_name || '',
      students: rosterR.length, submitted, notSubmitted: rosterR.length - submitted, pct: rosterR.length ? Math.round((submitted / rosterR.length) * 100) : 0,
      units: 1, items, pending, approved, returned });
  }
  classes.sort((a, b) => (a.trainerName || '').localeCompare(b.trainerName || '') || a.classCode.localeCompare(b.classCode) || String(a.unitName).localeCompare(String(b.unitName)));
  return { classes, detail };
}
async function poeStatsAll(env) {
  const [roster, ev, unitRows, classRows] = await many(env,
    ["SELECT adm_no, name, class_code FROM trainees WHERE status='active'"],
    [`SELECT class_code, adm_no, COUNT(DISTINCT unit_code) AS units,
        SUM(CASE WHEN status='submitted' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status='approved'  THEN 1 ELSE 0 END) AS approved,
        SUM(CASE WHEN status='returned'  THEN 1 ELSE 0 END) AS returned,
        COUNT(*) AS items
      FROM evidence WHERE replaced_at IS NULL GROUP BY class_code, adm_no`],
    ['SELECT class_code, COUNT(*) AS n FROM units GROUP BY class_code'],
    ['SELECT code, name, mis_class FROM classes']);
  // Each submitting student's evidence, keyed by class|adm, so the roster can be told apart from who submitted.
  const evBy = new Map();
  for (const e of ev) evBy.set(lower(e.class_code) + '|' + lower(e.adm_no), e);
  const unitsBy = new Map(unitRows.map((u) => [lower(u.class_code), u.n]));
  const classBy = new Map(classRows.map((c) => [lower(c.code), c]));
  // Build per-class totals and the per-student detail from the active roster (the "who has not submitted" list).
  const classes = new Map();
  const detail = {};
  const blank = () => ({ students: 0, submitted: 0, items: 0, pending: 0, approved: 0, returned: 0, units: 0 });
  for (const t of roster) {
    const ck = lower(t.class_code);
    if (!classes.has(ck)) classes.set(ck, { classCode: t.class_code, ...blank(), units: unitsBy.get(ck) || 0 });
    const c = classes.get(ck);
    const e = evBy.get(ck + '|' + lower(t.adm_no));
    c.students++;
    const row = { admNo: t.adm_no, name: t.name || t.adm_no, submitted: !!e,
      units: e ? e.units : 0, pending: e ? e.pending : 0, approved: e ? e.approved : 0, returned: e ? e.returned : 0, items: e ? e.items : 0 };
    if (e) { c.submitted++; c.items += e.items; c.pending += e.pending; c.approved += e.approved; c.returned += e.returned; }
    (detail[t.class_code] = detail[t.class_code] || []).push(row);
  }
  const out = [...classes.values()].map((c) => {
    const info = classBy.get(lower(c.classCode)) || {};
    return { key: c.classCode, classCode: c.classCode, misClass: info.mis_class || '', name: info.name || '',
      students: c.students, submitted: c.submitted, notSubmitted: c.students - c.submitted,
      pct: c.students ? Math.round((c.submitted / c.students) * 100) : 0,
      units: c.units, items: c.items, pending: c.pending, approved: c.approved, returned: c.returned };
  }).sort((a, b) => a.classCode.localeCompare(b.classCode));
  return { ok: true, scope: 'all', classes: out, detail, generatedAt: nowIso() };
}
async function evidenceFor(env, id, me, decide) {
  const r = await one(env, 'SELECT * FROM evidence WHERE id=?', String(id || ''));
  if (!r) fail('That submission no longer exists');
  const { pairs, loading } = await myUnitPairs(env, me);
  const key = r.class_code + '|' + r.unit_code;
  let ok = pairs.has(key) || me.roles.includes('HOD') || (!decide && (me.roles.includes('MIS') || me.roles.includes('IAO') || (await everTaught(env, me)).has(key)));
  if (!ok && !decide) ok = await verifiesEvidence(env, me, r);
  if (!ok && decide && !unitsForClass(loading.filter((u) => u.unit_code === r.unit_code), r.class_code).length) {
    // The unit is not taught this term (it has ended or pauses): the trainer who had it last decides.
    const past = (await loadingAll(env)).filter((u) => u.unit_code === r.unit_code);
    const last = unitsForClass(past, r.class_code)[0];
    ok = !!last && lower(last.trainer_code) === lower(me.code);
  }
  if (!ok) fail('Only the trainer of this unit or the HOD can do that');
  return r;
}
async function poeView(env, b, me) {
  const r = await evidenceFor(env, b.id, me, false);
  // In the student's Drive: the trainer's own Google sign-in opens it; the fingerprint shows if it changed since.
  // A panel member or an Assessment Officer it is not shared with opens it through the bridge (the backup account can read it).
  const sharedWithMe = me.roles.includes('HOD') || me.roles.includes('MIS') || (await myUnitPairs(env, me)).pairs.has(r.class_code + '|' + r.unit_code) || (await everTaught(env, me)).has(r.class_code + '|' + r.unit_code);
  if (r.source === 'drive' && sharedWithMe) return { ok: true, source: 'drive', fileId: r.file_id, fileName: r.file_name, md5: r.md5 || '', ownerEmail: r.owner_email || '' };
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  return { ok: true, driveUrl: url, fileName: r.file_name, ticket: await signTicket(env, { k: 'view', fileId: r.file_id, exp: Date.now() + 10 * 6e4 }) };
}
/** Reports in bulk: a ticket for the bridge to save this run's files in Drive (Reports / <run> / ...), good for three hours. */
async function bulkTicket(env, b, me) {
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  const run = String(b.run || todayIso()).replace(/[\/:*?"<>|]+/g, '-').slice(0, 80);
  await audit(env, me, 'reports in bulk', run);
  return { ok: true, driveUrl: url, ticket: await signTicket(env, { k: 'bulk', run, by: me.name, exp: Date.now() + EAT_OFFSET_MS }) };
}
/* ---------- Trainer POE: a trainer's own portfolio of evidence (schemes, lesson plans, papers, records) ----------
 * The attendance registers, marksheets and student evidence are gathered automatically from what the app already
 * holds; the trainer uploads the documents the app cannot know about, one per fixed checklist item, per unit or per
 * term. Files go into the trainer's own Drive folder under POE / <term> / <unit>. The HOD, MIS Officer and IAO can
 * view any trainer's portfolio; a trainer sees and fills only their own. (HOD sign-off and assessor access are later.) */
const TPOE_UNIT_SLOTS = [['scheme', 'Scheme of work'], ['plans', 'Lesson plans'], ['notes', 'Lesson notes'],
  ['papers', 'CAT / exam papers and Assessor Guides'], ['moderation', 'Moderation / validation form'], ['record', 'Record of work covered']];
const TPOE_TERM_SLOTS = [['attachment', 'Industrial attachment visit reports'], ['cpd', 'CPD certificates']];
const TPOE_SLOT_NAME = new Map([...TPOE_UNIT_SLOTS, ...TPOE_TERM_SLOTS]);
const tpoeExt = (name) => (String(name || '').match(/\.[A-Za-z0-9]{1,5}$/) || ['.pdf'])[0];
const tpoeOut = (r) => (r ? { id: r.id, slot: r.slot, classCode: r.class_code || '', unitCode: r.unit_code || '', fileName: r.file_name,
  version: r.version, uploadedBy: r.uploaded_name || r.uploaded_by || '', uploadedAt: r.uploaded_at, status: r.status || 'uploaded', note: r.note || '' } : null);
const tpoeCanSeeAll = (me) => seesAll(me);
/** The grants that still let an External Assessment Officer in: not revoked, not past their day. */
async function tpoeGrantsActive(env, eaoCode) {
  return all(env, 'SELECT * FROM tpoe_grant WHERE lower(eao_code)=lower(?) AND revoked_at IS NULL AND expires > ?', eaoCode, nowIso());
}
/** Which trainers those grants cover: {all} for the whole department, else a set of codes. */
function tpoeGrantTrainers(grants) {
  const set = new Set(); let all = false;
  for (const g of grants) for (const c of JSON.parse(g.trainers || '[]')) { if (c === '*') all = true; else set.add(lower(c)); }
  return { all, set };
}
/** Who may see one trainer's portfolio, and whether they may upload: the trainer themselves, the office, or an
 *  External Assessment Officer while a grant for them is still live. */
async function tpoeAccess(env, me, trainer) {
  if (tpoeCanSeeAll(me)) return { view: true, upload: false };
  if (me.roles.includes('TRAINER') && lower(me.code) === lower(trainer)) return { view: true, upload: true };
  if (me.roles.includes('EAO')) { const g = tpoeGrantTrainers(await tpoeGrantsActive(env, me.code)); if (g.all || g.set.has(lower(trainer))) return { view: true, upload: false, assessor: true }; }
  return { view: false, upload: false };
}
/** This term's sign-off for one trainer's portfolio, or null. */
async function tpoeSignoffOf(env, termId, trainer) {
  const r = await one(env, 'SELECT * FROM trainer_poe_signoff WHERE term_id=? AND lower(trainer_code)=lower(?)', termId, trainer);
  return r && r.status === 'signed' ? { by: r.hod_name || r.hod_code, at: r.at, note: r.note || '' } : null;
}
/** A change to the portfolio after the HOD signed it off takes the sign-off back (the record says why). */
async function tpoeWithdrawSignoff(env, termId, trainer, why) {
  const had = await one(env, "SELECT 1 FROM trainer_poe_signoff WHERE term_id=? AND lower(trainer_code)=lower(?) AND status='signed'", termId, trainer);
  if (had) await run(env, "UPDATE trainer_poe_signoff SET status='withdrawn', note=?, at=? WHERE term_id=? AND lower(trainer_code)=lower(?)", why, nowIso(), termId, trainer);
}

/** The trainer POE page for one trainer: the fixed checklist, each slot's current file, and what the app has gathered. */
async function tpoeList(env, b, me) {
  const term = await activeTerm(env);
  const slots = { unit: TPOE_UNIT_SLOTS.map(([k, l]) => ({ slot: k, label: l })), term: TPOE_TERM_SLOTS.map(([k, l]) => ({ slot: k, label: l })) };
  // Who this person may look at: the office sees everyone; a trainer, only themselves; an assessor, the trainers granted.
  const assessorOnly = me.roles.includes('EAO') && !tpoeCanSeeAll(me) && !me.roles.includes('TRAINER');
  let picker = null;
  if (tpoeCanSeeAll(me)) {
    picker = (await all(env, "SELECT code, name FROM staff WHERE active=1 AND roles LIKE '%TRAINER%' ORDER BY name")).map((s) => ({ code: s.code, name: s.name }));
  } else if (assessorOnly) {
    const g = tpoeGrantTrainers(await tpoeGrantsActive(env, me.code));
    const staff = await all(env, "SELECT code, name FROM staff WHERE active=1 AND roles LIKE '%TRAINER%' ORDER BY name");
    picker = staff.filter((s) => g.all || g.set.has(lower(s.code))).map((s) => ({ code: s.code, name: s.name }));
    if (!picker.length) fail('Your assessor access has ended or covers no trainers. Ask the HOD or MIS Officer.');
  }
  const trainer = (tpoeCanSeeAll(me) || assessorOnly) ? String(b.trainer || '') : me.code;
  if (picker && !trainer) return { ok: true, slots, trainers: picker, canUpload: false, assessor: assessorOnly, term: term ? { id: term.id, name: term.name } : null };
  const access = await tpoeAccess(env, me, trainer);
  if (!access.view) fail('You do not have access to this trainer\'s POE');
  const who = await getStaff(env, trainer);
  if (!who) fail('No such trainer');
  const canUpload = access.upload;
  if (access.assessor) await audit(env, me, 'assessor viewed POE', `${who.name} (${who.code})`);
  if (!term) return { ok: true, slots, trainer: { code: who.code, name: who.name }, canUpload, assessor: !!access.assessor, term: null, units: [], termFiles: {}, signoff: null, complete: { done: 0, total: 0, pct: 0 } };
  // The trainer's units this term, each as its own checklist; a class taught jointly is one row.
  const loading = await all(env, 'SELECT DISTINCT class_code, unit_code, unit_name FROM loading WHERE term_id=? AND lower(trainer_code)=lower(?) ORDER BY class_code, unit_name', term.id, trainer);
  const files = await all(env, 'SELECT * FROM trainer_poe WHERE term_id=? AND lower(trainer_code)=lower(?) AND replaced_at IS NULL', term.id, trainer);
  const tools = await all(env, 'SELECT * FROM tools WHERE term_id=? AND lower(trainer_code)=lower(?) ORDER BY kind, week, part DESC', term.id, trainer);
  const fileAt = (cls, unit, slot, name) => tpoeOut(files.find((f) => (f.class_code || '') === (cls || '') && (f.unit_code || '') === (unit || '') && f.slot === slot))
    || (unit ? toolSlot(tools.filter((t) => sameUnit(t, unit, name) && readJson(t.classes, []).includes(cls)), slot, cls) : null);
  // What the app already holds, per unit: register submitted/approved, marksheet stage, student evidence counts.
  const [sign, msheets, ev] = await many(env,
    ['SELECT class_code, unit_code, status FROM signoffs WHERE term_id=? AND lower(trainer_code)=lower(?)', term.id, trainer],
    ['SELECT class_code, unit_code, status FROM marksheets'],
    ["SELECT class_code, unit_code, status, COUNT(*) n FROM evidence WHERE replaced_at IS NULL GROUP BY class_code, unit_code, status"]);
  const msBy = new Map(msheets.map((m) => [lower(m.class_code + '|' + m.unit_code), m.status]));
  const signBy = new Map(sign.map((s) => [lower(s.class_code + '|' + s.unit_code), s.status]));
  const evBy = (cls, unit) => { const o = { submitted: 0, approved: 0, returned: 0 };
    for (const r of ev) if (classParts(r.class_code).some((c) => lower(c) === lower(cls)) && lower(r.unit_code) === lower(unit)) o[r.status] = (o[r.status] || 0) + Number(r.n); return o; };
  const units = loading.map((u) => ({ classCode: u.class_code, unitCode: u.unit_code, unitName: u.unit_name || u.unit_code,
    files: Object.fromEntries(TPOE_UNIT_SLOTS.map(([k]) => [k, fileAt(u.class_code, u.unit_code, k, u.unit_name)])),
    auto: { register: signBy.get(lower(u.class_code + '|' + u.unit_code)) || '', marksheet: msBy.get(lower(u.class_code + '|' + u.unit_code)) || '', evidence: evBy(u.class_code, u.unit_code) } }));
  const termFiles = Object.fromEntries(TPOE_TERM_SLOTS.map(([k]) => [k, fileAt('', '', k)]));
  const total = units.length * TPOE_UNIT_SLOTS.length + TPOE_TERM_SLOTS.length;
  const done = units.reduce((n, u) => n + Object.values(u.files).filter(Boolean).length, 0) + Object.values(termFiles).filter(Boolean).length;
  const rep = JSON.parse((await getMeta(env, 'drive_report')) || 'null') || {};
  const sheetUrl = Object.entries(rep.sheets || {}).find(([c]) => lower(c) === lower(trainer))?.[1] || '';
  const signoff = await tpoeSignoffOf(env, term.id, trainer);
  return { ok: true, slots, trainer: { code: who.code, name: who.name }, canUpload, assessor: !!access.assessor, term: { id: term.id, name: term.name },
    units, termFiles, sheetUrl, signoff, complete: { done, total, pct: total ? Math.round((done / total) * 100) : 0 } };
}
/** The HOD signs off a trainer's portfolio for the term (name and date kept). An empty checklist cannot be signed. */
async function tpoeSign(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const trainer = String(b.trainer || '');
  const who = await getStaff(env, trainer);
  if (!who) fail('No such trainer');
  if (b.undo) { await run(env, 'DELETE FROM trainer_poe_signoff WHERE term_id=? AND lower(trainer_code)=lower(?)', term.id, trainer);
    await audit(env, me, 'POE sign-off removed', `${who.name} (${who.code})`); return { ok: true, signoff: null }; }
  const n = await one(env, 'SELECT COUNT(*) c FROM trainer_poe WHERE term_id=? AND lower(trainer_code)=lower(?) AND replaced_at IS NULL', term.id, trainer);
  const inTools = Number(n?.c) ? n : await one(env, 'SELECT COUNT(*) c FROM tools WHERE term_id=? AND lower(trainer_code)=lower(?)', term.id, trainer);
  if (!Number(inTools?.c)) fail('There is nothing uploaded to sign off yet');
  const now = nowIso();
  await run(env, `INSERT INTO trainer_poe_signoff (term_id,trainer_code,status,hod_code,hod_name,note,at) VALUES (?,?,'signed',?,?,?,?)
    ON CONFLICT(term_id,trainer_code) DO UPDATE SET status='signed', hod_code=excluded.hod_code, hod_name=excluded.hod_name, note=excluded.note, at=excluded.at`,
  term.id, trainer, me.code, me.name, String(b.note || '').slice(0, 500), now);
  await audit(env, me, 'POE signed off', `${who.name} (${who.code})`);
  return { ok: true, signoff: { by: me.name, at: now, note: String(b.note || '') } };
}
/** HOD or MIS Officer: give an External Assessment Officer time-limited access to one, some or all trainers' POE. */
async function tpoeGrant(env, b, me) {
  const eao = await getStaff(env, String(b.eao || ''));
  if (!eao || !hasRole(eao.roles, 'EAO')) fail('Choose an External Assessment Officer');
  const all0 = b.allTrainers || (Array.isArray(b.trainers) && b.trainers.includes('*'));
  const trainers = all0 ? ['*'] : [...new Set((b.trainers || []).map(String).filter(Boolean))];
  if (!trainers.length) fail('Choose at least one trainer, or all of them');
  const days = Math.min(30, Math.max(1, Number(b.days) || 2));
  const expires = new Date(Date.now() + days * 864e5).toISOString();
  const id = crypto.randomUUID();
  await run(env, 'INSERT INTO tpoe_grant (id,eao_code,eao_name,trainers,granted_by,granted_name,at,expires) VALUES (?,?,?,?,?,?,?,?)',
    id, eao.code, eao.name, JSON.stringify(trainers), me.code, me.name, nowIso(), expires);
  await audit(env, me, 'assessor access granted', `${eao.name} (${eao.code}) - ${all0 ? 'all trainers' : trainers.join(', ')} - until ${expires.slice(0, 10)}`);
  return { ok: true, grant: tpoeGrantOut({ id, eao_code: eao.code, eao_name: eao.name, trainers: JSON.stringify(trainers), granted_name: me.name, at: nowIso(), expires }) };
}
const tpoeGrantOut = (g) => ({ id: g.id, eao: g.eao_code, eaoName: g.eao_name, trainers: JSON.parse(g.trainers || '[]'), by: g.granted_name || g.granted_by || '',
  at: g.at, expires: g.expires, active: !g.revoked_at && g.expires > nowIso(), revokedAt: g.revoked_at || '' });
/** The assessor-access panel: who can be given access, the trainers to choose, and the grants in force. */
async function tpoeGrants(env, b, me) {
  const [eaos, trainers, grants] = await many(env,
    ["SELECT code, name FROM staff WHERE active=1 AND roles LIKE '%EAO%' ORDER BY name"],
    ["SELECT code, name FROM staff WHERE active=1 AND roles LIKE '%TRAINER%' ORDER BY name"],
    ['SELECT * FROM tpoe_grant ORDER BY at DESC LIMIT 100']);
  return { ok: true, eaos: eaos.map((s) => ({ code: s.code, name: s.name })), trainers: trainers.map((s) => ({ code: s.code, name: s.name })),
    grants: grants.map(tpoeGrantOut) };
}
/** HOD or MIS Officer ends an assessor's access early. */
async function tpoeRevoke(env, b, me) {
  const g = await one(env, 'SELECT * FROM tpoe_grant WHERE id=?', String(b.id || ''));
  if (!g) fail('That access grant no longer exists');
  await run(env, 'UPDATE tpoe_grant SET revoked_at=? WHERE id=?', nowIso(), g.id);
  await audit(env, me, 'assessor access revoked', `${g.eao_name} (${g.eao_code})`);
  return { ok: true };
}
/** A trainer asks for a ticket to upload one checklist item to their own Drive folder, through the bridge. */
async function tpoeTicket(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const slot = String(b.slot || '');
  if (!TPOE_SLOT_NAME.has(slot)) fail('Unknown checklist item');
  const termSlot = TPOE_TERM_SLOTS.some(([k]) => k === slot);
  const cls = termSlot ? '' : String(b.classCode || ''), unit = termSlot ? '' : String(b.unitCode || '');
  let unitName = '';
  if (!termSlot) {
    const row = await one(env, 'SELECT unit_name FROM loading WHERE term_id=? AND lower(trainer_code)=lower(?) AND class_code=? AND unit_code=?', term.id, me.code, cls, unit);
    if (!row) fail('That unit is not in your loading this term');
    unitName = row.unit_name || unit;
  }
  if (Number(b.bytes) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB.');
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  const prev = await one(env, 'SELECT MAX(version) v FROM trainer_poe WHERE term_id=? AND lower(trainer_code)=lower(?) AND class_code=? AND unit_code=? AND slot=?', term.id, me.code, cls, unit, slot);
  const v = (Number(prev?.v) || 0) + 1;
  const label = TPOE_SLOT_NAME.get(slot), ext = tpoeExt(b.name);
  const fileName = `${safeName(label)} - v${v}${ext}`;
  const folders = ['POE', safeName(term.name), termSlot ? 'General' : safeName(`${unit} ${unitName}`)];
  const self = await getStaff(env, me.code);
  const ticket = await signTicket(env, { k: 'tup', id: crypto.randomUUID(), trainer: { code: me.code, name: me.name, folder: self?.drive_folder || '' },
    term: term.id, cls, unit, unitName, slot, v, name: fileName, folders, bytes: Number(b.bytes) || 0, exp: Date.now() + 6 * 3600e3 });
  return { ok: true, ticket, driveUrl: url, fileName, version: v };
}
/** The bridge saved the file and signed what it saved; record it, and retire any earlier version of the same item. */
async function tpoeDone(env, b, me) {
  const t = await readTicket(env, b.ticket, 'tup', { late: true });
  if (lower(t.trainer.code) !== lower(me.code)) fail('That ticket is for another trainer');
  if ((await hmacHex(`done|${t.id}|${b.fileId}|${b.version}|${b.fileName}`, bridgeSecret(env))) !== b.sig) fail('The Drive bridge did not confirm this file');
  const now = nowIso(), v = Number(b.version) || t.v;
  await run(env, `INSERT INTO trainer_poe (id,term_id,trainer_code,trainer_name,class_code,unit_code,unit_name,slot,file_id,file_name,mime,bytes,version,uploaded_by,uploaded_name,uploaded_at,status,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'uploaded',?) ON CONFLICT(id) DO NOTHING`,
  t.id, t.term, t.trainer.code, t.trainer.name, t.cls, t.unit, t.unitName, t.slot, String(b.fileId), String(b.fileName), String(b.mime || ''), t.bytes, v, me.code, me.name, now, now);
  await run(env, 'UPDATE trainer_poe SET replaced_at=?, updated_at=? WHERE term_id=? AND lower(trainer_code)=lower(?) AND class_code=? AND unit_code=? AND slot=? AND version<? AND replaced_at IS NULL',
    now, now, t.term, t.trainer.code, t.cls, t.unit, t.slot, v);
  await tpoeWithdrawSignoff(env, t.term, t.trainer.code, `${me.name} changed the portfolio after sign-off (${t.slot}${t.unit ? ' ' + t.unit : ''})`);
  await audit(env, me, 'trainer POE upload', `${t.slot}${t.unit ? ' ' + t.unit : ''} v${v}`);
  return { ok: true, file: tpoeOut(await one(env, 'SELECT * FROM trainer_poe WHERE id=?', t.id)) };
}
/** A view ticket for one trainer POE file: the trainer who owns it, the office, or a granted assessor. */
async function tpoeView(env, b, me) {
  const r = await one(env, 'SELECT * FROM trainer_poe WHERE id=?', String(b.id || ''));
  if (!r || r.replaced_at) fail('That file is no longer the current one');
  const access = await tpoeAccess(env, me, r.trainer_code);
  if (!access.view) fail('Only this trainer, the office or a granted assessor can open it');
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  return { ok: true, driveUrl: url, fileName: r.file_name, ticket: await signTicket(env, { k: 'view', fileId: r.file_id, exp: Date.now() + 10 * 6e4 }) };
}
/** A trainer removes a checklist item they uploaded (it drops off the portfolio; the Drive file stays in their folder). */
async function tpoeDelete(env, b, me) {
  const r = await one(env, 'SELECT * FROM trainer_poe WHERE id=?', String(b.id || ''));
  if (!r || r.replaced_at) return { ok: true };
  if (lower(r.trainer_code) !== lower(me.code)) fail('Only the trainer who uploaded it can remove it');
  const now = nowIso();
  await run(env, 'UPDATE trainer_poe SET replaced_at=?, updated_at=? WHERE id=?', now, now, r.id);
  await tpoeWithdrawSignoff(env, r.term_id, r.trainer_code, `${me.name} removed ${r.slot}${r.unit_code ? ' ' + r.unit_code : ''} after sign-off`);
  await audit(env, me, 'trainer POE removed', `${r.slot}${r.unit_code ? ' ' + r.unit_code : ''} v${r.version}`);
  return { ok: true };
}
/* ---------- Tools: learning plans, session plans, CATs and practicals ----------
 * The trainer's device makes the cover page and saves the finished file in the trainer's own Google Drive
 * (The Ark / Teaching Tools / <term> / <unit> / ...). The server keeps the list, checks each file with Google itself,
 * and holds the Internal Assessment Officer's decision. One row for each document; a paper made for several classes
 * has one file for each class. Only the trainer, the HOD, the MIS Officer, the Internal Assessment Officer and an
 * External Assessment Officer with access can open them. */
const TOOL_KINDS = new Map([['lp', 'Learning plan'], ['sp', 'Session plan'], ['c1', 'CAT 1'], ['c2', 'CAT 2'], ['c3', 'CAT 3'], ['c4', 'Supplementary CAT'],
  ['p1', 'Practical Assessment 1'], ['p2', 'Practical Assessment 2'], ['p3', 'Practical Assessment 3']]);
const isPaper = (kind) => /^[cp]\d$/.test(kind);
const toolPart = (kind, part) => (kind[0] === 'c' ? (part === 't' ? 'Candidate Tool' : 'Assessor Guide') : (part === 't' ? 'Practical Assessment Tool' : 'Observation checklist'));
const partWords = (kind, part) => (kind[0] === 'c' || part === 't' ? toolPart(kind, part) : lower(toolPart(kind, part)));   // in the middle of a sentence
const toolLabel = (r) => (r.kind === 'sp' ? `Session plan - Week ${r.week}` : TOOL_KINDS.get(r.kind) + (isPaper(r.kind) ? ' - ' + toolPart(r.kind, r.part) : ''));
const unitKey = (code, name) => lower(`${String(code || '').trim()}|${String(name || code || '').replace(/\s+/g, ' ').trim()}`);
const sameUnit = (r, code, name) => unitKey(r.unit_code, r.unit_name) === unitKey(code, name);
const toolOut = (r) => ({ id: r.id, kind: r.kind, part: r.part, week: r.week || 0, label: toolLabel(r), classes: readJson(r.classes, []), details: readJson(r.details, {}), version: r.version, at: r.uploaded_at,
  files: readJson(r.files, []).map((f) => ({ cls: f.cls, id: f.id, name: f.name, mime: f.mime, bytes: f.bytes, backedUp: !!f.archive })) });
const toolCheckOut = (c) => ({ status: c.status, note: c.note || '', sentAt: c.sent_at || '', by: c.by_name || '', at: c.at || '' });

/** A trainer's units this term: a unit taught to several classes is one, with all its classes. */
async function toolUnits(env, termId, trainer) {
  const rows = await all(env, 'SELECT DISTINCT class_code, unit_code, unit_name FROM loading WHERE term_id=? AND lower(trainer_code)=lower(?) ORDER BY unit_name, class_code', termId, trainer), kinds = await unitKinds(env);
  const out = new Map();
  for (const r of rows) {
    const k = unitKey(r.unit_code, r.unit_name), u = out.get(k) || { key: k, code: r.unit_code, name: r.unit_name || r.unit_code, classes: [] };
    if (!u.classes.includes(r.class_code)) u.classes.push(r.class_code);
    out.set(k, u);
  }
  return [...out.values()].map((u) => { const type = typeForAll(kinds, u.classes, u.code); return type ? { ...u, type } : u; });
}
/** One of my units, or a refusal. */
async function myToolUnit(env, me, b) {
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const u = (await toolUnits(env, term.id, me.code)).find((x) => x.key === String(b.unit || ''));
  if (!u) fail('That unit is not in your loading this term');
  return { term, u };
}
const checkId = (termId, trainer, key, kind) => [termId, lower(trainer), key, kind].join('|');

/** One trainer's tools, or (for the office, with no trainer chosen) every trainer with how much is in. */
async function toolsList(env, b, me) {
  const term = await activeTerm(env), office = tpoeCanSeeAll(me);
  if (!term) return { ok: true, term: null, units: [] };
  const termOut = { id: term.id, name: term.name || term.duration || '', series: term.series || '' };
  if (b.all) {
    if (!office) fail('Only the office can see every trainer');
    const [load, files, checks] = await many(env, ['SELECT DISTINCT trainer_code, trainer_name, class_code, unit_code, unit_name FROM loading WHERE term_id=?', term.id],
      ['SELECT trainer_code, unit_code, unit_name, kind, part FROM tools WHERE term_id=?', term.id], ['SELECT trainer_code, status FROM tool_checks WHERE term_id=?', term.id]);
    const by = new Map(), kinds = await unitKinds(env), papers = new Map();   // papers: whether each trainer's unit has practicals
    for (const r of load) {
      if (!r.trainer_code) continue;
      const k = lower(r.trainer_code), t = by.get(k) || { code: r.trainer_code, name: r.trainer_name || r.trainer_code, units: new Map(), have: new Set(), sent: 0, approved: 0, returned: 0 };
      const uk = unitKey(r.unit_code, r.unit_name); t.units.set(uk, [...(t.units.get(uk) || []), r.class_code]); by.set(k, t);
      papers.set(k + '|' + uk, typeForAll(kinds, t.units.get(uk), r.unit_code) !== 'T');
    }
    const wanted = (r) => r.kind !== 'c4' && (r.kind[0] !== 'p' || papers.get(lower(r.trainer_code) + '|' + unitKey(r.unit_code, r.unit_name)));
    for (const r of files) if (wanted(r)) by.get(lower(r.trainer_code))?.have.add(unitKey(r.unit_code, r.unit_name) + '|' + r.kind + r.part);
    for (const r of checks) { const t = by.get(lower(r.trainer_code)); if (t && r.status in t) t[r.status]++; }
    return { ok: true, term: termOut, trainers: [...by.values()].map((t) => ({ code: t.code, name: t.name, units: t.units.size, of: [...t.units.keys()].reduce((n, uk) => n + (papers.get(lower(t.code) + '|' + uk) ? 14 : 8), 0), done: [...t.have].filter((h) => t.units.has(h.slice(0, h.lastIndexOf('|')))).length,
      sent: t.sent, approved: t.approved, returned: t.returned })).sort((a, z) => a.name.localeCompare(z.name)) };
  }
  const trainer = String(b.trainer || me.code), own = lower(trainer) === lower(me.code);
  if (!own && !(await tpoeAccess(env, me, trainer)).view) fail('You cannot see that trainer\'s tools');
  const who = own ? me : await getStaff(env, trainer);
  if (!who) fail('No such trainer');
  const units = await toolUnits(env, term.id, trainer);
  const [rows, checks] = await many(env, ['SELECT * FROM tools WHERE term_id=? AND lower(trainer_code)=lower(?) ORDER BY week', term.id, trainer],
    ['SELECT * FROM tool_checks WHERE term_id=? AND lower(trainer_code)=lower(?)', term.id, trainer]);
  return { ok: true, term: termOut, trainer: { code: who.code, name: who.name }, canUpload: own && me.roles.includes('TRAINER'),
    units: units.map((u) => ({ ...u, files: rows.filter((r) => sameUnit(r, u.code, u.name)).map(toolOut),
      checks: Object.fromEntries(checks.filter((c) => sameUnit(c, u.code, u.name)).map((c) => [c.kind, toolCheckOut(c)])) })) };
}
/** The number on the Tools tab: waiting for the Internal Assessment Officer, and returned to me. */
async function toolsCount(env, me) {
  const term = await activeTerm(env);
  if (!term) return { ok: true, check: 0, returned: 0 };
  const [w, r] = await many(env, ["SELECT COUNT(*) n FROM tool_checks WHERE term_id=? AND status='sent'", term.id],
    ["SELECT COUNT(*) n FROM tool_checks WHERE term_id=? AND status='returned' AND lower(trainer_code)=lower(?)", term.id, me.code]);
  return { ok: true, check: me.roles.includes('IAO') ? w[0]?.n || 0 : 0, returned: r[0]?.n || 0 };
}
/** The device saved the files in the trainer's Drive: check each with Google and keep the list. A new or changed paper needs approval again. */
async function toolSave(env, b, me) {
  const { term, u } = await myToolUnit(env, me, b);
  const kind = String(b.kind || ''), paper = isPaper(kind), part = paper ? String(b.part || '') : 'f';
  if (!TOOL_KINDS.has(kind) || (paper && part !== 't' && part !== 'g')) fail('Unknown document');
  const week = kind === 'sp' ? Number(b.week) : 0;
  if (kind === 'sp' && !(Number.isInteger(week) && week >= 1 && week <= TERM_WEEKS)) fail(`Choose a week from 1 to ${TERM_WEEKS}`);
  const classes = paper ? u.classes.filter((c) => (b.classes || []).includes(c)) : u.classes;
  if (!classes.length) fail('Choose at least one class');
  const want = paper ? classes : [''], given = Array.isArray(b.files) ? b.files : [];
  const text = (v, n) => String(v || '').replace(/\r/g, '').split('\n').map((x) => x.trim()).filter(Boolean).join('\n').slice(0, n);
  const d = b.details || {}, pages = (v) => Math.min(9, Math.max(0, Number(v) || 0));
  const details = paper ? { time: text(d.time, 40), ins: text(d.ins, 2000), res: text(d.res, 2000), lead: pages(d.lead), tail: pages(d.tail) } : {};
  const id = [checkId(term.id, me.code, u.key, kind), part, week].join('|');
  const old = await one(env, 'SELECT * FROM tools WHERE id=?', id), had = readJson(old?.files, []);
  const files = [];
  for (const cls of want) {
    const g = given.find((x) => String(x.cls || '') === cls);
    if (!g?.id) fail('A file is missing. Try again.');
    const f = await google(env, `/drive/v3/files/${encodeURIComponent(String(g.id))}?fields=id,name,mimeType,size,md5Checksum,trashed,ownedByMe,owners(emailAddress)`, b.accessToken);
    if (f.trashed) fail('That file is in the bin in Google Drive');
    if (!f.ownedByMe || !okDomain(env, lower(f.owners?.[0]?.emailAddress || ''))) fail('The file must be in your own college Google Drive');
    if (Number(f.size) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB');
    const same = had.find((x) => x.id === f.id && x.md5 === f.md5Checksum);
    files.push({ cls, id: f.id, name: f.name || '', mime: f.mimeType || '', bytes: Number(f.size) || 0, md5: f.md5Checksum || '', ...(same?.archive ? { archive: same.archive } : {}) });
  }
  const now = nowIso();
  await many(env, [`INSERT INTO tools (id,term_id,trainer_code,trainer_name,unit_code,unit_name,kind,part,week,classes,details,files,version,uploaded_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
      ON CONFLICT(id) DO UPDATE SET classes=excluded.classes, details=excluded.details, files=excluded.files, version=tools.version+1, uploaded_at=excluded.uploaded_at, updated_at=excluded.updated_at`,
  id, term.id, me.code, me.name, u.code, u.name, kind, part, week, JSON.stringify(classes), JSON.stringify(details), JSON.stringify(files), now, now],
  paper && ['DELETE FROM tool_checks WHERE id=?', checkId(term.id, me.code, u.key, kind)]);
  const row = await one(env, 'SELECT * FROM tools WHERE id=?', id);
  await tpoeWithdrawSignoff(env, term.id, me.code, `${me.name} changed ${toolLabel(row)} ${u.code} after sign-off`);
  await audit(env, me, 'tools upload', `${u.code} ${toolLabel(row)} v${row.version} (${classes.join(', ')})`);
  // Files no longer used (a class was unticked): the device puts them in the trainer's own bin.
  return { ok: true, file: toolOut(row), unused: had.filter((x) => !files.some((f) => f.id === x.id)).map((x) => x.id) };
}
const myTool = async (env, b, me) => {
  const r = await one(env, 'SELECT * FROM tools WHERE id=?', String(b.id || ''));
  if (r && lower(r.trainer_code) !== lower(me.code)) fail('Only the trainer who uploaded it can do that');
  return r;
};
async function toolRemove(env, b, me) {
  const r = await myTool(env, b, me);
  if (!r) return { ok: true, unused: [] };
  await many(env, ['DELETE FROM tools WHERE id=?', r.id], isPaper(r.kind) && ['DELETE FROM tool_checks WHERE id=?', checkId(r.term_id, r.trainer_code, unitKey(r.unit_code, r.unit_name), r.kind)]);
  await tpoeWithdrawSignoff(env, r.term_id, r.trainer_code, `${me.name} removed ${toolLabel(r)} ${r.unit_code} after sign-off`);
  await audit(env, me, 'tools removed', `${r.unit_code} ${toolLabel(r)} v${r.version}`);
  return { ok: true, unused: readJson(r.files, []).map((f) => f.id) };
}
/** Sends one CAT or practical, with its marking part, to the Internal Assessment Officer. */
async function toolSend(env, b, me) {
  const { term, u } = await myToolUnit(env, me, b), kind = String(b.kind || '');
  if (!isPaper(kind)) fail('Only CATs and practical assessments are sent for approval');
  const id = checkId(term.id, me.code, u.key, kind);
  const [rows, had] = await many(env, ['SELECT * FROM tools WHERE id IN (?,?)', `${id}|t|0`, `${id}|g|0`], ['SELECT status FROM tool_checks WHERE id=?', id]);
  const t = rows.find((r) => r.part === 't'), g = rows.find((r) => r.part === 'g');
  if (!t || !g) fail(`Upload the ${partWords(kind, t ? 'g' : 't')} first`);
  const odd = readJson(t.classes, []).filter((c) => !readJson(g.classes, []).includes(c)), odd2 = readJson(g.classes, []).filter((c) => !readJson(t.classes, []).includes(c));
  if (odd.length || odd2.length) fail(`The ${partWords(kind, odd.length ? 'g' : 't')} is not for ${(odd.length ? odd : odd2).join(', ')} yet. Tick the same classes on both.`);
  if (had[0]?.status === 'approved') fail('This is approved already');
  await run(env, `INSERT INTO tool_checks (id,term_id,trainer_code,unit_code,unit_name,kind,status,note,sent_at) VALUES (?,?,?,?,?,?,'sent','',?)
    ON CONFLICT(id) DO UPDATE SET status='sent', note='', sent_at=excluded.sent_at, by_code=NULL, by_name=NULL, at=NULL`, id, term.id, me.code, u.code, u.name, kind, nowIso());
  await audit(env, me, 'tools sent for approval', `${u.code} ${TOOL_KINDS.get(kind)}`);
  return { ok: true, check: toolCheckOut(await one(env, 'SELECT * FROM tool_checks WHERE id=?', id)) };
}
/** Takes a paper back from the officer, while it has not been decided. */
async function toolUnsend(env, b, me) {
  const { term, u } = await myToolUnit(env, me, b), kind = String(b.kind || '');
  const done = await run(env, "DELETE FROM tool_checks WHERE id=? AND status='sent'", checkId(term.id, me.code, u.key, kind));
  if (!done.meta?.changes) fail('The officer has decided on this already. Refresh to see it.');
  await audit(env, me, 'tools taken back', `${u.code} ${TOOL_KINDS.get(kind)}`);
  return { ok: true };
}
/** What waits for the Internal Assessment Officer, oldest first. */
async function toolsQueue(env) {
  const term = await activeTerm(env);
  if (!term) return { ok: true, items: [] };
  const [checks, rows] = await many(env, ["SELECT * FROM tool_checks WHERE term_id=? AND status='sent' ORDER BY sent_at", term.id],
    ["SELECT * FROM tools WHERE term_id=? AND part IN ('t','g')", term.id]);
  const [load, kinds] = [await all(env, 'SELECT DISTINCT class_code, unit_code, trainer_code FROM loading WHERE term_id=?', term.id), await unitKinds(env)];
  const typeOf = (c) => typeForAll(kinds, load.filter((r) => lower(r.unit_code) === lower(c.unit_code) && lower(r.trainer_code) === lower(c.trainer_code)).map((r) => r.class_code), c.unit_code);
  return { ok: true, items: checks.map((c) => { const mine = rows.filter((r) => r.id === `${c.id}|t|0` || r.id === `${c.id}|g|0`);
    return { id: c.id, kind: c.kind, type: typeOf(c), unitCode: c.unit_code, unitName: c.unit_name, trainer: mine[0]?.trainer_name || c.trainer_code, sentAt: c.sent_at, files: mine.sort((a, z) => z.part.localeCompare(a.part)).map(toolOut) }; }) };
}
async function toolDecide(env, b, me) {
  const c = await one(env, 'SELECT * FROM tool_checks WHERE id=?', String(b.id || '')), note = String(b.note || '').trim().slice(0, 1000);
  if (!c || c.status !== 'sent' || c.sent_at !== b.sentAt) fail('The trainer changed this after you opened it. Refresh and look again.');
  if (!b.approve && !note) fail('Say what needs to change');
  const done = await run(env, "UPDATE tool_checks SET status=?, note=?, by_code=?, by_name=?, at=? WHERE id=? AND status='sent' AND sent_at=?", b.approve ? 'approved' : 'returned', b.approve ? '' : note, me.code, me.name, nowIso(), c.id, c.sent_at);
  if (!done.meta?.changes) fail('The trainer changed this after you opened it. Refresh and look again.');
  await audit(env, me, b.approve ? 'tools approved' : 'tools returned', `${c.trainer_code} ${c.unit_code} ${TOOL_KINDS.get(c.kind)}${b.approve ? '' : ': ' + note.slice(0, 200)}`);
  return { ok: true };
}
/** An address, good for ten minutes, that sends one file. The server fetches it from the trainer's Drive, so nothing is shared there. */
async function toolOpen(env, b, me) {
  const r = await one(env, 'SELECT * FROM tools WHERE id=?', String(b.id || ''));
  if (!r) fail('That document is no longer there');
  if (lower(r.trainer_code) !== lower(me.code) && !(await tpoeAccess(env, me, r.trainer_code)).view) fail('Only this trainer, the office or an assessor with access can open it');
  const files = readJson(r.files, []), f = files.find((x) => x.cls === String(b.cls || '')) || files[0];
  if (!f) fail('That document is no longer there');
  const tok = await googleToken(env, 'staff', r.trainer_code);
  if (tok.ok) {
    let m = null; try { m = await google(env, `/drive/v3/files/${encodeURIComponent(f.id)}?fields=md5Checksum,trashed`, tok.accessToken); } catch { /* the backup copy is tried below */ }
    if (m) return { ok: true, name: f.name, mime: f.mime, changed: !!(f.md5 && m.md5Checksum && f.md5 !== m.md5Checksum),
      query: 'action=toolfile&t=' + encodeURIComponent(await signPlan(env, { k: 'tool', f: f.id, w: r.trainer_code, m: f.mime, exp: Date.now() + 10 * 6e4 })) };
  }
  const url = f.archive ? await getMeta(env, 'drive_url') : '';
  if (url) return { ok: true, name: f.name, mime: f.mime, driveUrl: url, ticket: await signTicket(env, { k: 'view', fileId: f.archive, exp: Date.now() + 10 * 6e4 }) };
  return fail(lower(r.trainer_code) === lower(me.code) ? 'Connect your Google Drive first (Profile)' : `${r.trainer_name} needs to connect Google again before this can be opened`);
}
async function toolFile(env, plan) {
  const p = await readPlan(env, plan);
  if (p.k !== 'tool' || !(p.exp > Date.now())) fail('That link has expired. Open the document again.');
  const tok = await googleToken(env, 'staff', p.w);
  if (!tok.ok) fail(tok.error);
  const res = await fetch(`${env.GOOGLE_API_TEST || GOOGLE_API}/drive/v3/files/${encodeURIComponent(p.f)}?alt=media`, { headers: { Authorization: 'Bearer ' + tok.accessToken } });
  if (!res.ok) fail(res.status === 404 ? 'That file is no longer in the trainer\'s Drive' : `Google said no (${res.status}). Try again.`);
  return new Response(res.body, { headers: { 'Content-Type': p.m || 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' } });
}
/** After the bridge copied a trainer's Drive into the archive: which of their tools are in it now. */
async function toolsBackedUp(env, q) {
  const got = q.files || {}, rows = await all(env, 'SELECT id, files FROM tools WHERE lower(trainer_code)=lower(?)', String(q.trainer || '')), out = [];
  for (const r of rows) {
    const files = readJson(r.files, []); let hit = false;
    for (const f of files) if (got[f.id] && f.archive !== got[f.id]) { f.archive = got[f.id]; hit = true; }
    if (hit) out.push(['UPDATE tools SET files=? WHERE id=? AND files=?', JSON.stringify(files), r.id, r.files]);
  }
  await many(env, ...out);
  return { ok: true, marked: out.length };
}
/** What Tools already holds for one item of the Trainer POE, so nothing is uploaded twice: a learning plan counts as the
 *  scheme of work, session plans as lesson plans, and CATs and practicals that have both their parts as the papers. */
function toolSlot(rows, slot, cls) {
  const have = slot === 'scheme' ? rows.filter((r) => r.kind === 'lp') : slot === 'plans' ? rows.filter((r) => r.kind === 'sp')
    : slot === 'papers' ? rows.filter((r) => isPaper(r.kind) && rows.some((x) => x.kind === r.kind && x.part !== r.part)) : [];
  if (!have.length) return null;
  const names = [...new Set(have.map((r) => (r.kind === 'sp' ? r.week : TOOL_KINDS.get(r.kind))))];
  return { slot, classCode: cls, unitCode: have[0].unit_code, version: 1, status: 'uploaded', note: '', uploadedBy: have[0].trainer_name, uploadedAt: have.map((r) => r.uploaded_at).sort().pop(),
    fileName: slot === 'plans' ? `Session plans: week ${names.join(', ')}` : names.join(', '),
    tools: have.map((r) => ({ id: r.id, cls, label: toolLabel(r), name: (readJson(r.files, []).find((f) => !f.cls || f.cls === cls) || {}).name || '' })) };
}
/** Lists files in the trainer's archive folder (The ARK - Archive / Trainers / <trainer folder>). */
async function tarchiveList(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const trainer = String(b.trainer || me.code);
  const access = await tpoeAccess(env, me, trainer);
  if (!access.view) fail('You do not have access to this trainer\'s archive');
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  const ticket = await signTicket(env, { k: 'tarchive', id: crypto.randomUUID(), trainer: { code: trainer }, exp: Date.now() + 5 * 60 * 1000 });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'tarchiveList', ticket })
  });
  const out = await res.json();
  if (!res.ok || !out.ok) throw new Error(out.error || 'The Drive bridge did not return the file list');
  return { ok: true, files: out.files };
}
/** A trainer asks for a ticket to upload a file to their archive folder, through the bridge. */
async function tarchiveTicket(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const folder = String(b.folder || '');
  const fileName = String(b.name || '');
  if (Number(b.bytes) > MAX_EVIDENCE_BYTES) fail('That file is over 20 MB.');
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  const self = await getStaff(env, me.code);
  const ticket = await signTicket(env, { k: 'tarchive', id: crypto.randomUUID(), trainer: { code: me.code, name: me.name, folder: self?.drive_folder || '' },
    term: term.id, folders: folder ? [folder] : [], name: fileName, bytes: Number(b.bytes) || 0, exp: Date.now() + 6 * 3600e3 });
  return { ok: true, ticket, driveUrl: url };
}
/** The bridge saved the file and signed what it saved; record it (optional, for audit trail). */
async function tarchiveDone(env, b, me) {
  const t = await readTicket(env, b.ticket, 'tarchive', { late: true });
  if (lower(t.trainer.code) !== lower(me.code)) fail('That ticket is for another trainer');
  if ((await hmacHex(`done|${t.id}|${b.fileId}|${b.version}|${b.fileName}`, bridgeSecret(env))) !== b.sig) fail('The Drive bridge did not confirm this file');
  await audit(env, me, 'trainer archive upload', `${b.fileName} v${b.version}`);
  return { ok: true };
}
/** Creates a view ticket for a file in the trainer's archive folder (by Drive file ID). */
async function tarchiveView(env, b, me) {
  const fileId = String(b.fileId || '');
  if (!fileId) fail('File ID is required');
  const term = await activeTerm(env);
  if (!term) fail('There is no active term');
  const trainer = String(b.trainer || me.code);
  const access = await tpoeAccess(env, me, trainer);
  if (!access.view) fail('You do not have access to this trainer\'s archive');
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  return { ok: true, driveUrl: url, fileName: b.fileName || 'file', ticket: await signTicket(env, { k: 'view', fileId, exp: Date.now() + 10 * 6e4 }) };
}
/** MIS Officer triggers backup of all trainers' personal "The Ark" folders to central Archive.
 * Runs a full sync first (updates attendance/marksheets to personal Drives), then backs up to Archive. */
async function trainerBackupNow(env, b, me) {
  const url = await getMeta(env, 'drive_url');
  if (!url) fail('The Google Drive link is not set up yet');
  // Get trainers with connected Google
  const feed = await bridgeFeed(env, { since: '', offset: 0 });
  const trainers = (feed.trainers || []).filter(t => t.hasRefresh);
  const trainerCodes = trainers.map(t => t.code);
  const tokenRes = await getTrainerAccessTokens(env, { trainerCodes });
  const tokens = tokenRes.tokens || {};
  const ticket = await signTicket(env, { k: 'trainerBackupNow', id: crypto.randomUUID(), trainerCodes, tokens: Object.fromEntries(Object.entries(tokens).filter(([,v]) => v.accessToken).map(([k,v]) => [k, v.accessToken])), exp: Date.now() + 5 * 60 * 1000 });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'syncAndBackup', ticket })
  });
  const out = await res.json();
  if (!res.ok || !out.ok) throw new Error(out.error || 'The Drive bridge did not start the sync and backup');
  return { ok: true, started: out.started, trainers: trainerCodes.length };
}
/** Bridge calls this to get fresh access tokens for trainers who have connected Google (for personal Drive writes). */
async function getTrainerAccessTokens(env, b) {
  const { trainerCodes } = b;
  if (!Array.isArray(trainerCodes) || !trainerCodes.length) return { ok: true, tokens: {} };
  const out = {};
  for (const code of trainerCodes) {
    const res = await googleToken(env, 'staff', code);
    if (res.ok) out[code] = { accessToken: res.accessToken, expiresIn: res.expiresIn, email: res.email };
    else out[code] = { error: res.error, needConnect: res.needConnect };
  }
  return { ok: true, tokens: out };
}
/** A trainer's device found the file in the student's Drive no longer matches what was sent. */
async function poeChanged(env, b, me) {
  const r = await evidenceFor(env, b.id, me, false);
  if (r.source !== 'drive' || !b.md5 || b.md5 === r.md5 || r.changed_at) return { ok: true };
  const now = nowIso();
  await many(env, ['UPDATE evidence SET changed_at=?, updated_at=? WHERE id=?', now, now, r.id], changedStmt());
  await mirrorChanged(env);
  await audit(env, me, 'evidence changed', `${r.adm_no} ${r.unit_code} ${r.item} v${r.version}: the file in the student's Drive changed after it was sent`);
  return { ok: true, changedAt: now };
}
/** Connect Google in the staff app: the address students' files are shared with. Checked with Google, never typed in. */
async function setGoogle(env, b, me) {
  if (b.clear) { await run(env, 'UPDATE staff SET email=NULL, g_refresh=NULL, updated_at=? WHERE code=?', nowIso(), me.code); return { ok: true, email: '' }; }
  const u = await google(env, '/oauth2/v3/userinfo', b.accessToken);
  const email = lower(u.email || '');
  if (!email || u.email_verified === false) fail('Google did not give an email address');
  if (!okDomain(env, email)) fail(`Use your college Google account (@${env.GOOGLE_DOMAIN}), not ${email}.`);
  await many(env, ['UPDATE staff SET email=?, updated_at=? WHERE code=?', email, nowIso(), me.code], changedStmt());
  await mirrorChanged(env);
  await kvDel(env, 'staff:' + lower(me.code));
  return { ok: true, email };
}
async function setArchiveEmail(env, b, me) {
  const email = lower(String(b.email || '').trim());
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('That does not look like an email address');
  if (email && !okDomain(env, email)) fail(`Use a college Google account (@${env.GOOGLE_DOMAIN})`);
  const quotaGb = Math.round(Number(b.quotaGb) || 0) || Number(await getMeta(env, 'backup_quota_gb')) || 50;
  if (quotaGb < 1 || quotaGb > 100000) fail('Give the space in GB, from 1 to 100000');
  await many(env, metaStmt('archive_email', email), metaStmt('backup_quota_gb', quotaGb));
  await audit(env, me, 'backup account', `${email || '(none)'}, ${quotaGb} GB`);
  return { ok: true, email, quotaGb };
}
async function poeDecide(env, b, me, ctx, pinDone = false) {
  const r = await evidenceFor(env, b.id, me, true);
  if (r.replaced_at) fail('The student sent a newer version of this. Open the latest one.');
  if (!['approved', 'returned'].includes(b.decision)) fail('Choose approve or return');
  let comment = String(b.comment || '').trim().slice(0, 500);
  if (b.decision === 'returned' && !comment) fail('Say what needs fixing when returning evidence');
  if (b.decision === 'approved' && !pinDone) await confirmPin(env, me, b.pin);
  if (b.decision === 'approved' && !comment) comment = OK_SAID.poe;
  const now = nowIso();
  // seen_at goes back to empty: a fresh decision is something the student has not been told yet.
  await run(env, 'UPDATE evidence SET status=?, decided_by=?, decided_name=?, decided_at=?, comment=?, updated_at=?, seen_at=NULL WHERE id=?', b.decision, me.code, me.name, now, comment, now, r.id);
  if (b.decision === 'approved') {
    const ref = await makeApproval(env, me, me.roles.includes('HOD') && !(await myUnitPairs(env, me)).pairs.has(r.class_code + '|' + r.unit_code) ? 'HOD' : 'Trainer', 'poe', r.id,
      `POE evidence - ${r.item} - ${r.unit_code} ${r.unit_name || ''}`.trim(), { classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, item: r.item, version: r.version }, evidencePrint(r));
    await run(env, 'UPDATE evidence SET approval_ref=? WHERE id=?', ref, r.id);
  } else await withdrawApprovals(env, 'poe', r.id);
  await audit(env, me, 'evidence', `${r.adm_no} ${r.unit_code} ${r.item} v${r.version} ${b.decision}`);
  pushLater(ctx, env, r.adm_no);
  return { ok: true, evidence: evidenceOut(await one(env, 'SELECT * FROM evidence WHERE id=?', r.id)) };
}
/** Approves several submissions at once (one PIN). Each gets its own approval; the students are told. */
async function poeDecideMany(env, b, me, ctx) {
  const ids = [...new Set((b.ids || []).map(String))].slice(0, BATCH_MAX);
  if (!ids.length) fail('Choose the evidence to approve');
  await confirmPin(env, me, b.pin);
  const out = [], failed = [];
  for (const id of ids) {
    try { out.push((await poeDecide(env, { id, decision: 'approved', comment: b.comment }, me, ctx, true)).evidence); } catch (e) { failed.push({ id, error: e.message }); }
  }
  return { ok: true, evidence: out, failed };
}
async function poeReceive(env, b, me) {
  const ids = (b.ids || []).map(String).slice(0, 1000), now = nowIso();
  await run(env, `UPDATE evidence SET received_at=?, updated_at=? WHERE status='approved' AND received_at IS NULL AND id IN ${IN}`, now, now, JSON.stringify(ids));
  await audit(env, me, 'evidence received', `${ids.length} file(s)`);
  return { ok: true };
}
/* ---------- marks (continuous assessment): entered in the app, offline too; the Drive sheet mirrors them ---------- */
const MARK_COLS = ['cat1', 'cat2', 'cat3', 'prac1', 'prac2', 'prac3'];
// Marks are whole numbers from 0 to 100.
const markOf = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100) fail('Marks are whole numbers from 0 to 100'); return n; };
const marksOut = (r) => ({ admNo: r.adm_no, ...Object.fromEntries(MARK_COLS.map((c) => [c, r[c] ?? null])), updatedAt: r.updated_at, updatedBy: r.updated_by || '' });
const metaOf = (r) => { try { return JSON.parse(r?.meta || '{}') || {}; } catch { return {}; } };
/** The cells of a row entered in a term that has ended, and not unlocked for this class and unit: they cannot change. */
function lockedCells(r, activeId, open, cls, unit) {
  const meta = metaOf(r);
  return MARK_COLS.filter((c) => { const t = meta[c]?.term; return t && activeId && t !== activeId && !open.has(`${t}|${cls}|${unit}`); });
}
async function marksAccess(env, me, cls, unit, write) {
  if (!cls || !unit) fail('Choose the class and unit');
  if (me.roles.includes('HOD') || (!write && (me.roles.includes('MIS') || me.roles.includes('IAO')))) return;
  const { pairs } = await myUnitPairs(env, me);
  if (!pairs.has(cls + '|' + unit)) fail('Only the trainer of this unit (or the HOD) can enter its marks');
}
async function marksPull(env, b, me) {
  const cls = String(b.classCode || ''), unit = String(b.unitCode || '');
  await marksAccess(env, me, cls, unit, false);
  const [rows, termRows] = await many(env, ['SELECT * FROM unit_marks WHERE class_code=? AND unit_code=?', cls, unit], [TERM_SQL]);
  const activeId = termRows[0]?.id || '', open = await unlockedSet(env);
  const terms = Object.fromEntries((await all(env, 'SELECT id, name FROM terms')).map((x) => [x.id, x.name]));
  const sheet = msOut(await one(env, 'SELECT * FROM marksheets WHERE id=?', msId(cls, unit)));
  return { ok: true, classCode: cls, unitCode: unit, activeTerm: activeId, sheet,
    rows: rows.map((r) => { const meta = metaOf(r); return { ...marksOut(r), locked: lockedCells(r, activeId, open, cls, unit),
      terms: Object.fromEntries(MARK_COLS.filter((c) => meta[c]?.term).map((c) => [c, terms[meta[c].term] || meta[c].term])) }; }),
    lockedTerms: [...new Set(rows.flatMap((r) => lockedCells(r, activeId, open, cls, unit).map((c) => metaOf(r)[c].term)))].map((id) => ({ id, name: terms[id] || id })) };
}
/** One marksheet per unit for its whole life. A row's newer edit wins (two devices of one trainer do not undo each
 * other); each cell remembers the term it was entered in, and cells from an ended term stay as they were unless unlocked. */
async function marksPush(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('The MIS Officer has not set up the term yet');
  const cls = String(b.classCode || ''), unit = String(b.unitCode || '');
  await marksAccess(env, me, cls, unit, true);
  const now = nowIso(), open = await unlockedSet(env);
  const incoming = (b.rows || []).slice(0, 400).filter((r) => r && r.admNo);
  const have = new Map((await all(env, `SELECT * FROM unit_marks WHERE class_code=? AND unit_code=? AND adm_no IN ${IN}`, cls, unit,
    JSON.stringify(incoming.map((r) => String(r.admNo).trim())))).map((r) => [lower(r.adm_no), r]));
  let held = 0;
  const writes = [];
  for (const r of incoming) {
    const adm = String(r.admNo).trim(), old = have.get(lower(adm));
    const at = String(r.updatedAt || now) > now ? now : String(r.updatedAt || now);
    if (old && String(old.updated_at || '') > at) continue;
    const meta = metaOf(old), locked = new Set(old ? lockedCells(old, term.id, open, cls, unit) : []);
    const vals = MARK_COLS.map((c) => {
      const v = markOf(r[c]), was = old ? old[c] ?? null : null;
      if (v === was) return was;
      if (locked.has(c)) { held++; return was; }
      meta[c] = { term: term.id, by: me.code, at: now };
      return v;
    });
    writes.push([cls, unit, adm, ...vals, JSON.stringify(meta), at, me.code, now]);
  }
  const sql = `INSERT INTO unit_marks (class_code,unit_code,adm_no,${MARK_COLS.join(',')},meta,updated_at,updated_by,synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(class_code,unit_code,adm_no) DO UPDATE SET ${MARK_COLS.map((c) => `${c}=excluded.${c}`).join(', ')}, meta=excluded.meta, updated_at=excluded.updated_at,
    updated_by=excluded.updated_by, synced_at=excluded.synced_at`;
  for (let i = 0; i < writes.length; i += 50) await many(env, ...writes.slice(i, i + 50).map((w) => [sql, ...w]));
  if (writes.length) await audit(env, me, 'marks', `${cls} ${unit}: ${writes.length} student(s)${held ? `, ${held} locked mark(s) kept` : ''}`);
  return { ...(await marksPull(env, b, me)), held };
}
/* ---------- the unit list: how each unit is assessed, and its CDACC code (from 4.84) ----------
 * unit_list has one row per loading code with the unit's type; unit_courses one row per unit in each course and level (L6ICT, DICT),
 * with a type of its own only where it differs, and the CDACC code there. No type set: all six mark columns, as before. */
const UNIT_TYPES = new Map([['TP', 'Theory and practical'], ['PO', 'Practical and oral'], ['T', 'Theory only']]);
const markColsOf = (type) => (type === 'T' ? MARK_COLS.slice(0, 3) : MARK_COLS);
/** Every unit in the loadings joins the list, in each course that takes it. Types and codes already set are not touched. */
async function syncUnits(env) {
  const rows = await all(env, 'SELECT DISTINCT l.unit_code, l.unit_name, l.class_code, t.start_date FROM loading l LEFT JOIN terms t ON t.id=l.term_id ORDER BY t.start_date DESC');
  const units = new Map(), courses = new Map();
  for (const r of rows) {
    const code = String(r.unit_code || '').trim(); if (!code) continue;
    if (!units.has(lower(code))) units.set(lower(code), { code, name: r.unit_name || code });
    for (const course of coursesOf(r.class_code)) courses.set(lower(code) + '|' + course, { code, course });
  }
  if (!units.size) return;
  await upsertMany(env, 'unit_list', ['code', 'name'], [...units.values()], ['code'], ['name']);
  await upsertMany(env, 'unit_courses', ['code', 'course'], [...courses.values()], ['code', 'course'], []);
}
/** What is set, for looking up by class and unit; kept in KV until the lists change. */
async function unitKinds(env) {
  const key = 'kinds:' + ((await rosterVersion(env)) || 'none');
  if (kvOn(env)) { const hit = await kvGet(env, key, 'json'); if (hit) return hit; }
  const [us, cs] = await many(env, ["SELECT code, type FROM unit_list WHERE COALESCE(type,'')<>''"], ["SELECT code, course, type, cdacc_code FROM unit_courses WHERE COALESCE(type,'')<>'' OR COALESCE(cdacc_code,'')<>''"]);
  const out = { u: Object.fromEntries(us.map((r) => [lower(r.code), r.type])), c: Object.fromEntries(cs.map((r) => [lower(r.code) + '|' + r.course, [r.type || '', r.cdacc_code || '']])) };
  if (kvOn(env)) await kvPut(env, key, out, KV_ROSTER_TTL);
  return out;
}
/** One unit in one class: { type, cdacc }. Classes of two courses taught as one that differ get no type, so nothing is hidden. */
function unitKindOf(kinds, cls, unit) {
  const k = lower(unit), own = kinds.u[k] || '', rows = coursesOf(cls).map((c) => kinds.c[k + '|' + c] || ['', '']);
  const types = new Set(rows.length ? rows.map((r) => r[0] || own) : [own]);
  return { type: types.size === 1 ? [...types][0] : '', cdacc: [...new Set(rows.map((r) => r[1]).filter(Boolean))].join(' / ') };
}
const kindOut = (kinds, cls, unit) => { const { type, cdacc } = unitKindOf(kinds, cls, unit); return { ...(type ? { assess: type } : {}), ...(cdacc ? { cdacc } : {}) }; };
/** The type a unit has in all these classes, or '' when they differ. */
const typeForAll = (kinds, classes, unit) => { const s = new Set(classes.map((c) => unitKindOf(kinds, c, unit).type)); return s.size === 1 ? [...s][0] : ''; };

/* Suggestions. The type comes from the marks so far: practical marks for a fair share of the students, or none at all. Orals cannot be told
 * from CATs, so "practical and oral" is never suggested. A code comes from the CDACC nominal roll of the same course and level, by name. */
const NAME_SKIP = new Set(['and', 'of', 'the', 'for', 'an', 'a', 'in', 'to', 'perform', 'understand', 'demonstrate', 'develop', 'install', 'provide', 'analyze', 'create', 'conduct', 'apply', 'control', 'skills', 'fundamentals', 'process']);
const nameStems = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !NAME_SKIP.has(w)).map((w) => w.slice(0, 5).replace(/s$/, '')));
export function nameMatch(a, b) {
  const x = nameStems(a), y = nameStems(b); if (!x.size || !y.size) return 0;
  return (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size);
}
/** "level 6|information and communication technology (ict)|…" is the roll of L6ICT. */
const rollCourse = (id) => { const [l, c] = String(id).split('|'); return `L${(/\d/.exec(l) || [''])[0]}` + String(c || '').replace(/\(.*?\)/g, '').split(/\s+/).filter((w) => w && w !== 'and' && w !== 'of').map((w) => w[0]).join('').toUpperCase(); };
const typeFromMarks = (cat, prac) => (prac >= 3 && prac >= cat * 0.2 ? 'TP' : cat >= 5 && prac < 3 ? 'T' : '');
async function unitsList(env) {
  await spReady(env);   // the nominal roll's tables are made on first use
  const [us, cs, mk, roll, now] = await many(env, ['SELECT * FROM unit_list ORDER BY name'], ['SELECT * FROM unit_courses ORDER BY course'],
    ['SELECT unit_code, class_code, SUM(cat1 IS NOT NULL OR cat2 IS NOT NULL OR cat3 IS NOT NULL) cat, SUM(prac1 IS NOT NULL OR prac2 IS NOT NULL OR prac3 IS NOT NULL) prac FROM unit_marks GROUP BY unit_code, class_code'],
    ['SELECT DISTINCT course_id, unit_code, unit_name FROM sp_units ORDER BY course_id, seq'], [`SELECT DISTINCT unit_code FROM loading WHERE term_id=${ACTIVE_TERM}`]);
  const rolls = new Map(), marks = new Map(), current = new Set(now.map((r) => lower(r.unit_code)));
  for (const r of roll) { const k = rollCourse(r.course_id); if (!rolls.has(k)) rolls.set(k, new Map()); rolls.get(k).set(r.unit_code, r.unit_name || ''); }
  const add = (k, r) => { const m = marks.get(k) || [0, 0]; marks.set(k, [m[0] + r.cat, m[1] + r.prac]); };
  for (const r of mk) { add(lower(r.unit_code), r); for (const c of coursesOf(r.class_code)) add(lower(r.unit_code) + '|' + c, r); }
  return { ok: true, units: us.map((u) => {
    const k = lower(u.code), suggest = typeFromMarks(...(marks.get(k) || [0, 0]));
    return { code: u.code, name: u.name || u.code, type: u.type || '', now: current.has(k), suggest,
      courses: cs.filter((c) => lower(c.code) === k).map((c) => {
        const found = [...(rolls.get(c.course) || [])].map(([code, name]) => ({ code, name, score: nameMatch(name, u.name) })).filter((x) => x.score >= 0.6).sort((a, z) => z.score - a.score);
        // A Diploma can be assessed another way than the CDACC courses, so its own marks are looked at.
        const own = /^L\d/.test(c.course) || !suggest ? '' : typeFromMarks(...(marks.get(k + '|' + c.course) || [0, 0]));
        return { course: c.course, type: c.type || '', cdacc: c.cdacc_code || '', suggest: own && own !== suggest ? own : '', codes: found.map(({ code, name }) => ({ code, name })),
          best: found.length && (found.length === 1 || found[0].score > found[1].score) && found[0].score >= 0.75 ? found[0].code : '' };
      }) };
  }) };
}
async function saveUnits(env, b, me) {
  const now = nowIso(), type = (v) => { const x = String(v || '').toUpperCase(); if (x && !UNIT_TYPES.has(x)) fail('Choose how the unit is assessed'); return x || null; };
  const units = (b.units || []).slice(0, 500).filter((x) => x && x.code), courses = (b.courses || []).slice(0, 1000).filter((x) => x && x.code && x.course);
  if (!units.length && !courses.length) fail('Nothing to save');
  const out = units.map((x) => ['UPDATE unit_list SET type=?, updated_by=?, updated_at=? WHERE code=?', type(x.type), me.code, now, String(x.code)]);
  for (const x of courses) {
    const sets = [], vals = [];
    if (x.type !== undefined) { sets.push('type=?'); vals.push(type(x.type)); }
    if (x.cdacc !== undefined) {
      const c = String(x.cdacc || '').trim().toUpperCase().replace(/\s+/g, '');
      if (c && !/^[A-Z0-9/().&-]{3,40}$/.test(c)) fail(`"${c.slice(0, 40)}" is not a CDACC unit code`);
      sets.push('cdacc_code=?'); vals.push(c || null);
    }
    if (sets.length) out.push([`UPDATE unit_courses SET ${sets.join(', ')}, updated_by=?, updated_at=? WHERE code=? AND course=?`, ...vals, me.code, now, String(x.code), String(x.course)]);
  }
  for (let i = 0; i < out.length; i += 50) await many(env, ...out.slice(i, i + 50));
  await audit(env, me, 'units', [...new Set([...units, ...courses].map((x) => x.code))].join(', ').slice(0, 400));
  await bumpRoster(env);
  return { ok: true };
}
/** CDACC registration numbers, from any sheet with admission numbers and registration codes (a marksheet works). */
async function importRegCodes(env, b, me) {
  const pairs = (b.rows || []).map((r) => [String(r.admNo || '').trim(), String(r.regCode || '').trim()]).filter(([a, c]) => a && c).slice(0, 5000);
  if (!pairs.length) fail('No admission numbers with registration codes were found in that file');
  const known = new Set((await all(env, `SELECT adm_no FROM trainees WHERE adm_no IN ${IN}`, JSON.stringify(pairs.map((p) => p[0])))).map((r) => lower(r.adm_no)));
  const use = pairs.filter(([a]) => known.has(lower(a))), now = nowIso();
  for (let i = 0; i < use.length; i += 50) await many(env, ...use.slice(i, i + 50).map(([a, c]) => ['UPDATE trainees SET reg_code=?, updated_at=? WHERE adm_no=?', c, now, a]));
  await audit(env, me, 'registration codes', `${use.length} of ${pairs.length}`);
  if (use.length) await bumpRoster(env);
  return { ok: true, updated: use.length, unknown: pairs.filter(([a]) => !known.has(lower(a))).map(([a]) => a).slice(0, 50), total: pairs.length };
}

/** POE by student: the classes taught this term, and for one class its students and units. */
/** The marks (the unit's whole-life marksheet) of the students in these evidence rows: [{ c, u, a, cat1 … prac3 }]. */
const markOut = (r) => Object.fromEntries([['c', r.class_code], ['u', r.unit_code], ['a', r.adm_no], ...MARK_COLS.filter((k) => r[k] !== null && r[k] !== undefined).map((k) => [k, r[k]])]);
async function marksFor(env, rows) {
  const keys = [...new Set(rows.map((r) => r.class_code + '|' + r.unit_code))].map((k) => k.split('|')), want = new Set(rows.map((r) => lower(r.adm_no)));
  const out = [];
  for (let i = 0; i < keys.length; i += 40) {
    const part = keys.slice(i, i + 40);
    const got = await all(env, `SELECT class_code, unit_code, adm_no, ${MARK_COLS.join(', ')} FROM unit_marks WHERE ${part.map(() => '(class_code=? AND unit_code=?)').join(' OR ')}`, ...part.flat());
    for (const r of got) if (want.has(lower(r.adm_no))) out.push(markOut(r));
  }
  return out;
}
async function poeClass(env, b) {
  const loading = await all(env, `SELECT class_code, unit_code, unit_name FROM loading WHERE term_id=${ACTIVE_TERM}`);
  const classes = [...new Set(loading.flatMap((u) => classParts(u.class_code)))].sort();
  const cls = String(b.classCode || '');
  if (!cls) return { ok: true, classes };
  const seen = new Set(), units = [], kinds = await unitKinds(env);
  for (const u of unitsForClass(loading, cls)) if (!seen.has(u.unit_code)) { seen.add(u.unit_code); units.push({ code: u.unit_code, name: u.unit_name || u.unit_code, ...kindOut(kinds, cls, u.unit_code) }); }
  const students = (await all(env, `SELECT adm_no, name FROM trainees WHERE class_code=? AND COALESCE(status,'') NOT IN ${GONE} ORDER BY name`, cls))
    .map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no }));
  // A POE host may be in another stream of the same class, so offer every stream's students for the host picker.
  const base = streamBase(cls);
  const sibs = base ? [...new Set(classes.filter((c) => lower(c) === lower(cls) || (streamBase(c) && lower(streamBase(c)) === lower(base))))] : [cls];
  const classmates = sibs.length <= 1 ? students.map((s) => ({ ...s, stream: cls }))
    : (await all(env, `SELECT adm_no, name, class_code FROM trainees WHERE class_code IN (SELECT value FROM json_each(?)) AND COALESCE(status,'') NOT IN ${GONE} ORDER BY name`, JSON.stringify(sibs)))
      .map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, stream: r.class_code }));
  const marks = (await all(env, `SELECT class_code, unit_code, adm_no, ${MARK_COLS.join(', ')} FROM unit_marks WHERE class_code=?`, cls)).map(markOut);
  return { ok: true, classes, classCode: cls, units, students, classmates, marks };
}
/* ---------- POE host links: a classmate submits POE for a device-less student (POE only; set up by the MIS Officer) ---------- */
async function poeLinks(env, b) {
  const rows = await all(env, `SELECT l.*, bt.name AS b_name, bt.class_code AS b_class, ht.name AS h_name FROM poe_links l
    LEFT JOIN trainees bt ON bt.adm_no=l.beneficiary_adm LEFT JOIN trainees ht ON ht.adm_no=l.host_adm
    WHERE l.status='active' ORDER BY l.created_at DESC`);
  return { ok: true, links: rows.map((r) => ({ beneficiaryAdm: r.beneficiary_adm, beneficiaryName: r.b_name || r.beneficiary_adm,
    classCode: r.b_class || r.class_code, hostAdm: r.host_adm, hostName: r.h_name || r.host_adm, email: r.beneficiary_email || '',
    authorisedBy: r.authorised_by || '', createdAt: r.created_at || '' })) };
}
async function poeLinkSave(env, b, me) {
  const benAdm = String(b.beneficiaryAdm || '').trim(), hostAdm = String(b.hostAdm || '').trim(), email = lower(String(b.email || '').trim());
  if (!benAdm || !hostAdm) fail('Choose the student and the classmate who will submit for them');
  if (lower(benAdm) === lower(hostAdm)) fail('A student cannot be their own POE host');
  // The email is optional: without it the host just submits and the files stay in the host's Drive (and the archive).
  // With it, the host's files are shared to the beneficiary and copied into their own Drive (see the Drive bridge).
  if (email && !okDomain(env, email)) fail(`That is not a college Google email (@${env.GOOGLE_DOMAIN}). Leave it blank if the student has none yet.`);
  const [ben, host] = await many(env, ['SELECT * FROM trainees WHERE adm_no=?', benAdm], ['SELECT * FROM trainees WHERE adm_no=?', hostAdm]);
  const b2 = ben[0], h2 = host[0];
  if (!b2 || !active(b2)) fail('That student is not on the class list');
  if (!h2 || !active(h2)) fail('That classmate is not on the class list');
  if (!sameClass(b2.class_code, h2.class_code)) fail('The host must be in the same class as the student (the same stream, or another stream of it)');
  const now = nowIso();
  await run(env, `INSERT INTO poe_links (beneficiary_adm,host_adm,class_code,beneficiary_email,authorised_by,created_at,status)
    VALUES (?,?,?,?,?,?,'active') ON CONFLICT(beneficiary_adm) DO UPDATE SET host_adm=excluded.host_adm, class_code=excluded.class_code,
    beneficiary_email=excluded.beneficiary_email, authorised_by=excluded.authorised_by, created_at=excluded.created_at, status='active', removed_at=NULL, removed_by=NULL`,
  b2.adm_no, h2.adm_no, b2.class_code, email, me.name, now);
  await audit(env, me, 'POE host link', `${h2.name} submits POE for ${b2.name} (${b2.adm_no})`);
  return { ok: true };
}
async function poeLinkRemove(env, b, me) {
  const benAdm = String(b.beneficiaryAdm || '').trim();
  const r = await one(env, "SELECT * FROM poe_links WHERE beneficiary_adm=? AND status='active'", benAdm);
  if (!r) fail('That link is no longer active');
  await run(env, "UPDATE poe_links SET status='removed', removed_at=?, removed_by=? WHERE beneficiary_adm=?", nowIso(), me.name, benAdm);
  await audit(env, me, 'POE host link removed', `${benAdm}`);
  return { ok: true };
}
/* ---------- internal verification of POE: panels, sampling, checks, results ---------- */
// A panel is drafted by the MIS Officer or the Internal Assessment Officer and approved by the HOD. Each class-unit is given to
// one member (never its own trainer), who checks a sample of the students whose evidence the trainer approved.
const SAMPLE_MIN = 5, SAMPLE_MAX = 10;
const VERDICTS = ['verified', 'actions', 'not_verified'];
/** A small seeded random generator (mulberry32), so a sample can be drawn again exactly from its saved seed. */
function seeded(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** How many to check: everyone up to 10; otherwise the larger of 10 and the square root of the population times the risk. */
export const sampleSize = (n, risk) => (n <= SAMPLE_MIN ? n : Math.min(n, SAMPLE_MAX, Math.max(SAMPLE_MIN, Math.ceil(Math.sqrt(n) * risk))));
/** Everything the draw needs about one class-unit: the population, why each might be included, and the trainer's risk. */
async function samplingFacts(env, cls, unit, trainerCode, termId) {
  const parts = classParts(cls).length ? classParts(cls) : [cls];
  const [roster, ev, marks, before, last] = await many(env, [`SELECT adm_no FROM trainees WHERE class_code IN ${IN} AND COALESCE(status,'') NOT IN ${GONE}`, JSON.stringify(parts)],
    ['SELECT adm_no, item, status, changed_at FROM evidence WHERE class_code=? AND unit_code=?', cls, unit],
    [`SELECT adm_no, ${MARK_COLS.join(', ')} FROM unit_marks WHERE class_code=? AND unit_code=?`, cls, unit],
    ['SELECT 1 AS x FROM loading WHERE unit_code=? AND lower(trainer_code)=lower(?) AND term_id<>? LIMIT 1', unit, trainerCode || '', termId || ''],
    ["SELECT result FROM verifications WHERE lower(trainer_code)=lower(?) AND status IN ('submitted','signed') ORDER BY submitted_at DESC LIMIT 1", trainerCode || '']);
  const approved = new Set(ev.filter((e) => e.status === 'approved').map((e) => lower(e.adm_no)));
  // N is the class size: the sample is drawn from the whole class list as the unit is given out (a student with no approved
  // evidence in the sample is itself something the verifiers record).
  const pop = [...new Set(roster.length ? roster.map((r) => lower(r.adm_no)) : approved)].sort();
  const returned = new Set(ev.filter((e) => e.status === 'returned').map((e) => lower(e.adm_no) + '|' + e.item));
  const backAgain = new Set(ev.filter((e) => e.status === 'approved' && returned.has(lower(e.adm_no) + '|' + e.item)).map((e) => lower(e.adm_no)));
  const changed = new Set(ev.filter((e) => e.status === 'approved' && e.changed_at).map((e) => lower(e.adm_no)));
  const avg = new Map();
  for (const m of marks) { const v = MARK_COLS.map((k) => m[k]).filter((n) => n !== null && n !== undefined); if (v.length) avg.set(lower(m.adm_no), v.reduce((a, b) => a + b, 0) / v.length); }
  const why = [];
  let risk = 1;
  if (trainerCode && !before.length) { risk = Math.max(risk, 1.5); why.push('the trainer is new to this unit'); }
  if (approved.size && !ev.some((e) => e.status === 'returned')) { risk = Math.max(risk, 1.5); why.push('nothing was returned'); }
  if (last[0]?.result === 'not_verified') { risk = 2; why.push("the trainer's last verification was not verified"); }
  return { pop, backAgain, changed, avg, risk, why };
}
/** The draw: those who must be looked at first (returned then approved, changed after sending, one from each third of the
 * marks), then at random from the seed until the sample is full. reasons: adm → why they are in it. */
function drawSample(f, size, seed, keep = []) {
  const rnd = seeded(seed), out = [...keep], reasons = {};
  const add = (adm, why) => { if (out.length < size && f.pop.includes(adm) && !out.includes(adm)) { out.push(adm); reasons[adm] = why; } };
  for (const a of f.pop) if (f.backAgain.has(a)) add(a, 'returned, then approved');
  for (const a of f.pop) if (f.changed.has(a)) add(a, 'changed after sending');
  const marked = f.pop.filter((a) => f.avg.has(a)).sort((a, b) => f.avg.get(b) - f.avg.get(a));
  if (marked.length >= 3) {
    const third = Math.ceil(marked.length / 3);
    [['top', 0], ['middle', 1], ['bottom', 2]].forEach(([name, k]) => {
      const band = marked.slice(k * third, (k + 1) * third).filter((a) => !out.includes(a));
      if (band.length) add(band[Math.floor(rnd() * band.length)], `${name} third of the marks`);
    });
  }
  const rest = f.pop.filter((a) => !out.includes(a));
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  for (const a of rest) add(a, 'at random');
  return { sample: out, reasons };
}
const panelOut = (r) => ({ id: r.id, termId: r.term_id, number: r.number || null, name: r.name, chair: r.chair, members: JSON.parse(r.members || '[]'), status: r.status, note: r.note || '',
  createdBy: r.created_by, createdAt: r.created_at, decidedBy: r.decided_by || '', decidedAt: r.decided_at || '' });
const verOut = (r) => ({ id: r.id, panelId: r.panel_id, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, trainerCode: r.trainer_code, trainerName: r.trainer_name,
  verifier: r.verifier, external: r.external || '', population: r.population, risk: r.risk, size: r.size, seed: r.seed, sample: JSON.parse(r.sample || '[]'),
  reasons: JSON.parse(r.reasons || '{}'), round: r.round || 1, status: r.status, result: r.result || '', actions: r.actions || '', response: r.response || '',
  respondedAt: r.responded_at || '', submittedAt: r.submitted_at || '', signedBy: r.signed_by || '', signedAt: r.signed_at || '',
  extResult: r.ext_result || '', extNote: r.ext_note || '', extAt: r.ext_at || '', log: JSON.parse(r.log || '[]'),
  v1: { result: r.v1_result || '', actions: r.v1_actions || '', at: r.v1_at || '' },
  extSample: JSON.parse(r.ext_sample || '[]') });
const checkOut = (r) => ({ verificationId: r.verification_id, admNo: r.adm_no, who: r.who, valid: !!r.valid, authentic: !!r.authentic, current: !!r.current,
  sufficient: !!r.sufficient, agree: r.agree === null ? null : !!r.agree, comment: r.comment || '', by: r.by_code, at: r.at });
/** 'internal' when this person is the class-unit's verifier, else ''. */
// Any logged-in staff with an internal role can do the internal verification, not only the assigned verifier (EAO stays external-only).
const INTERNAL_VERIFY_ROLES = ['TRAINER', 'HOD', 'MIS', 'IAO'];
const verifierSlot = (v, me) => ((lower(v.verifier) === lower(me.code) || (me.roles || []).some((r) => INTERNAL_VERIFY_ROLES.includes(r))) ? 'internal' : '');
const inPanel = (p, code) => p && (lower(p.chair) === lower(code) || JSON.parse(p.members || '[]').some((m) => lower(m) === lower(code)));
async function verifiesEvidence(env, me, r) {
  const rows = await all(env, 'SELECT verifier, external, sample, ext_sample, status FROM verifications WHERE class_code=? AND unit_code=?', r.class_code, r.unit_code);
  const inList = (s) => JSON.parse(s || '[]').some((a) => lower(a) === lower(r.adm_no));
  // The two verifiers see the class-unit's evidence; an External Assessment Officer sees any student in a sample (theirs or the panel's).
  return rows.some((v) => verifierSlot(v, me) || (me.roles.includes('EAO') && (inList(v.sample) || inList(v.ext_sample))));
}
/** Panels, the class-units given out, and the checks this person may see; with the staff and loading to choose from. */
async function verifyData(env, b, me) {
  const term = await activeTerm(env);
  const [panels, vers, staff, loading] = await many(env, ['SELECT * FROM panels ORDER BY term_id DESC, number, created_at'], ['SELECT * FROM verifications ORDER BY updated_at DESC'],
    ['SELECT code, name, roles, active, ends_on FROM staff WHERE active=1 ORDER BY name'], [`SELECT class_code, unit_code, unit_name, trainer_code, trainer_name FROM loading WHERE term_id=${ACTIVE_TERM}`]);
  const office = seesAll(me), ext = me.roles.includes('EAO');
  // The External Assessment Officer sees every panel and what each was given (this term).
  const myPanels = panels.filter((p) => office || (p.status === 'approved' && (inPanel(p, me.code) || (ext && p.term_id === term?.id))));
  const panelIds = new Set(myPanels.map((p) => p.id));
  const seeV = vers.filter((v) => office || panelIds.has(v.panel_id) || verifierSlot(v, me) || lower(v.external) === lower(me.code)
    || (lower(v.trainer_code) === lower(me.code) && ['submitted', 'signed'].includes(v.status)));
  const ids = seeV.map((v) => v.id);
  const checks = ids.length ? await all(env, `SELECT * FROM verify_checks WHERE verification_id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)) : [];
  // A trainer sees the verifier's findings on their units, not the external officer's working; the external officer sees both.
  // The external officer's own working stays private to the assigned verifier, the panel and the office; every internal check is shared.
  const seeCheck = (c) => { const v = seeV.find((x) => x.id === c.verification_id); return office || ext || lower(v.verifier) === lower(me.code) || panelIds.has(v.panel_id) || c.who !== 'external'; };
  const names = Object.fromEntries((await all(env, `SELECT adm_no, name FROM trainees WHERE adm_no IN (SELECT value FROM json_each(?))`, JSON.stringify([...new Set(seeV.flatMap((v) => [...JSON.parse(v.sample || '[]'), ...JSON.parse(v.ext_sample || '[]')]))]))).map((t) => [lower(t.adm_no), t.name]));
  const list = office || ext ? (await all(env, 'SELECT * FROM verify_list WHERE term_id=? ORDER BY class_code, unit_code', term?.id || '')).map((r) => ({ classCode: r.class_code, unitCode: r.unit_code,
    unitName: r.unit_name || r.unit_code, trainerCode: r.trainer_code || '', trainerName: r.trainer_name || '', students: r.students || 0,
    verificationId: seeV.find((v) => v.class_code === r.class_code && v.unit_code === r.unit_code && myPanels.some((p) => p.id === v.panel_id && p.term_id === term?.id))?.id || '' })) : [];
  return { ok: true, termId: term?.id || '', panels: myPanels.map(panelOut), verifications: seeV.map(verOut), checks: checks.filter(seeCheck).map(checkOut), names,
    staff: office ? staff.map((s) => ({ code: s.code, name: s.name, roles: rolesList(s.roles), endsOn: s.ends_on || '' })) : staff.filter((s) => myPanels.some((p) => inPanel(p, s.code)) || hasRole(s.roles, 'EAO')).map((s) => ({ code: s.code, name: s.name, roles: rolesList(s.roles) })),
    loading: office ? loading.map((u) => ({ classCode: u.class_code, unitCode: u.unit_code, unitName: u.unit_name || u.unit_code, trainerCode: u.trainer_code, trainerName: u.trainer_name })) : [],
    list, sampleMin: SAMPLE_MIN,
    classStudents: office ? Object.fromEntries((await all(env, `SELECT class_code, COUNT(*) AS n FROM trainees WHERE COALESCE(status,'') NOT IN ${GONE} GROUP BY class_code`)).map((r) => [r.class_code, r.n])) : {} };
}
async function savePanel(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const chair = String(b.chair || '').trim();
  const members = [...new Set([chair, ...(Array.isArray(b.members) ? b.members : [])].map((m) => String(m || '').trim()).filter(Boolean))];
  // The panel's number this term; its name is the term and the number, e.g. "Term 3 2026 - Panel 1".
  const taken = await all(env, 'SELECT id, number FROM panels WHERE term_id=? AND number IS NOT NULL', term.id);
  let number = Math.round(Number(b.number) || 0);
  if (!number) { const old = b.id && taken.find((t) => t.id === String(b.id)); number = old ? old.number : Math.max(0, ...taken.map((t) => t.number)) + 1; }
  if (number < 1 || number > 50) fail('Choose a panel number from 1 to 50');
  if (taken.some((t) => t.number === number && t.id !== String(b.id || ''))) fail(`There is already a panel ${number} this term`);
  const name = `${term.name} - Panel ${number}`;
  if (!chair) fail('Choose the chair');
  if (members.length < 2) fail('A panel needs the chair and at least one more member');
  const known = new Set((await all(env, 'SELECT code FROM staff WHERE active=1')).map((s) => lower(s.code)));
  if (members.some((m) => !known.has(lower(m)))) fail('Every member must be an active staff member');
  // Each person sits on one panel a term.
  const others = await all(env, 'SELECT id, name, members FROM panels WHERE term_id=? AND id<>?', term.id, String(b.id || ''));
  const busy = members.map((m) => ({ m, p: others.find((o) => JSON.parse(o.members || '[]').some((x) => lower(x) === lower(m))) })).filter((x) => x.p);
  if (busy.length) fail(`${busy.map((x) => `${x.m} is already on ${x.p.name}`).join('; ')}. A member sits on one panel only.`);
  const now = nowIso();
  if (b.id) {
    const p = await one(env, 'SELECT * FROM panels WHERE id=?', String(b.id));
    if (!p) fail('That panel no longer exists');
    // Panels are approved for the HOD as they are saved; the HOD can still return one.
    await run(env, "UPDATE panels SET name=?, number=?, chair=?, members=?, status='approved', note='', decided_by=?, decided_at=?, updated_at=? WHERE id=?", name, number, chair, JSON.stringify(members), 'Approved automatically', now, now, p.id);
    await audit(env, me, 'panel', `${name}: changed (approved automatically)`);
    return { ok: true, panel: panelOut(await one(env, 'SELECT * FROM panels WHERE id=?', p.id)) };
  }
  const id = crypto.randomUUID();
  await run(env, "INSERT INTO panels (id,term_id,name,number,chair,members,status,created_by,created_at,decided_by,decided_at,updated_at) VALUES (?,?,?,?,?,?,'approved',?,?,?,?,?)",
    id, term.id, name, number, chair, JSON.stringify(members), me.name, now, 'Approved automatically', now, now);
  await audit(env, me, 'panel', `${name}: drafted (approved automatically)`);
  return { ok: true, panel: panelOut(await one(env, 'SELECT * FROM panels WHERE id=?', id)) };
}
const logLine = (me, what) => ({ at: nowIso(), by: me.name, what });
async function assignVerification(env, b, me) {
  const p = await one(env, 'SELECT * FROM panels WHERE id=?', String(b.panelId || ''));
  if (!p || p.status !== 'approved') fail('The HOD has to approve the panel first');
  const cls = String(b.classCode || ''), unit = String(b.unitCode || ''), verifier = String(b.verifier || '');
  if (!inPanel(p, verifier)) fail('Choose a member of this panel');
  const term = await activeTerm(env);
  const load = unitsForClass(await all(env, `SELECT * FROM loading WHERE term_id=${ACTIVE_TERM} AND unit_code=?`, unit), cls)[0];
  if (!load) fail('That class and unit are not in this term\'s loading');
  const own = await teachersOf(env, unit);
  if (own.has(lower(verifier))) fail('A member cannot verify a unit they teach. Choose another member.');
  if (await one(env, 'SELECT 1 AS x FROM verifications v JOIN panels p ON p.id=v.panel_id WHERE p.term_id=? AND v.class_code=? AND v.unit_code=?', p.term_id, cls, unit)) fail('That class and unit has already been given out this term');
  const v = await createVerification(env, me, p, load, verifier, term);
  return { ok: true, verification: verOut(v) };
}
/** Everyone who teaches a unit this term (any class): none of them verifies it. */
async function teachersOf(env, unit) {
  return new Set((await all(env, `SELECT trainer_code FROM loading WHERE term_id=${ACTIVE_TERM} AND unit_code=?`, unit)).map((r) => lower(r.trainer_code)).filter(Boolean));
}
/** A class-unit given to two members: the sample is drawn now, or later once some evidence is approved. */
async function createVerification(env, me, p, load, verifier, term, note = '') {
  const cls = load.class_code, unit = load.unit_code;
  const f = await samplingFacts(env, cls, unit, load.trainer_code, term?.id);
  const size = sampleSize(f.pop.length, f.risk), seed = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const { sample, reasons } = drawSample(f, size, seed);
  const id = crypto.randomUUID(), now = nowIso();
  const line = f.pop.length ? `sample of ${size} from the class of ${f.pop.length} drawn${f.why.length ? ` (higher risk: ${f.why.join(', ')})` : ''}` : 'the class list is empty: no sample';
  await run(env, `INSERT INTO verifications (id,panel_id,class_code,unit_code,unit_name,trainer_code,trainer_name,verifier,population,risk,size,seed,sample,reasons,round,status,log,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'open',?,?)`, id, p.id, cls, unit, load.unit_name || unit, load.trainer_code, load.trainer_name || '', verifier,
  f.pop.length, f.risk, size, seed, JSON.stringify(sample), JSON.stringify(reasons), JSON.stringify([logLine(me, `given to ${verifier}; ${line}${note ? ` (${note})` : ''}`)]), now);
  await audit(env, me, 'verification', `${cls} ${unit} to ${verifier}: ${size} of ${f.pop.length}${note ? ` (${note})` : ''}`);
  return one(env, 'SELECT * FROM verifications WHERE id=?', id);
}

/* ---------- the master list and giving it out automatically ----------
 * The MIS Officer (or the Internal Assessment Officer) lists the class-units to verify this term. Allocating gives each
 * one to a panel - the biggest classes first, each to the panel with the fewest students so far - and, within it, to two
 * members picked at random among those with the fewest students so far. Nobody verifies a unit they teach. */
/** The MIS Officer ticks the trainers and the classes; the system makes the panels (about `size` members each, no more
 *  panels than classes), names and numbers them, then allocates: classes to panels by students, units to two members. */
async function setupVerification(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const want = [...new Set((b.trainers || []).map((c) => String(c).trim()).filter(Boolean))];
  const classes = [...new Set((b.classes || []).map(String).filter(Boolean))];
  if (!want.length) fail('Tick the trainers who verify');
  if (!classes.length) fail('Tick the classes to verify');
  const staff = await all(env, `SELECT code, name, roles FROM staff WHERE active=1 AND code IN ${IN}`, JSON.stringify(want));
  const people = staff.filter((s) => !hasRole(s.roles, 'EAO')).map((s) => s.code);
  if (!people.length) fail('Tick at least one active trainer');
  // Starting again is fine until any checking has begun.
  const old = (await all(env, 'SELECT v.id FROM verifications v JOIN panels p ON p.id=v.panel_id WHERE p.term_id=?', term.id)).map((r) => r.id);
  if (old.length && (await one(env, `SELECT 1 AS x FROM verify_checks WHERE verification_id IN ${IN} LIMIT 1`, JSON.stringify(old)))) fail("Checking has already started this term. Delete this term's verification first if you really want to start again.");
  await many(env, [`DELETE FROM verifications WHERE id IN ${IN}`, JSON.stringify(old)], ['DELETE FROM panels WHERE term_id=?', term.id], ['DELETE FROM verify_list WHERE term_id=?', term.id]);
  const size = Math.max(1, Math.min(8, Math.round(Number(b.size) || 3)));
  const count = Math.max(1, Math.min(Math.floor(people.length / size), classes.length));
  // Trainers are shuffled (with a seed, so it can be repeated), then dealt round the panels.
  const rnd = seeded(String(b.seed || crypto.randomUUID()));
  const deck = people.map((c) => ({ c, k: rnd() })).sort((a, d) => a.k - d.k).map((x) => x.c);
  const groups = Array.from({ length: count }, () => []);
  deck.forEach((c, i) => groups[i % count].push(c));
  const now = nowIso(), made = [];
  for (let i = 0; i < count; i++) {
    const id = crypto.randomUUID(), name = `${term.name} - Panel ${i + 1}`;
    made.push(['INSERT INTO panels (id,term_id,name,number,chair,members,status,created_by,created_at,decided_by,decided_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id, term.id, name, i + 1, groups[i][0], JSON.stringify(groups[i]), 'approved', me.name, now, 'Approved automatically', now, now]);
  }
  await many(env, ...made);
  await audit(env, me, 'verification set up', `${people.length} trainers in ${count} panel(s), ${classes.length} class(es)`);
  await verifyListSave(env, { classes }, me);
  const r = await allocateVerification(env, { seed: b.seed }, me);
  return { ...r, panels: count, trainers: people.length };
}
async function verifyListSave(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const loading = await all(env, `SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`);
  // Classes chosen: every unit the class has this term. Single class-units can still be added or removed.
  const classes = new Set((b.classes || []).map(String)), dropClasses = new Set((b.removeClasses || []).map(String));
  const want = [...(b.items || []).map((i) => ({ classCode: String(i.classCode || ''), unitCode: String(i.unitCode || '') })),
    ...loading.filter((l) => classes.has(l.class_code)).map((l) => ({ classCode: l.class_code, unitCode: l.unit_code }))].filter((i) => i.classCode && i.unitCode).slice(0, 800);
  const drop = [...(b.remove || []).map((i) => [String(i.classCode || ''), String(i.unitCode || '')]),
    ...(dropClasses.size ? (await all(env, 'SELECT class_code, unit_code FROM verify_list WHERE term_id=?', term.id)).filter((r) => dropClasses.has(r.class_code)).map((r) => [r.class_code, r.unit_code]) : [])].slice(0, 800);
  const counts = new Map((await all(env, `SELECT class_code, COUNT(*) AS n FROM trainees WHERE COALESCE(status,'') NOT IN ${GONE} GROUP BY class_code`)).map((r) => [r.class_code, r.n]));
  const now = nowIso(), rows = [];
  for (const i of want) {
    const u = loading.find((l) => l.class_code === i.classCode && l.unit_code === i.unitCode);
    if (!u) continue;
    const students = (classParts(u.class_code).length ? classParts(u.class_code) : [u.class_code]).reduce((n, c) => n + (counts.get(c) || 0), 0);
    rows.push({ term_id: term.id, class_code: u.class_code, unit_code: u.unit_code, unit_name: u.unit_name || u.unit_code, trainer_code: u.trainer_code || '', trainer_name: u.trainer_name || '', students, added_by: me.name, added_at: now });
  }
  // Class-units already given out stay on the list.
  const given = new Set((await all(env, 'SELECT v.class_code, v.unit_code FROM verifications v JOIN panels p ON p.id=v.panel_id WHERE p.term_id=?', term.id)).map((r) => r.class_code + '|' + r.unit_code));
  const out = drop.filter(([c, u]) => !given.has(c + '|' + u));
  await many(env, ...upsertStmts('verify_list', ['term_id', 'class_code', 'unit_code', 'unit_name', 'trainer_code', 'trainer_name', 'students', 'added_by', 'added_at'], rows, ['term_id', 'class_code', 'unit_code']),
    ...out.map(([c, u]) => ['DELETE FROM verify_list WHERE term_id=? AND class_code=? AND unit_code=?', term.id, c, u]));
  await audit(env, me, 'verification list', `${rows.length} added, ${out.length} removed`);
  return { ok: true, added: rows.length, removed: out.length };
}
async function allocateVerification(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const [listRows, panelRows, given, loading] = await many(env, ['SELECT * FROM verify_list WHERE term_id=?', term.id],
    ["SELECT * FROM panels WHERE term_id=? AND status='approved' ORDER BY created_at", term.id],
    ['SELECT v.* FROM verifications v JOIN panels p ON p.id=v.panel_id WHERE p.term_id=?', term.id], [`SELECT * FROM loading WHERE term_id=${ACTIVE_TERM}`]);
  const only = new Set((b.panelIds || []).map(String));
  const panels = panelRows.filter((p) => !only.size || only.has(p.id)).map((p) => ({ ...p, people: JSON.parse(p.members || '[]') }));
  if (!panels.length) fail('Draft at least one panel first');
  const done = new Set(given.map((v) => v.class_code + '|' + v.unit_code));
  const todo = listRows.filter((r) => !done.has(r.class_code + '|' + r.unit_code)).slice(0, 120);
  if (!todo.length) fail(listRows.length ? 'Everything on the list has already been given out' : 'Add class-units to the list first');
  const teach = new Map();
  for (const l of loading) { if (!teach.has(l.unit_code)) teach.set(l.unit_code, new Set()); if (l.trainer_code) teach.get(l.unit_code).add(lower(l.trainer_code)); }
  const rnd = seeded(String(b.seed || crypto.randomUUID()));
  const weight = (r) => Math.max(1, Number(r.students) || 0);
  const panelLoad = new Map(panels.map((p) => [p.id, 0])), memberLoad = new Map();
  for (const v of given) {
    if (panelLoad.has(v.panel_id)) panelLoad.set(v.panel_id, panelLoad.get(v.panel_id) + Math.max(1, v.population || 0));
    for (const m of [v.verifier].filter(Boolean)) memberLoad.set(lower(m), (memberLoad.get(lower(m)) || 0) + Math.max(1, v.population || 0));
  }
  // Classes first: the biggest class (by students) goes to the panel with the fewest students so far, preferring a panel
  // that can staff all of its units. Then each of the class's units goes to two of that panel's members (the least loaded,
  // at random among equals) who do not teach the unit; a unit that panel cannot staff goes to another panel that can.
  const classes = new Map();
  for (const r of todo) { if (!classes.has(r.class_code)) classes.set(r.class_code, { code: r.class_code, students: weight(r), units: [], k: rnd() }); classes.get(r.class_code).units.push(r); }
  const can = (p, r) => p.people.filter((m) => !(teach.get(r.unit_code) || new Set()).has(lower(m)));
  const least = (people) => people.map((m) => ({ m, k: rnd() })).sort((a, c) => (memberLoad.get(lower(a.m)) || 0) - (memberLoad.get(lower(c.m)) || 0) || a.k - c.k)[0]?.m;
  const made = [], placed = [], relaxed = [];
  for (const c of [...classes.values()].sort((a, d) => d.students - a.students || a.k - d.k)) {
    // Every class gets a panel: the one that can cover most of its units, then the one with the fewest students so far.
    const home = panels.map((p) => ({ p, staffs: c.units.filter((r) => can(p, r).length).length, k: rnd() }))
      .sort((a, d) => d.staffs - a.staffs || panelLoad.get(a.p.id) - panelLoad.get(d.p.id) || a.k - d.k)[0];
    panelLoad.set(home.p.id, panelLoad.get(home.p.id) + c.students);
    placed.push({ classCode: c.code, panel: home.p.name, students: c.students });
    for (const r of c.units) {
      // One member per unit: someone on the class's panel who does not teach it; else someone on another panel who does
      // not; only then (the rules bent, and said so) a member who teaches the unit in another class, and last of all anyone.
      let p = home.p, who = least(can(home.p, r)), note = '';
      if (!who) {
        const other = panels.filter((q) => q.id !== home.p.id && can(q, r).length).sort((a, d) => panelLoad.get(a.id) - panelLoad.get(d.id))[0];
        if (other) { p = other; who = least(can(other, r)); note = `given to ${other.name}: nobody on ${home.p.name} is free of this unit`; }
      }
      if (!who) {
        who = least(home.p.people.filter((m) => lower(m) !== lower(r.trainer_code))) || least(home.p.people);
        note = lower(who) === lower(r.trainer_code) ? 'rule bent: the only member left is the unit\'s own trainer' : 'rule bent: every member teaches this unit in some class';
      }
      const load = loading.find((l) => l.class_code === r.class_code && l.unit_code === r.unit_code)
        || { class_code: r.class_code, unit_code: r.unit_code, unit_name: r.unit_name, trainer_code: r.trainer_code, trainer_name: r.trainer_name };
      const v = await createVerification(env, me, p, load, who, term, note);
      memberLoad.set(lower(who), (memberLoad.get(lower(who)) || 0) + weight(r));
      if (note.startsWith('rule bent')) relaxed.push({ classCode: r.class_code, unitCode: r.unit_code, why: note });
      made.push(verOut(v));
    }
  }
  const skipped = [];
  await audit(env, me, 'verification allocated', `${made.length} given out to ${panels.length} panel(s)${relaxed.length ? `, ${relaxed.length} with the rules bent` : ''}`);
  return { ok: true, allocated: made.length, classes: placed, skipped, relaxed, verifications: made };
}
async function getVer(env, id) { const v = await one(env, 'SELECT * FROM verifications WHERE id=?', String(id || '')); if (!v) fail('That verification no longer exists'); return v; }
async function saveVer(env, v, fields, line) {
  const log = JSON.parse(v.log || '[]'); if (line) log.push(line);
  const keys = Object.keys(fields);
  await run(env, `UPDATE verifications SET ${keys.map((k) => k + '=?').join(', ')}, log=?, updated_at=? WHERE id=?`, ...keys.map((k) => fields[k]), JSON.stringify(log), nowIso(), v.id);
  return verOut(await one(env, 'SELECT * FROM verifications WHERE id=?', v.id));
}
async function setExternal(env, b, me) {
  const v = await getVer(env, b.id), code = String(b.external || '').trim();
  if (code) { const s = await getStaff(env, code); if (!s || !hasRole(s.roles, 'EAO')) fail('Choose an External Assessment Officer'); }
  return { ok: true, verification: await saveVer(env, v, { external: code || null }, logLine(me, code ? `external officer ${code}` : 'external officer removed')) };
}
async function redrawSample(env, b, me) {
  const v = await getVer(env, b.id);
  if (v.status !== 'open') fail('Only a verification still in progress can be drawn again');
  if (!me.roles.includes('HOD') && JSON.parse(v.sample || '[]').length) fail('Only the HOD can draw a sample again');
  const term = await activeTerm(env), f = await samplingFacts(env, v.class_code, v.unit_code, v.trainer_code, term?.id);
  const size = sampleSize(f.pop.length, f.risk), seed = crypto.randomUUID().replace(/-/g, '').slice(0, 16), { sample, reasons } = drawSample(f, size, seed);
  if (!f.pop.length) fail('This class has no students on its list, so there is nothing to sample');
  await run(env, "DELETE FROM verify_checks WHERE verification_id=? AND who='internal'", v.id);
  return { ok: true, verification: await saveVer(env, v, { seed, sample: JSON.stringify(sample), reasons: JSON.stringify(reasons), size, population: f.pop.length, risk: f.risk, round: 1,
    v1_result: null, v1_actions: null, v1_at: null },
    logLine(me, `drawn again by the HOD: ${size} of ${f.pop.length}${b.reason ? ` (${String(b.reason).slice(0, 200)})` : ''}`)) };
}
async function moreSample(env, b, me) {
  const v = await getVer(env, b.id);
  if (me.roles.includes('EAO') && !me.roles.includes('IAO')) fail('Pick the students you want under Your own sample');
  const term = await activeTerm(env), f = await samplingFacts(env, v.class_code, v.unit_code, v.trainer_code, term?.id);
  const had = JSON.parse(v.sample || '[]').map(lower), add = Math.max(1, Math.min(10, Number(b.count) || 5));
  const { sample, reasons } = drawSample(f, Math.min(f.pop.length, had.length + add), v.seed + ':more' + had.length, had);
  const got = sample.length - had.length;
  if (!got) fail('Every student in the class is already in the sample');
  return { ok: true, verification: await saveVer(env, v, { sample: JSON.stringify(sample), reasons: JSON.stringify({ ...JSON.parse(v.reasons || '{}'), ...Object.fromEntries(Object.entries(reasons).map(([a]) => [a, 'asked for by ' + me.name])) }), size: sample.length },
    logLine(me, `${got} more students asked for`)) };
}
async function saveCheck(env, b, me) {
  const v = await getVer(env, b.id), adm = String(b.admNo || '');
  const slot = verifierSlot(v, me), who = slot || (me.roles.includes('EAO') ? 'external' : '');
  if (!who) fail('This verification is not given to you');
  if (slot && v.status !== 'open') fail('This verification has been submitted');
  const inS = (s) => JSON.parse(s || '[]').some((a) => lower(a) === lower(adm));
  if (who === 'external' ? !(inS(v.ext_sample) || (inS(v.sample) && ['submitted', 'signed'].includes(v.status))) : !inS(v.sample)) fail('That student is not in the sample');
  const t = (k) => (b[k] ? 1 : 0), agree = b.agree === true ? 1 : b.agree === false ? 0 : null;
  if (agree === 0 && !String(b.comment || '').trim()) fail('Say why you do not agree with the trainer');
  await run(env, `INSERT INTO verify_checks (verification_id,adm_no,who,valid,authentic,current,sufficient,agree,comment,by_code,at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(verification_id,adm_no,who) DO UPDATE SET valid=excluded.valid, authentic=excluded.authentic, current=excluded.current, sufficient=excluded.sufficient, agree=excluded.agree, comment=excluded.comment, by_code=excluded.by_code, at=excluded.at`,
  v.id, adm, who, t('valid'), t('authentic'), t('current'), t('sufficient'), agree, String(b.comment || '').trim().slice(0, 1000), me.code, nowIso());
  return { ok: true, check: checkOut(await one(env, 'SELECT * FROM verify_checks WHERE verification_id=? AND adm_no=? AND who=?', v.id, adm, who)) };
}
/** The verifier marks several students at once: the same ticks and decision (and comment) for each. */
async function saveChecks(env, b, me) {
  const adms = [...new Set((b.admNos || []).map(String))].slice(0, 200);
  if (!adms.length) fail('Tick the students first');
  const out = [];
  for (const admNo of adms) out.push((await saveCheck(env, { ...b, admNo }, me)).check);
  return { ok: true, checks: out };
}
/** The verifier's result. Too many disagreements (2 or more, or over 20% of the sample) first doubles the sample, then takes in
 * every student, before a result can be given. */
async function submitVerification(env, b, me) {
  const v = await getVer(env, b.id), slot = verifierSlot(v, me);
  if (!slot) fail('Only a trainer can submit this verification');
  if (v.status !== 'open') fail('This verification has already been submitted');
  const sample = JSON.parse(v.sample || '[]');
  if (!sample.length) fail('The sample has not been drawn yet');
  const checks = await all(env, "SELECT * FROM verify_checks WHERE verification_id=? AND who='internal'", v.id);
  const done = new Set(checks.filter((c) => c.agree !== null).map((c) => lower(c.adm_no)));
  const left = sample.filter((a) => !done.has(lower(a)));
  if (left.length) fail(`Check every student in the sample first (${left.length} left)`);
  const against = checks.filter((c) => c.agree === 0).length;
  const round = Number(v.round) || 1;
  if ((against >= 2 || against > sample.length * 0.2) && round < 3) {
    const term = await activeTerm(env), f = await samplingFacts(env, v.class_code, v.unit_code, v.trainer_code, term?.id);
    const size = round === 1 ? Math.min(f.pop.length, sample.length * 2) : f.pop.length;
    if (size > sample.length) {
      const { sample: next, reasons } = drawSample(f, size, v.seed + ':r' + (round + 1), sample.map(lower));
      const why = Object.fromEntries(Object.keys(reasons).map((a) => [a, round === 1 ? 'sample doubled' : 'every student']));
      const ver = await saveVer(env, v, { sample: JSON.stringify(next), reasons: JSON.stringify({ ...JSON.parse(v.reasons || '{}'), ...why }), size: next.length, round: round + 1,
        v1_result: null, v1_actions: null, v1_at: null },
        logLine(me, `${against} disagreement(s): ${round === 1 ? 'sample doubled' : 'every student taken in'} (${next.length})`));
      return { ok: true, extended: round === 1 ? 'doubled' : 'everyone', verification: ver };
    }
  }
  const result = String(b.result || '');
  if (!VERDICTS.includes(result)) fail('Choose the result');
  const actions = String(b.actions || '').trim().slice(0, 2000);
  if (result !== 'verified' && !actions) fail('Write the actions the trainer should take');
  const now = nowIso();
  return { ok: true, verification: await saveVer(env, v, { v1_result: result, v1_actions: actions, v1_at: now, status: 'submitted', result, actions, submitted_at: now }, logLine(me, `submitted: ${result.replace('_', ' ')}`)) };
}
async function respondVerification(env, b, me) {
  const v = await getVer(env, b.id);
  if (lower(v.trainer_code) !== lower(me.code)) fail('Only the trainer of this unit can respond');
  if (!['submitted', 'signed'].includes(v.status)) fail('There is nothing to respond to yet');
  const text = String(b.response || '').trim().slice(0, 2000);
  if (!text) fail('Write your response');
  return { ok: true, verification: await saveVer(env, v, { response: text, responded_at: nowIso() }, logLine(me, 'trainer responded')) };
}
async function signVerification(env, b, me) {
  const v = await getVer(env, b.id), p = await one(env, 'SELECT * FROM panels WHERE id=?', v.panel_id);
  if (!(me.roles.includes('HOD') || (p && lower(p.chair) === lower(me.code)))) fail('Only the panel chair or the HOD can sign the report');
  if (v.status !== 'submitted') fail(v.status === 'signed' ? 'This report is already signed' : 'The verifier has not submitted it yet');
  return { ok: true, verification: await saveVer(env, v, { status: 'signed', signed_by: me.name, signed_at: nowIso() }, logLine(me, 'report signed')) };
}
async function externalVerdict(env, b, me) {
  const v = await getVer(env, b.id);
  if (v.external && lower(v.external) !== lower(me.code)) fail('Another External Assessment Officer has this one');
  const result = String(b.result || '');
  if (!VERDICTS.includes(result)) fail('Choose the result');
  return { ok: true, verification: await saveVer(env, v, { external: me.code, ext_result: result, ext_note: String(b.note || '').trim().slice(0, 2000), ext_at: nowIso() }, logLine(me, `external result: ${result.replace('_', ' ')}`)) };
}
/** The students of a class-unit with approved evidence (the external officer picks their own sample from them). */
async function verifyPool(env, b, me) {
  const v = await getVer(env, b.id);
  const parts = classParts(v.class_code).length ? classParts(v.class_code) : [v.class_code];
  const [rows, ev] = await many(env, [`SELECT adm_no, name FROM trainees WHERE class_code IN ${IN} AND COALESCE(status,'') NOT IN ${GONE} ORDER BY adm_no`, JSON.stringify(parts)],
    ["SELECT DISTINCT adm_no FROM evidence WHERE class_code=? AND unit_code=? AND status='approved'", v.class_code, v.unit_code]);
  const s = new Set(JSON.parse(v.sample || '[]').map(lower)), mine = new Set(JSON.parse(v.ext_sample || '[]').map(lower)), has = new Set(ev.map((r) => lower(r.adm_no)));
  return { ok: true, students: rows.map((r) => ({ admNo: r.adm_no, name: r.name || r.adm_no, inSample: s.has(lower(r.adm_no)), mine: mine.has(lower(r.adm_no)), evidence: has.has(lower(r.adm_no)) })) };
}
async function externalSample(env, b, me) {
  const v = await getVer(env, b.id);
  if (v.external && lower(v.external) !== lower(me.code)) fail('Another External Assessment Officer has this one');
  const parts = classParts(v.class_code).length ? classParts(v.class_code) : [v.class_code];
  const pool = new Set((await all(env, `SELECT adm_no FROM trainees WHERE class_code IN ${IN} AND COALESCE(status,'') NOT IN ${GONE}`, JSON.stringify(parts))).map((r) => lower(r.adm_no)));
  const pick = [...new Set((b.admNos || []).map((a) => String(a).trim()).filter((a) => pool.has(lower(a))))].slice(0, 200);
  if (!pick.length && (b.admNos || []).length) fail('Choose students on this class list');
  return { ok: true, verification: await saveVer(env, v, { external: me.code, ext_sample: JSON.stringify(pick) }, logLine(me, `external sample: ${pick.length} student(s)`)) };
}
/* ---------- messages: in the app, on the phone, and by email to Google Groups ----------
 * Anyone with a staff role but the External Assessment Officer can send a message. Who it can reach follows their access:
 * a trainer their own classes, their class reps and their panels; the HOD, MIS Officer and Internal Assessment Officer
 * anyone. Each message shows in the bell of everyone it is for, wakes students' phones (when notifications are set up),
 * and goes by email to the groups the bridge keeps (one email per group, sent as a hidden copy) and to anyone named. */
const NOTICE_TARGETS = ['class', 'trainers', 'reps', 'coordinators', 'panel', 'student'];
const slugOf = (s) => lower(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
/** A group's address: a class by its code (ict-l6cs-25sa@…); the others start with "ark-" so they cannot clash with a person. */
function groupEmail(env, key, panels = []) {
  if (!env.GOOGLE_DOMAIN) return '';
  const local = key.startsWith('class:') ? slugOf(key.slice(6))
    : key.startsWith('panel:') ? 'ark-panel-' + slugOf(panels.find((p) => p.id === key.slice(6))?.name || key.slice(6, 14))
      : { trainers: 'ark-trainers', reps: 'ark-class-reps', coordinators: 'ark-coordinators' }[key] || 'ark-' + slugOf(key);
  return `${local}@${env.GOOGLE_DOMAIN}`;
}
/** Everything the groups and audiences are made from. */
async function audienceFacts(env) {
  const [loading, trainees, staff, panels, classRows] = await many(env, [`SELECT class_code, unit_code, trainer_code FROM loading WHERE term_id=${ACTIVE_TERM}`],
    [`SELECT adm_no, name, class_code, email, rep, status FROM trainees WHERE COALESCE(status,'') NOT IN ${GONE}`],
    ['SELECT code, name, roles, responsibility, email, active FROM staff WHERE active=1'], ["SELECT * FROM panels WHERE status='approved'"], ["SELECT code FROM classes WHERE status='archived'"]);
  const gone = new Set(classRows.map((r) => r.code));
  const classes = [...new Set(loading.flatMap((u) => classParts(u.class_code)))].filter((c) => !gone.has(c)).sort();
  const trainers = new Set(loading.map((u) => lower(u.trainer_code)).filter(Boolean));
  return { loading, trainees: trainees.filter((t) => !gone.has(t.class_code)), staff, panels, classes, trainers };
}
/** The audiences one person may send to. */
function allowedTargets(me, f) {
  const all = seesAll(me);
  const myClasses = new Set(f.loading.filter((u) => lower(u.trainer_code) === lower(me.code)).flatMap((u) => classParts(u.class_code)));
  const classes = all ? f.classes : f.classes.filter((c) => myClasses.has(c));
  const panels = f.panels.filter((p) => all || inPanel(p, me.code));
  return { classes, panels, trainers: all, reps: all || classes.length > 0, coordinators: all, students: all ? null : new Set(f.trainees.filter((t) => myClasses.has(t.class_code)).map((t) => lower(t.adm_no))) };
}
async function noticeOptions(env, me) {
  const f = await audienceFacts(env), a = allowedTargets(me, f);
  const count = (c) => f.trainees.filter((t) => t.class_code === c).length;
  return { ok: true, classes: a.classes.map((c) => ({ code: c, students: count(c), emails: f.trainees.filter((t) => t.class_code === c && t.email).length })),
    panels: a.panels.map((p) => ({ id: p.id, name: p.name })), trainers: a.trainers, reps: a.reps, coordinators: a.coordinators,
    email: !!env.GOOGLE_DOMAIN, push: !!env.VAPID_PRIVATE_KEY };
}
/** Who one message reaches: staff codes and students for the bell and phones, group addresses and named people for email. */
function resolveAudience(env, targets, me, f) {
  const a = allowedTargets(me, f), staff = new Set(), students = new Set(), groups = new Set(), people = new Set(), label = [];
  const staffBy = new Map(f.staff.map((s) => [lower(s.code), s]));
  for (const t of targets) {
    if (!NOTICE_TARGETS.includes(t.t)) continue;
    if (t.t === 'class') {
      if (!a.classes.includes(t.code)) fail(`You cannot send to ${t.code}`);
      for (const s of f.trainees.filter((x) => x.class_code === t.code)) students.add(lower(s.adm_no));
      groups.add('class:' + t.code); label.push(t.code);
    } else if (t.t === 'trainers') {
      if (!a.trainers) fail('Only the HOD, the MIS Officer or the Internal Assessment Officer can send to all trainers');
      f.trainers.forEach((c) => staff.add(c)); groups.add('trainers'); label.push('All trainers');
    } else if (t.t === 'reps') {
      if (!a.reps) fail('You cannot send to the class reps');
      const mine = new Set(a.classes);
      for (const s of f.trainees.filter((x) => x.rep && mine.has(x.class_code))) { students.add(lower(s.adm_no)); if (seesAll(me)) continue; if (s.email) people.add(lower(s.email)); }
      if (seesAll(me)) groups.add('reps'); label.push('Class reps');
    } else if (t.t === 'coordinators') {
      if (!a.coordinators) fail('You cannot send to the class coordinators');
      for (const s of f.staff.filter((x) => /coordinat/i.test(x.responsibility || ''))) staff.add(lower(s.code));
      groups.add('coordinators'); label.push('Class coordinators');
    } else if (t.t === 'panel') {
      const p = a.panels.find((x) => x.id === t.id);
      if (!p) fail('You cannot send to that panel');
      [p.chair, ...JSON.parse(p.members || '[]')].forEach((c) => staff.add(lower(c))); groups.add('panel:' + p.id); label.push(p.name);
    } else if (t.t === 'student') {
      const s = f.trainees.find((x) => lower(x.adm_no) === lower(t.adm));
      if (!s || (a.students && !a.students.has(lower(s.adm_no)))) fail('You can only write to students in your classes');
      students.add(lower(s.adm_no)); if (s.email) people.add(lower(s.email)); label.push(s.name);
    }
  }
  staff.delete(lower(me.code));
  return { staff: [...staff], students: [...students], groups: [...groups].filter((g) => groupEmail(env, g, f.panels)), people: [...people], label: label.join(', ') };
}
async function sendNotice(env, b, me, ctx) {
  const title = String(b.title || '').trim().slice(0, 120), body = String(b.body || '').trim().slice(0, 4000);
  if (!title) fail('Give the message a title');
  if (!body) fail('Write the message');
  const targets = Array.isArray(b.to) ? b.to.slice(0, 50) : [];
  if (!targets.length) fail('Choose who the message is for');
  const ch = { app: true, push: b.push !== false, email: b.email !== false };
  // Notice board: a pinned, optionally urgent message that can ask readers to confirm they have read it.
  const board = b.board ? 1 : 0, priority = b.priority === 'urgent' ? 'urgent' : 'normal', needAck = b.needAck ? 1 : 0;
  const pinnedUntil = board && /^\d{4}-\d{2}-\d{2}$/.test(String(b.pinnedUntil || '')) ? String(b.pinnedUntil) : '';
  const f = await audienceFacts(env), aud = resolveAudience(env, targets, me, f);
  if (!aud.staff.length && !aud.students.length && !aud.groups.length && !aud.people.length) fail('Nobody is in that audience yet');
  const id = crypto.randomUUID(), now = nowIso();
  const sender = f.staff.find((s) => lower(s.code) === lower(me.code));
  const groupMails = ch.email ? aud.groups.map((g) => groupEmail(env, g, f.panels)) : [];
  const bcc = ch.email ? [...new Set([...groupMails, ...aud.people])] : [];
  const stmts = [[`INSERT INTO notices (id,at,by_code,by_name,title,body,audience,channels,staff,students,groups,counts,board,priority,pinned_until,need_ack) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, now, me.code, me.name, title, body, aud.label, JSON.stringify(ch), JSON.stringify(aud.staff), JSON.stringify(aud.students), JSON.stringify(aud.groups),
    JSON.stringify({ staff: aud.staff.length, students: aud.students.length, emails: bcc.length }), board, priority, pinnedUntil, needAck]];
  if (bcc.length) {
    const text = `${body}\n\n— ${me.name}, through The ARK (${aud.label}). Reply to this email to answer ${me.name}.`;
    stmts.push(['INSERT INTO mail_out (id,notice_id,bcc,reply_to,subject,body,status,at) VALUES (?,?,?,?,?,?,?,?)', crypto.randomUUID(), id, JSON.stringify(bcc), sender?.email || '', title, text, 'queued', now]);
  }
  await many(env, ...stmts);
  await audit(env, me, 'message', `${title} → ${aud.label}`);
  // Students' phones (only when notifications are set up), after the reply has gone out.
  if (ch.push && env.VAPID_PRIVATE_KEY && aud.students.length) ctx?.waitUntil?.((async () => { for (const a of aud.students.slice(0, 300)) { try { await pushToStudent(env, a); } catch { /* next */ } } })());
  if (bcc.length) ctx?.waitUntil?.(nudgeDrive(env).catch(() => {}));
  return { ok: true, id, reached: { staff: aud.staff.length, students: aud.students.length, groups: groupMails.length, people: ch.email ? aud.people.length : 0 } };
}
const noticeView = (r, read, acked) => ({ id: r.id, at: r.at, title: r.title, body: r.body, from: r.by_name, fromCode: r.by_code, to: r.audience, read: !!read,
  board: !!r.board, priority: r.priority || 'normal', pinnedUntil: r.pinned_until || '', needAck: !!r.need_ack, acked: !!acked });
/** Messages for one person (`staff` code or `students` admission number), newest first, the last 60 days. Each carries
 *  whether that person has read it and, for a board notice that asks for it, whether they have confirmed they read it. */
async function noticesFor(env, who, col, markRead) {
  const ids = (Array.isArray(markRead) ? markRead : []).map(String).filter(Boolean).slice(0, 100);
  if (ids.length) await run(env, `INSERT OR IGNORE INTO notice_reads (notice_id, who, at) SELECT value, ?, ? FROM json_each(?)`, who, nowIso(), JSON.stringify(ids));
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const rows = await all(env, `SELECT n.*, r.at AS read_at, a.at AS ack_at FROM notices n
    LEFT JOIN notice_reads r ON r.notice_id=n.id AND r.who=?1 LEFT JOIN notice_acks a ON a.notice_id=n.id AND a.who=?1
    WHERE n.at > ?2 AND EXISTS (SELECT 1 FROM json_each(n.${col}) WHERE lower(value)=lower(?1)) ORDER BY n.at DESC LIMIT 80`, who, since);
  return rows.map((r) => noticeView(r, r.read_at, r.ack_at));
}
/** One person confirms they have read a notice (the "proof" for board notices that ask for it). who = adm no or staff code. */
async function ackNotice(env, id, who) {
  if (!id) fail('Which notice?');
  await run(env, 'INSERT OR IGNORE INTO notice_acks (notice_id, who, at) VALUES (?,?,?)', String(id), who, nowIso());
  return { ok: true };
}
async function myNotices(env, b, me) {
  const inbox = await noticesFor(env, me.code, 'staff', b.read);
  const sent = (await all(env, 'SELECT * FROM notices WHERE lower(by_code)=lower(?) ORDER BY at DESC LIMIT 30', me.code))
    .map((r) => ({ ...noticeView(r, true), counts: JSON.parse(r.counts || '{}'), channels: JSON.parse(r.channels || '{}') }));
  const ids = sent.map((s) => s.id);
  const mail = ids.length ? await all(env, `SELECT notice_id, status, error FROM mail_out WHERE notice_id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)) : [];
  for (const s of sent) { const m = mail.find((x) => x.notice_id === s.id); if (m) s.email = { status: m.status, error: m.error || '' }; }
  // Proof of reading: how many of the students a board notice went to have confirmed it.
  const ackNeed = sent.filter((s) => s.needAck).map((s) => s.id);
  const acks = ackNeed.length ? await all(env, `SELECT notice_id, COUNT(*) AS n FROM notice_acks WHERE notice_id IN (SELECT value FROM json_each(?)) GROUP BY notice_id`, JSON.stringify(ackNeed)) : [];
  for (const s of sent) if (s.needAck) { s.ackCount = acks.find((x) => x.notice_id === s.id)?.n || 0; s.ackOf = s.counts.students || 0; }
  return { ok: true, inbox, sent, unread: inbox.filter((n) => !n.read).length };
}
async function setRep(env, b, me) {
  const t = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', String(b.admNo || ''));
  if (!t) fail('That student is not on a class list');
  if (!seesAll(me) && !(await myUnitPairs(env, me)).loading.some((u) => lower(u.trainer_code) === lower(me.code) && classParts(u.class_code).includes(t.class_code))) fail('You can only choose class reps for your classes');
  await many(env, ['UPDATE trainees SET rep=?, updated_at=? WHERE adm_no=?', b.rep ? 1 : null, nowIso(), t.adm_no], changedStmt());
  await mirrorChanged(env);
  await audit(env, me, 'class rep', `${t.adm_no} ${b.rep ? 'is' : 'is no longer'} a class rep of ${t.class_code}`);
  return { ok: true };
}
/* The groups the bridge keeps: one per class, all trainers, class reps, class coordinators, one per approved panel. */
async function wantedGroups(env) {
  if (!env.GOOGLE_DOMAIN) return [];
  const f = await audienceFacts(env), em = (list) => [...new Set(list.map((x) => lower(x.email || '')).filter(Boolean))].sort();
  const staffBy = new Map(f.staff.map((s) => [lower(s.code), s]));
  const out = f.classes.map((c) => ({ key: 'class:' + c, name: `${c} - students`, want: em(f.trainees.filter((t) => t.class_code === c)) }));
  out.push({ key: 'trainers', name: 'All trainers', want: em([...f.trainers].map((c) => staffBy.get(c)).filter(Boolean)) });
  out.push({ key: 'reps', name: 'Class reps', want: em(f.trainees.filter((t) => t.rep)) });
  out.push({ key: 'coordinators', name: 'Class coordinators', want: em(f.staff.filter((s) => /coordinat/i.test(s.responsibility || ''))) });
  for (const p of f.panels) out.push({ key: 'panel:' + p.id, name: `Panel - ${p.name}`, want: em([p.chair, ...JSON.parse(p.members || '[]')].map((c) => staffBy.get(lower(c))).filter(Boolean)) });
  return out.map((g) => ({ ...g, email: groupEmail(env, g.key, f.panels) }));
}
const hashOf = async (s) => (await sha256Hex(s)).slice(0, 16);
/** For the bridge: messages waiting to be emailed, and the groups whose members changed (a few at a time). */
async function groupsJob(env) {
  const [mail, known] = await many(env, ["SELECT * FROM mail_out WHERE status='queued' ORDER BY at LIMIT 25"], ['SELECT * FROM mail_groups']);
  const byKey = new Map(known.map((g) => [g.key, g])), groups = [], wantedList = await wantedGroups(env);
  for (const g of wantedList) {
    const k = byKey.get(g.key), h = await hashOf(g.email + '|' + g.want.join(','));
    if (k && k.group_name && k.want_hash === h && !k.error) continue;
    groups.push({ key: g.key, email: g.email, name: g.name, description: `${g.name}. Kept by The ARK: members are added and removed automatically.`,
      groupName: k?.email === g.email ? k?.group_name || '' : '', want: g.want, added: JSON.parse(k?.added || '[]'), hash: h });
  }
  // Group email is sent to the group's address, so a message waits until every group it is for exists.
  const ready = new Set(known.filter((g) => g.group_name).map((g) => lower(g.email)));
  const wanted = new Set(wantedList.map((g) => lower(g.email)));
  const sendable = mail.filter((m) => JSON.parse(m.bcc || '[]').every((e) => !wanted.has(lower(e)) || ready.has(lower(e))))
    .map((m) => ({ id: m.id, bcc: JSON.parse(m.bcc || '[]'), replyTo: m.reply_to || '', subject: m.subject, text: m.body,
    html: `<div style="font:15px/1.5 Arial,sans-serif;white-space:pre-wrap">${String(m.body).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>` }))
    .filter((m) => m.bcc.length);
  return { ok: true, mail: sendable, groups: groups.slice(0, 8), more: groups.length > 8 };
}
async function groupsDone(env, b) {
  const now = nowIso(), stmts = [];
  const wanted = new Map((await wantedGroups(env)).map((g) => [g.key, g]));
  for (const r of b.groups || []) {
    const g = wanted.get(r.key); if (!g) continue;
    const k = await one(env, 'SELECT * FROM mail_groups WHERE key=?', r.key);
    const added = new Set(JSON.parse(k?.added || '[]').map(lower));
    (r.added || []).forEach((e) => added.add(lower(e))); (r.removed || []).forEach((e) => added.delete(lower(e)));
    const h = r.error ? null : await hashOf(g.email + '|' + g.want.join(','));
    stmts.push([`INSERT INTO mail_groups (key,email,name,group_name,added,want_hash,synced_at,error,failed) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET email=excluded.email, name=excluded.name, group_name=COALESCE(excluded.group_name, mail_groups.group_name), added=excluded.added, want_hash=excluded.want_hash, synced_at=excluded.synced_at, error=excluded.error, failed=excluded.failed`,
    r.key, g.email, g.name, r.groupName || k?.group_name || null, JSON.stringify([...added]), (r.failed || []).length ? null : h, now, r.error || null, JSON.stringify((r.failed || []).slice(0, 20))]);
  }
  for (const m of b.mail || []) {
    if (m.ok) stmts.push(["UPDATE mail_out SET status='sent', sent_at=?, error=NULL WHERE id=?", now, m.id]);
    else stmts.push([`UPDATE mail_out SET tries=COALESCE(tries,0)+?, error=?, status=CASE WHEN COALESCE(tries,0)+? >= 5 THEN 'failed' ELSE 'queued' END WHERE id=?`, m.later ? 0 : 1, String(m.error || '').slice(0, 300), m.later ? 0 : 1, m.id]);
  }
  if (stmts.length) await many(env, ...stmts);
  return { ok: true };
}
/* ---------- approvals: the stamp, name and QR code on approved documents ----------
 * Approving a term register (the HOD) or a piece of evidence (its trainer or the HOD) makes an approval: a reference, who
 * approved and when, and a fingerprint of what was approved, signed by the server. The printed copy carries a QR code to
 * the public check page, which says whether the document is genuine, has changed since, or was replaced or withdrawn. The
 * check shows no student details. */
const REF_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newRef = () => { const b = crypto.getRandomValues(new Uint8Array(6)); return `ARK-${todayIso().slice(2, 4)}-${[...b].map((n) => REF_CHARS[n % REF_CHARS.length]).join('')}`; };
/** What a register's approval covers: every register of that class and unit in that term, as last saved. */
async function registerPrint(env, so) {
  const rows = await all(env, 'SELECT id, updated_at FROM sessions WHERE class_code=? AND unit_code=? AND term_id=? ORDER BY id', so.class_code, so.unit_code, so.term_id);
  return sha256Hex(rows.map((r) => `${r.id}:${r.updated_at}`).join('|'));
}
const evidencePrint = (r) => `${r.md5 || r.file_id || ''}|v${r.version}${r.changed_at ? '|changed' : ''}`;
const approvalSig = async (env, a) => (await hmacHex(`${a.ref}|${a.kind}|${a.subject}|${a.fingerprint}|${a.at}|${a.by_code}`, await authSecret(env))).slice(0, 32);
async function makeApproval(env, me, role, kind, subject, title, info, fingerprint) {
  const a = { ref: newRef(), kind, subject, fingerprint, at: nowIso(), by_code: me.code };
  const sig = await approvalSig(env, a);
  await many(env, ["UPDATE approvals SET status='replaced', replaced_by=? WHERE kind=? AND subject=? AND status='valid'", a.ref, kind, subject],
    ["INSERT INTO approvals (ref,kind,subject,title,info,fingerprint,by_code,by_name,by_role,at,sig,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,'valid')",
      a.ref, kind, subject, title, JSON.stringify(info), fingerprint, me.code, me.name, role, a.at, sig]);
  return a.ref;
}
const withdrawApprovals = (env, kind, subject) => run(env, "UPDATE approvals SET status='withdrawn' WHERE kind=? AND subject=? AND status='valid'", kind, subject);
/** The public check: genuine, changed since, replaced, withdrawn, or not recognised. */
async function checkApproval(env, ref) {
  const r = await one(env, 'SELECT * FROM approvals WHERE ref=?', String(ref || '').trim().toUpperCase());
  if (!r) return { ok: true, found: false };
  const info = JSON.parse(r.info || '{}');
  let status = r.status;
  if ((await approvalSig(env, r)) !== r.sig) status = 'tampered';
  else if (status === 'valid') {
    let now = r.fingerprint;
    if (r.kind === 'register') { const so = await one(env, 'SELECT * FROM signoffs WHERE id=?', r.subject); now = so ? await registerPrint(env, so) : ''; }
    if (r.kind === 'poe') { const e = await one(env, 'SELECT * FROM evidence WHERE id=?', r.subject); now = e ? evidencePrint(e) : ''; }
    if (r.kind === 'marksheet') { const m = await one(env, 'SELECT * FROM marksheets WHERE id=?', r.subject); now = m ? await marksheetPrint(env, m.class_code, m.unit_code) : ''; }
    if (now !== r.fingerprint) status = 'changed';
  }
  const term = info.termId ? await one(env, 'SELECT name, duration FROM terms WHERE id=?', info.termId) : null;
  return { ok: true, found: true, ref: r.ref, kind: r.kind, title: r.title, status, by: r.by_name, role: r.by_role, at: r.at, replacedBy: r.replaced_by || '',
    details: { classCode: info.classCode || '', unit: [info.unitCode, info.unitName].filter(Boolean).join(' - '), item: info.item || '', version: info.version || '', term: term ? term.duration || term.name : '' } };
}
/* ---------- marksheets: prepared by the trainer, received by the Assessment Officer, approved by the HOD ----------
 * The Excel marksheet's footer is filled from this: names, initials for the signatures, and dates. Approving makes an
 * approval (reference and QR check) over the marks as they stood; a change afterwards shows as "changed since approval". */
const msId = (cls, unit) => `${cls}|${unit}`;
const msOut = (r) => (r ? { id: r.id, classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name || '', status: r.status,
  preparedName: r.prepared_name || '', preparedAt: r.prepared_at || '', receivedName: r.received_name || '', receivedAt: r.received_at || '',
  approvedName: r.approved_name || '', approvedAt: r.approved_at || '', comment: r.comment || '', approvalRef: r.status === 'approved' ? r.approval_ref || '' : '' } : null);
async function marksheetPrint(env, cls, unit) {
  const rows = await all(env, `SELECT adm_no, ${MARK_COLS.join(', ')} FROM unit_marks WHERE class_code=? AND unit_code=? ORDER BY adm_no`, cls, unit);
  return sha256Hex(rows.map((r) => [lower(r.adm_no), ...MARK_COLS.map((c) => r[c] ?? '')].join(',')).join('|'));
}
async function msList(env, b, me) {
  const all_ = seesAll(me) ? await all(env, 'SELECT * FROM marksheets ORDER BY updated_at DESC')
    : await all(env, 'SELECT * FROM marksheets WHERE prepared_code=? ORDER BY updated_at DESC', me.code);
  return { ok: true, marksheets: all_.map(msOut) };
}
async function msSubmit(env, b, me) {
  const cls = String(b.classCode || ''), unit = String(b.unitCode || '');
  await marksAccess(env, me, cls, unit, true);
  const id = msId(cls, unit), old = await one(env, 'SELECT * FROM marksheets WHERE id=?', id), now = nowIso();
  if (old?.status === 'approved' && !b.again) fail('This marksheet is already approved');
  const u = await one(env, 'SELECT unit_name FROM loading WHERE class_code=? AND unit_code=? ORDER BY updated_at DESC LIMIT 1', cls, unit);
  await run(env, `INSERT INTO marksheets (id,class_code,unit_code,unit_name,status,prepared_code,prepared_name,prepared_at,received_code,received_name,received_at,approved_code,approved_name,approved_at,comment,approval_ref,updated_at)
    VALUES (?,?,?,?,'submitted',?,?,?,NULL,NULL,NULL,NULL,NULL,NULL,?,NULL,?) ON CONFLICT(id) DO UPDATE SET status='submitted', prepared_code=excluded.prepared_code, prepared_name=excluded.prepared_name,
    prepared_at=excluded.prepared_at, received_code=NULL, received_name=NULL, received_at=NULL, approved_code=NULL, approved_name=NULL, approved_at=NULL, comment=excluded.comment, approval_ref=NULL, updated_at=excluded.updated_at`,
  id, cls, unit, u?.unit_name || b.unitName || unit, me.code, me.name, now, String(b.comment || '').slice(0, 500), now);
  await withdrawApprovals(env, 'marksheet', id);
  await audit(env, me, 'marksheet', `${id} submitted`);
  return { ok: true, marksheet: msOut(await one(env, 'SELECT * FROM marksheets WHERE id=?', id)) };
}
async function msReceive(env, b, me) {
  const ids = [...new Set((b.ids || [b.id]).filter(Boolean).map(String))].slice(0, BATCH_MAX), now = nowIso();
  if (!ids.length) fail('Choose the marksheets');
  const rows = await all(env, `SELECT * FROM marksheets WHERE id IN ${IN}`, JSON.stringify(ids));
  const ok = rows.filter((r) => r.status === 'submitted');
  if (!ok.length) fail('Only marksheets sent by their trainers can be received');
  await run(env, `UPDATE marksheets SET status='received', received_code=?, received_name=?, received_at=?, updated_at=? WHERE status='submitted' AND id IN ${IN}`, me.code, me.name, now, now, JSON.stringify(ok.map((r) => r.id)));
  await audit(env, me, 'marksheet received', ok.map((r) => r.id).join(', '));
  return { ok: true, marksheets: (await all(env, `SELECT * FROM marksheets WHERE id IN ${IN}`, JSON.stringify(ids))).map(msOut), skipped: ids.length - ok.length };
}
async function msDecideOne(env, id, decision, comment, me) {
  const r = await one(env, 'SELECT * FROM marksheets WHERE id=?', id);
  if (!r) fail('That marksheet has not been sent');
  if (decision === 'approved' && r.status !== 'received') fail('The Assessment Officer receives a marksheet before it is approved');
  if (decision === 'returned' && !comment) fail('Say what needs fixing when returning a marksheet');
  const now = nowIso(), said = comment || (decision === 'approved' ? OK_SAID.marksheet : '');
  let ref = null;
  if (decision === 'approved') {
    ref = await makeApproval(env, me, 'HOD', 'marksheet', id, `Marksheet - ${r.unit_code} ${r.unit_name || ''}`.trim(),
      { classCode: r.class_code, unitCode: r.unit_code, unitName: r.unit_name, trainer: r.prepared_name }, await marksheetPrint(env, r.class_code, r.unit_code));
  } else await withdrawApprovals(env, 'marksheet', id);
  await run(env, 'UPDATE marksheets SET status=?, approved_code=?, approved_name=?, approved_at=?, comment=?, approval_ref=?, updated_at=? WHERE id=?',
    decision, decision === 'approved' ? me.code : null, decision === 'approved' ? me.name : null, decision === 'approved' ? now : null, said.slice(0, 500), ref, now, id);
  await audit(env, me, 'marksheet', `${id} ${decision}`);
  return msOut(await one(env, 'SELECT * FROM marksheets WHERE id=?', id));
}
async function msDecide(env, b, me) {
  if (!['approved', 'returned'].includes(b.decision)) fail('Choose approve or return');
  const comment = String(b.comment || '').trim();
  const ids = [...new Set((b.ids || [b.id]).filter(Boolean).map(String))].slice(0, BATCH_MAX);
  if (!ids.length) fail('Choose the marksheets');
  if (b.decision === 'approved') await confirmPin(env, me, b.pin);
  const out = [], failed = [];
  for (const id of ids) { try { out.push(await msDecideOne(env, id, b.decision, comment, me)); } catch (e) { if (ids.length === 1) throw e; failed.push({ id, error: e.message }); } }
  return { ok: true, marksheets: out, marksheet: out[0], failed };
}

/* ---------- summative practicals (TVET CDACC moderated practical marks) ----------
 * The MIS Officer or HOD uploads the CDACC nominal roll (one row per candidate per unit: Reg No, Center Reg No, Name,
 * Unit Code, Unit Name, Course, Course Level, Series, Assessment Center). It is its own upload: the class lists, the
 * students and the loading are never touched. Each course on the roll is one set of sheets, and each of its units gets
 * an internal assessor (any trainer, a time-limited one too). The assessor enters every candidate's mark, the external
 * verifier the sampled ones; the server works out the moderated marks.
 * The two CDACC sheets (all units of a course; one unit of competency) are made on the device from spSheet / spMarks.
 * Uploading the roll again updates names and adds or drops candidates, but never a candidate who already has a mark. */
let spReadyFlag = false;
async function spReady(env) {
  if (spReadyFlag) return;
  await env.DB.exec(SP_SCHEMA);
  for (const [table, cols] of Object.entries(SP_ADDED)) {
    const have = new Set((await all(env, `PRAGMA table_info(${table})`)).map((c) => c.name));
    for (const c of cols) if (!have.has(c.split(' ')[0])) await env.DB.exec(`ALTER TABLE ${table} ADD COLUMN ${c}`);
  }
  spReadyFlag = true;
}
/* Modular curricula (CDACC, from May 2025): level 3 and 4 units have a theory (T) and a practical (P) mark, each out of 100,
 * entered, verified and moderated on its own. The unit's level is the number after the unit number, after CR, with or
 * without /MA: IT/OS/ICTA/CR/01/4/MA, ENG/OS/AUT/CR/3/4/A, also zero-padded (CR/02/04/A). Levels 5 and 6 have practical
 * marks only. The office can set a unit either way (sp_units.modular, NULL = by the code). Only core units (CR) are taken
 * from the roll: CDACC sets practicals for core units, with the basic and common ones built into them. */
const SP_LEVEL34 = /\/CR\/\d{1,2}\/0?[34](?!\d)/i;
const spModular = (u) => (u.modular === null || u.modular === undefined ? SP_LEVEL34.test(u.unit_code || '') : !!u.modular);
// The same test in SQL (codes are stored without spaces, in capitals): unit number 1-2 digits, level 3/4 or 03/04, then
// the end or a non-digit.
const SP_MODULAR_SQL = `COALESCE(sp_units.modular, ${['[0-9]', '[0-9][0-9]'].flatMap((n) => ['[34]', '0[34]'].flatMap((l) => ['', '[^0-9]*']
  .map((t) => `sp_units.unit_code GLOB '*/CR/${n}/${l}${t}'`))).join(' OR ')})`;
const spNotCore = (code) => /(^|\/)(BC|CC)(\/|$)/.test(code);
const spText = (v, max = 160) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const spId = (level, course, series) => [level, course, series].map((x) => lower(spText(x))).join('|');
/** "RIFT VALLEY INSTITUTE ... (RVIST) (0320134P)" -> name and centre code (the last bracket holding a digit). */
function spCenter(s) {
  const t = spText(s, 200), m = /^(.*?)\s*\(([A-Z0-9]{4,12})\)\s*$/i.exec(t);
  return m && /\d/.test(m[2]) ? { name: m[1].trim(), code: m[2].toUpperCase() } : { name: t, code: '' };
}
// AB: the candidate was absent. Kept as -1, typed only in the internal assessor's column; the moderated mark is AB too.
const SP_AB = -1;
const spMark = (v, ab) => {
  const t = String(v ?? '').trim();
  if (t === '') return { ok: true, v: null };
  if (ab && /^ab$/i.test(t)) return { ok: true, v: SP_AB };
  return /^\d{1,3}$/.test(t) && Number(t) <= 100 ? { ok: true, v: Number(t) } : { ok: false };
};
// People type in the internal and external columns (practical; and theory on a modular unit); the moderated ones are
// always worked out by spRemoderate.
const SP_COL = { internal: ['internal_mark', 'int_by'], external: ['external_mark', 'ext_by'], internalT: ['internal_t', 'int_t_by'], externalT: ['external_t', 'ext_t_by'] };
const SP_PART = { p: ['internal_mark', 'external_mark', 'moderated_mark'], t: ['internal_t', 'external_t', 'moderated_t'] };
/* CDACC moderation. The external verifier re-assesses a random sample of at least 10% of the candidates who were assessed
 * (CDACC Assessment Centre Guide, 4.3.3 II). Mean deviation = the average of (external - internal) over the sampled
 * candidates. Within +/-5 the internal assessor's marks stand; beyond 5 every candidate's mark moves by the mean deviation
 * (CDACC RPL Assessment & Certification Framework, verification of marks). Moderated marks appear only once the sample is big enough.
 * Checked against a filled CDACC sheet (MDS5): (1044 - 1046) / 13 = -0.15, within 5, so the internal marks stood.
 * On a modular unit theory and practical are moderated apart (part 't' and 'p'): CDACC's forms keep the two moderated
 * marks in their own columns and publish no combined figure. Absent candidates (AB) are not assessed, so not counted. */
const SP_SAMPLE_DIV = 10, SP_TOLERANCE = 5;
function spModeration(rows, part = 'p') {
  const [ik, xk] = SP_PART[part], has = (v) => v !== null && v !== undefined;
  const assessed = rows.filter((r) => has(r[ik]) && r[ik] >= 0);
  const both = assessed.filter((r) => has(r[xk]));
  const need = assessed.length ? Math.max(1, Math.ceil(assessed.length / SP_SAMPLE_DIV)) : 0;
  const md = both.length ? Math.round((both.reduce((t, r) => t + r[xk] - r[ik], 0) / both.length) * 100) / 100 : null;
  const ready = assessed.length > 0 && both.length >= need;
  const adjust = ready && Math.abs(md) > SP_TOLERANCE ? md : 0;
  return { assessed: assessed.length, need, sampled: both.length, md, ready, adjust, tolerance: SP_TOLERANCE };
}
const spModerated = (internal, adjust) => Math.max(0, Math.min(100, Math.round(internal + adjust)));
/** Works the moderated marks out again for one unit, or every unit of a course. */
async function spRemoderate(env, cid, unit = null) {
  const rows = await all(env, `SELECT unit_code, reg_no, internal_mark, external_mark, moderated_mark, internal_t, external_t, moderated_t FROM sp_marks WHERE course_id=?${unit ? ' AND unit_code=?' : ''}`,
  cid, ...(unit ? [unit] : []));
  const by = new Map();
  for (const r of rows) { if (!by.has(r.unit_code)) by.set(r.unit_code, []); by.get(r.unit_code).push(r); }
  const upd = [];
  for (const [code, list] of by) {
    const mp = spModeration(list, 'p'), mt = spModeration(list, 't');
    const modOf = (m, i) => (i === null || i === undefined ? null : i < 0 ? SP_AB : m.ready ? spModerated(i, m.adjust) : null);
    for (const r of list) {
      const p = modOf(mp, r.internal_mark), t = modOf(mt, r.internal_t);
      if (p !== (r.moderated_mark ?? null) || t !== (r.moderated_t ?? null)) {
        upd.push(['UPDATE sp_marks SET moderated_mark=?, moderated_t=?, mod_by=? WHERE course_id=? AND unit_code=? AND reg_no=?', p, t, p === null && t === null ? null : 'system', cid, code, r.reg_no]);
      }
    }
  }
  for (let i = 0; i < upd.length; i += 50) await many(env, ...upd.slice(i, i + 50));
  await run(env, SP_RECOUNT + ` WHERE course_id=?${unit ? ' AND unit_code=?' : ''}`, cid, ...(unit ? [unit] : []));
}
// The unit counts (Marks I/E/M on the course card). On a modular unit a candidate's internal or moderated marks count once
// both theory and practical are in; an external mark counts when either part was sampled.
const spCount = (cond) => `(SELECT COUNT(*) FROM sp_marks m WHERE m.course_id=sp_units.course_id AND m.unit_code=sp_units.unit_code${cond ? ' AND ' + cond : ''})`;
const spBoth = (p, t, join) => `(${p} IS NOT NULL ${join} (NOT ${SP_MODULAR_SQL} OR ${t} IS NOT NULL))`;
const SP_RECOUNT = `UPDATE sp_units SET n_cand=${spCount('')}, n_int=${spCount(spBoth('m.internal_mark', 'm.internal_t', 'AND'))},
  n_ext=${spCount(`(m.external_mark IS NOT NULL OR (${SP_MODULAR_SQL} AND m.external_t IS NOT NULL))`)}, n_mod=${spCount(spBoth('m.moderated_mark', 'm.moderated_t', 'AND'))}`;
const spOffice = (me) => me.roles.some((r) => ['MIS', 'HOD', 'IAO'].includes(r));
const spEnters = (me) => me.roles.some((r) => ['TRAINER', 'HOD', 'EAO', 'GUEST'].includes(r));
const spCourseOut = (c) => ({ id: c.id, level: c.level || '', course: c.course || '', series: c.series || '', centerCode: c.center_code || '',
  centerName: c.center_name || '', qualCode: c.qual_code || '', assessDate: c.assess_date || '', candidates: c.candidates || 0 });
const spUnitOut = (u) => ({ code: u.unit_code, name: u.unit_name || u.unit_code, seq: u.seq || 0, assessorCode: u.assessor_code || '', assessorName: u.assessor_name || '',
  assessorReg: u.assessor_reg || '', verifierName: u.verifier_name || '', verifierReg: u.verifier_reg || '', managerName: u.manager_name || '',
  assessDate: u.assess_date || '', candidates: u.n_cand || 0, internal: u.n_int || 0, external: u.n_ext || 0, moderated: u.n_mod || 0, modular: spModular(u) });
// AB (absent) goes out as -1; the app shows it as AB.
const spCandOut = (r) => ({ regNo: r.reg_no, admNo: r.adm_no || '', name: r.name || '', internal: r.internal_mark ?? null, external: r.external_mark ?? null,
  moderated: r.moderated_mark ?? null, internalT: r.internal_t ?? null, externalT: r.external_t ?? null, moderatedT: r.moderated_t ?? null,
  intBy: r.int_by || '', extBy: r.ext_by || '' });
async function spUnit(env, courseId, unitCode) {
  const u = await one(env, 'SELECT * FROM sp_units WHERE course_id=? AND unit_code=?', String(courseId || ''), String(unitCode || ''));
  if (!u) fail('That unit is not on this course’s roll. Refresh and choose it again.');
  return u;
}

/** One course of the nominal roll (the app sends each course it found in the file as its own request). */
async function spUpload(env, b, me) {
  await spReady(env);
  const level = spText(b.level, 60), course = spText(b.course, 160), series = spText(b.series, 60);
  if (!course) fail('Each row needs its Course');
  const id = spId(level, course, series), seen = new Set(), rows = [];
  for (const r of (b.rows || []).slice(0, 8000)) {
    const reg = spText(r.regNo, 60), unit = spText(r.unitCode, 60).replace(/\s+/g, '').toUpperCase(), name = nameCase(spText(r.name, 120));
    if (!reg || !unit || !name || spNotCore(unit)) continue;
    const k = unit + '|' + lower(reg);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({ k, reg, adm: spText(r.admNo, 60), name, unit, unitName: spText(r.unitName, 200) });
  }
  if (!rows.length) fail(`No candidates for ${course}: each row needs a Reg No, a Name and a core Unit Code (basic and common units are left out)`);
  const now = nowIso(), center = spCenter(b.center);
  const had = await all(env, 'SELECT unit_code, seq FROM sp_units WHERE course_id=?', id);
  const seqOf = new Map(had.map((u) => [u.unit_code, Number(u.seq) || 0]));
  const use = rows;
  let next = Math.max(0, ...seqOf.values());
  const units = new Map();
  for (const r of use) if (!units.has(r.unit) || !units.get(r.unit)) units.set(r.unit, r.unitName);
  // New units are numbered after the ones already there (the number is the column on the all-units sheet and its KEY).
  for (const c of [...units.keys()].filter((c) => !seqOf.has(c)).sort((a, z) => a.localeCompare(z, undefined, { numeric: true }))) seqOf.set(c, ++next);
  const keys = JSON.stringify(use.map((r) => r.k));
  const res = await many(env,
    [`INSERT INTO sp_courses (id,level,course,series,center_code,center_name,qual_code,assess_date,candidates,updated_by,updated_at) VALUES (?,?,?,?,?,?,'','',0,?,?)
      ON CONFLICT(id) DO UPDATE SET level=excluded.level, course=excluded.course, series=excluded.series,
      center_code=CASE WHEN excluded.center_code<>'' THEN excluded.center_code ELSE sp_courses.center_code END,
      center_name=CASE WHEN excluded.center_name<>'' THEN excluded.center_name ELSE sp_courses.center_name END,
      updated_by=excluded.updated_by, updated_at=excluded.updated_at`, id, level, course, series, center.code, center.name, me.code, now],
    ...upsertStmts('sp_units', ['course_id', 'unit_code', 'unit_name', 'seq', 'updated_at'],
      [...units].map(([c, n]) => ({ course_id: id, unit_code: c, unit_name: n || c, seq: seqOf.get(c), updated_at: now })), ['course_id', 'unit_code'], ['unit_name', 'updated_at']),
    ...upsertStmts('sp_marks', ['course_id', 'unit_code', 'reg_no', 'adm_no', 'name', 'updated_at'],
      use.map((r) => ({ course_id: id, unit_code: r.unit, reg_no: r.reg, adm_no: r.adm, name: r.name, updated_at: now })), ['course_id', 'unit_code', 'reg_no'], ['adm_no', 'name']),
    // Off the new roll: dropped, unless a mark was already entered for them (kept, and counted for the message).
    [`DELETE FROM sp_marks WHERE course_id=? AND internal_mark IS NULL AND external_mark IS NULL AND moderated_mark IS NULL
      AND internal_t IS NULL AND external_t IS NULL AND moderated_t IS NULL AND (unit_code || '|' || lower(reg_no)) NOT IN (SELECT value FROM json_each(?))`, id, keys],
    [`SELECT COUNT(*) AS n FROM sp_marks WHERE course_id=? AND (unit_code || '|' || lower(reg_no)) NOT IN (SELECT value FROM json_each(?))`, id, keys],
    [SP_RECOUNT + ' WHERE course_id=?', id],
    ['DELETE FROM sp_units WHERE course_id=? AND n_cand=0', id],
    ['UPDATE sp_courses SET candidates=(SELECT COUNT(DISTINCT lower(reg_no)) FROM sp_marks WHERE course_id=?1) WHERE id=?1 RETURNING candidates', id]);
  const kept = res[res.length - 4][0]?.n || 0, candidates = res[res.length - 1][0]?.candidates || 0;
  await spRemoderate(env, id);   // a changed roll changes the sample size each unit needs
  await audit(env, me, 'summative practicals roll', `${level} ${course} (${series}): ${candidates} candidate(s), ${units.size} unit(s)${kept ? `, ${kept} off the roll kept for their marks` : ''}`);
  return { ok: true, id, candidates, units: units.size, entries: use.length, kept };
}

/** Every course and unit (anyone who may enter marks may enter them for any unit). */
async function spCourses(env, b, me) {
  await spReady(env);
  const [courses, units] = await many(env, ['SELECT * FROM sp_courses ORDER BY course, level, series'], ['SELECT * FROM sp_units ORDER BY course_id, seq']);
  const by = new Map();
  for (const u of units) { if (!by.has(u.course_id)) by.set(u.course_id, []); by.get(u.course_id).push(spUnitOut(u)); }
  return { ok: true, courses: courses.map((c) => ({ ...spCourseOut(c), units: by.get(c.id) || [] })) };
}
/** The sheet heading of a course: centre, qualification code and title, date of assessment. */
async function spCourseSave(env, b, me) {
  await spReady(env);
  const c = await one(env, 'SELECT * FROM sp_courses WHERE id=?', String(b.id || ''));
  if (!c) fail('That course is not on the roll. Refresh the page.');
  const v = (k, col, max) => (b[k] === undefined ? c[col] : spText(b[k], max));
  await run(env, 'UPDATE sp_courses SET center_code=?, center_name=?, qual_code=?, course=?, assess_date=?, updated_by=?, updated_at=? WHERE id=?',
    v('centerCode', 'center_code', 40), v('centerName', 'center_name', 200), v('qualCode', 'qual_code', 60), v('course', 'course', 160) || c.course,
    v('assessDate', 'assess_date', 60), me.code, nowIso(), c.id);
  await audit(env, me, 'summative practicals course', `${c.level} ${c.course}: sheet details`);
  return { ok: true, course: spCourseOut(await one(env, 'SELECT * FROM sp_courses WHERE id=?', c.id)) };
}
async function spCourseDelete(env, b, me) {
  await spReady(env);
  const c = await one(env, 'SELECT * FROM sp_courses WHERE id=?', String(b.id || ''));
  if (!c) fail('That course is not on the roll. Refresh the page.');
  await many(env, ['DELETE FROM sp_marks WHERE course_id=?', c.id], ['DELETE FROM sp_units WHERE course_id=?', c.id], ['DELETE FROM sp_courses WHERE id=?', c.id]);
  await audit(env, me, 'summative practicals course removed', `${c.level} ${c.course} (${c.series}), ${c.candidates || 0} candidate(s)`);
  return { ok: true };
}
/** A unit's sign-off details: the assessor's Reg. Code / ID, the centre manager, the date. The assessor's name is not typed:
 *  it is whoever saves the internal marks. */
async function spUnitSave(env, b, me) {
  await spReady(env);
  const u = await spUnit(env, b.courseId, b.unitCode);
  if (!spOffice(me) && !spEnters(me)) fail('You cannot change these details');
  const sets = [], vals = [];
  const put = (col, v) => { sets.push(col + '=?'); vals.push(v); };
  if (b.assessorReg !== undefined) put('assessor_reg', spText(b.assessorReg, 60));
  if (b.managerName !== undefined) put('manager_name', spText(b.managerName, 120));
  if (b.assessDate !== undefined) put('assess_date', spText(b.assessDate, 60));
  // Modular (theory and practical) or not: set by the office when the unit code does not tell it right.
  if (b.modular !== undefined) { if (!spOffice(me)) fail('The HOD, MIS Officer or Assessment Officer sets whether a unit is modular'); put('modular', b.modular ? 1 : 0); }
  if (sets.length) {
    put('updated_at', nowIso());
    await run(env, `UPDATE sp_units SET ${sets.join(', ')} WHERE course_id=? AND unit_code=?`, ...vals, u.course_id, u.unit_code);
    if (b.modular !== undefined) await spRemoderate(env, u.course_id, u.unit_code);
    await audit(env, me, 'summative practicals unit', `${u.unit_code} (${u.course_id}): ${sets.slice(0, -1).map((x) => x.split('=')[0]).join(', ')}`);
  }
  return { ok: true, unit: spUnitOut(await spUnit(env, u.course_id, u.unit_code)) };
}
/** One unit's candidates, marks and moderation (sample needed, mean deviation, the decision). */
async function spMarks(env, b, me) {
  await spReady(env);
  const id = String(b.courseId || ''), unit = String(b.unitCode || '');
  const [cr, ur, rows] = await many(env, ['SELECT * FROM sp_courses WHERE id=?', id], ['SELECT * FROM sp_units WHERE course_id=? AND unit_code=?', id, unit],
    ['SELECT reg_no, adm_no, name, internal_mark, external_mark, moderated_mark, internal_t, external_t, moderated_t, int_by, ext_by FROM sp_marks WHERE course_id=? AND unit_code=? ORDER BY reg_no', id, unit]);
  if (!cr[0] || !ur[0]) fail('That unit is not on this course’s roll. Refresh and choose it again.');
  return { ok: true, course: spCourseOut(cr[0]), unit: spUnitOut(ur[0]), moderation: spModeration(rows, 'p'),
    ...(spModular(ur[0]) ? { moderationT: spModeration(rows, 't') } : {}), candidates: rows.map(spCandOut) };
}
/** Saves one column of a unit's marks (internal or external, practical or theory; a blank clears) and works the moderated
 *  marks out again. */
async function spSave(env, b, me) {
  await spReady(env);
  const kind = String(b.kind || ''), col = SP_COL[kind], internal = kind.startsWith('internal');
  if (!col) fail('Moderated marks are worked out by the system from the internal and external marks');
  if (!spEnters(me)) fail('Trainers, guests and external officers enter these marks');
  const u = await spUnit(env, b.courseId, b.unitCode);
  if (kind.endsWith('T') && !spModular(u)) fail('This unit has practical marks only (it is not on a modular curriculum)');
  const list = (b.marks || []).slice(0, 3000).map((m) => ({ reg: spText(m.regNo, 60), p: spMark(m.mark, internal) })).filter((m) => m.reg);
  const bad = list.find((m) => !m.p.ok);
  if (bad) fail(`Marks are whole numbers from 0 to 100${internal ? ', or AB for absent' : ' (AB for absent goes in the internal column)'} - check ${bad.reg}`);
  const now = nowIso(), sql = `UPDATE sp_marks SET ${col[0]}=?, ${col[1]}=?, updated_at=? WHERE course_id=? AND unit_code=? AND reg_no=?`;
  for (let i = 0; i < list.length; i += 50) await many(env, ...list.slice(i, i + 50).map((m) => [sql, m.p.v, m.p.v === null ? null : me.code, now, u.course_id, u.unit_code, m.reg]));
  // The sheet's Internal Assessor is whoever saves the internal marks (someone saving only external marks is named only
  // while nobody has saved internal ones). The External Verifier lines stay blank on the sheet, for signing by hand.
  if (list.some((m) => m.p.v !== null)) {
    await run(env, `UPDATE sp_units SET assessor_code=?, assessor_name=?, updated_at=? WHERE course_id=? AND unit_code=?${internal ? '' : " AND COALESCE(assessor_name,'')=''"}`,
      me.code, me.name, now, u.course_id, u.unit_code);
  }
  await spRemoderate(env, u.course_id, u.unit_code);
  if (list.length) await audit(env, me, 'summative practical marks', `${u.unit_code} (${u.course_id}): ${list.length} ${kind} mark(s)`);
  return spMarks(env, { courseId: u.course_id, unitCode: u.unit_code }, me);
}
/** Everything the sheets of a course need: heading, units (numbered, sign-off details, moderation) and every mark. */
async function spSheet(env, b, me) {
  await spReady(env);
  const id = String(b.courseId || '');
  const [cr, units, rows] = await many(env, ['SELECT * FROM sp_courses WHERE id=?', id], ['SELECT * FROM sp_units WHERE course_id=? ORDER BY seq', id],
    ['SELECT unit_code, reg_no, adm_no, name, internal_mark, external_mark, moderated_mark, internal_t, external_t, moderated_t FROM sp_marks WHERE course_id=? ORDER BY reg_no', id]);
  if (!cr[0]) fail('That course is not on the roll. Refresh the page.');
  return { ok: true, course: spCourseOut(cr[0]),
    units: units.map((u) => { const list = rows.filter((m) => m.unit_code === u.unit_code);
      return { ...spUnitOut(u), moderation: spModeration(list, 'p'), ...(spModular(u) ? { moderationT: spModeration(list, 't') } : {}) }; }),
    marks: rows.map((m) => ({ unit: m.unit_code, ...spCandOut(m) })) };
}

/* ---------- candidates for the summative assessment ----------
 * The Assessment Officers (and the HOD and MIS Officer) list who may sit a unit's summative assessment, by rules they set:
 * the least attendance this term, which POE items must be in (all of them or at least one), and which marks must be in. */
const POE_ITEMS = ['CAT1', 'CAT2', 'CAT3', 'CAT4', 'PRAC1', 'PRAC2', 'PRAC3'];
async function candidates(env, b, me) {
  const cls = String(b.classCode || ''), unit = String(b.unitCode || '');
  if (!cls || !unit) fail('Choose the class and unit');
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const parts = classParts(cls).length ? classParts(cls) : [cls], P = JSON.stringify(parts);
  const [lo, sess, cks, trs, reqs, ev, mk, staffPct] = await many(env,
    ['SELECT * FROM loading WHERE term_id=? AND class_code=? AND unit_code=?', term.id, cls, unit],
    ['SELECT id, data FROM sessions WHERE class_code=? AND unit_code=?', cls, unit],
    ["SELECT session_id, adm_no, name, scanned_at FROM checkins WHERE status='accepted' AND session_id IN (SELECT id FROM sessions WHERE class_code=? AND unit_code=?)", cls, unit],
    [`SELECT adm_no, name, class_code, status, reg_code FROM trainees WHERE class_code IN ${IN}`, P],
    ["SELECT adm_no, name, status, merged_into FROM requests WHERE class_code=? AND status IN ('pending','rejected','merged')", cls],
    [`SELECT adm_no, item, status, version FROM evidence WHERE unit_code=? AND class_code IN ${IN}`, unit, P],
    [`SELECT * FROM unit_marks WHERE unit_code=? AND class_code IN ${IN}`, unit, P],
    ['SELECT code, late_pct, excused_pct FROM staff']);
  const u = lo[0] || { class_code: cls, unit_code: unit, unit_name: unit, trainer_code: '', trainer_name: '', hours_per_week: 3, lessons_per_week: 2 };
  // Attendance as the term register works it out.
  const weeks = teachingWeeks(term), accepted = acceptedOf(cks);
  const from = weeks[0], to = (() => { const e = new Date(weeks[weeks.length - 1] + 'T00:00:00Z'); e.setUTCDate(e.getUTCDate() + 6); return e.toISOString().slice(0, 10); })();
  const lessons = sess.map((r) => {
    const s = JSON.parse(r.data), marks = {}, names = {};
    for (const m of finalMarks(s, accepted[r.id])) { const k = STATUS_CODE[m.status]; if (k) { marks[m.admNo] = k; names[m.admNo] = m.name; } }
    return { id: r.id, date: s.date, period: s.period, slots: s.slots, kind: s.kind || 'lesson', marks, names };
  }).filter((l) => l.kind === 'lesson' && l.date >= from && l.date <= to);
  const roster = trs.filter(active).map((t) => ({ admNo: t.adm_no, name: t.name }));
  const rejected = new Set(reqs.filter((r) => r.status === 'rejected').map((r) => r.adm_no));
  const alias = Object.fromEntries(reqs.filter((r) => r.status === 'merged' && r.merged_into).map((r) => [r.adm_no, r.merged_into]));
  const pct = staffPct.find((s) => lower(s.code) === lower(u.trainer_code)) || {};
  const h = term.lessonHours || (Number(u.hours_per_week) || 3) / (Number(u.lessons_per_week) || 2);
  const reg = new Map(buildRegister({ weeks, lessons, roster, alias, rejected, h, latePct: pct.late_pct ?? 50, excPct: pct.excused_pct ?? 100 }).map((r) => [lower(r.admNo), r]));
  // The rules.
  const rules = b.rules || {}, minAtt = Math.max(0, Math.min(100, Number(rules.minAtt) || 0));
  // Only what the unit has: a theory unit is never asked for practicals.
  const { type } = unitKindOf(await unitKinds(env), cls, unit), has = markColsOf(type);
  const poeItems = (rules.poe?.items || []).map((i) => String(i).toUpperCase()).filter((i) => POE_ITEMS.includes(i) && (type !== 'T' || !i.startsWith('PRAC')));
  const markItems = (rules.marks?.items || []).map((i) => lower(i)).filter((i) => MARK_COLS.includes(i) && has.includes(i));
  const poeAll = rules.poe?.need !== 'any', marksAll = rules.marks?.need !== 'any', approvedOnly = !!rules.poe?.approvedOnly;
  const latest = new Map();
  for (const e of ev) { const k = lower(e.adm_no) + '|' + e.item, had = latest.get(k); if (!had || e.version > had.version) latest.set(k, e); }
  const marks = new Map(mk.map((m) => [lower(m.adm_no), m]));
  const label = (i) => i.replace(/^(CAT|PRAC)(\d)$/i, (m, a, n) => `${type === 'PO' && /cat/i.test(a) ? 'ORAL' : a.toUpperCase()} ${n}`);
  const students = [...roster].sort((a, c) => String(a.admNo).localeCompare(String(c.admNo), undefined, { numeric: true })).map((t) => {
    const r = reg.get(lower(t.admNo)), att = r && r.pct !== null ? Math.round(r.pct * 1000) / 10 : null;
    const poe = Object.fromEntries(POE_ITEMS.map((i) => [i, latest.get(lower(t.admNo) + '|' + i)?.status || '']));
    const m = marks.get(lower(t.admNo)) || {};
    const got = Object.fromEntries(MARK_COLS.map((c) => [c, m[c] ?? null]));
    const poeIn = (i) => (approvedOnly ? poe[i] === 'approved' : ['approved', 'submitted'].includes(poe[i]));
    const reasons = [];
    if (minAtt && (att === null || att < minAtt)) reasons.push(`Attendance ${att === null ? 'none recorded' : att + '%'} (needs ${minAtt}%)`);
    const poeMiss = poeItems.filter((i) => !poeIn(i));
    if (poeItems.length && (poeAll ? poeMiss.length : poeMiss.length === poeItems.length)) reasons.push(`POE ${poeAll ? 'missing' : 'none of'}: ${poeMiss.map(label).join(', ')}`);
    const markMiss = markItems.filter((c) => got[c] === null);
    if (markItems.length && (marksAll ? markMiss.length : markMiss.length === markItems.length)) reasons.push(`Marks ${marksAll ? 'missing' : 'none of'}: ${markMiss.map((c) => label(c.toUpperCase())).join(', ')}`);
    return { admNo: t.admNo, name: t.name, regCode: trs.find((x) => lower(x.adm_no) === lower(t.admNo))?.reg_code || '', att, poe, marks: got, eligible: !reasons.length, reasons };
  });
  await audit(env, me, 'summative candidates', `${cls} ${unit}: ${students.filter((s) => s.eligible).length} of ${students.length}`);
  return { ok: true, term: { id: term.id, name: term.name, duration: term.duration || '', series: term.series || '' }, classCode: cls, unitCode: unit, unitName: u.unit_name || unit, type,
    trainer: u.trainer_name || '', lessonsHeld: lessons.length, rules: { minAtt, poe: { items: poeItems, need: poeAll ? 'all' : 'any', approvedOnly }, marks: { items: markItems, need: marksAll ? 'all' : 'any' } }, students };
}

/* ---------- deleting (MIS Officer; the Internal Assessment Officer for verification) ----------
 * Verification: a panel (with what it was given), one class-unit given out, or this term's verification altogether.
 * People: a staff account or a student. Their registers, marks and evidence stay (they carry the name). */
async function deletePanel(env, b, me) {
  const p = await one(env, 'SELECT * FROM panels WHERE id=?', String(b.id || ''));
  if (!p) fail('That panel no longer exists');
  const ids = (await all(env, 'SELECT id FROM verifications WHERE panel_id=?', p.id)).map((r) => r.id);
  await many(env, [`DELETE FROM verify_checks WHERE verification_id IN ${IN}`, JSON.stringify(ids)], ['DELETE FROM verifications WHERE panel_id=?', p.id], ['DELETE FROM panels WHERE id=?', p.id]);
  await audit(env, me, 'panel deleted', `${p.name} with ${ids.length} class-unit(s)`);
  return { ok: true, deleted: ids.length };
}
async function deleteVerification(env, b, me) {
  const v = await getVer(env, b.id);
  await many(env, ['DELETE FROM verify_checks WHERE verification_id=?', v.id], ['DELETE FROM verifications WHERE id=?', v.id]);
  await audit(env, me, 'verification deleted', `${v.class_code} ${v.unit_code}`);
  return { ok: true };
}
async function clearVerification(env, b, me) {
  const term = await activeTerm(env);
  if (!term) fail('Set up the term first');
  const ids = (await all(env, 'SELECT v.id FROM verifications v JOIN panels p ON p.id=v.panel_id WHERE p.term_id=?', term.id)).map((r) => r.id);
  await many(env, [`DELETE FROM verify_checks WHERE verification_id IN ${IN}`, JSON.stringify(ids)], [`DELETE FROM verifications WHERE id IN ${IN}`, JSON.stringify(ids)],
    ['DELETE FROM panels WHERE term_id=?', term.id], ['DELETE FROM verify_list WHERE term_id=?', term.id]);
  await audit(env, me, 'verification cleared', `${term.name}: panels, ${ids.length} class-unit(s) and the classes list`);
  return { ok: true, deleted: ids.length };
}
async function deleteStaff(env, b, me) {
  const s = await getStaff(env, b.code);
  if (!s) fail('No staff member with that code');
  if (lower(s.code) === lower(me.code)) fail('You cannot delete your own account');
  await many(env, ['DELETE FROM staff WHERE code=?', s.code], ['DELETE FROM login_fails WHERE code=?', s.code]);
  await kvDel(env, 'staff:' + lower(s.code));
  await audit(env, me, 'staff deleted', `${s.code} ${s.name}`);
  await bumpRoster(env);
  return { ok: true };
}
async function deleteStudent(env, b, me) {
  const t = await one(env, 'SELECT * FROM trainees WHERE adm_no=?', String(b.admNo || '').trim());
  if (!t) fail('No student with that admission number');
  const devs = JSON.stringify((await all(env, 'SELECT device_id FROM devices WHERE adm_no=?', t.adm_no)).map((r) => r.device_id));
  await many(env, ['DELETE FROM trainees WHERE adm_no=?', t.adm_no], ['DELETE FROM enrolments WHERE adm_no=?', t.adm_no],
    [`DELETE FROM push_subs WHERE device_id IN ${IN}`, devs], ['DELETE FROM devices WHERE adm_no=?', t.adm_no]);
  await audit(env, me, 'student deleted', `${t.adm_no} ${t.name} (${t.class_code})`);
  await bumpRoster(env, [t.class_code]);
  return { ok: true };
}

async function driveStatus(env) {
  const [r, archive, quota, req, conn] = await many(env, ["SELECT value FROM meta WHERE key='drive_report'"], ["SELECT value FROM meta WHERE key='archive_email'"], ["SELECT value FROM meta WHERE key='backup_quota_gb'"],
    ["SELECT value FROM meta WHERE key='require_google'"], [`SELECT COUNT(*) AS total, SUM(CASE WHEN g_refresh IS NOT NULL THEN 1 ELSE 0 END) AS connected FROM trainees WHERE COALESCE(status,'active') NOT IN ${GONE}`]);
  return { ok: true, secret: !!env.BRIDGE_SECRET, report: r[0] ? JSON.parse(r[0].value) : null, archiveEmail: archive[0]?.value || '', quotaGb: Number(quota[0]?.value) || 50, domain: env.GOOGLE_DOMAIN || '',
    googleReady: googleReady(env), requireGoogle: googleReady(env) && req[0]?.value !== '0', students: { total: conn[0]?.total || 0, connected: conn[0]?.connected || 0 } };
}

/* Exported for the local test harness (worker/dev.js); not used by Cloudflare. */
export const internals = { all, one, run, many, finalMarks, acceptedMap, setMeta, getMeta, teachingWeeks, activeTerm, weekOf, nudgeDrive, pushToStudent,
  resetCaches() { schemaReady = false; spReadyFlag = false; secretCache = null; keys.clear(); vapidKey = null; vapidTokens.clear(); nudgedAt = 0; },
  resetNudge() { nudgedAt = 0; } };
