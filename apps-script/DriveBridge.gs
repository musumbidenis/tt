/**
 * RVNP Attendance — Google Drive bridge (Apps Script web app, under the school's Google Workspace account).
 *
 * The attendance database lives on Cloudflare; this small script is the only part that touches Drive:
 *   1. Whenever something changes, the database pokes this script (action: nudge) and about two minutes
 *      later it asks what changed and updates, in each trainer's Drive folder, the Google Sheet
 *      "Attendance register - <term>": one tab per class and unit in the class register layout
 *      (WK1–WK12, Possible/Actual hours, %), and a CAT tab where CATs were taken. An hourly trigger
 *      catches anything a missed poke would have left behind.
 *   2. Student phones send POE evidence (PDF) here; it is saved as
 *      POE / <Class> / <Adm No - Name> / <Unit name> - <CAT1…PRAC3> - v<N>.pdf
 *      and listed in the sheet "POE - Evidence index" in the POE folder.
 *   3. Trainers' phones fetch a file here to preview it before approving.
 *   4. Backup (from 1.4.0): approved documents that students keep in their own Drive (shared with this account) are
 *      copied into "The ARK - Archive / <Class> / <Adm No - Name>" in this account's Drive, when the HOD or MIS
 *      Officer asks or on their repeat setting. It stops before this account's Drive is 95% full.
 *   5. Trainers' files (from 1.9.0): at the same times, every trainer's folder (their sheets and anything they keep there)
 *      and the Reports folder are mirrored into "The ARK - Archive / Trainers / <folder>" and "/ Reports".
 * Every upload and preview needs a ticket signed by the database with the shared SECRET, so the open
 * web app address cannot be used to read or write anything else.
 *
 * Set up (once): Project Settings → Script Properties:
 *   WORKER_URL          https://rvnp-attendance.<name>.workers.dev/
 *   TRAINERS_FOLDER_ID  the folder that holds one folder per trainer (the ID from its Drive link)
 *   POE_FOLDER_ID       the POE folder
 *   (WEB_APP_URL        optional: the web app's /exec address, if the automatic one is ever wrong)
 * Then run setup() once (it makes the SECRET, shows it, and starts the hourly safety check), and
 * Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 */

var BRIDGE_VERSION = '1.18.0';
var WEEKS = 12;
var TIME_BUDGET_MS = 4.5 * 60 * 1000;   // stop and carry on next run before Apps Script's 6-minute limit

// Option 2: Trainer personal Drive "The Ark" folder (OAuth handoff via worker)
var ARK_FOLDER_NAME = 'The Ark';

/* ---------- setup ---------- */
function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SECRET')) p.setProperty('SECRET', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  ['WORKER_URL', 'TRAINERS_FOLDER_ID', 'POE_FOLDER_ID'].forEach(function (k) {
    if (!p.getProperty(k)) throw new Error('Add the Script Property ' + k + ' first (Project Settings → Script Properties).');
  });
  DriveApp.getFolderById(p.getProperty('TRAINERS_FOLDER_ID')).getName();   // checks access
  DriveApp.getFolderById(p.getProperty('POE_FOLDER_ID')).getName();
  // Remove all old triggers (hourly, one-off, etc.)
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sync' || t.getHandlerFunction() === 'syncOnce') ScriptApp.deleteTrigger(t);
  });
  p.deleteProperty('NUDGE_ID'); p.deleteProperty('NUDGE_AT'); p.deleteProperty('NUDGE_WANTED');
  // Daily trigger at close of work (5:30 PM)
  ScriptApp.newTrigger('sync').timeBased().atHour(17).nearMinute(30).everyDays(1).create();
  var msg = 'Drive bridge ready.\n\nCopy this SECRET into the Cloudflare Worker as the secret BRIDGE_SECRET:\n\n' + p.getProperty('SECRET') +
    '\n\nThen Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone). Daily sync runs at 17:30.' +
    '\nManual sync available via "syncAndBackup" action.';
  Logger.log(msg);
  return msg;
}

/* ---------- web app: student uploads and trainer previews ---------- */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'file') return json_(viewFile_(p.ticket));
  return json_({ ok: true, bridge: BRIDGE_VERSION });
}
function doPost(e) {
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    Logger.log('doPost: action=' + b.action);
    if (b.action === 'upload') return json_(upload_(b));
    if (b.action === 'tupload') return json_(tupload_(b));
    if (b.action === 'tarchiveList') return json_(tarchiveList_(b));
    if (b.action === 'tarchiveUpload') return json_(tarchiveUpload_(b));
    if (b.action === 'file') return json_(viewFile_(b.ticket));
    if (b.action === 'nudge') return json_(nudge_(b));
    if (b.action === 'bulk') return json_(bulkSave_(b));
    if (b.action === 'trash') { var tt = readTicket_(b.ticket, 'trash'), n = 0; (tt.ids || []).forEach(function (id) { try { DriveApp.getFileById(id).setTrashed(true); n++; } catch (e) { /* gone already */ } }); return json_({ ok: true, trashed: n }); }
    if (b.action === 'trainerBackupNow') {
      Logger.log('doPost: trainerBackupNow action');
      return json_(trainerBackupNow_(b));
    }
    if (b.action === 'manualSync') {
      Logger.log('doPost: manualSync action');
      sync(); return json_({ ok: true, synced: true });
    }
    if (b.action === 'syncAndBackup') {
      Logger.log('doPost: syncAndBackup action');
      sync(); return json_(trainerBackupNow_(b));
    }
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    Logger.log('doPost: error: ' + err);
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function secret_() {
  var s = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!s) throw new Error('The bridge is not set up: run setup()');
  return s;
}
function hmacHex_(msg) {
  return Utilities.computeHmacSha256Signature(msg, secret_()).map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function readTicket_(ticket, kind) {
  var parts = String(ticket || '').split('.');
  if (parts.length !== 2 || hmacHex_(parts[0]) !== parts[1]) throw new Error('That ticket is not valid');
  var body = parts[0].replace(/-/g, '+').replace(/_/g, '/');
  while (body.length % 4) body += '=';
  var t = JSON.parse(Utilities.newBlob(Utilities.base64Decode(body)).getDataAsString('UTF-8'));
  if (t.k !== kind) throw new Error('That ticket is for something else');
  if (t.exp < Date.now()) throw new Error('That ticket has expired');
  return t;
}
function childFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/* ---------- Option 2: Trainer personal Drive "The Ark" (OAuth handoff) ---------- */
/** Fetches fresh access tokens for trainers from the worker. */
function getTrainerAccessTokens_(trainerCodes) {
  if (!trainerCodes || trainerCodes.length === 0) return {};
  Logger.log('getTrainerAccessTokens_: requesting for ' + trainerCodes.length + ' trainers: ' + trainerCodes.join(','));
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('WORKER_URL');
  var ts = Date.now();
  var payload = JSON.stringify({ trainerCodes: trainerCodes });
  var sig = hmacHex_('getTrainerAccessTokens|' + ts + '|' + payload);
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'text/plain;charset=utf-8',
    muteHttpExceptions: true,
    payload: JSON.stringify({ action: 'getTrainerAccessTokens', ts: ts, body: payload, sig: sig })
  });
  var status = res.getResponseCode();
  var body = res.getContentText() || '{}';
  Logger.log('getTrainerAccessTokens_: HTTP ' + status);   // never the reply itself: it holds sign-ins
  var out = JSON.parse(body);
  if (!out.ok) {
    var errMsg = 'Worker getTrainerAccessTokens: ' + (out.error || 'unknown error');
    Logger.log('getTrainerAccessTokens_: ERROR ' + errMsg);
    throw new Error(errMsg);
  }
  Logger.log('getTrainerAccessTokens_: received tokens for ' + Object.keys(out.tokens || {}).length + ' trainers');
  return out.tokens || {};
}

/** Finds or creates "The Ark" folder in trainer's personal Drive using their access token. */
function getOrCreatePersonalArkFolder_(accessToken) {
  var folderName = ARK_FOLDER_NAME;
  Logger.log('getOrCreatePersonalArkFolder_: searching for "' + folderName + '"');
  // Search for existing folder
  var searchRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent("name='" + folderName + "' and mimeType='application/vnd.google-apps.folder' and trashed=false") +
    '&fields=files(id,name)&spaces=drive', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + accessToken },
    muteHttpExceptions: true
  });
  var searchData = JSON.parse(searchRes.getContentText());
  if (searchData.files && searchData.files.length > 0) {
    Logger.log('getOrCreatePersonalArkFolder_: found existing folder id=' + searchData.files[0].id);
    return searchData.files[0].id;
  }
  Logger.log('getOrCreatePersonalArkFolder_: folder not found, creating new one');
  // Create new folder
  var createRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    payload: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder' }),
    muteHttpExceptions: true
  });
  var createData = JSON.parse(createRes.getContentText());
  if (createData.error) throw new Error('Failed to create "The Ark" folder: ' + createData.error.message);
  Logger.log('getOrCreatePersonalArkFolder_: created folder id=' + createData.id);
  return createData.id;
}

