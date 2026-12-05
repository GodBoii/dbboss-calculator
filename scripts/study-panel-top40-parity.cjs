const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const phases = ["open", "known"]
const alternatives = ["sp30", "sp28", "sp26", "sp24", "sp22", "proportional40", "sp15", "full40",
  "pooled", "pooledBlend", "local", "localBlend", "recent", "recentBlend"]
const periods = {
  development: ["2026-07-01", "2026-09-01"], selection: ["2026-09-01", "2026-11-01"],
  audit: ["2026-11-01", "2026-12-02"], extension: ["2026-12-02", "2026-12-05"],
}

function compare(rows, channel, predict, legacy = "merged60") {
  let wins = 0, losses = 0, hits = 0, legacyHits = 0
  const lossesByKind = { SP: 0, DP: 0, triple: 0 }
  for (const row of rows) {
    const forecast = row[channel]
    const actual = predict(row)
    const baseline = forecast.hits[legacy]
    assert((actual === 0 || actual === 1) && (baseline === 0 || baseline === 1))
    hits += actual
    legacyHits += baseline
    wins += Number(actual > baseline)
    if (actual < baseline) {
      losses++
      const kind = [null, "triple", "DP", "SP"][forecast.kind]
      assert(kind)
      lossesByKind[kind]++
    }
  }
  return { draws: rows.length, hits, legacyHits, wins, losses, gapHits: hits - legacyHits, lossesByKind }
}

function select(rows, channel) {
  const scores = alternatives.map(name => [name, compare(rows, channel, row => row[channel].hits[name]).gapHits])
  scores.sort((a, b) => b[1] - a[1])
  return scores[0][0]
}

function study(rows, channel) {
  const blocks = Object.fromEntries(Object.entries(periods).map(([period, [start, end]]) =>
    [period, rows.filter(row => row.date >= start && row.date < end)]))
  assert(Object.values(blocks).every(block => block.length > 0))
  const winner = select(blocks.selection, channel)
  const markets = [...new Set(rows.map(row => row.market))].sort()
  const local = Object.fromEntries(markets.map(market => {
    const selection = blocks.selection.filter(row => row.market === market)
    return [market, selection.length >= 30 ? select(selection, channel) : winner]
  }))
  const reports = Object.fromEntries(Object.entries(blocks).map(([period, block]) => {
    const fitted = block.filter(row => row[channel].hits.fitted60 !== undefined)
    return [period, {
      current40: compare(block, channel, row => row[channel].hits.sp30),
      selected40: compare(block, channel, row => row[channel].hits[winner]),
      marketSelected40: compare(block, channel, row => row[channel].hits[local[row.market]]),
      hindsightUnion: compare(block, channel, row => Math.max(...alternatives.map(name => row[channel].hits[name]))),
      fitted60Reference: fitted.length ? compare(fitted, channel, row => row[channel].hits[winner], "fitted60") : null,
      fixed: Object.fromEntries(alternatives.map(name => [name, compare(block, channel, row => row[channel].hits[name])])),
    }]
  }))
  return { selected: winner, marketPolicies: local, periods: reports }
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert(files.length, "Pass the historical Top 40 replay shards and the December extension")
  const rows = files.flatMap(file => readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1).map(line => JSON.parse(line)))
  assert.equal(rows.length, new Set(rows.map(row => `${row.market}/${row.date}`)).size)
  console.log(JSON.stringify(Object.fromEntries(phases.map(channel => [channel, study(rows, channel)])), null, 2))
}

module.exports = { compare, study }
