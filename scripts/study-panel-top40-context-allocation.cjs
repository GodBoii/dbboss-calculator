const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { compare } = require("./study-panel-top40-parity.cjs")

const methods = ["sp30", "sp28", "sp26", "sp24", "sp22", "proportional40"]
const kind = ALL_PANELS.map(panel => new Set(panel).size)
const periods = {
  development: ["2026-07-01", "2026-09-01"], selection: ["2026-09-01", "2026-11-01"],
  audit: ["2026-11-01", "2026-12-02"], extension: ["2026-12-02", "2026-12-05"],
}
const day = date => Date.parse(`${date}T00:00:00Z`) / 86400000

function contexts(row, channel) {
  const lists = row[channel].experts
  const original = new Set(lists.sp30)
  const proposed = lists.sp15.filter(panel => kind[panel] === 2 && !original.has(panel)).slice(0, 8)
  const votes = [lists.full40, lists.local, lists.recent, lists.pooled].map(list => new Set(list))
  const support = proposed.reduce((count, panel) => count + votes.filter(list => list.has(panel)).length, 0)
  return {
    support: support < 8 ? "low" : support < 16 ? "mid" : "high",
    baseDoubles: lists.sp30.filter(panel => kind[panel] === 2).length >= 5 ? "high" : "low",
    market: row.market,
    openKind: channel === "known" ? String(kind[row.actual[0]]) : "unavailable",
  }
}

function choose(prior, row, channel, scope, support) {
  if (prior.length < support) return methods[0]
  const local = prior.filter(item => item.context[scope] === row.context[scope])
  if (local.length < support) return methods[0]
  const baselineDiff = (rows, method) => rows.reduce((total, item) =>
    total + item.row[channel].hits[method] - item.row[channel].hits.sp30, 0)
  let winner = methods[0]
  let best = 0
  for (const method of methods.slice(1)) {
    const net = baselineDiff(local, method) + 30 * baselineDiff(prior, method) / prior.length
    if (net > best) { winner = method; best = net }
  }
  return winner
}

function study(rows, channel) {
  const chron = rows.map(row => ({ row, day: day(row.date), context: contexts(row, channel) }))
  const grouped = Map.groupBy(chron, item => item.day)
  const candidates = []
  for (const scope of ["support", "baseDoubles", "market", ...(channel === "known" ? ["openKind"] : [])]) {
    for (const lookback of [45, 90, 180]) {
      for (const support of [20, 50]) {
        const predictions = new Map()
        for (const [target, group] of grouped) {
          const prior = chron.filter(item => item.day < target && item.day >= target - lookback)
          for (const item of group) predictions.set(item.row, choose(prior, item, channel, scope, support))
        }
        const results = Object.fromEntries(Object.entries(periods).map(([name, [start, end]]) => {
          const block = rows.filter(row => row.date >= start && row.date < end)
          const result = compare(block, channel, row => row[channel].hits[predictions.get(row)])
          return [name, { ...result, current40: block.reduce((sum, row) => sum + row[channel].hits.sp30, 0),
            reallocated: block.filter(row => predictions.get(row) !== "sp30").length }]
        }))
        candidates.push({ scope, lookback, support, periods: results })
      }
    }
  }
  const gain = (item, period) => item.periods[period].hits - item.periods[period].current40
  const selected = candidates.filter(item => gain(item, "development") >= 0 && gain(item, "selection") > 0)
    .sort((a, b) => gain(b, "selection") - gain(a, "selection"))[0] ?? null
  return { selected, candidates }
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert(files.length, "Pass the historical Top 40 replay shards and December extension")
  const rows = files.flatMap(file => readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1).map(line => JSON.parse(line)))
  assert.equal(rows.length, new Set(rows.map(row => `${row.date}/${row.market}`)).size)
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market))
  console.log(JSON.stringify({ open: study(rows, "open"), known: study(rows, "known") }, null, 2))
}

module.exports = { contexts, study }