/** Writes a record file to trainer's personal "The Ark" folder using their access token. */
function writeToPersonalDriveWithToken_(accessToken, fileName, content, mimeType) {
  Logger.log('writeToPersonalDriveWithToken_: START fileName=' + fileName);
  var folderId = getOrCreatePersonalArkFolder_(accessToken);
  // Check if file already exists
  var searchRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent("name='" + fileName + "' and '" + folderId + "' in parents and trashed=false") +
    '&fields=files(id,name)', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + accessToken },
    muteHttpExceptions: true
  });
  var searchData = JSON.parse(searchRes.getContentText());
  var existingFile = (searchData.files && searchData.files.length > 0) ? searchData.files[0] : null;

  if (existingFile) {
    Logger.log('writeToPersonalDriveWithToken_: updating existing file id=' + existingFile.id);
    // Update existing file
    var updateRes = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/' + existingFile.id + '?uploadType=media', {
      method: 'patch',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': mimeType },
      payload: content,
      muteHttpExceptions: true
    });
    var updateData = JSON.parse(updateRes.getContentText());
    if (updateData.error) throw new Error('Failed to update file: ' + updateData.error.message);
    Logger.log('writeToPersonalDriveWithToken_: updated file id=' + updateData.id);
    return updateData.id;
  } else {
    Logger.log('writeToPersonalDriveWithToken_: creating new file');
    // Create new file
    var createRes = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'post',
      headers: { Authorization: 'Bearer ' + accessToken },
      payload: {
        'metadata': JSON.stringify({ name: fileName, parents: [folderId] }),
        'file': Utilities.newBlob(content, mimeType, fileName)
      },
      muteHttpExceptions: true
    });
    var createData = JSON.parse(createRes.getContentText());
    if (createData.error) throw new Error('Failed to create file: ' + createData.error.message);
    Logger.log('writeToPersonalDriveWithToken_: created file id=' + createData.id);
    return createData.id;
  }
}

/** Syncs attendance/marksheet spreadsheet to trainer's personal "The Ark" folder using their access token. */
function syncToPersonalDriveWithToken_(accessToken, tr, termName, kind, spreadsheetId, spreadsheetUrl) {
  try {
    var folderName = kind === 'marks' ? 'Marksheets' : 'Attendance Registers';
    var personalArkFolderId = getOrCreatePersonalArkFolder_(accessToken);
    var subFolder = getOrCreateSubFolder_(accessToken, personalArkFolderId, folderName);

    // Create a clean file name
    var fileName = (kind === 'marks' ? 'Marksheet - ' : 'Attendance Register - ') + termName + ' - ' + tr.name;
    // Remove invalid characters
    fileName = fileName.replace(/[\/:*?"<>|]/g, '-').slice(0, 100);

    Logger.log('syncToPersonalDriveWithToken_: copying ' + (kind === 'marks' ? 'marksheet' : 'attendance') + ' spreadsheet to personal Drive for ' + tr.code + ' term=' + termName);

    // Copy the spreadsheet to personal Drive
    var copyRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(spreadsheetId) + '/copy?fields=id,name,webViewLink&supportsAllDrives=true', {
      method: 'post',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      payload: JSON.stringify({
        name: fileName,
        parents: [subFolder],
        description: 'Auto-synced from RVNP Attendance Register on ' + new Date().toISOString()
      }),
      muteHttpExceptions: true
    });

    var copyData = JSON.parse(copyRes.getContentText());
    if (copyData.error) {
      // If copy fails (e.g., file already exists), try to find and update existing
      if (copyData.error.code === 409 || copyData.error.message.includes('already exists')) {
        var existing = findFileInFolderByName_(accessToken, subFolder, fileName);
        if (existing) {
          // File exists, we could update it but Drive API doesn't support updating spreadsheet content via copy
          // Instead, we'll trash the old one and create a new copy
          trashFile_(accessToken, existing.id);
          // Retry copy
          copyRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(spreadsheetId) + '/copy?fields=id,name,webViewLink&supportsAllDrives=true', {
            method: 'post',
            headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
            payload: JSON.stringify({
              name: fileName,
              parents: [subFolder],
              description: 'Auto-synced from RVNP Attendance Register on ' + new Date().toISOString()
            }),
            muteHttpExceptions: true
          });
          copyData = JSON.parse(copyRes.getContentText());
          if (copyData.error) throw new Error(copyData.error.message);
        }
      } else {
        throw new Error(copyData.error.message);
      }
    }

    Logger.log('syncToPersonalDriveWithToken_: copied spreadsheet to personal Drive, fileId=' + copyData.id + ', url=' + copyData.webViewLink);

    // Also write the JSON reference for backward compatibility
    var record = {
      term: termName,
      type: kind === 'marks' ? 'marksheet' : 'attendance',
      spreadsheetId: spreadsheetId,
      spreadsheetUrl: spreadsheetUrl,
      personalSpreadsheetId: copyData.id,
      personalSpreadsheetUrl: copyData.webViewLink,
      trainerCode: tr.code,
      trainerName: tr.name,
      updated: new Date().toISOString()
    };
    var jsonFileName = kind === 'marks' ? 'marksheets.json' : 'attendance.json';
    writeToPersonalDriveWithToken_(accessToken, jsonFileName, JSON.stringify(record, null, 2), 'application/json');

  } catch (e) {
    Logger.log('Personal Drive sync failed for ' + (tr.code || tr.name) + ': ' + e);
    // Don't throw - personal Drive sync is secondary, shared Drive is primary
  }
}

/** Gets or creates a subfolder in the given parent folder using the trainer's access token. */
function getOrCreateSubFolder_(accessToken, parentFolderId, folderName) {
  // Search for existing subfolder
  var searchRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent("name='" + folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "' and mimeType='application/vnd.google-apps.folder' and '" + parentFolderId + "' in parents and trashed=false") +
    '&fields=files(id,name)&spaces=drive', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + accessToken },
    muteHttpExceptions: true
  });
  var searchData = JSON.parse(searchRes.getContentText());
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }
  // Create new subfolder
  var createRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    payload: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder', parents: [parentFolderId] }),
    muteHttpExceptions: true
  });
  var createData = JSON.parse(createRes.getContentText());
  if (createData.error) throw new Error('Failed to create subfolder "' + folderName + '": ' + createData.error.message);
  Logger.log('getOrCreateSubFolder_: created subfolder "' + folderName + '" id=' + createData.id);
  return createData.id;
}

/** Finds a file by name in a folder using the trainer's access token. */
function findFileInFolderByName_(accessToken, folderId, fileName) {
  var searchRes = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?q=' +
    encodeURIComponent("name='" + fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "' and '" + folderId + "' in parents and trashed=false") +
    '&fields=files(id,name)&spaces=drive', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + accessToken },
    muteHttpExceptions: true
  });
  var searchData = JSON.parse(searchRes.getContentText());
  return (searchData.files && searchData.files.length > 0) ? searchData.files[0] : null;
}

/** Trashes a file using the trainer's access token. */
function trashFile_(accessToken, fileId) {
  var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?supportsAllDrives=true', {
    method: 'patch',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    payload: JSON.stringify({ trashed: true }),
    muteHttpExceptions: true
  });
  var data = JSON.parse(res.getContentText());
  if (data.error) Logger.log('trashFile_: failed to trash ' + fileId + ': ' + data.error.message);
}

/* ---------- "something changed": the database asks for an update ---------- */
var NUDGE_DELAY_MS = 2 * 60 * 1000;   // wait two minutes, so a burst of changes becomes one update
var NUDGE_STALE_MS = 15 * 60 * 1000;
/** The same signature the database uses for bridgeFeed and bridgeReport, the other way round. */
function verifySigned_(b) {
  var ts = Number(b.ts) || 0;
  if (Math.abs(Date.now() - ts) > NUDGE_STALE_MS) throw new Error('That request is too old (check the clock)');
  if (hmacHex_(b.action + '|' + ts + '|' + (b.body || '')) !== b.sig) throw new Error('The signature does not match: the SECRET differs');
  return JSON.parse(b.body || '{}');
}
/** How long an update is already waiting for, or 0 when none is. Clears away anything left behind,
 *  so one-off triggers never pile up (Apps Script allows only 20 per script). */
function pendingSync_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('NUDGE_ID'), at = Number(p.getProperty('NUDGE_AT') || 0);
  var waiting = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'syncOnce'; });
  var live = id && at > Date.now() - NUDGE_STALE_MS && waiting.filter(function (t) { return t.getUniqueId() === id; })[0];
  if (live) return at;
  waiting.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  p.deleteProperty('NUDGE_ID'); p.deleteProperty('NUDGE_AT');
  return 0;
}
/** Books one update in two minutes, unless one is already booked. */
function scheduleSync_() {
  var waiting = pendingSync_();
  if (waiting) return waiting;
  var p = PropertiesService.getScriptProperties();
  var t = ScriptApp.newTrigger('syncOnce').timeBased().after(NUDGE_DELAY_MS).create();
  p.setProperty('NUDGE_ID', t.getUniqueId());
  p.setProperty('NUDGE_AT', String(Date.now() + NUDGE_DELAY_MS));
  return Number(p.getProperty('NUDGE_AT'));
}
/** Asks for one update soon. Twenty nudges in a row still make a single update. */
function nudge_(b) {
  verifySigned_(b);
  var lock = LockService.getScriptLock();
  // A sync may be running right now and holding the lock. Rather than lose this change until the hourly
  // run, leave a note: the sync books another update for itself when it finishes.
  if (!lock.tryLock(10000)) {
    PropertiesService.getScriptProperties().setProperty('NUDGE_WANTED', '1');
    return { ok: true, queued: false, reason: 'busy' };
  }
  try {
    var before = pendingSync_();
    var at = scheduleSync_();
    return { ok: true, queued: !before, at: at };
  } finally { lock.releaseLock(); }
}
/** What the one-off trigger runs. It deletes itself first, so nothing is left behind even if sync() fails. */
function syncOnce() {
  Logger.log('syncOnce: START');
  var p = PropertiesService.getScriptProperties();
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncOnce') ScriptApp.deleteTrigger(t); });
  } catch (e) { Logger.log('syncOnce: could not tidy the trigger: ' + e); }
  p.deleteProperty('NUDGE_ID'); p.deleteProperty('NUDGE_AT');
  sync();
  Logger.log('syncOnce: DONE');
}

