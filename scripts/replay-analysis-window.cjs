const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { readFileSync, writeFileSync } = require("node:fs")
const { resolve } = require("node:path")
const { gunzipSync } = require("node:zlib")

const [source, output, mode, modelRoot = "."] = process.argv.slice(2)
assert(source && output && ["baseline", "live-calendar"].includes(mode),
  "Usage: node scripts/replay-analysis-window.cjs SOURCE OUTPUT (baseline|live-calendar) [MODEL_ROOT]")
const root = resolve(modelRoot)
require(resolve(root, "research/dp_panel_v3/ts-loader.cjs"))
const { buildCombinedAnalysis } = require(resolve(root, "src/lib/combined-prediction.ts"))
const { getRecordISODate, normalizeRecords } = require(resolve(root, "src/lib/db.ts"))
const { POOLED_ANALYSIS_MARKETS } = require(resolve(root, "src/lib/analysis-markets.ts"))
const { historicalCutoffISO } = require(resolve(root, "src/lib/prediction-contract.ts"))
const { calculateSutta } = require(resolve(root, "src/lib/predictor/panel-utils.ts"))

const sha256 = value => createHash("sha256").update(value).digest("hex")
const file = readFileSync(source)
const bytes = source.endsWith(".gz") ? gunzipSync(file) : file
const snapshot = JSON.parse(bytes)
const histories = Object.fromEntries(Object.entries(snapshot.markets).map(([market, rows]) => [
  market, normalizeRecords(rows, market, Date.parse(snapshot.fetchedAt)).map(row => [getRecordISODate(row), row]),
]))
const events = []
const options = { includeFittedClose: true, includeLegacyPanelShortlists: true, useMarketCalendar: mode === "live-calendar" }

for (const [market, rows] of Object.entries(histories)) {
  for (const [date, target] of rows) {
    if (date < snapshot.start || date > snapshot.end || !target.openPanel || !target.closePanel) continue
    const cutoff = historicalCutoffISO(date)
    const pool = Object.fromEntries([...new Set([...POOLED_ANALYSIS_MARKETS, market])].map(name => [
      name, histories[name].filter(([day]) => day >= cutoff && day < date).map(([, row]) => row),
    ]))
    const requested = new Date(`${date}T09:00:00+05:30`)
    const before = buildCombinedAnalysis(market, pool[market], pool, requested, null, null, options)
    const after = buildCombinedAnalysis(market, pool[market], pool, requested, null, target.openPanel, options)
    assert.equal(before.status, "ready", `${market}/${date} before Open`)
    assert.equal(after.status, "ready", `${market}/${date} after Open`)
    const open = target.openPanel
    const close = target.closePanel
    const hits = (items, panel) => items.some(item => item.panel === panel)
    const open6 = before.open.suttas.slice(0, 6).some(pick => pick.sutta === calculateSutta(open))
    const close6 = before.close.suttas.slice(0, 6).some(pick => pick.sutta === calculateSutta(close))
    const correctDate = before.targetDate === date
    const knownCorrectDate = after.targetDate === date
    const score = {
      open10: correctDate && hits(before.open.panelPicks, open),
      close10: correctDate && hits(before.close.panelPicks, close),
      knownClose10: knownCorrectDate && hits(after.close.panelPicks, close),
      open6: correctDate && open6,
      close6: correctDate && close6,
      jodi36: correctDate && open6 && close6,
      openDp20: new Set(open).size === 2 ? correctDate && hits(before.open.dpPicks, open) : null,
      close60: before.prediction.fittedCloseShortlist
        ? correctDate && before.prediction.fittedCloseShortlist.includes(close) : null,
      knownClose60: after.prediction.fittedCloseShortlist
        ? knownCorrectDate && after.prediction.fittedCloseShortlist.includes(close) : null,
    }
    events.push({ market, date, open, close, beforeTarget: before.targetDate, afterTarget: after.targetDate,
      fingerprint: sha256(JSON.stringify([before, after])), score })
  }
}

events.sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market))
writeFileSync(output, JSON.stringify({ window: [snapshot.start, snapshot.end], sourceSha256: sha256(bytes), events }))
console.log(`${mode}: evaluated ${events.length} held-out draws`)
