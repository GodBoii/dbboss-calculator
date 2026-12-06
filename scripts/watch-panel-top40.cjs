const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const { existsSync, readFileSync, readdirSync } = require("node:fs")
const { join, resolve, relative } = require("node:path")
const { setTimeout: delay } = require("node:timers/promises")
const { createRegistration, score, specialistScores, writeNewJson } = require("./forward-panel-top40.cjs")
const { readResultBoard } = require("../src/lib/result-availability.ts")
const { RESULT_CHECK_TIMINGS, MARKET_TIMINGS } = require("../src/lib/market-schedule.ts")
const { liveInput } = require("./sutta-top5-live-input.cjs")

const minute = 60_000

function closeWindows(date) {
  const midnight = Date.parse(`${date}T00:00:00+05:30`)
  assert(Number.isFinite(midnight))
  return Object.fromEntries(Object.entries(RESULT_CHECK_TIMINGS).map(([market, timing]) => [market, {
    start: midnight + (Math.min(timing.openMinutes, MARKET_TIMINGS[market].openMinutes) - 10) * minute,
    end: midnight + (Math.min(timing.closeMinutes, MARKET_TIMINGS[market].closeMinutes) - 10) * minute,
  }]))
}

function activeMarketNames(windows, registered, now) {
  return Object.keys(windows).filter(market => !registered.has(market) && windows[market].start <= now && now < windows[market].end)
}

function readyMarketNames(board, date, markets) {
  return markets.filter(market => {
    const row = board.get(market)
    return row?.kind === "reported" && row.date === date && row.close === null
  })
}

function readCohort(directory, prefix) {
  return readdirSync(directory).filter(name => name.startsWith(prefix) && name.endsWith(".json"))
    .sort().map(name => JSON.parse(readFileSync(join(directory, name), "utf8")))
}

function publish(file, label, deadline = Infinity) {
  const git = (...args) => execFileSync("git", args, { cwd: __dirname, encoding: "utf8", timeout: 30_000 }).trim()
  const root = git("rev-parse", "--show-toplevel")
  const path = relative(root, resolve(file))
  assert(path && !path.startsWith("..") && !path.includes(":"), "Report file is outside this repository")
  assert.equal(git("branch", "--show-current"), "main")
  assert(Date.now() < deadline, "Publication cutoff elapsed")
  git("add", "--", resolve(file))
  git("commit", "--only", "-m", label, "--", resolve(file))
  const revision = git("rev-parse", "HEAD")
  git("push", "origin", `${revision}:refs/heads/main`)
  assert(Date.now() < deadline, `Remote publication of ${revision} finished after the cutoff`)
  return revision
}

function log(message, fields = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...fields }))
}

function parseArgs(args) {
  const [date, directory, ...rest] = args
  const publish = rest.at(-1) === "--publish"
  const registries = publish ? rest.slice(0, -1) : rest
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date)
  assert(directory && registries.length >= 1 && registries.length <= 2 && registries.every(file => !file.startsWith("--")))
  return { date, directory, registries, publish }
}

function scoreCohort(pre, post, charts) {
  const original = [pre[0], ...post]
  const challenger = pre[1] ? [pre[1], ...post] : original
  return {
    originalBudgetComparison: score(original, charts),
    ...(pre[1] ? { learnedComparison: score(challenger, charts) } : {}),
    specialistComparison: specialistScores(challenger, charts),
  }
}

async function settleCohort(pre, post, { load, wait, onRetry, attempts = 5 }) {
  let best
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let snapshot
    try {
      snapshot = await load()
    } catch (error) {
      lastError = error
    }
    if (snapshot) {
      const scored = scoreCohort(pre, post, snapshot.charts)
      const pending = Object.values(scored.originalBudgetComparison).reduce((sum, phase) => sum + phase.pending, 0)
        + Object.values(scored.learnedComparison ?? {}).reduce((sum, phase) => sum + phase.pending, 0)
      const candidate = { capturedAt: snapshot.capturedAt, pending, scored }
      if (!best || pending <= best.pending) best = candidate
      if (!pending) return candidate
    }
    if (attempt < attempts) {
      onRetry({ attempt, ...(snapshot ? { pending: best.pending } : { error: lastError.message }) })
      await wait()
    }
  }
  if (!best) throw lastError
  return best
}

