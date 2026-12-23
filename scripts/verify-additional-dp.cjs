// Args: history CSV, export_exact.py oracle, --exact shards, optionally --frontend followed by updated shards.
const assert = require('node:assert/strict')
const fs = require('node:fs')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')
const { historicalCutoffISO } = require('../src/lib/prediction-contract.ts')
const { adjustAdditionalDp } = require('../src/lib/additional-dp.ts')
const [history, oracle, ...files] = process.argv.slice(2)
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim()
const expected = JSON.parse(read(oracle))
const archive = {}, actual = {}
for (const line of read(history).split(/\r?\n/)) {
  const [day, m, open, close] = line.split(',')
  ;(archive[m] ??= []).push([day, record(m, [day, open, close])])
  actual[day+'|'+m] = {open, close, after:close}
}
const updated = files.includes('--frontend') ? files.splice(files.indexOf('--frontend') + 1) : []
if (updated.length) files.pop()
const loadDraws = paths => paths.flatMap(file => read(file).split(/\r?\n/).map(s => JSON.parse(s)))
  .filter(r => r.day >= '2025').sort((a,b)=>a.day.localeCompare(b.day))
const draws = loadDraws(files)
const frontend = new Map(loadDraws(updated).map(r => [r.day+'|'+r.market, r]))
if (updated.length) assert.equal(frontend.size, draws.length)
let last, prior
const results = {}, seen = new Set()
for (const row of draws) {
  const {day, market} = row
  const key = day+'|'+market
  assert(!seen.has(key))
  seen.add(key)
  if (last !== day) {
    const start = historicalCutoffISO(day)
    prior = Object.fromEntries(Object.entries(archive).map(([m, rows]) =>
      [m, rows.filter(([d])=>d>=start && d<day).map(([,r])=>r)]))
    last = day
  }
  for (const stage of Object.keys(expected[key])) {
    const {top, picks, full} = row[stage]
    const panels = adjustAdditionalDp(stage, market, day, prior, top, picks, full)
    if (updated.length) {
      const result = frontend.get(key)[stage]
      assert.deepEqual(result.top, top)
      assert.deepEqual(result.full, full)
      assert.deepEqual(result.picks, panels)
    }
    assert.equal(new Set([...panels,...top]).size, 30)
    const value = actual[key][stage]
    const stats = results[day.slice(0,4)+' '+stage] ??= {dp:0, original:0, updated:0, mismatches:0}
    stats.dp++
    stats.original += +picks.includes(value)
    stats.updated += +panels.includes(value)
    if (panels.some(p=>!expected[key][stage].includes(p))) {
      if (!stats.mismatches++) console.log(key, stage, panels.filter(p=>!expected[key][stage].includes(p)),
        expected[key][stage].filter(p=>!panels.includes(p)))
    }
  }
}
assert.equal(seen.size, Object.keys(expected).length)
console.table(results)
assert(Object.values(results).every(r=>r.mismatches===0))
