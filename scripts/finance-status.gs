/**
 * Meska: sends the finance sheet's month tabs to the Meska system every hour, for its Collections and Management pages.
 * It only reads this sheet and never changes a cell.
 *
 * Setup (once): script.google.com > New project, paste this over what is there, save, choose meskaStatusSetup next to
 * Run, press Run and allow access. meskaStatusStop turns it off.
 */
var MESKA_STATUS = {
  URL: 'https://meska-training-center.vercel.app/api/cron/finance-status',
  KEY: 'PASTE_KEY_HERE',
  SHEET: '1TmsC4KhTwidgBJjZYPekFPcL3GbhvF6RETPHbqYbY6A',
};

function meskaStatusSetup() {
  meskaStatusStop();
  meskaStatusRun();
  ScriptApp.newTrigger('meskaStatusRun').timeBased().everyHours(1).create();
}

function meskaStatusStop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'meskaStatusRun') ScriptApp.deleteTrigger(t);
  });
}

function meskaStatusRun() {
  var tabs = SpreadsheetApp.openById(MESKA_STATUS.SHEET).getSheets()
    .filter(function (s) { return /^[A-Z][a-z]+ \d{4}$/.test(s.getName()) && !/^Template /.test(s.getName()) && s.getLastRow() > 0; })
    .map(function (s) { return { title: s.getName(), values: s.getRange(1, 1, Math.min(s.getLastRow(), 500), Math.min(s.getLastColumn(), 16)).getDisplayValues() }; });
  var res = UrlFetchApp.fetch(MESKA_STATUS.URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + MESKA_STATUS.KEY }, payload: JSON.stringify({ tabs: tabs }),
  });
  if (res.getResponseCode() !== 200) throw new Error('Meska system answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  Logger.log(res.getContentText());
}