/** POE / Class / Adm - Name / Unit - ITEM - vN.pdf. A version already in the folder moves the new one up. */
function upload_(b) {
  var t = readTicket_(b.ticket, 'up');
  if (!b.data) throw new Error('No file was sent');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('POE_FOLDER_ID'));
    t.folders.forEach(function (f) { folder = childFolder_(folder, f); });
    var v = Number(t.v) || 1, name = t.name;
    var stem = name.replace(/ - v\d+\.pdf$/, '');
    while (folder.getFilesByName(name).hasNext()) { v++; name = stem + ' - v' + v + '.pdf'; }
    var blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'application/pdf', name);
    var file = folder.createFile(blob);
    file.setDescription('POE evidence ' + t.item + ' for ' + t.unit + ', uploaded from the student app ' + new Date().toISOString());
    return { ok: true, fileId: file.getId(), fileName: name, version: v, sig: hmacHex_('done|' + t.id + '|' + file.getId() + '|' + v + '|' + name) };
  } finally { lock.releaseLock(); }
}
/** Trainer POE (1.10.0): a trainer's own evidence (scheme of work, lesson plans, papers, records) goes into their own
 * folder under POE / <term> / <unit>. The ticket carries which trainer, so the folder is found the same way the sheets are. */
function tupload_(b) {
  var t = readTicket_(b.ticket, 'tup');
  if (!b.data) throw new Error('No file was sent');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var folder = resolveFolder_(t.trainer || {}, trainerFolders_());
    if (!folder) throw new Error('No Drive folder for this trainer yet');
    (t.folders || []).forEach(function (f) { folder = childFolder_(folder, String(f).replace(/[\/:*?"<>|]+/g, '-').slice(0, 90)); });
    var v = Number(t.v) || 1, name = t.name;
    var ext = (name.match(/(\.[A-Za-z0-9]{1,5})$/) || ['', ''])[1], stem = name.replace(/ - v\d+(\.[A-Za-z0-9]{1,5})?$/, '');
    while (folder.getFilesByName(name).hasNext()) { v++; name = stem + ' - v' + v + ext; }
    var blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'application/octet-stream', name);
    var file = folder.createFile(blob);
    file.setDescription('Trainer POE ' + t.slot + (t.unit ? ' for ' + t.unit : '') + ', uploaded ' + new Date().toISOString());
    return { ok: true, fileId: file.getId(), fileName: name, version: v, sig: hmacHex_('done|' + t.id + '|' + file.getId() + '|' + v + '|' + name) };
  } finally { lock.releaseLock(); }
}
/** Trainer Archive (new): lists files in the trainer's archive folder (The ARK - Archive / Trainers / <trainer folder>).
 * Returns all files except folders. */
function tarchiveList_(b) {
  var t = readTicket_(b.ticket, 'tarchive');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var archiveRoot = archiveRoot_(PropertiesService.getScriptProperties());
    var trainersFolder = archiveRoot.getFoldersByName('Trainers');
    if (!trainersFolder.hasNext()) return { ok: true, files: [] };
    var trainersDir = trainersFolder.next();
    var trainerFolder = resolveFolder_(t.trainer || {}, trainerFolders_());
    if (!trainerFolder) return { ok: true, files: [] };
    // Find the trainer's folder in the archive
    var archiveTrainers = trainersDir.getFoldersByName(trainerFolder.getName());
    if (!archiveTrainers.hasNext()) return { ok: true, files: [] };
    var archiveTrainerFolder = archiveTrainers.next();
    // List files (not folders) in the archive trainer folder and subfolders
    var files = [];
    listArchiveFiles_(archiveTrainerFolder, files, '');
    // Show all documents (exclude folders only)
    var filtered = files.filter(function (f) {
      return f.mimeType !== 'application/vnd.google-apps.folder';
    });
    return { ok: true, files: filtered };
  } finally { lock.releaseLock(); }
}
/** Helper: recursively list files in a folder and subfolders. */
function listArchiveFiles_(folder, files, prefix) {
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    files.push({
      id: f.getId(),
      name: f.getName(),
      mimeType: f.getMimeType(),
      size: f.getSize(),
      modifiedTime: f.getLastUpdated(),
      description: f.getDescription() || '',
      path: prefix + f.getName()
    });
  }
  var fit = folder.getFolders();
  while (fit.hasNext()) {
    var sub = fit.next();
    listArchiveFiles_(sub, files, prefix + sub.getName() + '/');
  }
}
/** Trainer Archive (new): uploads a file to the trainer's archive folder.
 * Creates subfolders as specified in the ticket. */
function tarchiveUpload_(b) {
  var t = readTicket_(b.ticket, 'tarchive');
  if (!b.data) throw new Error('No file was sent');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var archiveRoot = archiveRoot_(PropertiesService.getScriptProperties());
    var trainersFolder = archiveRoot.getFoldersByName('Trainers');
    if (!trainersFolder.hasNext()) throw new Error('Trainers archive folder not found');
    var trainersDir = trainersFolder.next();
    var trainerFolder = resolveFolder_(t.trainer || {}, trainerFolders_());
    if (!trainerFolder) throw new Error('No Drive folder for this trainer yet');
    // Find or create the trainer's folder in the archive
    var archiveTrainers = trainersDir.getFoldersByName(trainerFolder.getName());
    var archiveTrainerFolder = archiveTrainers.hasNext() ? archiveTrainers.next() : trainersDir.createFolder(trainerFolder.getName());
    // Navigate/create subfolders
    var folder = archiveTrainerFolder;
    (t.folders || []).forEach(function (f) { folder = childFolder_(folder, String(f).replace(/[\/:*?"<>|]+/g, '-').slice(0, 90)); });
    var v = Number(t.v) || 1, name = t.name;
    var ext = (name.match(/(\.[A-Za-z0-9]{1,5})$/) || ['', ''])[1], stem = name.replace(/ - v\d+(\.[A-Za-z0-9]{1,5})?$/, '');
    while (folder.getFilesByName(name).hasNext()) { v++; name = stem + ' - v' + v + ext; }
    var blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'application/octet-stream', name);
    var file = folder.createFile(blob);
    file.setDescription('Trainer Archive ' + (t.slot || 'document') + ', uploaded ' + new Date().toISOString());
    return { ok: true, fileId: file.getId(), fileName: name, version: v, sig: hmacHex_('done|' + t.id + '|' + file.getId() + '|' + v + '|' + name) };
  } finally { lock.releaseLock(); }
}
/** Reports in bulk (server 7.7.0): the app's Excel and PDF files go into Reports / <run> / <folder>, next to the Trainers
 * folder. A file with the same name in that folder is replaced. */
function bulkSave_(b) {
  var t = readTicket_(b.ticket, 'bulk');
  var trainers = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('TRAINERS_FOLDER_ID'));
  var parents = trainers.getParents(), base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var run = childFolder_(childFolder_(base, 'Reports'), t.run);
  var folder = b.folder ? childFolder_(run, String(b.folder).replace(/[\/]+/g, '-').slice(0, 90)) : run;
  (b.files || []).slice(0, 12).forEach(function (f) {
    var name = String(f.name || 'file').slice(0, 120);
    var old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    folder.createFile(Utilities.newBlob(Utilities.base64Decode(f.data), f.mime || 'application/octet-stream', name)).setDescription('Made in bulk by ' + (t.by || 'the app') + ' ' + new Date().toISOString());
  });
  return { ok: true, url: run.getUrl(), folderUrl: folder.getUrl() };
}
function viewFile_(ticket) {
  try {
    var t = readTicket_(ticket, 'view');
    var f = DriveApp.getFileById(t.fileId), blob = f.getBlob();
    return { ok: true, name: f.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ---------- every 10 minutes: attendance sheets and the evidence index ---------- */
function callWorker_(action, body) {
  var p = PropertiesService.getScriptProperties();
  var payload = JSON.stringify(body || {}), ts = Date.now();
  var res = UrlFetchApp.fetch(p.getProperty('WORKER_URL'), {
    method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true,
    payload: JSON.stringify({ action: action, ts: ts, body: payload, sig: hmacHex_(action + '|' + ts + '|' + payload) }),
  });
  var out = JSON.parse(res.getContentText());
  if (!out.ok) throw new Error(action + ': ' + out.error);
  return out;
}

function sync() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {                       // the previous run is still going
    PropertiesService.getScriptProperties().setProperty('NUDGE_WANTED', '1');
    Logger.log('sync: lock busy, exiting');
    return;
  }
  var started = Date.now(), p = PropertiesService.getScriptProperties(), problems = [];
  try {
    Logger.log('sync: START bridge=' + BRIDGE_VERSION);
    // A traversal of the changes can span several runs: PENDING keeps where it got to.
    var pend = JSON.parse(p.getProperty('PENDING') || 'null');
    var since = pend ? pend.since : (p.getProperty('CURSOR') || ''), offset = pend ? pend.offset : 0, startNow = pend ? pend.now : null;
    var folders = trainerFolders_(), sheets = JSON.parse(p.getProperty('SHEETS') || '{}');
    var report = { matched: 0, unmatched: [], sheets: {} };
    var trainers = pend ? JSON.parse(p.getProperty('TRAINERS') || '[]') : null, made = false;
    var trainerTokens = {};

    while (true) {
      var feed = callWorker_('bridgeFeed', { since: since, offset: offset });
      if (!startNow) startNow = feed.now;
      if (feed.trainers) {
        trainers = feed.trainers;
        p.setProperty('TRAINERS', JSON.stringify(trainers));
        // Fetch trainer access tokens now that we have the trainer list from the feed
        var allTrainerCodes = trainers.filter(function (t) { return t.hasRefresh && t.code; }).map(function (t) { return t.code; });
        if (allTrainerCodes.length > 0) {
          Logger.log('sync: fetching tokens for ' + allTrainerCodes.length + ' trainers: ' + allTrainerCodes.join(','));
          trainerTokens = getTrainerAccessTokens_(allTrainerCodes);
          Logger.log('sync: got tokens for ' + Object.keys(trainerTokens).length + ' trainers');
        } else {
          Logger.log('sync: no trainers with connected Google in feed');
        }
      } else {
        Logger.log('sync: no trainers in feed');
      }
      if (!made && trainers) { made = true; makeFolders_(trainers, folders); }
      if (feed.evidence && feed.evidence.length) writeEvidenceIndex_(feed.evidence);
      Logger.log('sync: processing ' + feed.units.length + ' units, offset=' + offset + ', next=' + feed.next);

      feed.units.forEach(function (u) {
        var tr = (trainers || []).filter(function (x) { return lowerEq_(x.code, u.trainerCode); })[0] || { code: u.trainerCode, name: u.trainerName, folder: '' };
        var folder = resolveFolder_(tr, folders);
        if (!folder) { Logger.log('sync: no folder for trainer ' + tr.code + ' (' + tr.name + ')'); return; }
        var accessToken = trainerTokens[tr.code]?.accessToken || null;
        if (!accessToken) { Logger.log('sync: no access token for trainer ' + tr.code); }
        else { Logger.log('sync: personal Drive sync for ' + tr.code + ' term=' + u.termName); }
        var ss = trainerSheet_(tr, folder, u.termName, sheets, null, accessToken);
        writeRegister_(ss, u);
        if (u.cats && u.cats.length) writeCats_(ss, u);
        if (u.marksheet) writeMarksheet_(trainerSheet_(tr, folder, u.termName, sheets, 'marks', accessToken), u);
      });
      p.setProperty('SHEETS', JSON.stringify(sheets));
      if (feed.next === null || feed.next === undefined) { p.setProperty('CURSOR', startNow); p.deleteProperty('PENDING'); Logger.log('sync: feed complete, cursor=' + startNow); break; }
      offset = feed.next;
      if (Date.now() - started > TIME_BUDGET_MS) { p.setProperty('PENDING', JSON.stringify({ since: since, offset: offset, now: startNow })); Logger.log('sync: time budget hit, pending saved'); break; }
    }
    var matchedNow = [];
    (trainers || []).forEach(function (tr) {
      var f = resolveFolder_(tr, folders);
      if (f) { report.matched++; matchedNow.push(tr.code + '=' + f.getId()); var id = sheets[tr.code + '|' + currentTerm_(sheets, tr.code)]; if (id) report.sheets[tr.code] = 'https://docs.google.com/spreadsheets/d/' + id; }
      else report.unmatched.push({ code: tr.code, name: tr.name });
    });
    // A trainer whose folder was only just found (or a new Trainers folder) gets all their registers next run,
    // not only the ones that change from now on.
    var before = JSON.parse(p.getProperty('MATCHED') || '[]'), fresh = matchedNow.filter(function (k) { return before.indexOf(k) === -1; });
    if (fresh.length && since && !p.getProperty('PENDING')) p.deleteProperty('CURSOR');
    p.setProperty('MATCHED', JSON.stringify(matchedNow));
    report.url = webAppUrl_();
    report.indexUrl = p.getProperty('INDEX_ID') ? 'https://docs.google.com/spreadsheets/d/' + p.getProperty('INDEX_ID') : '';
    report.folders = folders.map(function (f) { return { id: f.id, name: f.name }; });
    report.bridge = BRIDGE_VERSION;
    callWorker_('bridgeReport', report);
    // The app's messages and class groups (Groups.gs) go first: people are waiting for them.
    try { if (mailAndGroups_(started)) p.setProperty('NUDGE_WANTED', '1'); } catch (e) { Logger.log('groups and email: ' + e); problems.push('Email and groups: ' + (e && e.message || e)); }
    // Backups use whatever time this run has left; unfinished ones carry on in the next run.
    try { if (backup_(started)) p.setProperty('NUDGE_WANTED', '1'); } catch (e) { Logger.log('backup: ' + e); problems.push('Backup: ' + (e && e.message || e)); }
    try { if (backupTrainers_(started)) p.setProperty('NUDGE_WANTED', '1'); } catch (e) { Logger.log('trainer backup: ' + e); problems.push("Trainers' files backup: " + (e && e.message || e)); }
    // Backup personal "The Ark" folders to Archive (Option 2)
    try { if (backupPersonalDrives_(trainerTokens, started)) p.setProperty('NUDGE_WANTED', '1'); } catch (e) { Logger.log('personal Drive backup: ' + e); problems.push('Personal Drive backup: ' + (e && e.message || e)); }
  } catch (e) { problems.push('Drive update: ' + (e && e.message || e)); throw e; }
  finally {
    lock.releaseLock();
    // For the MIS Officer's System health: how long this run took, what went wrong, the email allowance left today.
    try { callWorker_('bridgeHealth', { ms: Date.now() - started, errors: problems, mailLeft: MailApp.getRemainingDailyQuota(), bridge: BRIDGE_VERSION }); }
    catch (e) { Logger.log('health report: ' + e); }
  }
  // Anything that changed while this run was going, or a page of changes still to work through,
  // gets its own update in two minutes instead of waiting for the hour.
  if (p.getProperty('NUDGE_WANTED') || p.getProperty('PENDING')) {
    p.deleteProperty('NUDGE_WANTED');
    try { scheduleSync_(); } catch (e) { Logger.log('could not book the next update: ' + e); }
  }
}
/* ---------- backup of trainers' files (from 1.9.0) ----------
 * Each trainer's folder and the Reports folder are mirrored into the archive. A file is copied again only when it changed
 * since its last copy: the copy remembers the original's id and modified time (appProperties arkSrc / arkMod), and the
 * older copy is deleted. Files deleted at the source keep their last copy. A run that runs out of time carries on next
 * run (unchanged files are only listed, not copied). */
var FOLDER_MIME = 'application/vnd.google-apps.folder';
function listChildren_(folderId, token) {
  var out = [], page = '';
  do {
    var r = driveApi_('get', '/drive/v3/files?pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&fields='
      + encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,size,appProperties)')
      + '&q=' + encodeURIComponent("'" + folderId + "' in parents and trashed=false") + (page ? '&pageToken=' + encodeURIComponent(page) : ''), null, token);
    out = out.concat(r.files || []); page = r.nextPageToken || '';
  } while (page);
  return out;
}
function mirror_(srcId, dest, ctx) {
  var have = {};
  listChildren_(dest.getId(), ctx.token).forEach(function (c) { var s = c.appProperties && c.appProperties.arkSrc; if (s) have[s] = c; });
  var items = listChildren_(srcId, ctx.token);
  for (var i = 0; i < items.length; i++) {
    if (Date.now() - ctx.started > TIME_BUDGET_MS) { ctx.more = true; return; }
    var f = items[i];
    if (f.mimeType === FOLDER_MIME) { mirror_(f.id, childFolder_(dest, f.name), ctx); if (ctx.more || ctx.paused) return; continue; }
    if (f.mimeType === 'application/vnd.google-apps.shortcut' || f.mimeType === 'application/vnd.google-apps.form') continue;
    var old = have[f.id];
    if (old && old.appProperties.arkMod === f.modifiedTime) { ctx.same++; continue; }
    var size = Number(f.size) || 0;
    if (ctx.limit > 0 && (ctx.used + size) / ctx.limit >= ctx.stopAt) { ctx.paused = true; return; }   // stop before the Drive fills up
    try {
      driveApi_('post', '/drive/v3/files/' + encodeURIComponent(f.id) + '/copy?fields=id&supportsAllDrives=true',
        { name: f.name, parents: [dest.getId()], appProperties: { arkSrc: f.id, arkMod: f.modifiedTime }, description: 'Backup copy made by The ARK' }, ctx.token);
      if (old) { try { driveApi_('delete', '/drive/v3/files/' + encodeURIComponent(old.id) + '?supportsAllDrives=true', null, ctx.token); } catch (e) { /* the old copy stays */ } }
      ctx.used += size; ctx.copied++;
    } catch (e) { ctx.failed++; if (ctx.errors.length < 10) ctx.errors.push(f.name + ': ' + (e && e.message || e)); }
  }
}
/** Returns true when the copying is still going (the next run carries on). */
function backupTrainers_(started) {
  if (Date.now() - started > TIME_BUDGET_MS) return true;
  var p = PropertiesService.getScriptProperties();
  var job = callWorker_('trainerBackupJob', {});
  if (!job.due) return false;
  var root = archiveRoot_(p), ctx = { token: ScriptApp.getOAuthToken(), started: started, used: DriveApp.getStorageUsed(), limit: Number(job.limit) || 0,
    stopAt: Number(job.stopAt) || 0.95, copied: 0, same: 0, failed: 0, errors: [], more: false, paused: false };
  var tdest = childFolder_(root, 'Trainers'), folders = trainerFolders_();
  for (var i = 0; i < folders.length && !ctx.more && !ctx.paused; i++) {
    try { mirror_(folders[i].id, childFolder_(tdest, folders[i].name), ctx); }
    catch (e) { ctx.failed++; if (ctx.errors.length < 10) ctx.errors.push(folders[i].name + ': ' + (e && e.message || e)); }
  }
  if (!ctx.more && !ctx.paused) {
    var trainers = DriveApp.getFolderById(p.getProperty('TRAINERS_FOLDER_ID')), parents = trainers.getParents();
    var base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder(), reports = base.getFoldersByName('Reports');
    if (reports.hasNext()) {
      try { mirror_(reports.next().getId(), childFolder_(root, 'Reports'), ctx); }
      catch (e) { ctx.failed++; if (ctx.errors.length < 10) ctx.errors.push('Reports: ' + (e && e.message || e)); }
    }
  }
  callWorker_('trainerBackupDone', { copied: ctx.copied, same: ctx.same, failed: ctx.failed, errors: ctx.errors, used: ctx.used,
    finished: !ctx.more && !ctx.paused, paused: ctx.paused });
  return ctx.more;
}

/* ---------- backup of the trainers' own Drives ("The Ark" folder) ----------
 * From 1.16.0: every file keeps its folder, and goes into that trainer's one archive folder (Archive / Trainers / <the name of
 * their Trainers folder>), the same one backupTrainers_ uses. Before, all files went flat into a folder named by staff code, where
 * two files with the same name replaced each other. A copy remembers the original's id and modified time (arkSrc / arkMod), so
 * only new and changed files are copied. The trainer's access reads the file and this account's writes it, because neither can
 * do both. The registers and marksheets are left out: those are copies of sheets that backupTrainers_ already backs up. */
var PERSONAL_SKIP = ['Attendance Registers', 'Marksheets'];
var EXPORTS = {
  'application/vnd.google-apps.document': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  'application/vnd.google-apps.spreadsheet': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  'application/vnd.google-apps.presentation': ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx']
};
/** One trainer's folder in the archive, by the name of their Trainers folder; never by staff code alone when a name is known. */
function archiveFolderOf_(tr, folders, trainersArchive) {
  var own = resolveFolder_(tr, folders);
  var name = own ? own.getName() : String(tr.name || tr.code).replace(/[\/:*?"<>|]+/g, ' ').trim();
  return childFolder_(trainersArchive, name || tr.code);
}
/** Copies what is new or changed in one folder of a trainer's Drive, then its folders. */
function mirrorPersonal_(srcId, dest, accessToken, ctx, top) {
  var have = {};
  listChildren_(dest.getId(), ctx.token).forEach(function (c) { var a = c.appProperties; if (a && a.arkSrc) have[a.arkSrc] = c; });
  var items = listChildren_(srcId, accessToken);
  for (var i = 0; i < items.length; i++) {
    if (Date.now() - ctx.started > TIME_BUDGET_MS) { ctx.more = true; return; }
    var f = items[i], ex = EXPORTS[f.mimeType];
    if (f.mimeType === FOLDER_MIME) {
      if (top && PERSONAL_SKIP.indexOf(f.name) !== -1) continue;
      mirrorPersonal_(f.id, childFolder_(dest, f.name), accessToken, ctx, false);
      if (ctx.more || ctx.paused) return;
      continue;
    }
    if (!ex && f.mimeType.indexOf('application/vnd.google-apps.') === 0) continue;   // shortcuts and forms cannot be copied as files
    if (top && /^(attendance|marksheets)\.json$/.test(f.name)) continue;
    var old = have[f.id];
    if (old && old.appProperties.arkMod === f.modifiedTime) { ctx.same++; ctx.files[f.id] = old.id; continue; }
    var size = Number(f.size) || 0;
    if (ctx.limit > 0 && (ctx.used + size) / ctx.limit >= ctx.stopAt) { ctx.paused = true; return; }   // stop before the Drive fills up
    try {
      var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id) + (ex ? '/export?mimeType=' + encodeURIComponent(ex[0]) : '?alt=media'),
        { headers: { Authorization: 'Bearer ' + accessToken }, muteHttpExceptions: true });
      if (res.getResponseCode() >= 300) throw new Error('Drive answered ' + res.getResponseCode());
      var made = dest.createFile(res.getBlob().setName(f.name + (ex ? ex[1] : '')));
      driveApi_('patch', '/drive/v3/files/' + encodeURIComponent(made.getId()) + '?fields=id&supportsAllDrives=true',
        { appProperties: { arkSrc: f.id, arkMod: f.modifiedTime }, description: 'Backup copy made by The ARK' }, ctx.token);
      if (old) { try { driveApi_('delete', '/drive/v3/files/' + encodeURIComponent(old.id) + '?supportsAllDrives=true', null, ctx.token); } catch (e) { /* the old copy stays */ } }
      ctx.files[f.id] = made.getId(); ctx.used += size; ctx.copied++;
    } catch (e) { ctx.failed++; if (ctx.errors.length < 10) ctx.errors.push(f.name + ': ' + (e && e.message || e)); }
  }
}
/** Backs up the trainers in `tokens` ({ code: accessToken }). Returns the counts, and more: true when time ran out. */
function backupPersonal_(tokens, started) {
  var p = PropertiesService.getScriptProperties(), known = JSON.parse(p.getProperty('TRAINERS') || '[]'), folders = trainerFolders_();
  var trainersArchive = childFolder_(archiveRoot_(p), 'Trainers'), results = [];
  var limits = { limit: 0, stopAt: 0.95 };
  try { limits = callWorker_('backupLimit', {}); } catch (e) { Logger.log('backup limit: ' + e); }
  var ctx = { token: ScriptApp.getOAuthToken(), started: started, used: DriveApp.getStorageUsed(), limit: Number(limits.limit) || 0, stopAt: Number(limits.stopAt) || 0.95,
    copied: 0, same: 0, failed: 0, errors: [], more: false, paused: false, files: {} };
  // The run that follows one cut short starts with the trainers it did not reach.
  var codes = Object.keys(tokens).sort(), from = codes.indexOf(p.getProperty('PERSONAL_NEXT') || '');
  if (from > 0) codes = codes.slice(from).concat(codes.slice(0, from));
  p.deleteProperty('PERSONAL_NEXT');
  for (var i = 0; i < codes.length; i++) {
    var code = codes[i];
    if (Date.now() - started > TIME_BUDGET_MS) ctx.more = true;
    if (ctx.more || ctx.paused) { p.setProperty('PERSONAL_NEXT', code); break; }
    var copied = ctx.copied, failed = ctx.failed;
    ctx.files = {};
    try {
      var tr = known.filter(function (x) { return lowerEq_(x.code, code); })[0] || { code: code, name: '' };
      mirrorPersonal_(getOrCreatePersonalArkFolder_(tokens[code]), archiveFolderOf_(tr, folders, trainersArchive), tokens[code], ctx, true);
    } catch (e) { ctx.failed++; if (ctx.errors.length < 10) ctx.errors.push(code + ': ' + (e && e.message || e)); }
    // Tools (tools.js) shows a trainer which of their papers are backed up.
    try { if (Object.keys(ctx.files).length) callWorker_('toolsBackedUp', { trainer: code, files: ctx.files }); } catch (e) { Logger.log('toolsBackedUp: ' + e); }
    results.push({ code: code, copied: ctx.copied - copied, failed: ctx.failed - failed });
    if (ctx.more || ctx.paused) { p.setProperty('PERSONAL_NEXT', code); break; }
  }
  Logger.log('backupPersonal_: ' + ctx.copied + ' copied, ' + ctx.same + ' unchanged, ' + ctx.failed + ' failed' + (ctx.more ? ', more to do' : '') + (ctx.paused ? ', stopped: Drive nearly full' : ''));
  return { copied: ctx.copied, same: ctx.same, failed: ctx.failed, errors: ctx.errors, more: ctx.more, paused: ctx.paused, results: results };
}
/** The daily run. Returns true if it needs more time. */
function backupPersonalDrives_(trainerTokens, started) {
  var tokens = {};
  Object.keys(trainerTokens || {}).forEach(function (code) { var t = trainerTokens[code] && trainerTokens[code].accessToken; if (t) tokens[code] = t; });
  if (!Object.keys(tokens).length) return false;
  if (Date.now() - started > TIME_BUDGET_MS) return true;
  return backupPersonal_(tokens, started).more;
}
/** The MIS Officer's "Back up now", with a ticket holding the trainers' sign-ins. */
function trainerBackupNow_(b) {
  var t = readTicket_(b.ticket, 'trainerBackupNow'), codes = t.trainerCodes || [], tokens = {};
  codes.forEach(function (c) { if ((t.tokens || {})[c]) tokens[c] = t.tokens[c]; });
  var out = Object.keys(tokens).length ? backupPersonal_(tokens, Date.now()) : { copied: 0, failed: 0, results: [] };
  codes.forEach(function (c) { if (!tokens[c]) { out.results.push({ code: c, error: 'No access token' }); out.failed++; } });
  return { ok: true, copied: out.copied, failed: out.failed, results: out.results };
}

/* ---------- backup of approved evidence into this account's Drive ---------- */
var ARCHIVE_ROOT = 'The ARK - Archive';
function driveApi_(method, path, body, token) {
  var res = UrlFetchApp.fetch('https://www.googleapis.com' + path, { method: method, muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token }, payload: body ? JSON.stringify(body) : undefined });
  var out = {}; try { out = JSON.parse(res.getContentText() || '{}'); } catch (e) { out = {}; }
  if (res.getResponseCode() >= 300) throw new Error((out.error && out.error.message) || ('Drive answered ' + res.getResponseCode()));
  return out;
}
function archiveRoot_(p) {
  var id = p.getProperty('ARCHIVE_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted: make a new one */ } }
  var it = DriveApp.getRootFolder().getFoldersByName(ARCHIVE_ROOT);
  var root = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(ARCHIVE_ROOT);
  p.setProperty('ARCHIVE_ID', root.getId());
  return root;
}
/** Copies batches while there is time. Returns true when a backup is still going (the next run carries on). */
function backup_(started) {
  var p = PropertiesService.getScriptProperties();
  // Drive's "about" gives this account's address with the Drive permission the script already has (Session.getEffectiveUser()
  // would need userinfo.email). Its storage figures are the whole college's when storage is pooled, so the space used is
  // this account's own (DriveApp), and the limit is the allowance the MIS Officer typed in (it comes with each job).
  var token = ScriptApp.getOAuthToken(), folders = {}, root = null;
  var about = driveApi_('get', '/drive/v3/about?fields=user(emailAddress)', null, token);
  var email = (about.user && about.user.emailAddress) || '';
  var used = DriveApp.getStorageUsed(), limit = 0;
  while (Date.now() - started < TIME_BUDGET_MS) {
    var job = callWorker_('backupJob', { email: email, used: used });
    limit = Number(job.limit) || 0;
    if (!job.due) return false;
    root = root || archiveRoot_(p);
    var results = [], paused = false, i;
    for (i = 0; i < job.files.length && Date.now() - started < TIME_BUDGET_MS; i++) {
      var f = job.files[i];
      try {
        var meta = driveApi_('get', '/drive/v3/files/' + encodeURIComponent(f.fileId) + '?fields=md5Checksum,size&supportsAllDrives=true', null, token);
        var size = Number(meta.size) || 0;
        if (limit > 0 && (used + size) / limit >= job.stopAt) { paused = true; break; }   // stop before the Drive fills up
        var key = f.folders.join('/'), folder = folders[key];
        if (!folder) { folder = root; f.folders.forEach(function (n) { folder = childFolder_(folder, n); }); folders[key] = folder; }
        var copy = driveApi_('post', '/drive/v3/files/' + encodeURIComponent(f.fileId) + '/copy?fields=id&supportsAllDrives=true',
          { name: f.name, parents: [folder.getId()], description: 'Backup copy of approved POE evidence, made by The ARK' }, token);
        used += size;
        results.push({ id: f.id, archiveId: copy.id, md5: meta.md5Checksum || '' });
      } catch (e) { results.push({ id: f.id, error: String(e && e.message || e) }); }
      if (results.length >= 20) { callWorker_('backupDone', { results: results, used: used, limit: limit }); results = []; }
    }
    callWorker_('backupDone', { results: results, used: used, limit: limit, paused: paused });
    if (paused) return false;
    if (i < job.files.length) return true;            // out of time in the middle of a batch
  }
  return true;
}

/** The address phones use. A school-domain address (/a/macros/<domain>/) is turned into the plain one, which
 * works for students who are not signed in; WEB_APP_URL in Script Properties overrides it if ever needed. */
function webAppUrl_() {
  var own = PropertiesService.getScriptProperties().getProperty('WEB_APP_URL');
  var url = own || ScriptApp.getService().getUrl() || '';
  return url.replace(/\/a\/macros\/[^/]+\//, '/macros/').replace(/\/dev$/, '/exec');
}
/** Run by hand to rewrite every trainer's sheet from the database on the next update (or straight away). */
function resyncAll() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('CURSOR'); p.deleteProperty('PENDING'); p.deleteProperty('NUDGE_WANTED');
  pendingSync_();   // an update already waiting is dropped: this run covers everything anyway
  sync();
}
function currentTerm_(sheets, code) {
  var keys = Object.keys(sheets).filter(function (k) { return k.indexOf(code + '|') === 0; });
  return keys.length ? keys[keys.length - 1].split('|')[1] : '';
}
function lowerEq_(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }

/* ---------- finding each trainer's folder ---------- */
function trainerFolders_() {
  var out = [], it = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('TRAINERS_FOLDER_ID')).getFolders();
  while (it.hasNext()) { var f = it.next(); out.push({ id: f.getId(), name: f.getName(), folder: f }); }
  return out;
}
/** Every trainer in the loading gets a folder of their own in the Trainers folder, unless one already matches. */
function makeFolders_(trainers, folders) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('TRAINERS_FOLDER_ID'));
  trainers.forEach(function (tr) {
    if (!tr.code || resolveFolder_(tr, folders)) return;
    try {
      var f = root.createFolder(String(tr.name || tr.code).replace(/[\/:*?"<>|]+/g, ' ').trim() || tr.code);
      folders.push({ id: f.getId(), name: f.getName(), folder: f });
    } catch (e) { Logger.log('could not make a folder for ' + tr.code + ': ' + e); }
  });
}
function words_(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean); }
/** The MIS Officer's choice first; else a folder naming the staff code; else the one folder with the trainer's surname. */
function resolveFolder_(tr, folders) {
  if (tr.folder) { var o = folders.filter(function (f) { return f.id === tr.folder; })[0]; if (o) return o.folder; try { return DriveApp.getFolderById(tr.folder); } catch (e) { /* not reachable */ } }
  var code = String(tr.code || '').toUpperCase();
  var byCode = folders.filter(function (f) { return words_(f.name).indexOf(code) !== -1 || f.name.toUpperCase().indexOf(code) !== -1; });
  if (byCode.length === 1) return byCode[0].folder;
  var w = words_(tr.name);
  if (w.length > 1 && /^[A-Z]{2,4}$/.test(w[0]) && w[0] !== w[w.length - 1]) w = w.slice(1);   // "ICT MUSUMBI .D": department prefix
  var surname = w.filter(function (x) { return x.length >= 3; }).sort(function (a, b) { return b.length - a.length; })[0];
  if (!surname) return null;
  var hits = folders.filter(function (f) { return words_(f.name).indexOf(surname) !== -1; });
  if (hits.length > 1) {
    var initials = w.filter(function (x) { return x !== surname; }).map(function (x) { return x[0]; });
    hits = hits.filter(function (f) { var fw = words_(f.name); return initials.every(function (i) { return fw.some(function (x) { return x[0] === i && x !== surname; }); }); });
  }
  return hits.length === 1 ? hits[0].folder : null;
}

/* ---------- the trainer's attendance sheet ---------- */
function trainerSheet_(tr, folder, termName, sheets, kind, accessToken) {
  var marks = kind === 'marks';
  var key = (marks ? 'M|' : '') + tr.code + '|' + termName, id = sheets[key];
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* deleted: make a new one */ } }
  var name = (marks ? 'Marksheets - ' : 'Attendance register - ') + termName;
  var it = folder.getFilesByName(name);
  var ss = it.hasNext() ? SpreadsheetApp.openById(it.next().getId()) : null;
  if (!ss) {
    ss = SpreadsheetApp.create(name);
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    var first = ss.getSheets()[0];
    first.setName('About');
    first.getRange(1, 1, 3, 1).setValues(marks
      ? [['Continuous assessment marksheets for ' + tr.name + ' — ' + termName], ['Updated automatically, within a few minutes of marks being entered in the RVNP attendance app. Changes made here are overwritten: enter marks in the app.'], ['One tab per class and unit, in the RVNP marksheet layout.']]
      : [['Attendance register for ' + tr.name + ' — ' + termName], ['Updated automatically, within a few minutes of a register being marked in the RVNP attendance app. Changes made here are overwritten.'], ['One tab per class and unit; CAT registers in the tabs ending in "CATs".']]);
    first.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  }
  sheets[key] = ss.getId();
  // Sync to trainer's personal "The Ark" folder if they have connected Google Drive
  if (accessToken) {
    Logger.log('trainerSheet_: syncing to personal Drive for ' + tr.code + ' term=' + termName + ' kind=' + (marks ? 'marks' : 'attendance'));
    syncToPersonalDriveWithToken_(accessToken, tr, termName, marks ? 'marks' : 'attendance', ss.getId(), ss.getUrl());
  }
  return ss;
}
function tabName_(u, suffix) {
  return (String(u.classCode).split(' ').pop() + ' ' + u.unitCode + (suffix || '')).replace(/[\[\]\*\?\/\\:]/g, '-').slice(0, 90);
}
function colName_(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

/** Writes one class register in RVNP's layout. Rows 1–8 are the heading, then one row per student, then the comments.
 * From server 7.43.0 the columns come from the server (u.weekCols): the weeks marked, latest first, with their CATs and practicals. */
function writeRegister_(ss, u) {
  var name = tabName_(u), sh = ss.getSheetByName(name), fresh = !sh;
  if (!sh) sh = ss.insertSheet(name);
  var groups = u.weekCols;
  if (!groups) {   // an older server: 12 weeks of 3 lessons
    groups = [];
    for (var g = 0; g < WEEKS; g++) groups.push({ label: 'WK' + (g + 1), cols: [{ label: '1' }, { label: '2' }, { label: '3' }] });
  } else if (!groups.length) groups = [{ label: '', cols: [{ label: '1' }, { label: '2' }] }];
  var cols = groups.reduce(function (a, g) { return a.concat(g.cols); }, []), N = cols.length;
  // The heading's fields share the width: the lecturer and class, then DURATION / LEVEL (at p) and its value (at q).
  var p = 3 + Math.max(1, Math.round(N * 0.5)), q = p + Math.max(1, Math.round(N * 0.17));
  var W = 3 + N + 3, n = Math.max(1, u.rows.length), last = 8 + n + 2;
  var blank = function () { var r = []; for (var i = 0; i < W; i++) r.push(''); return r; };
  var v = [];
  for (var i = 0; i < last; i++) v.push(blank());
  v[0][2] = 'RIFT VALLEY NATIONAL POLYTECHNIC';
  v[1][2] = 'NAME OF LECTURER'; v[1][3] = u.trainerName; v[1][p] = 'DURATION'; v[1][q] = u.duration;
  v[2][2] = 'CLASS'; v[2][3] = u.misClass + (u.misClass !== u.classCode ? ' (' + u.classCode + ')' : ''); v[2][p] = 'LEVEL'; v[2][q] = u.level;
  v[3][2] = 'SUBJECT'; v[3][3] = u.unitCode + ' - ' + u.unitName;
  v[4][0] = 'GENERAL CLASS REGISTER';
  v[5][0] = 'FILTERED BY: {Class: ' + u.misClass + '}   -   ' + u.termName + '   -   updated ' + Utilities.formatDate(new Date(), 'Africa/Nairobi', 'd MMM yyyy HH:mm');
  v[6][0] = '#'; v[6][1] = 'ADMISSION NO'; v[6][2] = 'NAMES';
  var at = 3;
  groups.forEach(function (g) { v[6][at] = g.label; g.cols.forEach(function (c) { v[7][at++] = c.label; }); });
  v[6][W - 3] = 'Possible Hrs'; v[6][W - 2] = 'Actual Hrs'; v[6][W - 1] = 'Actual Attendance %';
  u.rows.forEach(function (r, i) {
    var row = v[8 + i];
    row[0] = i + 1; row[1] = r.admNo; row[2] = r.name + (r.pending ? ' (pending)' : '');
    for (var c = 0; c < N; c++) row[3 + c] = (r.vals || r.cells)[c] || '';
    row[W - 3] = r.possible || ''; row[W - 2] = r.actual || ''; row[W - 1] = r.pct === null ? '-' : r.pct;
  });
  v[last - 2][0] = "Lecturer's Comment"; v[last - 2][3] = u.lecturerComment || '';
  v[last - 1][0] = "HOD's Comment"; v[last - 1][3] = u.hodComment || '';
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  if (sh.getMaxRows() < last) sh.insertRowsAfter(sh.getMaxRows(), last - sh.getMaxRows());
  sh.getRange(1, 1, last, W).setValues(v);
  var L = colName_(W);
  ['C1:' + L + '1', 'D2:' + colName_(p) + '2', colName_(p + 1) + '2:' + colName_(q) + '2', colName_(q + 1) + '2:' + L + '2', 'D3:' + colName_(p) + '3', colName_(p + 1) + '3:' + colName_(q) + '3', colName_(q + 1) + '3:' + L + '3', 'D4:' + L + '4', 'A5:' + L + '5', 'A6:' + L + '6',
    'A' + (last - 1) + ':C' + (last - 1), 'D' + (last - 1) + ':' + L + (last - 1), 'A' + last + ':C' + last, 'D' + last + ':' + L + last]
    .forEach(function (a) { sh.getRange(a).merge(); });
  at = 4;
  groups.forEach(function (g) { if (g.cols.length > 1) sh.getRange(7, at, 1, g.cols.length).merge(); at += g.cols.length; });
  ['A7:A8', 'B7:B8', 'C7:C8', colName_(W - 2) + '7:' + colName_(W - 2) + '8', colName_(W - 1) + '7:' + colName_(W - 1) + '8', L + '7:' + L + '8'].forEach(function (a) { sh.getRange(a).merge(); });
  sh.getRange(1, 1, 8, W).setFontWeight('bold').setVerticalAlignment('middle');
  sh.getRange(7, 4, 2, N).setWrap(true);
  sh.getRange(9, 4, n, N).setBackground(null).setTextRotation(0);
  sh.getRange('C1').setFontSize(14).setHorizontalAlignment('center');
  sh.getRange('A5:A6').setHorizontalAlignment('center');
  sh.getRange(7, 1, 2 + n, W).setBorder(true, true, true, true, true, true).setHorizontalAlignment('center');
  sh.getRange(9, 2, n, 2).setHorizontalAlignment('left');
  sh.getRange(9, W, n, 1).setNumberFormat('0.0%');
  sh.getRange(last - 1, 1, 2, W).setBorder(true, true, true, true, true, true).setVerticalAlignment('top').setWrap(true);
  sh.getRange(last - 1, 1, 2, 3).setFontWeight('bold');
  // The number of columns changes as weeks are marked, so their widths are set each time.
  var unit = Math.max(30, Math.floor(800 / cols.reduce(function (a, c) { return a + (c.cat ? 2 : 1); }, 0)));
  cols.forEach(function (c, k) { sh.setColumnWidth(4 + k, unit * (c.cat ? 2 : 1)); });
  sh.setColumnWidths(W - 2, 2, 70); sh.setColumnWidth(W, 90);
  if (fresh) {
    sh.setColumnWidth(1, 32); sh.setColumnWidth(2, 150); sh.setColumnWidth(3, 230);
    sh.setFrozenRows(8);   // columns are not frozen: the heading rows are merged across them, which Sheets refuses
  }
  var cells = sh.getRange(9, 4, n, N), rules = [];
  [['P', '#e0f2e7', '#10773c'], ['L', '#fcefd8', '#a35f00'], ['A', '#fbe4e5', '#c42830'], ['Ab', '#fbe4e5', '#c42830'], ['E', '#e2eaf5', '#33598a']].forEach(function (x) {
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(x[0]).setBackground(x[1]).setFontColor(x[2]).setRanges([cells]).build());
  });
  sh.setConditionalFormatRules(rules);
}

/** The CAT register: the class register's heading (college, lecturer, class, level, subject), then S/NO, admission no, names
 * and a column per CAT with totals. From server 6.9.0 (u.catTable) a student absent from a CAT who sat its make-up reads
 * "Ab (Supplementary CAT - Sat 19 Mar)"; from 7.3.0 the columns are CAT 1, CAT 2 … */
function writeCats_(ss, u) {
  var name = tabName_(u, ' CATs'), sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var t = u.catTable || { cols: u.cats.map(function (c) { return { label: c.title, date: c.date }; }),
    vals: u.rows.map(function (r) { return u.cats.map(function (c) { return c.marks[r.admNo] || ''; }); }), totals: [] };
  var W = 3 + Math.max(t.cols.length, 4), H = 7;
  var blank = function () { var r = []; for (var i = 0; i < W; i++) r.push(''); return r; };
  var v = [];
  for (var i = 0; i < H; i++) v.push(blank());
  v[0][2] = 'RIFT VALLEY NATIONAL POLYTECHNIC';
  v[1][2] = 'NAME OF LECTURER'; v[1][3] = u.trainerName; v[1][5] = 'DURATION'; v[1][6] = u.duration;
  v[2][2] = 'CLASS'; v[2][3] = u.misClass + (u.misClass !== u.classCode ? ' (' + u.classCode + ')' : ''); v[2][5] = 'LEVEL'; v[2][6] = u.level;
  v[3][2] = 'SUBJECT'; v[3][3] = u.unitCode + ' - ' + u.unitName;
  v[4][0] = 'CAT ATTENDANCE REGISTER';
  v[5][0] = 'FILTERED BY: {Class: ' + u.misClass + '}   -   ' + u.termName + '   -   not counted in the class register hours';
  v[6][0] = 'S/NO'; v[6][1] = 'ADMISSION NO'; v[6][2] = 'NAMES';
  t.cols.forEach(function (c, k) { v[6][3 + k] = c.label + '\n' + c.date; });
  u.rows.forEach(function (r, i) { var row = blank(); row[0] = i + 1; row[1] = r.admNo; row[2] = r.name; (t.vals[i] || []).forEach(function (x, k) { row[3 + k] = x; }); v.push(row); });
  t.totals.forEach(function (x) { var row = blank(); row[0] = x[0]; x[1].forEach(function (y, k) { row[3 + k] = y; }); v.push(row); });
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  if (sh.getMaxRows() < v.length) sh.insertRowsAfter(sh.getMaxRows(), v.length - sh.getMaxRows());
  sh.getRange(1, 1, v.length, W).setValues(v);
  var L = colName_(W);
  ['C1:' + L + '1', 'D2:E2', 'G2:' + L + '2', 'D3:E3', 'G3:' + L + '3', 'D4:' + L + '4', 'A5:' + L + '5', 'A6:' + L + '6'].forEach(function (a) { sh.getRange(a).merge(); });
  sh.getRange(1, 1, H, W).setFontWeight('bold').setVerticalAlignment('middle');
  sh.getRange('C1').setFontSize(14).setHorizontalAlignment('center');
  sh.getRange('A5:A6').setHorizontalAlignment('center');
  var tc = 3 + t.cols.length;
  sh.getRange(H, 1, v.length - H + 1, tc).setBorder(true, true, true, true, true, true).setHorizontalAlignment('center').setWrap(true);
  sh.getRange(H + 1, 2, u.rows.length || 1, 2).setHorizontalAlignment('left');
  t.totals.forEach(function (x, i) { var r = v.length - t.totals.length + 1 + i; sh.getRange(r, 1, 1, 3).merge().setFontWeight('bold').setHorizontalAlignment('left'); });
  sh.setFrozenRows(H);
}

/** The continuous assessment marks sheet per unit of competency, in the RVNP layout. AVG = sum ÷ 3. */
function writeMarksheet_(ss, u) {
  // A theory unit (server 7.44.0) has no practical columns: its three marks and average take the eight columns in pairs.
  var one = u.marksheet.theoryOnly === true, word = u.marksheet.oral ? 'ORAL ' : 'CAT ', pairs = [['E', 'F'], ['G', 'H'], ['I', 'J'], ['K', 'L']];
  var m = u.marksheet, name = tabName_(u), sh = ss.getSheetByName(name), fresh = !sh;
  if (!sh) sh = ss.insertSheet(name);
  var W = 12, n = Math.max(1, m.rows.length), first = 11, last = first + n - 1, foot = last + 2, end = foot + 4;
  var v = [];
  for (var i = 0; i < end; i++) { var r = []; for (var j = 0; j < W; j++) r.push(''); v.push(r); }
  v[0][0] = 'THE RIFT VALLEY NATIONAL POLYTECHNIC'; v[1][0] = 'DEPARTMENT OF COMPUTING AND INFORMATICS'; v[2][0] = 'CONTINUOUS ASSESSMENT MARKS SHEET PER UNIT OF COMPETENCY';
  v[4][0] = 'Course Code:'; v[4][2] = m.courseCode; v[4][4] = 'Course Name:'; v[4][6] = m.courseName;
  v[5][0] = 'Unit Code:'; v[5][2] = m.cdacc ? m.cdacc + ' (' + u.unitCode + ')' : u.unitCode; v[5][4] = 'Unit Title:'; v[5][6] = u.unitName;
  v[6][0] = 'Assessment Series:'; v[6][2] = m.series;
  v[8][0] = 'S/N'; v[8][1] = 'Candidate’s Reg Code'; v[8][2] = 'Center Admission No.'; v[8][3] = 'Candidate’s Name'; v[8][4] = (one ? 'Theory' : m.oral ? 'Oral' : 'Oral/Theory') + ' Marks (100%)'; if (!one) v[8][8] = 'Practical Marks (100%)';
  (one ? ['CAT 1', '', 'CAT 2', '', 'CAT 3', '', 'AVG', ''] : [word + 1, word + 2, word + 3, 'AVG', 'PRAC 1', 'PRAC 2', 'PRAC 3', 'AVG']).forEach(function (t, k) { v[9][4 + k] = t; });
  m.rows.forEach(function (s, i) {
    var row = v[first - 1 + i], rn = first + i;
    row[0] = i + 1; row[1] = s.regCode || ''; row[2] = s.admNo; row[3] = s.name;
    if (one) {
      for (var j2 = 0; j2 < 3; j2++) row[4 + 2 * j2] = s.cat[j2] === null ? '' : s.cat[j2];
      row[10] = '=IF(COUNT(E' + rn + ':J' + rn + ')=3,ROUND(SUM(E' + rn + ':J' + rn + ')/3,0),"C.R.N.M")';
      return;
    }
    for (var k = 0; k < 3; k++) { row[4 + k] = s.cat[k] === null ? '' : s.cat[k]; row[8 + k] = s.prac[k] === null ? '' : s.prac[k]; }
    // AVG only with all three marks; otherwise C.R.N.M.
    row[7] = '=IF(COUNT(E' + rn + ':G' + rn + ')=3,ROUND(SUM(E' + rn + ':G' + rn + ')/3,0),"C.R.N.M")';
    row[11] = '=IF(COUNT(I' + rn + ':K' + rn + ')=3,ROUND(SUM(I' + rn + ':K' + rn + ')/3,0),"C.R.N.M")';
  });
  // Prepared by the unit's trainer, received by the Assessment Officer, approved by the HOD; initials sign (server 7.3.0).
  var f = m.footer || {};
  [['Prepared by:', f.prepared], ['Received by:', f.received], ['Approved by:', f.approved]].forEach(function (x, k) {
    var who = x[1] || {}, row = v[foot - 1 + k];
    row[0] = x[0]; row[2] = who.name || ''; row[4] = 'Signature:'; row[6] = who.initials || ''; row[8] = 'Date:'; row[9] = who.date || '';
  });
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  if (sh.getMaxRows() < end) sh.insertRowsAfter(sh.getMaxRows(), end - sh.getMaxRows());
  sh.getRange(1, 1, end, W).setValues(v);
  ['A1:L1', 'A2:L2', 'A3:L3', 'A5:B5', 'C5:D5', 'E5:F5', 'G5:L5', 'A6:B6', 'C6:D6', 'E6:F6', 'G6:L6', 'A7:B7', 'C7:D7',
    'A9:A10', 'B9:B10', 'C9:C10', 'D9:D10'].concat(one ? ['E9:L9'] : ['E9:H9', 'I9:L9']).forEach(function (a) { sh.getRange(a).merge(); });
  sh.getRange('A1:L3').setHorizontalAlignment('center').setFontWeight('bold');
  sh.getRange('A1').setFontSize(13); sh.getRange('A3').setFontColor('#1f6fbf');
  sh.getRange('A5:A7').setFontWeight('bold'); sh.getRange('E5:E6').setFontWeight('bold');
  sh.getRange('A9:L10').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
  if (one) { pairs.forEach(function (p) { sh.getRange(p[0] + '10:' + p[1] + last).mergeAcross(); }); sh.getRange('E10:L10').setBackground('#d9d9d9'); }
  else { sh.getRange('E10:H10').setBackground('#d9d9d9'); sh.getRange('I10:L10').setBackground('#fbe4d5'); }
  sh.getRange(9, 1, 2 + n, W).setBorder(true, true, true, true, true, true);
  sh.getRange(first, 1, n, 1).setHorizontalAlignment('center');
  sh.getRange(first, 5, n, 8).setHorizontalAlignment('center');
  sh.getRange(first, one ? 11 : 8, n, 1).setNumberFormat('0'); if (!one) sh.getRange(first, 12, n, 1).setNumberFormat('0');
  for (var k = 0; k < 3; k++) {
    var fr = foot + k;
    ['A' + fr + ':B' + fr, 'C' + fr + ':D' + fr, 'E' + fr + ':F' + fr, 'G' + fr + ':H' + fr, 'J' + fr + ':L' + fr].forEach(function (a) { sh.getRange(a).merge(); });
    sh.getRange('A' + fr).setFontWeight('bold'); sh.getRange('E' + fr).setFontWeight('bold'); sh.getRange('I' + fr).setFontWeight('bold');
    sh.getRange('C' + fr + ':D' + fr).setBorder(null, null, true, null, null, null, '#000000', SpreadsheetApp.BorderStyle.DOTTED);
    sh.getRange('G' + fr + ':H' + fr).setBorder(null, null, true, null, null, null, '#000000', SpreadsheetApp.BorderStyle.DOTTED).setFontStyle('italic').setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange('J' + fr + ':L' + fr).setBorder(null, null, true, null, null, null, '#000000', SpreadsheetApp.BorderStyle.DOTTED);
  }
  if (fresh) {
    sh.setColumnWidth(1, 40); sh.setColumnWidths(2, 2, 190); sh.setColumnWidth(4, 210); sh.setColumnWidths(5, 8, 62);
    sh.setFrozenRows(10);
  }
}

/* ---------- POE evidence index in the POE folder ---------- */
var INDEX_HEAD = ['ID', 'Class', 'Admission No', 'Name', 'Unit', 'Item', 'Version', 'File', 'Status', 'Decided by', 'Decided at', 'Trainer comment', 'Submitted at', 'Received by MIS'];
function writeEvidenceIndex_(list) {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('INDEX_ID'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('POE - Evidence index');
    DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(p.getProperty('POE_FOLDER_ID')));
    var s0 = ss.getSheets()[0]; s0.setName('Evidence');
    s0.getRange(1, 1, 1, INDEX_HEAD.length).setValues([INDEX_HEAD]).setFontWeight('bold');
    s0.setFrozenRows(1); s0.hideColumns(1);
    p.setProperty('INDEX_ID', ss.getId());
  }
  var sh = ss.getSheetByName('Evidence') || ss.getSheets()[0];
  var lastRow = sh.getLastRow(), ids = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, 1).getValues().map(function (r) { return r[0]; }) : [];
  var at = {}; ids.forEach(function (x, i) { at[x] = i + 2; });
  list.forEach(function (e) {
    var row = [e.id, e.classCode, e.admNo, e.name, e.unitCode + ' - ' + e.unitName, e.item, 'v' + e.version,
      '=HYPERLINK("https://drive.google.com/file/d/' + e.fileId + '/view","' + String(e.fileName).replace(/"/g, "'") + '")',
      e.status, e.decidedName, e.decidedAt ? e.decidedAt.slice(0, 16).replace('T', ' ') : '', e.comment, String(e.submittedAt).slice(0, 16).replace('T', ' '), e.receivedAt ? 'Yes' : ''];
    var r = at[e.id];
    if (!r) { r = sh.getLastRow() + 1; at[e.id] = r; }
    sh.getRange(r, 1, 1, row.length).setValues([row]);
  });
}
