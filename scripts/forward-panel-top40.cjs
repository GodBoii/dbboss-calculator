const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { readFileSync, writeFileSync } = require("node:fs")
const { execFileSync } = require("node:child_process")
const { liveInput } = require("./sutta-top5-live-input.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { learnedCutoff, learnedCutoffDigest } = require("./panel-top40-learned.cjs")
const { rankBandDigest, dpRankBandDigest } = require("./panel-top40-rank-band.cjs")
const { digitGuidanceDigest, pairs } = require("./panel-top40-digit-guidance.cjs")

const protocol = 1
const channels = ["open", "close_pre", "close_known"]
const legal = new Set(ALL_PANELS)
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex")

function mix(primary, secondary) {
  const votes = new Map(ALL_PANELS.map(panel => [panel, 0]))
  for (const order of [primary, secondary]) {
    order.forEach((panel, rank) => votes.set(panel, votes.get(panel) + 40 - rank))
  }
  return [...ALL_PANELS].sort((a, b) => votes.get(b) - votes.get(a)).slice(0, 40)
}

function forecastLists(channel, source) {
  const { production40, legacy60, fitted60, full40, before40, weekdaySutta40, rankBand40, dpRankBand20 } = source
  const challenger = learnedCutoff(channel, source)
  return {
    production40, legacy60, ...(fitted60 ? { fitted60 } : {}),
    ...(channel === "open" ? { unrestricted40: full40, blend40: mix(production40, full40) } : {}),
    ...(channel === "close_known" ? { blend40: mix(before40, fitted60?.slice(0, 40) ?? full40) } : {}),
    ...(challenger ? { learnedCutoff40: challenger } : {}),
    ...(weekdaySutta40 ? { weekdaySutta40 } : {}),
    ...(rankBand40 ? { rankBand40 } : {}),
    ...(dpRankBand20 ? { dpRankBand20 } : {}),
    ...(source.absenceGuidance ? { digitGuided40: source.absenceGuidance.panel40 } : {}),
    ...(source.absenceGuidance?.sp30 ? { digitGuidedSp30: source.absenceGuidance.sp30 } : {}),
  }
}

function score(registries, charts) {
  const outcomes = new Map()
  for (const [market, rows] of Object.entries(charts)) {
    for (const [day, opened, closed] of rows) {
      const key = `${market}/${day}`
      const existing = outcomes.get(key)
      if (existing) assert.deepEqual({ opened, closed }, existing, `Conflicting outcomes: ${key}`)
      else outcomes.set(key, { opened, closed })
    }
  }
  const seen = new Set()
  const results = Object.fromEntries(channels.map(channel => [channel, { pending: 0, excluded: [], rows: [] }]))
  for (const registry of registries) {
    assert.equal(registry.protocol, protocol)
    const captured = Date.parse(registry.capturedAt)
    const recorded = Date.parse(registry.recordedAt)
    for (const row of registry.forecasts) {
      const { market, date, channel, lists, openPanel } = row
      const key = `${market}/${date}/${channel}`
      assert(channels.includes(channel) && !seen.has(key), key)
      assert(captured <= recorded && recorded < Date.parse(row.cutoff), `Late forecast: ${key}`)
      seen.add(key)
      assert(lists.production40 && lists.legacy60, `Missing comparator: ${key}`)
      if (lists.learnedCutoff40) assert.equal(registry.learnedCutoffDigest, learnedCutoffDigest, `Changed learned model: ${key}`)
      if (lists.rankBand40) assert.equal(registry.rankBandDigest, rankBandDigest, `Changed rank-band model: ${key}`)
      if (lists.digitGuided40) {
        assert.equal(registry.digitGuidanceDigest, digitGuidanceDigest, `Changed digit-guidance model: ${key}`)
        assert(channel !== "close_pre" && row.absence && [row.absence.reference, row.absence.calibrated].every(pair =>
          pairs.some(legalPair => Array.isArray(pair) && pair.length === 2 && pair.every((digit, index) => digit === legalPair[index]))))
      }
      if (lists.digitGuidedSp30) {
        assert(lists.digitGuided40 && channel === "open" && lists.digitGuidedSp30.every(panel =>
          new Set(panel).size === 3 && !lists.legacy60.slice(0, 10).includes(panel)))
      }
      if (lists.dpRankBand20) {
        assert.equal(registry.dpRankBandDigest, dpRankBandDigest, `Changed DP rank-band model: ${key}`)
        assert(channel === "close_known" && lists.dpRankBand20.every(panel => new Set(panel).size === 2 && !lists.legacy60.slice(0, 10).includes(panel)))
      }
      for (const [name, panels] of Object.entries(lists)) {
        const size = name === "dpRankBand20" ? 20 : name === "digitGuidedSp30" ? 30 : name.endsWith("60") ? 60 : 40
        assert(panels.length === size && new Set(panels).size === size && panels.every(panel => legal.has(panel)), `${key}/${name}`)
      }
      const outcome = outcomes.get(`${market}/${date}`)
      const actual = channel === "open" ? outcome?.opened : outcome?.closed
      const result = results[channel]
      if (!actual || (channel === "close_known" && !outcome.opened)) { result.pending++; continue }
      assert(legal.has(actual), key)
      if (channel === "close_known" && openPanel !== outcome.opened) {
        result.excluded.push({ market, date, reason: "Declared Open differs from final chart" })
        continue
      }
      const absent = pair => pair.every(digit => !actual.includes(String(digit)))
      result.rows.push({ market, date, actual, ...(lists.digitGuided40 ? { absence: {
        reference: absent(row.absence.reference), calibrated: absent(row.absence.calibrated),
      } } : {}), hits: Object.fromEntries(Object.entries(lists).map(([name, panels]) =>
        [name, Number(panels.includes(actual))])) })
    }
  }
  for (const result of Object.values(results)) {
    result.comparisons = {}
    const guided = result.rows.filter(row => row.absence)
    if (guided.length || registries.some(registry => registry.forecasts.some(row =>
      results[row.channel] === result && row.lists.digitGuided40))) {
      result.absenceComparison = {
        draws: guided.length,
        candidateHits: guided.filter(row => row.absence.calibrated).length,
        baselineHits: guided.filter(row => row.absence.reference).length,
        wins: guided.filter(row => row.absence.calibrated && !row.absence.reference).length,
        losses: guided.filter(row => row.absence.reference && !row.absence.calibrated).length,
      }
    }
    for (const [candidate, baseline] of [["production40", "legacy60"], ["production40", "fitted60"],
      ["unrestricted40", "production40"], ["blend40", "production40"], ["learnedCutoff40", "production40"],
      ["weekdaySutta40", "production40"], ["rankBand40", "production40"], ["rankBand40", "legacy60"],
      ["digitGuided40", "production40"], ["digitGuided40", "legacy60"]]) {
      if (["rankBand40", "digitGuided40"].includes(candidate) && !registries.some(registry => registry.forecasts.some(row =>
        results[row.channel] === result && row.lists[candidate]))) continue
      const paired = result.rows.filter(row => row.hits[candidate] !== undefined && row.hits[baseline] !== undefined)
      result.comparisons[`${candidate} vs ${baseline}`] = {
        draws: paired.length,
        candidateHits: paired.reduce((total, row) => total + row.hits[candidate], 0),
        baselineHits: paired.reduce((total, row) => total + row.hits[baseline], 0),
        wins: paired.filter(row => row.hits[candidate] > row.hits[baseline]).length,
        losses: paired.filter(row => row.hits[candidate] < row.hits[baseline]).length,
      }
    }
  }
  return results
}

async function createRegistration(phase, date, previousRegistries) {
  score(previousRegistries, {})
  const key = row => `${row.market}/${row.date}/${row.channel}`
  const alreadyRegistered = new Set(previousRegistries.flatMap(document => document.forecasts.map(key)))
  const input = await liveInput(phase, date, true, phase === "pre", false, phase === "known")
  const forecastRows = input.forecasts.flatMap(row => Object.entries(row.panelLists).map(([channel, lists]) => ({
    market: row.market, date: row.date, cutoff: row.cutoff, channel, openPanel: row.openPanel, evidence: row.evidence,
    lists: forecastLists(channel, lists),
    ...(lists.absenceGuidance ? { absence: { reference: lists.absenceGuidance.reference, calibrated: lists.absenceGuidance.calibrated } } : {}),
  })))
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
  const recordedAt = new Date().toISOString()
  const forecasts = forecastRows.filter(row => recordedAt < row.cutoff && !alreadyRegistered.has(key(row)))
  const registration = { protocol, revision, learnedCutoffDigest, rankBandDigest, dpRankBandDigest, digitGuidanceDigest, capturedAt: input.capturedAt, recordedAt, forecasts, skipped: input.skipped,
    inputHashes: Object.fromEntries(Object.entries(input.charts).map(([market, rows]) =>
      [market, digest(rows.filter(([day]) => day < date))])) }
  score([registration], {})
  return registration
}

function writeNewJson(output, value) {
  writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" })
}

function specialistScores(registries, charts) {
  const scored = score(registries, charts)
  const originals = new Map(registries.flatMap(registry => registry.forecasts.map(row =>
    [`${row.market}/${row.date}/${row.channel}`, row.lists.legacy60])))
  return Object.fromEntries(Object.entries(scored).map(([channel, phase]) => {
    const rows = phase.rows.map(({ market, date, actual, hits }) => {
      const panels = originals.get(`${market}/${date}/${channel}`)
      const kind = new Set(actual).size
      return { market, date, kind, top10: panels.slice(0, 10).includes(actual),
        sp30: kind === 3 ? panels.slice(10, 40).includes(actual) : null,
        digitGuidedSp30: kind === 3 && hits.digitGuidedSp30 !== undefined ? Boolean(hits.digitGuidedSp30) : null,
        dp20: kind === 2 ? panels.slice(40).includes(actual) : null,
        dpRankBand20: kind === 2 && hits.dpRankBand20 !== undefined ? Boolean(hits.dpRankBand20) : null }
    })
    const summarize = key => ({ draws: rows.filter(row => row[key] !== null).length, hits: rows.filter(row => row[key]).length })
    const paired = rows.filter(row => row.dpRankBand20 !== null)
    const guided = rows.filter(row => row.digitGuidedSp30 !== null)
    return [channel, { pending: phase.pending, excluded: phase.excluded, top10: summarize("top10"),
      sp30: summarize("sp30"), dp20: summarize("dp20"), dpRankBand20: {
        draws: paired.length, candidateHits: paired.filter(row => row.dpRankBand20).length,
        baselineHits: paired.filter(row => row.dp20).length,
      }, digitGuidedSp30: { draws: guided.length, candidateHits: guided.filter(row => row.digitGuidedSp30).length,
        baselineHits: guided.filter(row => row.sp30).length }, rows }]
  }))
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === "register") {
    const [phase, date, output, ...previous] = args
    assert(["pre", "known"].includes(phase) && /^\d{4}-\d{2}-\d{2}$/.test(date) && output)
    const registration = await createRegistration(phase, date, previous.map(file => JSON.parse(readFileSync(file, "utf8"))))
    assert(registration.forecasts.length, `No new eligible forecasts on ${date}: ${JSON.stringify(registration.skipped)}`)
    writeNewJson(output, registration)
    console.log(`Registered ${registration.forecasts.length} forecasts in ${output}`)
  } else if (command === "snapshot") {
    assert.equal(args.length, 1)
    const input = await liveInput("outcomes")
    writeFileSync(args[0], `${JSON.stringify(input)}\n`, { flag: "wx" })
  } else {
    assert(["score", "score-specialists"].includes(command) && args.length, "Use register (pre|known) DATE FILE or score / score-specialists FILE [FILE ...]")
    const registries = args.map(file => JSON.parse(readFileSync(file, "utf8")))
    const input = await liveInput("outcomes")
    const evaluate = command === "score-specialists" ? specialistScores : score
    console.log(JSON.stringify({ capturedAt: input.capturedAt, channels: evaluate(registries, input.charts) }, null, 2))
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { forecastLists, score, specialistScores, createRegistration, writeNewJson }
