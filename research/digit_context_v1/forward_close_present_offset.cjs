const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { register, score } = require('./forward_close_absence.cjs')
const { liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')
const fit = require('./close-present-offset-fit.json')

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
assert.equal(digest(ALL_PANELS), fit.panelOrderSha256)
const policy = { id: 'close-present-offset/' + fit.rule, fitSha256: digest(fit) }
const digits = Array.from({ length: 10 }, (_, digit) => digit)
const pairs = digits.flatMap(left => digits.filter(right => right > left).map(right => [left, right]))
const hit = (panel, pair) => pair.every(digit => panel.includes(String(digit)))
const members = pairs.map(pair => ALL_PANELS.flatMap((panel, index) => hit(panel, pair) ? [index] : []))
const uniqueDigits = panel => [...new Set([...panel].map(Number))]
const logLift = fit.lift.map(Math.log)
const panelDigits = ALL_PANELS.map(uniqueDigits)

function predict({ open, distribution, baseline }) {
  assert(ALL_PANELS.includes(open))
  assert(distribution.length === ALL_PANELS.length && distribution.every(p => Number.isFinite(p) && p >= 0))
  assert(Math.abs(distribution.reduce((sum, p) => sum + p, 0) - 1) < 1e-9)
  const reference = uniqueDigits(open)
  const digitAdjustments = digits.map(digit => reference.reduce((sum, from) => sum + logLift[(digit - from + 10) % 10], 0)
    / reference.length)
  const updated = distribution.map((p, i) => p * Math.exp(fit.strength * panelDigits[i]
    .reduce((sum, digit) => sum + digitAdjustments[digit], 0) / panelDigits[i].length))
  const leader = values => {
    const sums = members.map(indices => indices.reduce((sum, index) => sum + values[index], 0))
    return sums.indexOf(Math.max(...sums))
  }
  const best = leader(updated)
  return best === leader(distribution) ? baseline : pairs[best]
}

const comparison = { policy, hit, predict }

async function main() {
  const [command, ...args] = process.argv.slice(2)
  const read = path => JSON.parse(readFileSync(path, 'utf8'))
  if (command === 'parity') {
    assert.equal(args.length, 1)
    const rows = read(args[0])
    assert.equal(rows.length, 130)
    for (const row of rows) assert.deepEqual(predict(row), row.challenger, `${row.market}/${row.date}`)
    console.log(`${rows.length} confirmed-Open present-pair forecasts matched Python`)
  } else if (command === 'register') {
    const [date, path, ...previous] = args
    assert(/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && path)
    const entry = await register(date, previous.map(read), comparison)
    if (!entry) { console.log(`No verified, unregistered Close windows for ${date}`); return }
    writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
    console.log(`Froze ${entry.forecasts.length} confirmed-Open Close comparisons`)
  } else {
    assert(command === 'score' && args.length, 'Use register DATE OUTPUT [REGISTRY ...], score REGISTRY [...], or parity FIXTURES')
    const data = await liveInput('outcomes-partial')
    console.log(JSON.stringify({ capturedAt: data.capturedAt, ...score(args.map(read), data.charts, comparison) }, null, 2))
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { comparison }
