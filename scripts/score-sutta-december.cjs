/* eslint-disable @typescript-eslint/no-require-imports -- liveInput installs the project's CommonJS TypeScript loader. */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { liveInput } = require('./sutta-top5-live-input.cjs')
const { ALL_PANELS, calculateSutta } = require('../src/lib/predictor/panel-utils.ts')
const { DAY_MARKETS, NIGHT_MARKETS } = require('../src/lib/analysis-markets.ts')
const extraPolicies = ['hedge1', 'hedge2', 'guard1', 'guard2']
const originalPolicies = ['v1', 'v2', 'before1', 'before2', 'shadow1', 'shadow2', 'ridge']
const legal = new Set(ALL_PANELS)

function score(rows, charts) {
  const keys = new Set()
  const results = []
  const extended = rows.some(row => extraPolicies.some(name => Object.hasOwn(row, name)))
  const policies = extended ? [...originalPolicies, ...extraPolicies] : originalPolicies
  const hits = Object.fromEntries(policies.map(name => [name, 0]))
  const byPhase = {}
  const primary = { scored: 0, recovered: 0, displaced: 0, both: 0, neither: 0 }
  assert(rows.length > 0)
  for (const row of rows) {
    const { market, date, phase } = row
    const key = [date, market, phase].join('|')
    assert([...DAY_MARKETS, ...NIGHT_MARKETS].includes(market))
    assert(/^2026-12-\d\d$/.test(date) && new Date(date).toISOString().startsWith(date))
    assert(['open', 'close'].includes(phase) && row.actual === '' && !keys.has(key), key)
    keys.add(key)
    const matches = charts[market]?.filter(([iso]) => iso === date) ?? []
    assert(matches.length <= 1, 'Ambiguous outcome ' + key)
    const panel = matches[0]?.[phase === 'open' ? 1 : 2]
    const actual = legal.has(panel) ? String(calculateSutta(panel)) : null
    const winners = []
    const summary = byPhase[phase] ??= { scored: 0, hits: Object.fromEntries(policies.map(name => [name, 0])) }
    if (actual !== null) summary.scored++
    for (const name of policies) {
      const digits = row[name]
      assert(typeof digits === 'string' && /^\d{5}$/.test(digits) && new Set(digits).size === 5, key + ' ' + name)
      if (actual !== null && digits.includes(actual)) {
        hits[name]++
        summary.hits[name]++
        winners.push(name)
      }
    }
    if (extended && phase === 'close' && actual !== null) {
      const baseline = winners.includes('v2')
      const candidate = winners.includes('hedge2')
      primary.scored++
      if (baseline && candidate) primary.both++
      else if (baseline) primary.displaced++
      else if (candidate) primary.recovered++
      else primary.neither++
    }
    results.push({ key, actual, winners })
  }
  const pending = results.filter(row => row.actual === null).length
  return { scored: rows.length - pending, pending, hits, byPhase, ...(extended && { v2CloseVsHedge: primary }), results }
}

async function main() {
  const [ledger, snapshot] = process.argv.slice(2)
  assert(ledger, 'Supply a frozen JSONL ledger and optionally a chart snapshot')
  const rows = readFileSync(ledger, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
  const data = snapshot ? JSON.parse(readFileSync(snapshot, 'utf8')) : await liveInput('outcomes-partial')
  assert(Object.keys(data.charts).length, 'No chart sources available')
  console.log(JSON.stringify({ capturedAt: data.capturedAt, unavailable: data.unavailable, ...score(rows, data.charts) }, null, 2))
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { score }
