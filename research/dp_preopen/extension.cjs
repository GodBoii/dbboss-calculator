// Read-only extension for the frozen December validation. Keep raw results local.
const {readFileSync, writeFileSync} = require('node:fs')
require('../dp_panel_v3/ts-loader.cjs')
const {record} = require('../digit_context_v1/forward_open_single.cjs')
const {getRecordISODate} = require('../../src/lib/db.ts')
const {INDEPENDENT_MARKET_SLUGS, fetchIndependentChartRows, supplementPanelHistory} =
  require('../../src/lib/panel-history-supplement.ts')

async function main(history, output) {
  const fromDate = '2026-09-24', throughDate = '2026-12-22', cutoff = '2026-12-17'
  const charts = readFileSync(history,'utf8').trim().split(/\r?\n/).map(line => line.split(','))
  const rows = [], audit = {}
  for (const market of Object.keys(INDEPENDENT_MARKET_SLUGS)) {
    const prior = charts.filter(([d,m]) => m === market && d >= fromDate && d <= cutoff)
      .map(([d,m,a,b]) => record(m, [d,a,b]))
    let input
    try {
      input = await fetchIndependentChartRows(market, {fromDate, throughDate})
    } catch (e) {
      audit[market] = {error:e.message}
      continue
    }
    const window = input.filter(x => x.resultDate >= fromDate && x.resultDate <= throughDate)
    if (new Set(window.map(x=>x.resultDate)).size !== window.length) {
      audit[market] = {error:'duplicate dates'}
      continue
    }
    const result = supplementPanelHistory(prior, window, market)
    audit[market] = result.audit
    if (!result.audit.identityAccepted) continue
    for (const row of result.panels) {
      const day = getRecordISODate(row)
      if (day > cutoff && day <= throughDate) rows.push([day,market,row.openPanel,row.closePanel])
    }
  }
  writeFileSync(output, JSON.stringify({audit, rows:rows.sort()}, null, 2))
  console.log(audit, rows.length)
}
main(...process.argv.slice(2)).catch(e => {console.error(e);process.exitCode=1})
