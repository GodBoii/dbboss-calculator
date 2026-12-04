const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const [openFitPath, ...files] = process.argv.slice(2)
assert(files.length, "Usage: node scripts/score-panel-top40.cjs OPEN_FIT.json|- SHARD.jsonl [...]")
const events = []
const shards = new Set()
let manifest
for (const file of files) {
  const [header, ...rows] = readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line))
  const { shard, ...shared } = header
  if (manifest) assert.deepEqual(shared, manifest)
  else manifest = shared
  assert(!shards.has(shard), `Duplicate shard ${shard}`)
  shards.add(shard)
  events.push(...rows)
}
assert.equal(shards.size, manifest.shards, "Incomplete replay")
events.sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market))
assert.equal(new Set(events.map(event => `${event.date}/${event.market}`)).size, events.length)
if (openFitPath !== "-") {
  const { forecasts } = JSON.parse(readFileSync(openFitPath, "utf8"))
  for (const row of events) {
    const { actual, panels } = forecasts[`${row.date}/${row.market}`]
    assert.equal(actual, row.actual[0])
    assert.equal(new Set(panels).size, 40)
    row.open.hits.marginal40 = Number(panels.includes(actual))
    row.open.experts.marginal40 = panels
  }
}

function updateExperts(scores, experts) {
  for (const [name, hit] of Object.entries(experts)) scores.set(name, (scores.get(name) ?? 0) + hit)
}

function mixRanks(primary, secondary, primaryWeight) {
  const scores = Array(220).fill(0)
  primary.forEach((panel, rank) => { scores[panel] += primaryWeight * (40 - rank) })
  secondary.forEach((panel, rank) => { scores[panel] += (1 - primaryWeight) * (40 - rank) })
  return scores.map((_, panel) => panel).sort((a, b) => scores[b] - scores[a] || a - b).slice(0, 40)
}

for (const row of events) {
  const before = row.close.experts
  const after = row.known.experts
  // The before-Open forecast is already available by the time Open is declared.
  // Test whether keeping it as a prior reduces over-reaction to the new input.
  const beforeFitted = before.fitted40 ?? before.full40
  const afterFitted = after.fitted40 ?? after.full40
  after.keepBefore40 = beforeFitted
  for (const weight of [0.25, 0.5, 0.75]) {
    after[`blendBefore${weight}`] = mixRanks(beforeFitted, afterFitted, weight)
    after[`blendKnownFull${weight}`] = mixRanks(beforeFitted, after.full40, weight)
  }
  for (const [name, panels] of Object.entries(after)) row.known.hits[name] = Number(panels.includes(row.actual[1]))
}

// These are full-information experts: all lists receive feedback after a draw,
// regardless of the panels picked by the ensemble. Batch by IST date so another
// market cannot expose its result before a forecast on the same date.
function hedge(events, channel, eta) {
  const scores = new Map()
  const hits = new Map()
  const days = new Map()
  for (const event of events) {
    if (!days.has(event.date)) days.set(event.date, [])
    days.get(event.date).push(event)
  }
  const experts = ["proportional40", "full40", "sp26", "pooled", "local", "recentBlend",
    ...(channel === "open" ? (openFitPath === "-" ? [] : ["marginal40"]) : ["fitted40"])]
  for (const rows of days.values()) {
    for (const row of rows) {
      const output = row[channel]
      const votes = Array(220).fill(0)
      const available = experts.filter(expert => output.experts[expert])
      const maximum = Math.max(...available.map(expert => scores.get(expert) ?? 0))
      for (const expert of available) {
        const weight = Math.exp(eta * ((scores.get(expert) ?? 0) - maximum))
        for (const panel of output.experts[expert]) votes[panel] += weight
      }
      const tieBreak = new Map(output.experts.proportional40.map((panel, rank) => [panel, rank]))
      const selected = votes.map((_, panel) => panel).sort((a, b) => votes[b] - votes[a]
        || (tieBreak.get(a) ?? 220) - (tieBreak.get(b) ?? 220) || a - b).slice(0, 40)
      hits.set(row, Number(selected.includes(row.actual[channel === "open" ? 0 : 1])))
    }
    for (const row of rows) {
      // The fitted list has narrower eligibility. Give it the proportional
      // control's result on dates when it is unavailable for a fair comparison.
      const observed = row[channel].hits
      updateExperts(scores, Object.fromEntries(experts.map(expert => [expert, observed[expert] ?? observed.proportional40])))
    }
  }
  return hits
}

