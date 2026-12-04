const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { rankCloseOffsets } = require("../research/sutta_top5/close-offsets.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")

function verify({ charts, forecasts }) {
  for (const market of POOLED_ANALYSIS_MARKETS) assert(charts[market]?.length, `Missing pool market ${market}`)
  let windowDifferences = 0
  for (const { market, target, baseline, expected } of forecasts) {
    const local = charts[market]
    const pool = POOLED_ANALYSIS_MARKETS.map(name => charts[name])
    const raw = rankCloseOffsets(local, pool, target, baseline)
    assert.equal(raw?.length, 10)
    assert.equal(new Set(raw).size, 10)
    assert.deepEqual(raw.slice(0, 5), expected, `${market} ${target}`)
    const cutoff = historicalCutoffISO(target)
    const prior = history => history.filter(row => row.date >= cutoff && row.date < target)
    const bounded = rankCloseOffsets(prior(local), pool.map(prior), target, baseline)
    if (bounded.join() !== raw.join()) windowDifferences++
  }
  assert.equal(windowDifferences, 0, "The production history boundary changed a ranking.")
  const digits = Array.from({ length: 10 }, (_, digit) => digit)
  assert.equal(rankCloseOffsets([], [], "2026-12-01", digits), null)
  console.log(`Matched all ${forecasts.length} Python Top 5 forecasts and app-window rankings.`)
}

verify(JSON.parse(readFileSync(0, "utf8")))
