const test = require("node:test")
const assert = require("node:assert/strict")
const { contextAt, observations } = require("./sutta-top5-phase-observations.cjs")

const date = "2026-12-05"
const target = { market: "Main Bazar", date }
const timestamp = time => `${date}T${time}:00+05:30`
const sample = (market, phase, panel, time) =>
  ({ market, phase, panel, date, capturedAt: timestamp(time), reportedAt: timestamp("13:00") })

test("a completed board row does not backdate the Open to a historical publication time", () => {
  const board = new Map([["Kalyan", { kind: "reported", date, observedAt: Date.parse(timestamp("13:00")),
    open: "147", close: "348" }]])
  const samples = observations(board, new Date(timestamp("15:15")))
  assert.equal(samples.length, 2)
  assert.equal(contextAt(samples, target, timestamp("14:00")).length, 0)
  assert.equal(contextAt(samples, target, timestamp("15:15")).length, 0)
  assert.equal(contextAt(samples, target, timestamp("15:16")).length, 2)
})

test("use the most recent source visible before the cutoff and exclude the target", () => {
  const earlier = sample("Kalyan", "open", "147", "14:00")
  const correction = sample("Kalyan", "open", "159", "15:00")
  const own = sample("Main Bazar", "open", "348", "14:00")
  const prior = { ...earlier, date: "2026-12-04" }
  const samples = [correction, own, earlier, prior]
  assert.deepEqual(contextAt(samples, target, timestamp("14:30")), [earlier])
  assert.deepEqual(contextAt(samples, target, timestamp("15:30")), [correction])
  assert.throws(() => contextAt([earlier, { ...earlier, panel: "159" }], target, timestamp("15:30")),
    /conflicting simultaneous samples/i)
})
