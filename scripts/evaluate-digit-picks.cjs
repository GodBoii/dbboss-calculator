const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')

const args = process.argv.slice(2)
const baselineOnly = args.includes('--baseline-only')
const ledgerPaths = args.filter(arg => arg !== '--baseline-only')
assert(ledgerPaths.length, 'Usage: node scripts/evaluate-digit-picks.cjs LEDGER.jsonl [...] [--baseline-only]')
const ledgers = ledgerPaths.map(path => {
  const [header, ...data] = readFileSync(path, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
  return { header, data }
}).sort((a, b) => a.header.start.localeCompare(b.header.start))
const meta = { ...ledgers[0].header, end: ledgers.at(-1).header.end }
const rows = ledgers.flatMap(({ header, data }, index) => {
  assert.equal(header.sha256, meta.sha256, 'Ledgers use different chart snapshots')
  assert.deepEqual(header.panels, meta.panels, 'Ledgers use different panel ordering')
  assert(index === 0 || header.start > ledgers[index - 1].header.end, 'Ledger windows overlap')
  assert(data.every(row => row.date >= header.start && row.date <= header.end), 'Prediction falls outside its replay window')
  return data
})
assert(rows.length > 0, 'Replay contains no predictions')
const digitCount = 10
const digits = Array.from({ length: digitCount }, (_, digit) => digit)
const pairs = digits.flatMap(left => digits.filter(right => left < right).map(right => [left, right]))
const targets = { absent: pairs, present: pairs, single: digits }
const targetMask = pick => (Array.isArray(pick) ? pick : [pick]).reduce((mask, digit) => mask | (1 << digit), 0)
const panelMask = panel => targetMask([...panel].map(Number))
const masks = meta.panels.map(panelMask)
const distinctMasks = [...new Set(masks)]
const kinds = new Map(distinctMasks.map(mask => [mask, digits.filter(digit => mask & (1 << digit)).length]))
const day = iso => Date.parse(`${iso}T00:00:00Z`) / 86400000
const weekday = date => (date + 4) % 7
const folds = {
  development: row => row.date < '2026-05-01',
  validation: row => row.date >= '2026-05-01' && row.date < '2026-09-01',
  holdout: row => row.date >= '2026-09-01',
  postFit: row => row.date > '2026-11-26',
}

function hit(type, pick, actual) {
  const mask = targetMask(pick)
  return Number(type === 'absent' ? (mask & actual) === 0 : (mask & actual) === mask)
}

function rates(items, type, getPick) {
  let hits = 0
  let calls = 0
  for (const row of items) {
    const pick = getPick(row)
    if (pick === null) continue
    calls++
    hits += hit(type, pick, row.actual)
  }
  return { hits, calls, events: items.length, rate: calls ? hits / calls : null }
}

function bestIndex(values) {
  return values.reduce((best, value, index) => value > values[best] ? index : best, 0)
}

function distributionIndices(type) {
  return targets[type].map(pick => masks.flatMap((actual, index) => hit(type, pick, actual) ? [index] : []))
}

function buildCandidates() {
  const bytes = readFileSync(meta.source)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, 'Chart snapshot changed since replay')
  const snapshot = JSON.parse(gunzipSync(bytes))
  const histories = { open: {}, close: {} }
  for (const [market, draws] of Object.entries(snapshot.charts)) {
    const complete = draws.filter(([, open, close]) => open && close)
    for (const [side, index] of [['open', 1], ['close', 2]]) {
      histories[side][market] = complete.map(row => [day(row[0]), panelMask(row[index])])
        .sort(([a], [b]) => a - b)
    }
  }
  const windows = [
    { id: 'local-90d', days: 90 },
    { id: 'local-365d', days: 365 },
    { id: 'local-730d', days: 730 },
    { id: 'pool-365d', days: 365, pool: true },
    { id: 'local-weekday-730d', days: 730, sameWeekday: true },
    { id: 'local-last-panel-kind-730d', days: 730, samePreviousKind: true },
  ]
  const weights = [0.1, 0.25, 0.5, 1]
  const powers = [0.25, 0.5, 2, 4]
  const candidates = [...windows.flatMap(window => weights.map(weight => `${window.id}/${weight}`)),
    ...powers.map(power => `panel-power/${power}`)]
  for (const row of rows) {
    const date = day(row.date)
    const history = histories[row.side][row.market]
    const previousKind = kinds.get(history.findLast(([past]) => past < date)?.[1])
    const estimates = windows.map(window => {
      const counts = Array(1024).fill(0)
      const source = window.pool ? Object.values(histories[row.side]) : [history]
      let size = 0
      for (const entries of source) {
        for (const [index, [past, mask]] of entries.entries()) {
          if (past < date - window.days || past >= date || (window.sameWeekday && weekday(past) !== weekday(date))) continue
          if (window.samePreviousKind && (index === 0 || kinds.get(entries[index - 1][1]) !== previousKind)) continue
          counts[mask]++
          size++
        }
      }
      return { counts, size }
    })
    const transformed = powers.map(power => row.distribution.map(probability => probability ** power))
    row.candidates = Object.fromEntries(Object.entries(targets).map(([type, picks]) => {
      const scores = row.raw[type]
      const original = bestIndex(scores)
      function pickWithBaseline(values) {
        const selected = bestIndex(values)
        return selected === original ? row.baseline[type] : picks[selected]
      }
      const estimatesForType = estimates.flatMap(({ counts, size }) => {
        const empirical = successfulMasks[type].map(compatibleMasks => {
          let successes = 0
          for (const mask of compatibleMasks) successes += counts[mask]
          return successes / Math.max(size, 1)
        })
        return weights.map(weight => {
          if (!size) return row.baseline[type]
          return pickWithBaseline(scores.map((score, index) => (1 - weight) * score + weight * empirical[index]))
        })
      })
      const transformedPicks = transformed.map(values => pickWithBaseline(indices[type].map(list =>
        list.reduce((total, index) => total + values[index], 0))))
      const standalone = type === 'single' ? [] : [row.v1[type]]
      return [type, [...estimatesForType, ...transformedPicks, ...standalone]]
    }))
  }
  return candidates
}

