const assert = require("node:assert/strict")
const { test } = require("node:test")
const { forecastLists, score, specialistScores } = require("./forward-panel-top40.cjs")
const { entryWindow } = require("./sutta-top5-live-input.cjs")
const { learnedCutoffDigest } = require("./panel-top40-learned.cjs")
const { digitGuidanceDigest } = require("./panel-top40-digit-guidance.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

const date = "2026-12-05"
const market = "Sridevi"
const panelLists = {
  production40: ALL_PANELS.slice(0, 40), legacy60: ALL_PANELS.slice(0, 60),
  fitted60: ALL_PANELS.slice(40, 100), full40: ALL_PANELS.slice(40, 80), before40: ALL_PANELS.slice(80, 120),
}
function registry(channel, openPanel = null) {
  return { protocol: 1, capturedAt: "2026-12-05T04:00:00Z", recordedAt: "2026-12-05T04:01:00Z",
    forecasts: [{ market, date, channel, openPanel, cutoff: "2026-12-05T05:55:00Z", lists: forecastLists(channel, panelLists) }] }
}

test("pairs exact panel hits and keeps unavailable outcomes pending", () => {
  const document = registry("open")
  assert.equal(score([document], {}).open.pending, 1)
  const result = score([document], { [market]: [[date, ALL_PANELS[45], ""]] }).open
  assert.deepEqual(result.comparisons["production40 vs legacy60"], {
    draws: 1, candidateHits: 0, baselineHits: 1, wins: 0, losses: 1,
  })
  assert.equal(result.rows[0].hits.unrestricted40, 1)
})

test("requires full Open agreement on known Close and validates both budgets", () => {
  const document = registry("close_known", "120")
  assert.equal(score([document], { [market]: [[date, "", ALL_PANELS[45]]] }).close_known.pending, 1)
  const result = score([document], { [market]: [[date, "123", ALL_PANELS[45]]] }).close_known
  assert.equal(result.excluded.length, 1)
  assert.deepEqual(result.rows, [])
  const lists = document.forecasts[0].lists
  assert.equal(new Set(lists.blend40).size, 40)
  lists.legacy60 = lists.legacy60.slice(1)
  assert.throws(() => score([document], {}), /legacy60/)
})

test("rejects conflicting finalized chart entries and counts identical copies once", () => {
  const document = registry("open")
  const draw = [date, ALL_PANELS[45], ""]
  const duplicate = score([document], { [market]: [draw, [...draw]] })
  assert.equal(duplicate.open.rows.length, 1)
  assert.throws(() => score([document], { [market]: [draw, [date, "000", ""]] }), /Conflicting outcomes/)
})

test("specialist accuracy uses matching outcome kinds and the actual copy partitions", () => {
  const document = registry("open")
  const top = ALL_PANELS.slice(0, 10)
  const sp = ALL_PANELS.filter(panel => new Set(panel).size === 3 && !top.includes(panel)).slice(0, 30)
  const dp = ALL_PANELS.filter(panel => new Set(panel).size === 2 && !top.includes(panel)).slice(0, 20)
  document.forecasts[0].lists.legacy60 = [...top, ...sp, ...dp]
  const drawn = specialistScores([document], { [market]: [[date, dp[0], ""]] }).open
  assert.deepEqual(drawn.top10, { draws: 1, hits: 0 })
  assert.deepEqual(drawn.sp30, { draws: 0, hits: 0 })
  assert.deepEqual(drawn.dp20, { draws: 1, hits: 1 })
})

test("rejects duplicate cohorts and timestamps past the registered cutoff", () => {
  const document = registry("open")
  assert.throws(() => score([document, document], {}), /Sridevi/)
  document.recordedAt = document.forecasts[0].cutoff
  assert.throws(() => score([document], {}), /Late forecast/)
})

test("joint absence has a paired score using the chart-confirmed panel", () => {
  const document = registry("open")
  const row = document.forecasts[0]
  row.lists.digitGuided40 = row.lists.production40
  row.absence = { reference: [1, 2], calibrated: [8, 9] }
  assert.throws(() => score([document], {}), /Changed digit-guidance model/)
  document.digitGuidanceDigest = digitGuidanceDigest
  assert.equal(score([document], {}).open.absenceComparison.draws, 0)
  const result = score([document], { [market]: [[date, "123", ""]] })
  assert.deepEqual(result.open.absenceComparison, { draws: 1, candidateHits: 1, baselineHits: 0, wins: 1, losses: 0 })
  assert.equal(result.close_pre.absenceComparison, undefined)
})

test("scores a learned challenger only with its frozen calibration digest", () => {
  const document = registry("open")
  document.forecasts[0].lists.learnedCutoff40 = ALL_PANELS.slice(20, 60)
  assert.throws(() => score([document], {}), /Changed learned model/)
  document.learnedCutoffDigest = learnedCutoffDigest
  const result = score([document], { [market]: [[date, ALL_PANELS[45], ""]] }).open
  assert.deepEqual(result.comparisons["learnedCutoff40 vs production40"], {
    draws: 1, candidateHits: 1, baselineHits: 0, wins: 1, losses: 0,
  })
})

test("allows an early pre-Open chart but requires board agreement after Open", () => {
  const empty = new Map()
  const early = new Date("2026-12-05T00:05:00+05:30")
  const later = new Date("2026-12-05T09:00:00+05:30")
  assert(entryWindow(market, date, "pre", early, null, empty, true))
  assert.equal(entryWindow(market, date, "pre", early, null, empty), null)
  assert.equal(entryWindow(market, date, "pre", later, null, empty, true), null)
  assert.equal(entryWindow(market, date, "known", later, { openPanel: "120" }, empty, true), null)
})
