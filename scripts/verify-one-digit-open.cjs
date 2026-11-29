const fs = require('node:fs');
const crypto = require('node:crypto');
if (!require.extensions['.ts']) require('../research/dp_panel_v3/ts-loader.cjs');
const assert = require('node:assert/strict');
const { gunzipSync } = require('node:zlib');
const root = process.cwd();
const { predictAdaptiveOpenDigit } = require(root + '/src/lib/one-digit-open.ts');
const read = path => gunzipSync(fs.readFileSync(path)).toString('utf8').trim().split(/\r?\n/);
const hash = crypto.createHash("sha256");
const charts = {};
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
for (const row of read('backtest_reports/2026-11-29/weekday-panel-source.csv.gz').slice(1)) {
  const [date, market, openPanel, closePanel] = row.split(',');
  const start = new Date(date + 'T00:00:00Z');
  const day = days[start.getUTCDay()];
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  const dateRangeStart = start.toISOString().slice(0, 10).split('-').reverse().join('/');
  (charts[market] ??= []).push({dateRangeStart, day, openPanel, closePanel, market});
}
let verified = 0;
for (const line of read('research/v2_one_digit_2026_11/long-history-v2-marginals.jsonl.gz')) {
  const row = JSON.parse(line);
  const key = row.market + '|' + row.iso;
  if (row.iso < "2026-10-01") continue;
  const result = predictAdaptiveOpenDigit(row.market, row.iso, row.outputs.open.marginal, charts, () => assert.fail('Archive replay hit live path'));
  hash.update(key + "=" + result + "\n");
  verified++;
}
assert.equal(verified, 368);
assert.equal(hash.digest("hex"), "0a55adcd69bbab61d07681fae00b74a27cdd0e56585cb2eb1f2484321adbcce8");
console.log(verified + ' adaptive Open predictions matched the Python research');
