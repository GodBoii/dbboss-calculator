const assert = require("node:assert/strict")
const { readFileSync, writeFileSync } = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { readResultBoard } = require("../src/lib/result-availability.ts")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

const legal = new Set(ALL_PANELS)

function observations(board, receivedAt) {
  return [...board].flatMap(([market, declaration]) => {
    if (declaration.kind !== "reported") return []
    const { date, observedAt, open, close } = declaration
    const capturedAt = receivedAt.toISOString()
    const reportedAt = new Date(observedAt).toISOString()
    return [{ market, date, capturedAt, reportedAt, phase: "open", panel: open },
      ...(close === null ? [] : [{ market, date, capturedAt, reportedAt, phase: "close", panel: close }])]
  }).sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market) || a.phase.localeCompare(b.phase))
}

function contextAt(samples, target, cutoff) {
  const cutoffTime = Date.parse(cutoff)
  assert(Number.isFinite(cutoffTime), "A valid forecast cutoff is required")
  const available = new Map()
  for (const sample of samples) {
    assert(legal.has(sample.panel), "An observed panel must be legal")
    assert(sample.phase === "open" || sample.phase === "close", "Invalid observed phase")
    const captured = Date.parse(sample.capturedAt)
    const reported = Date.parse(sample.reportedAt)
    assert(Number.isFinite(captured) && Number.isFinite(reported) && reported <= captured,
      "The reported time must precede or equal capture time")
    if (sample.date !== target.date || sample.market === target.market || captured >= cutoffTime) continue
    const key = `${sample.market}|${sample.phase}`
    const existing = available.get(key)
    if (existing && captured === Date.parse(existing.capturedAt)) {
      assert.equal(existing.panel, sample.panel, `Conflicting simultaneous samples for ${key}`)
    }
    if (!existing || captured > Date.parse(existing.capturedAt)) available.set(key, sample)
  }
  return [...available.values()].sort((a, b) => a.market.localeCompare(b.market) || a.phase.localeCompare(b.phase))
}

async function capture(file) {
  const started = new Date()
  const board = await readResultBoard(started, AbortSignal.timeout(5000))
  const samples = observations(board, new Date())
  if (!samples.length) throw new Error("The board returned no verified market-phase observations.")
  writeFileSync(file, JSON.stringify({ source: "sattamatkaapi.live/api/results/board", samples }, null, 2) + "\n",
    { encoding: "utf8", flag: "wx" })
  console.log(`Captured ${samples.length} phase observations.`)
}

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2)
  if (command === "capture" && args.length === 1) {
    capture(args[0]).catch(error => { console.error(error.message); process.exitCode = 1 })
  } else if (command === "context" && args.length >= 4) {
    const [market, date, cutoff, ...files] = args
    const samples = files.flatMap(file => JSON.parse(readFileSync(file, "utf8")).samples)
    console.log(JSON.stringify(contextAt(samples, { market, date }, cutoff), null, 2))
  } else {
    throw new Error("Usage: capture OUTPUT.json | context MARKET DATE CUTOFF SAMPLE.json [...]")
  }
}

module.exports = { contextAt, observations }
