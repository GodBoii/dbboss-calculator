/* Register the TypeScript Close challenger with the same shared pool as Analysis. */
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { readFileSync, writeFileSync } = require("node:fs")
const { join } = require("node:path")
const { liveInput } = require("./sutta-top5-live-input.cjs")
const { rankCloseOffsets } = require("../research/sutta_top5/close-offsets.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")

function digest(value) {
  return createHash("sha256").update(value).digest("hex")
}

function jsonFile(file) {
  return JSON.parse(readFileSync(file, "utf8"))
}

function registryFromSnapshot(snapshot, date) {
  const cutoff = historicalCutoffISO(date)
  const charts = Object.fromEntries(Object.entries(snapshot.charts).map(([market, history]) => [
    market, history.filter(([iso, open, close]) => iso >= cutoff && iso < date && open && close)
      .map(([iso, open, close]) => ({ date: iso, open: calculateSutta(open), close: calculateSutta(close) })),
  ]))
  const pool = POOLED_ANALYSIS_MARKETS.map(name => {
    assert(charts[name]?.length, `Missing production history for ${name}`)
    return charts[name]
  })
  const forecasts = snapshot.forecasts.map(entry => {
    const baseline = entry.rankings.close_pre
    const ranking = rankCloseOffsets(charts[entry.market], pool, date, baseline)
    assert(ranking?.length === 10, `No Close offset ranking for ${entry.market}`)
    return { market: entry.market, date, channel: "close_pre", cutoff: entry.cutoff,
      baseline: baseline.slice(0, 5), candidate: ranking.slice(0, 5), evidence: entry.evidence }
  })
  const recordedAt = new Date().toISOString()
  const eligible = forecasts.filter(entry => recordedAt < entry.cutoff)
  assert(eligible.length, "No forecasts inside the verified before-Open window")
  const version = digest(readFileSync(join(__dirname, "../research/sutta_top5/close-offsets.ts"), "utf8").replace(/\r\n/g, "\n"))
  return {
    protocol: { model: "close-offsets-app-pool", algorithmSha256: version, pool: POOLED_ANALYSIS_MARKETS },
    capturedAt: snapshot.capturedAt, recordedAt,
    inputHashes: Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, digest(JSON.stringify(rows))])),
    forecasts: eligible, skipped: snapshot.skipped,
  }
}

function checkedEntries(registry) {
  const result = new Map()
  const recorded = Date.parse(registry.recordedAt)
  assert(Date.parse(registry.capturedAt) <= recorded)
  for (const row of registry.forecasts) {
    assert.equal(row.channel, "close_pre")
    assert(recorded < Date.parse(row.cutoff), "Forecast recorded after its cutoff")
    for (const picks of [row.baseline, row.candidate]) {
      assert.equal(picks.length, 5)
      assert.equal(new Set(picks).size, 5)
      assert(picks.every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9))
    }
    const key = `${row.market}|${row.date}`
    assert(!result.has(key), `Duplicate forecast: ${key}`)
    result.set(key, row)
  }
  return result
}

function score(app, reference, charts) {
  assert.equal(app.protocol.model, "close-offsets-app-pool")
  assert.deepEqual(app.protocol.pool, POOLED_ANALYSIS_MARKETS)
  assert.equal(reference.protocol.policies.close_pre, "equal_one_and_seven_draw_offsets")
  const appRows = checkedEntries(app)
  const referenceRows = checkedEntries(reference)
  const results = { compared: 0, pending: 0, v2Hits: 0, appPoolHits: 0, researchPoolHits: 0,
    appOnlyHits: 0, researchOnlyHits: 0, unmatched: [], markets: {} }
  for (const key of new Set([...appRows.keys(), ...referenceRows.keys()])) {
    const appRow = appRows.get(key)
    const referenceRow = referenceRows.get(key)
    if (!appRow || !referenceRow || appRow.baseline.join() !== referenceRow.baseline.join()) {
      results.unmatched.push(key)
      continue
    }
    const outcome = charts[appRow.market]?.find(([date]) => date === appRow.date)?.[2]
    if (!outcome) {
      results.pending++
      continue
    }
    const actual = calculateSutta(outcome)
    const v2 = appRow.baseline.includes(actual)
    const appHit = appRow.candidate.includes(actual)
    const researchHit = referenceRow.candidate.includes(actual)
    results.compared++
    results.v2Hits += Number(v2)
    results.appPoolHits += Number(appHit)
    results.researchPoolHits += Number(researchHit)
    results.appOnlyHits += Number(appHit && !researchHit)
    results.researchOnlyHits += Number(researchHit && !appHit)
    results.markets[key] = { actual, v2, appPool: appHit, researchPool: researchHit }
  }
  return results
}

async function main() {
  const [command, first, second] = process.argv.slice(2)
  assert(first && second, "Usage: register DATE OUTPUT | score APP_REGISTRY RESEARCH_REGISTRY")
  if (command === "register") {
    assert(/^\d{4}-\d{2}-\d{2}$/.test(first) && new Date(`${first}T00:00:00Z`).toISOString().slice(0, 10) === first)
    const document = registryFromSnapshot(await liveInput("pre", first, false, true), first)
    writeFileSync(second, JSON.stringify(document, null, 2) + "\n", { encoding: "utf8", flag: "wx" })
    console.log(`Registered ${document.forecasts.length} app-pool Close forecasts.`)
  } else if (command === "score") {
    const snapshot = await liveInput("outcomes")
    console.log(JSON.stringify(score(jsonFile(first), jsonFile(second), snapshot.charts), null, 2))
  } else {
    throw new Error(`Unknown command ${command}`)
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}

module.exports = { score, registryFromSnapshot }
