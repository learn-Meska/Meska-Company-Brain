/**
 * Meska: sends the finance sheet's month tabs to the Meska system every hour, for its Collections and Management pages.
 * It only reads this sheet and never changes a cell.
 *
 * Its own project at script.google.com, never inside the sheet, so the sheet's own scripts aren't touched.
 * Setup (once): run meskaStatusKey and put the fingerprint it logs in settings.finance_status.key_sha256, then run
 * meskaStatusSetup. The key itself is made here and stays in this project's properties. meskaStatusStop turns it off.
 * appsscript.json: the Sheets v4 advanced service, and the scopes spreadsheets.readonly (so it can't change a cell),
 * script.external_request and script.scriptapp.
 */
var MESKA_STATUS = {
  URL: 'https://meska-training-center.vercel.app/api/cron/finance-status',
  SHEET: '1TmsC4KhTwidgBJjZYPekFPcL3GbhvF6RETPHbqYbY6A',
};

function meskaStatusKey() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('KEY', key);
  }
  Logger.log('fingerprint ' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''));
}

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
  var id = MESKA_STATUS.SHEET;
  var titles = Sheets.Spreadsheets.get(id, { fields: 'sheets.properties.title' }).sheets
    .map(function (s) { return s.properties.title; })
    .filter(function (t) { return /^[A-Z][a-z]+ \d{4}$/.test(t) && !/^Template /.test(t); });
  var ranges = Sheets.Spreadsheets.Values.batchGet(id, { ranges: titles.map(function (t) { return "'" + t + "'!A1:P500"; }) }).valueRanges;
  var tabs = titles.map(function (t, i) { return { title: t, values: ranges[i].values || [] }; }).filter(function (t) { return t.values.length; });
  var res = UrlFetchApp.fetch(MESKA_STATUS.URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + PropertiesService.getScriptProperties().getProperty('KEY') }, payload: JSON.stringify({ tabs: tabs }),
  });
  if (res.getResponseCode() !== 200) throw new Error('Meska system answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  Logger.log(res.getContentText());
}
