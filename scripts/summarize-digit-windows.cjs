const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')

const [chartPath, end, ...args] = process.argv.slice(2)
function takePath(flag) {
  const index = args.indexOf(flag)
  if (index < 0) return null
  const [, path] = args.splice(index, 2)
  assert(path && !path.startsWith('--'), `${flag} requires a path`)
  return path
}
const previousPath = takePath('--previous-chart')
const mergedPath = takePath('--write-ledger')
const ledgerPaths = args
assert(chartPath && /^\d{4}-\d{2}-\d{2}$/.test(end) && ledgerPaths.length,
  'Usage: node scripts/summarize-digit-windows.cjs CHARTS.json.gz END LEDGER.jsonl [...] [--previous-chart CHARTS.json.gz] [--write-ledger FILE]')

const periods = [7, 30, 90, 180]
const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
assert.equal(shift(end, 0), end)
const earliest = shift(end, 1 - Math.max(...periods))
const bytes = readFileSync(chartPath)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const snapshot = JSON.parse(gunzipSync(bytes))
function completedRows(charts) {
  return new Map(Object.entries(charts).flatMap(([market, rows]) => rows
    .filter(([, open, close]) => open && close)
    .map(([day, open, close]) => [`${day}|${market}`, `${open}|${close}`])))
}

let previousSha256 = null
let recomputeFrom = null
if (previousPath) {
  const previousBytes = readFileSync(previousPath)
  previousSha256 = createHash('sha256').update(previousBytes).digest('hex')
  const before = completedRows(JSON.parse(gunzipSync(previousBytes)).charts)
  const after = completedRows(snapshot.charts)
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const date = key.slice(0, 10)
    if (before.get(key) !== after.get(key) && (recomputeFrom === null || date < recomputeFrom)) recomputeFrom = date
  }
}
const stages = ['open', 'close']
const modes = ['absent', 'present', 'single', 'allThree']
const cohort = new Map()
for (const [market, rows] of Object.entries(snapshot.charts)) {
  for (const [date, open, close] of rows) {
    if (date < earliest || date > end || !open || !close) continue
    for (const side of stages) {
      const key = `${date}|${market}|${side}`
      assert(!cohort.has(key), `Duplicate chart result ${key}`)
      cohort.set(key, side === 'open' ? open : close)
    }
  }
}

function outcomes(pick, panel) {
  const includes = digit => panel.includes(String(digit))
  for (const pair of [pick.present, pick.absent]) {
    assert(Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1])
    assert(pair.every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9))
  }
  assert(Number.isInteger(pick.single) && pick.single >= 0 && pick.single <= 9)
  const absent = pick.absent.every(digit => !includes(digit))
  const present = pick.present.every(includes)
  const single = includes(pick.single)
  return { absent, present, single, allThree: absent && present && single }
}

const scored = new Set()
const daily = new Map()
const merged = new Map()
let panels = null
let presentPolicy = null
for (const path of ledgerPaths) {
  const [headerLine, ...lines] = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const header = JSON.parse(headerLine)
  const recycled = header.sha256 !== sha256 && header.sha256 === previousSha256
  assert(header.sha256 === sha256 || recycled, `Replay must use a supplied chart snapshot: ${path}`)
  assert(!header.closeAfterOpen, `Expected pre-Open replay: ${path}`)
  const policy = header.presentPolicy ?? 'panel-distribution'
  if (presentPolicy === null) presentPolicy = policy
  else assert.equal(presentPolicy, policy, `Present-pair policy differs in ${path}`)
  if (panels === null) panels = header.panels
  else assert.deepEqual(header.panels, panels, `Panel order differs in ${path}`)
  for (const line of lines) {
    const row = JSON.parse(line)
    if (row.date > end) continue
    if (recycled && recomputeFrom !== null && row.date >= recomputeFrom) continue
    assert(row.date >= header.start && row.date <= header.end, `Prediction outside replay window in ${path}`)
    const key = `${row.date}|${row.market}|${row.side}`
    if (mergedPath) {
      assert(!merged.has(key), `Duplicate prediction ${key}`)
      merged.set(key, line)
    }
    if (row.date < earliest) continue
    assert(!scored.has(key), `Duplicate prediction ${key}`)
    assert.equal(cohort.get(key), row.panel, `Replay and chart disagree for ${key}`)
    const counts = daily.get(row.date) ?? { date: row.date, panels: 0, absent: 0, present: 0, single: 0, allThree: 0 }
    counts.panels++
    const hit = outcomes(row.baseline, row.panel)
    for (const mode of modes) counts[mode] += Number(hit[mode])
    daily.set(row.date, counts)
    scored.add(key)
  }
}
for (const key of cohort.keys()) assert(scored.has(key), `Missing prediction ${key}`)

const rows = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date))
const windows = Object.fromEntries(periods.map(days => {
  const start = shift(end, 1 - days)
  const dates = rows.filter(row => row.date >= start)
  const total = dates.reduce((sum, row) => sum + row.panels, 0)
  assert(total, `No completed panels in ${days}-day window`)
  const results = Object.fromEntries(modes.map(mode => {
    const hits = dates.reduce((sum, row) => sum + row[mode], 0)
    return [mode, { hits, rate: hits / total, per28: 28 * hits / total }]
  }))
  return [days, { start, end, panels: total, datesWithResults: dates.length,
    fullDays: dates.filter(row => row.panels === 28).length, results }]
}))
if (mergedPath) {
  const keys = [...merged.keys()].sort()
  const header = { source: chartPath, sha256, capturedAt: snapshot.capturedAt, start: keys[0].slice(0, 10), end, panels, presentPolicy }
  writeFileSync(mergedPath, `${[JSON.stringify(header), ...keys.map(key => merged.get(key))].join('\n')}\n`, { flag: 'wx' })
}
console.log(JSON.stringify({ capturedAt: snapshot.capturedAt, sha256, previousSha256, recomputeFrom, windows, daily: rows }, null, 2))
