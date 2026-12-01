/**
 * Meska: adds every B2B deal from the Meska system to this finance sheet and keeps it up to date.
 *
 * Setup (once): Extensions > Apps Script > + > Script, name it MeskaSync, paste this, save, choose
 * meskaSyncSetup next to Run, press Run and allow access. It then runs every 5 minutes.
 * meskaSyncPreview only writes to the log what would change. meskaSyncStop turns it off.
 *
 * It writes only Month, Corporate, Daily Rate, Number of Days, Total, Category, Last Update Date, Start Date and
 * End Date of rows it added, plus Comments when a training is cancelled or moves. It never deletes a row, never
 * touches rows people added, and rewrites a cell only when that value changes in the system.
 * Columns Y and Z (hidden) hold the row's system id and the last values sent.
 */
var MESKA_SYNC = {
  URL: 'https://meska-training-center.vercel.app/api/cron/finance-sheet',
  KEY: 'PASTE_KEY_HERE',
  ID_COL: 25, // Y
  SENT_COL: 26, // Z
  COL: { month: 1, corporate: 2, rate: 3, days: 4, total: 5, category: 6, updated: 10, comments: 12, start: 15, end: 16 },
  LAST_COL: 16,
  PROP: 'meska_sync:',
};

function meskaSyncSetup() {
  meskaSyncStop();
  meskaSyncRun();
  ScriptApp.newTrigger('meskaSyncRun').timeBased().everyMinutes(5).create();
}

function meskaSyncStop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'meskaSyncRun') ScriptApp.deleteTrigger(t);
  });
}

function meskaSyncPreview() { meskaSync_(true); }

function meskaSyncRun() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try { meskaSync_(false); } finally { lock.releaseLock(); }
}