function pairedInterval(items, type, candidate) {
  const weeks = new Map()
  for (const row of items) {
    const date = day(row.date)
    const week = date - (weekday(date) + 6) % 7
    const block = weeks.get(week) ?? { total: 0, delta: 0 }
    block.total++
    block.delta += hit(type, row.candidates[type][candidate], row.actual) - hit(type, row.baseline[type], row.actual)
    weeks.set(week, block)
  }
  const blocks = [...weeks.values()]
  if (!blocks.length) return null
  let seed = 3072026
  const lifts = Array.from({ length: 10000 }, () => {
    let total = 0
    let delta = 0
    for (let i = 0; i < blocks.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const block = blocks[Math.floor(seed / 2 ** 32 * blocks.length)]
      total += block.total
      delta += block.delta
    }
    return delta / total
  }).sort((a, b) => a - b)
  return [lifts[250], lifts[9749]]
}

const successfulMasks = Object.fromEntries(Object.entries(targets).map(([type, picks]) => [type,
  picks.map(pick => distinctMasks.filter(mask => hit(type, pick, mask)))]))
const indices = Object.fromEntries(Object.keys(targets).map(type => [type, distributionIndices(type)]))
const seen = new Set()
for (const row of rows) {
  const key = `${row.date}|${row.market}|${row.side}`
  assert(!seen.has(key), `Duplicate prediction ${key}`)
  seen.add(key)
  assert(row.side === 'open' || row.side === 'close', `${key}: invalid side`)
  for (const [type, picks] of Object.entries(targets)) {
    const pick = row.baseline[type]
    const valid = type === 'single' ? picks.includes(pick) : Array.isArray(pick) && pick.length === 2 &&
      pick.every(digit => digits.includes(digit)) && picks.some(pair => targetMask(pair) === targetMask(pick))
    assert(valid, `${key}: invalid ${type} pick`)
  }
  assert.equal(row.distribution.length, masks.length)
  assert(row.distribution.every(value => Number.isFinite(value) && value >= 0), `${key}: invalid weights`)
  assert(Math.abs(row.distribution.reduce((sum, value) => sum + value, 0) - 1) < 1e-9, `${key}: weights do not sum to 1`)
  assert(meta.panels.includes(row.panel), `${key}: invalid result`)
  row.actual = panelMask(row.panel)
  row.raw = Object.fromEntries(Object.entries(indices).map(([type, lists]) => [type,
    lists.map(list => list.reduce((total, index) => total + row.distribution[index], 0))]))
}
const subsets = { all: rows, ...Object.fromEntries(Object.entries(folds).map(([fold, filter]) => [fold, rows.filter(filter)])) }
const bySide = (items, evaluate) => Object.fromEntries(['all', 'open', 'close'].map(side =>
  [side, evaluate(side === 'all' ? items : items.filter(row => row.side === side))]))
const baseline = Object.fromEntries(Object.entries(subsets).map(([fold, items]) => [fold, bySide(items, subset =>
  Object.fromEntries(Object.keys(targets).map(type => [type, {
    v2: rates(subset, type, row => row.baseline[type]),
    ...(type === 'single' ? {} : { v1: rates(subset, type, row => row.v1[type]) }),
    ...(type === 'absent' ? { v1Call: rates(subset, type, row => row.v1.call ? row.v1.absent : null) } : {}),
    chance: subset.length ? subset.reduce((total, row) => total + targets[type].filter(pick => hit(type, pick, row.actual)).length,
      0) / (subset.length * targets[type].length) : null,
  }])))]))
if (baselineOnly) {
  console.log(JSON.stringify({ meta, baseline }, null, 2))
} else {
  assert(Object.keys(folds).every(fold => subsets[fold].length > 0), 'Run all replay periods before screening candidates')
  const sharedCandidates = buildCandidates()
  const comparisons = Object.fromEntries(Object.keys(targets).map(type => {
    const candidates = type === 'single' ? sharedCandidates : [...sharedCandidates, 'standalone-v1']
    const developmentHits = candidates.map((_, index) => rates(subsets.development, type, row => row.candidates[type][index]).hits)
    const chosen = bestIndex(developmentHits)
    const scores = Object.fromEntries(Object.entries(subsets).map(([fold, items]) => [fold, bySide(items, subset => {
      const challenger = rates(subset, type, row => row.candidates[type][chosen])
      const base = rates(subset, type, row => row.baseline[type])
      const changed = subset.filter(row => targetMask(row.baseline[type]) !== targetMask(row.candidates[type][chosen])).length
      return { ...challenger, changed, netHits: challenger.hits - base.hits }
    })]))
    const validationInterval = pairedInterval(subsets.validation, type, chosen)
    const holdoutInterval = pairedInterval(subsets.holdout, type, chosen)
    const passed = scores.validation.all.netHits > 0 && holdoutInterval[0] > 0 && scores.postFit.all.netHits >= 0
    return [type, { candidate: candidates[chosen], scores, validationInterval, holdoutInterval, passed,
      developmentHits: Object.fromEntries(candidates.map((candidate, index) => [candidate, developmentHits[index]])) }]
  }))
  console.log(JSON.stringify({ meta, baseline, comparisons }, null, 2))
}