function summarize(rows, channel, name, baseline = "proportional40") {
  const comparable = rows.filter(row => row[channel].hits[name] !== undefined && row[channel].hits[baseline] !== undefined)
  let wins = 0
  let losses = 0
  let hits = 0
  let base = 0
  for (const row of comparable) {
    const selected = row[channel].hits[name]
    const control = row[channel].hits[baseline]
    hits += selected
    base += control
    wins += selected > control
    losses += selected < control
  }
  return { n: comparable.length, hits, base, wins, losses }
}

function weeklyInterval(rows, channel, name) {
  const byWeek = new Map()
  for (const row of rows) {
    const { hits } = row[channel]
    if (hits[name] === undefined) continue
    const day = new Date(`${row.date}T00:00:00Z`)
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
    const week = day.toISOString().slice(0, 10)
    if (!byWeek.has(week)) byWeek.set(week, { n: 0, delta: 0 })
    const totals = byWeek.get(week)
    totals.n++
    totals.delta += hits[name] - hits.proportional40
  }
  const weeks = [...byWeek.values()]
  if (weeks.length < 4) return null
  let seed = 20261204
  const samples = Array.from({ length: 5000 }, () => {
    let n = 0
    let delta = 0
    for (let i = 0; i < weeks.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const week = weeks[Math.floor(seed / 2 ** 32 * weeks.length)]
      n += week.n
      delta += week.delta
    }
    return 100 * delta / n
  }).sort((a, b) => a - b)
  return [samples[125], samples[4874]]
}

const periods = {
  development: row => row.date < "2026-09-01",
  selection: row => row.date >= "2026-09-01" && row.date < "2026-11-01",
  audit: row => row.date >= "2026-11-01" && row.date < "2026-11-25",
  recent: row => row.date >= "2026-11-25",
}
const byPeriod = Object.fromEntries(Object.entries(periods).map(([name, accept]) => [name, events.filter(accept)]))
const channels = ["open", "close", "known"]
const production = { open: "sp30", close: "fittedOrFull40", known: "sp30" }
const result = { manifest, periods: {}, candidates: {} }
for (const channel of channels) {
  for (const eta of [0, 0.03, 0.1]) {
    for (const [row, hit] of hedge(events, channel, eta)) row[channel].hits[`hedge${eta}`] = hit
  }
  for (const row of events) {
    const { hits } = row[channel]
    if (channel !== "open") {
      hits.fittedOrControl40 = hits.fitted40 ?? hits.proportional40
      hits.fittedOrFull40 = hits.fitted40 ?? hits.full40
      hits.fittedOrLocal40 = hits.fitted40 ?? hits.local
    }
  }
  const names = [...new Set(events.flatMap(row => Object.keys(row[channel].hits)))].sort()
  const comparisons = Object.fromEntries(names.map(name => [name, Object.fromEntries(
    Object.entries(byPeriod).map(([period, rows]) => [period, summarize(rows, channel, name)]))]))
  const candidates = names.filter(name => !["proportional40", "prefix40", "production40", "blend40", "unrestricted40", "fitted40", "learnedCutoff40", "weekdaySutta40"].includes(name)
    && !name.endsWith("60"))
  const gain = (name, period) => comparisons[name][period].wins - comparisons[name][period].losses
  const eligible = candidates.filter(name => gain(name, "development") >= 0 && gain(name, "selection") > 0)
  const selected = eligible.sort((a, b) => gain(b, "selection") - gain(a, "selection") || gain(b, "development") - gain(a, "development"))[0]
  const audit = [...byPeriod.audit, ...byPeriod.recent]
  const selectedName = selected ?? "proportional40"
  const deployed = production[channel]
  result.candidates[channel] = { selected: selectedName, comparisons,
    selectedAudit95PctPoints: weeklyInterval(audit, channel, selectedName),
    shipped: { name: deployed, all: summarize(events, channel, deployed), audit: summarize(audit, channel, deployed),
      audit95PctPoints: weeklyInterval(audit, channel, deployed),
      auditAgainst60: summarize(audit, channel, deployed, "merged60"),
      ...(channel !== "open" ? {
        auditAgainstFitted40: summarize(audit, channel, deployed, "fitted40"),
        auditAgainstFitted60: summarize(audit, channel, deployed, "fitted60"),
      } : {}),
    },
    shippedAuditByMarket: Object.fromEntries([...new Set(audit.map(row => row.market))].sort().map(market =>
      [market, summarize(audit.filter(row => row.market === market), channel, deployed)])),
  }
}
for (const [key, rows] of Object.entries(byPeriod)) {
  result.periods[key] = { n: rows.length, markets: [...new Set(rows.map(row => row.market))].sort(),
    start: rows.at(0)?.date, end: rows.at(-1)?.date }
}
console.log(JSON.stringify(result, null, 2))
