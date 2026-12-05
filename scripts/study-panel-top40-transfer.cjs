const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { compare } = require("./study-panel-top40-parity.cjs")

function report(rows) {
  assert(rows.length > 0)
  assert.equal(rows.length, new Set(rows.map(row => `${row.market}/${row.date}`)).size)
  const variants = { open: ["production40", "weekdaySutta40", "learnedCutoff40"], known: ["production40", "learnedCutoff40"] }
  const markets = [...new Set(rows.map(row => row.market))].sort()
  const months = [...new Set(rows.map(row => row.date.slice(0, 7)))].sort()
  return Object.fromEntries(Object.entries(variants).map(([channel, names]) => {
    const summarize = block => Object.fromEntries(names.map(name => [name, {
      versus60: compare(block, channel, row => row[channel].hits[name]),
      versus40: compare(block, channel, row => row[channel].hits[name], "production40"),
    }]))
    return [channel, { all: summarize(rows),
      months: Object.fromEntries(months.map(month => [month, summarize(rows.filter(row => row.date.startsWith(month)))])),
      markets: Object.fromEntries(markets.map(market => [market, summarize(rows.filter(row => row.market === market))])) }]
  }))
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert(files.length, "Supply all earlier-window Top 40 replay shards")
  let metadata
  const seen = new Set()
  const rows = files.flatMap(path => {
    const [header, ...lines] = readFileSync(path, "utf8").trim().split(/\r?\n/).map(JSON.parse)
    const { shard, ...shared } = header
    if (metadata) assert.deepEqual(metadata, shared)
    metadata = shared
    assert(Number.isInteger(shard) && shard >= 0 && shard < metadata.shards && !seen.has(shard))
    seen.add(shard)
    return lines
  })
  assert.equal(seen.size, metadata.shards, "Missing replay shards")
  assert(metadata.end < "2026-07-01", "The transfer window must precede challenger fitting")
  assert(rows.every(row => metadata.start <= row.date && row.date <= metadata.end))
  console.log(JSON.stringify({ metadata, channels: report(rows) }, null, 2))
}

module.exports = { report }
