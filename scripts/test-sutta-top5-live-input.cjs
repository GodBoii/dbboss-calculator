const assert = require("node:assert/strict")
const test = require("node:test")
const { entryWindow } = require("./sutta-top5-live-input.cjs")

const market = "Main Bazar"
const date = "2026-12-04"
const opened = { openPanel: "147", closePanel: "" }
const board = declaration => new Map([[market, { date, ...declaration }]])
const pending = board({ kind: "pending" })
const reported = board({ kind: "reported", open: "147", close: null })
const now = (time, day = date) => new Date(`${day}T${time}:00+05:30`)

test("pre-Open registration refuses an early result and the cutoff itself", () => {
  assert.equal(entryWindow(market, date, "pre", now("21:49"), undefined, pending), "2026-12-04T16:20:00.000Z")
  assert.equal(entryWindow(market, date, "pre", now("21:49"), undefined, reported), null)
  assert.equal(entryWindow(market, date, "pre", now("21:50"), undefined, pending), null)
  assert.equal(entryWindow(market, "2026-12-05", "pre", now("23:49"), undefined, reported),
    "2026-12-05T16:20:00.000Z")
})

test("known Open registration needs chart and board agreement before the overnight cutoff", () => {
  assert.equal(entryWindow(market, date, "known", now("23:59"), opened, reported), "2026-12-04T18:30:00.000Z")
  assert.equal(entryWindow(market, date, "known", now("23:59"), undefined, reported), null)
  assert.equal(entryWindow(market, date, "known", now("23:59"), opened,
    board({ kind: "reported", open: "159", close: null })), null)
  assert.equal(entryWindow(market, date, "known", now("23:59"), opened,
    board({ kind: "reported", open: "147", close: "348" })), null)
  assert.equal(entryWindow(market, date, "known", now("00:00", "2026-12-05"), opened, reported), null)
})