function meskaSync_(preview) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getDocumentProperties();
  var res = UrlFetchApp.fetch(MESKA_SYNC.URL, { headers: { Authorization: 'Bearer ' + MESKA_SYNC.KEY }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Meska system answered ' + res.getResponseCode());
  var data = JSON.parse(res.getContentText());
  if (!data || data.ok !== true || !Array.isArray(data.rows)) throw new Error('Unexpected answer from the Meska system');

  var known = meskaSyncKnown_(ss);
  // no deals at all while the sheet holds some: something is wrong, so change nothing
  if (!data.rows.length && Object.keys(known).length) throw new Error('The Meska system returned no deals');

  var wanted = {}, tabOfDeal = {};
  data.rows.forEach(function (r) { wanted[r.key] = r; (tabOfDeal[r.deal] = tabOfDeal[r.deal] || []).push(r.tab); });

  data.rows.forEach(function (r) {
    var at = known[r.key];
    if (at) meskaSyncUpdate_(at, meskaSyncFields_(r), preview);
    // a row someone deleted from the sheet stays deleted
    else if (props.getProperty(MESKA_SYNC.PROP + r.key) === null) {
      meskaSyncAdd_(ss, r, preview);
      if (!preview) props.setProperty(MESKA_SYNC.PROP + r.key, '1');
    }
  });

  Object.keys(known).forEach(function (key) {
    if (wanted[key]) return;
    var tabs = tabOfDeal[key.split(':')[0]];
    var note = tabs ? 'Moved to ' + tabs.join(' and ') + ' in the system' : 'Cancelled in the system';
    meskaSyncUpdate_(known[key], { rate: '', days: 0, comments: note }, preview);
  });
}

function meskaSyncFields_(r) {
  return { month: r.month, corporate: r.corporate, rate: r.rate, days: r.days, category: r.category, start: r.start, end: r.end, comments: '' };
}

function meskaSyncTabs_(ss) {
  return ss.getSheets().filter(function (s) { return /^[A-Z][a-z]+ \d{4}$/.test(s.getName()) && !/^Template /.test(s.getName()); });
}

// key -> where its row is
function meskaSyncKnown_(ss) {
  var out = {};
  meskaSyncTabs_(ss).forEach(function (sheet) {
    if (sheet.getMaxColumns() < MESKA_SYNC.SENT_COL) return;
    var ids = sheet.getRange(1, MESKA_SYNC.ID_COL, sheet.getLastRow() || 1, 2).getValues();
    ids.forEach(function (v, i) {
      var key = String(v[0] || '');
      if (!/^[0-9a-f-]{36}:\d{4}-\d{2}$/.test(key) || out[key]) return;
      var sent = {};
      try { sent = JSON.parse(v[1] || '{}'); } catch (e) { sent = {}; }
      out[key] = { sheet: sheet, row: i + 1, sent: sent };
    });
  });
  return out;
}

// Writes only what changed in the system since the last time.
function meskaSyncUpdate_(at, fields, preview) {
  var sent = at.sent, changed = [];
  Object.keys(fields).forEach(function (f) {
    if (f in sent ? sent[f] === fields[f] : fields[f] === '') return;
    if (f === 'comments') {
      // Comments are people's: ours goes in only while the cell is empty or still holds our last note
      var now = String(at.sheet.getRange(at.row, MESKA_SYNC.COL.comments).getValue() || '');
      if (now && now !== (sent.comments || '')) {
        if (!fields[f] || now.indexOf(fields[f]) >= 0) { sent[f] = fields[f]; changed.push('sent'); return; }
        if (!preview) at.sheet.getRange(at.row, MESKA_SYNC.COL.comments).setValue(meskaSyncText_(now + ' | ' + fields[f]));
        sent[f] = fields[f];
        changed.push(f);
        return;
      }
    }
    changed.push(f);
    if (!preview) meskaSyncCell_(at.sheet, at.row, f, fields[f]);
    sent[f] = fields[f];
  });
  if (!changed.length) return;
  Logger.log('%s row %s: %s', at.sheet.getName(), at.row, changed.join(', '));
  if (preview) return;
  if (changed.some(function (f) { return f !== 'sent'; })) at.sheet.getRange(at.row, MESKA_SYNC.COL.updated).setValue(new Date());
  at.sheet.getRange(at.row, MESKA_SYNC.SENT_COL).setValue(JSON.stringify(sent));
}

function meskaSyncAdd_(ss, r, preview) {
  if (preview) { Logger.log('%s: add %s, %s x %s, %s', r.tab, r.corporate, r.days, r.rate, r.category); return; }
  var sheet = ss.getSheetByName(r.tab) || meskaSyncNewTab_(ss, r.tab);
  if (sheet.getMaxColumns() < MESKA_SYNC.SENT_COL) sheet.insertColumnsAfter(sheet.getMaxColumns(), MESKA_SYNC.SENT_COL - sheet.getMaxColumns());
  var row = meskaSyncFreeRow_(sheet);
  var fields = meskaSyncFields_(r);
  Object.keys(fields).forEach(function (f) { if (f !== 'comments') meskaSyncCell_(sheet, row, f, fields[f]); });
  sheet.getRange(row, MESKA_SYNC.COL.total).setFormula('=C' + row + '*D' + row);
  sheet.getRange(row, MESKA_SYNC.COL.updated).setValue(new Date()).setNumberFormat('dd-mmm-yyyy hh:mm');
  sheet.getRange(row, MESKA_SYNC.ID_COL).setValue(r.key);
  sheet.getRange(row, MESKA_SYNC.SENT_COL).setValue(JSON.stringify(fields));
  sheet.hideColumns(MESKA_SYNC.ID_COL, 2);
  SpreadsheetApp.flush();
  Logger.log('%s: added %s in row %s', sheet.getName(), r.corporate, row);
}

function meskaSyncText_(s) { return /^[=+\-@']/.test(s) ? "'" + s : s; }

function meskaSyncCell_(sheet, row, field, value) {
  var cell = sheet.getRange(row, MESKA_SYNC.COL[field]);
  if (field === 'start' || field === 'end') {
    // "08-Dec-2026" is read as a plain date, whatever the sheet's time zone (the sheet's own dates are typed like this)
    var p = value.split('-'), names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    cell.setNumberFormat('dd-mmm-yyyy').setValue(p[2] + '-' + names[+p[1] - 1] + '-' + p[0]);
  } else cell.setValue(typeof value === 'string' ? meskaSyncText_(value) : value);
}

// The row of the "Average Daily" label that starts the totals (0: none).
function meskaSyncTotals_(sheet) {
  var c = sheet.getRange(1, 3, Math.max(sheet.getLastRow(), 1), 1).getValues();
  for (var i = 1; i < c.length; i++) if (String(c[i][0]).trim() === 'Average Daily') return i + 1;
  return 0;
}

// The row after the last training; trainings always stay above the totals, and the totals count them all.
function meskaSyncFreeRow_(sheet) {
  var totals = meskaSyncTotals_(sheet);
  var end = totals ? totals - 1 : Math.max(sheet.getLastRow(), 1);
  var b = sheet.getRange(1, 2, end, 1).getValues(), last = 1;
  for (var i = 1; i < b.length; i++) if (String(b[i][0]).trim()) last = i + 1;
  var row = last + 1;
  if (totals && row >= totals - 1) {
    if (last === 1) sheet.insertRowBefore(totals); else sheet.insertRowAfter(last);
    totals++;
  }
  if (last > 1) {
    var from = sheet.getRange(last, 1, 1, MESKA_SYNC.LAST_COL), to = sheet.getRange(row, 1, 1, MESKA_SYNC.LAST_COL);
    from.copyTo(to, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    from.copyTo(to, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  }
  if (totals) {
    [3, 4, 5].forEach(function (col) {
      var cell = sheet.getRange(totals + 1, col), m = /^=(AVERAGE|SUM)\(([CDE])2:\2(\d+)\)$/.exec(cell.getFormula().replace(/\$/g, ''));
      if (m) cell.setFormula('=' + m[1] + '(' + m[2] + '2:' + m[2] + row + ')');
    });
  }
  return row;
}

// A month with no tab yet: a copy of the template, placed after the last month.
function meskaSyncNewTab_(ss, name) {
  var templates = ss.getSheets().filter(function (s) { return /^Template \d{4}$/.test(s.getName()); });
  if (!templates.length) throw new Error('No template tab to make "' + name + '" from');
  var template = templates.filter(function (s) { return s.getName() === 'Template ' + name.slice(-4); })[0] || templates[templates.length - 1];
  var months = meskaSyncTabs_(ss);
  var sheet = template.copyTo(ss).setName(name);
  ss.setActiveSheet(sheet);
  ss.moveActiveSheet(months.length ? months[months.length - 1].getIndex() + 1 : 1);
  ['Comments', 'Comments-Finance', 'E-Invoice', 'Start Date', 'End Date'].forEach(function (h, i) {
    var cell = sheet.getRange(1, 12 + i);
    if (!cell.getValue()) { sheet.getRange(1, 11).copyTo(cell, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false); cell.setValue(h); }
  });
  return sheet;
}
