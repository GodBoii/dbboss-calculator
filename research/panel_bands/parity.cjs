const fs = require("node:fs")
const assert = require("node:assert/strict")
const { record } = require("../../research/digit_context_v1/forward_open_single.cjs")
const { ridgeTail } = require("../../src/lib/sp-tail.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../../src/lib/analysis-markets.ts")
const folder = process.argv[2]
const read = file => fs.readFileSync(folder + "/" + file, "utf8").trim().split(/\r?\n/)
const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(m => [m, []]))
const opens = new Map()
for (const line of read("history.csv")) {
  const [date, market, o, c] = line.split(",")
  if (!pool[market]) continue
  pool[market].push(record(market, [date,o,c]))
  opens.set(date + market, o)
}
const rows = read("scores.jsonl").map(line=>JSON.parse(line)).filter(r=>r.scheduled)
const expected = read("audit.jsonl").map(line=>JSON.parse(line))
const weights = JSON.parse(read("quarters.json").join(""))
assert.equal(rows.length,expected.length)
for (const [i,r] of rows.entries()) {
  const {date, market, side, first, a:v1, b:v2} = r
  const open = side === "open" ? null : opens.get(date+market)
  const quarter = date.slice(0,4)+"Q"+Math.ceil(Number(date.slice(5,7))/3)
  const ridge = ridgeTail({date,market,side,first,v1,v2,open},pool,weights[quarter])
  assert.deepEqual({date,market,side,ridge},expected[i])
}
console.log("Matched all 30 ranks on",rows.length,"SP outcomes")
