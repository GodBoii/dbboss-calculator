const assert = require("node:assert/strict")
const { test } = require("node:test")
const { activeMarketNames, closeWindows, readyMarketNames } = require("./watch-panel-top40.cjs")

test("the one-day watcher uses IST windows and excludes the exact cutoff", () => {
  const windows = closeWindows("2026-12-05")
  const now = value => Date.parse(value)
  assert(!activeMarketNames(windows, new Set(), now("2026-12-05T11:24:59+05:30")).includes("Sridevi"))
  assert(activeMarketNames(windows, new Set(), now("2026-12-05T11:25:00+05:30")).includes("Sridevi"))
  assert(!activeMarketNames(windows, new Set(["Sridevi"]), now("2026-12-05T11:45:00+05:30")).includes("Sridevi"))
  assert(!activeMarketNames(windows, new Set(), now("2026-12-05T12:25:00+05:30")).includes("Sridevi"))
  assert.equal(windows["Main Bazar"].end, now("2026-12-06T00:00:00+05:30"))
})

test("a pending or stale board does not trigger a post-Open capture", () => {
  const date = "2026-12-05"
  const board = new Map([
    ["Sridevi", { kind: "reported", date, open: "120", close: null }],
    ["Sridevi Night", { kind: "pending", date }],
    ["Kalyan", { kind: "reported", date: "2026-12-04", open: "120", close: null }],
    ["Milan Day", { kind: "reported", date, open: "120", close: "000" }],
  ])
  assert.deepEqual(readyMarketNames(board, date, [...board.keys()]), ["Sridevi"])
})