async function watch(date, directory, preFiles, push) {
  assert(existsSync(directory), "Report directory does not exist")
  const windows = closeWindows(date)
  const prefix = `panel-top40-forward-${date}-known-`
  const registrations = readCohort(directory, prefix)
  const verified = new Set(registrations)
  const pre = preFiles.map(file => JSON.parse(readFileSync(file, "utf8")))
  for (const registry of pre) {
    assert(registry.forecasts.length && registry.forecasts.every(row => row.date === date && ["open", "close_pre"].includes(row.channel)),
      "Expected a pre-Open registry for the monitored date")
    score([registry], {})
  }
  const registered = new Set(registrations.flatMap(document => document.forecasts.map(row => row.market)))
  const first = Math.min(...Object.values(windows).map(window => window.start))
  const last = Math.max(...Object.values(windows).map(window => window.end))
  log("Monitoring this draw date", { date, pid: process.pid, nextWindow: new Date(first).toISOString(), capturedMarkets: registered.size })
  while (Date.now() < last) {
    const now = Date.now()
    const markets = activeMarketNames(windows, registered, now)
    if (!markets.length) {
      const next = Math.min(last, ...Object.values(windows).map(window => window.start).filter(start => start > now))
      await delay(Math.min(2 * minute, Math.max(1000, next - now)))
      continue
    }
    try {
      const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
      if (readyMarketNames(board, date, markets).length) {
        const registration = await createRegistration("known", date, registrations)
        if (registration.forecasts.length) {
          const stamp = registration.recordedAt.slice(11, 23).replace(/\D/g, "")
          const file = join(directory, `${prefix}${stamp}.json`)
          writeNewJson(file, registration)
          registrations.push(registration)
          for (const row of registration.forecasts) registered.add(row.market)
          log("Froze Close forecasts after Open", { file, markets: registration.forecasts.map(row => row.market) })
          if (push) {
            const cutoff = Math.min(...registration.forecasts.map(row => Date.parse(row.cutoff)))
            log("Published Close forecasts", { revision: publish(file, `Freeze ${date} verified Open panel forecasts ${stamp}`, cutoff) })
          }
          verified.add(registration)
        }
      }
    } catch (error) {
      log("Collection or publication attempt failed", { error: error.message })
    }
    await delay(2 * minute)
  }

  // Score shortly after the overnight close, allowing for the chart propagation delay.
  const settleAt = last + 40 * minute
  while (Date.now() < settleAt) await delay(Math.min(minute, settleAt - Date.now()))
  const eligible = registrations.filter(registration => verified.has(registration))
  const settlement = await settleCohort(pre, eligible, {
    load: () => liveInput("outcomes"), wait: () => delay(5 * minute),
    onRetry: details => log("Awaiting chart settlement", details),
  })
  const result = { date, capturedAt: settlement.capturedAt,
    registeredAfterOpen: eligible.flatMap(document => document.forecasts.map(row => row.market)).sort(),
    unregisteredMarkets: Object.keys(windows).filter(market => !registered.has(market)).sort(),
    unconfirmedPublications: registrations.filter(document => !verified.has(document)).flatMap(document => document.forecasts.map(row => row.market)).sort(),
    ...settlement.scored }
  const output = join(directory, `panel-top40-forward-${date}-score.json`)
  writeNewJson(output, result)
  if (push) log("Published paired score", { revision: publish(output, `Score the ${date} prospective panel cohort`) })
  log("Scored the monitored draw date", { output, capturedMarkets: registered.size })
}

if (require.main === module) {
  const { date, directory, registries, publish } = parseArgs(process.argv.slice(2))
  watch(date, directory, registries, publish).catch(error => {
    log("Panel monitoring stopped", { error: error.message })
    process.exitCode = 1
  })
}

module.exports = { activeMarketNames, closeWindows, parseArgs, readyMarketNames, scoreCohort, settleCohort }
