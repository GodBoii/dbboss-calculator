const assert = require("node:assert/strict")
const { test } = require("node:test")
const { activeMarketNames, closeWindows, parseArgs, readyMarketNames, scoreCohort, settleCohort } = require("./watch-panel-top40.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

test("the watcher accepts one registry with all comparators or two versioned registries", () => {
  const prefix = ["2026-12-06", "reports"]
  assert.deepEqual(parseArgs([...prefix, "paired.json", "--publish"]), {
    date: "2026-12-06", directory: "reports", registries: ["paired.json"], publish: true,
  })
  assert.deepEqual(parseArgs([...prefix, "original.json", "challenger.json"]).registries, ["original.json", "challenger.json"])
  assert.throws(() => parseArgs([...prefix, "--publish"]))
  assert.throws(() => parseArgs(["2026-02-30", "reports", "paired.json"]))
})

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

test("the watcher writes specialist scores for a single paired cohort", () => {
  const outcome = scoreCohort([{ protocol: 1, forecasts: [] }], [], {})
  assert.equal(outcome.learnedComparison, undefined)
  assert.deepEqual(outcome.specialistComparison.open.sp30, { draws: 0, hits: 0 })
  assert.deepEqual(outcome.specialistComparison.close_known.dp20, { draws: 0, hits: 0 })
})

function pendingClose() {
  return { protocol: 1, capturedAt: "2026-12-07T04:00:00Z", recordedAt: "2026-12-07T04:01:00Z", forecasts: [{
    market: "Sridevi", date: "2026-12-07", channel: "close_pre", cutoff: "2026-12-07T07:00:00Z",
    lists: { production40: ALL_PANELS.slice(0, 40), legacy60: ALL_PANELS.slice(0, 60) },
  }] }
}

test("a successful but incomplete chart is retried until the Close settles", async () => {
  let requests = 0
  const retries = []
  const result = await settleCohort([pendingClose()], [], {
    load: async () => ({ capturedAt: String(++requests), charts: { Sridevi: [["2026-12-07", "123", requests < 2 ? "" : "123"]] } }),
    wait: async () => {}, onRetry: entry => retries.push(entry),
  })
  assert.deepEqual(retries, [{ attempt: 1, pending: 1 }])
  assert.equal(result.pending, 0)
  assert.equal(result.scored.originalBudgetComparison.close_pre.rows.length, 1)
})

test("a temporary chart failure does not discard a usable earlier snapshot", async () => {
  let requests = 0
  const result = await settleCohort([pendingClose()], [], {
    load: async () => {
      if (++requests > 1) throw new Error("Chart unavailable")
      return { capturedAt: "first", charts: {} }
    },
    wait: async () => {}, onRetry: () => {}, attempts: 2,
  })
  assert.equal(result.capturedAt, "first")
  assert.equal(result.pending, 1)
})
