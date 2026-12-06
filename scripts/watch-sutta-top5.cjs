/* Capture and score a single draw date using the frozen Sutta protocol. */
const assert = require("node:assert/strict")
const { execFile } = require("node:child_process")
const { readFileSync, readdirSync, writeFileSync } = require("node:fs")
const { basename, join, resolve, relative } = require("node:path")
const { setTimeout: delay } = require("node:timers/promises")
const { promisify } = require("node:util")
const { activeMarketNames, closeWindows, readyMarketNames } = require("./watch-panel-top40.cjs")
const { readResultBoard } = require("../src/lib/result-availability.ts")

const invoke = promisify(execFile)
const root = resolve(__dirname, "..")
const scorer = join(__dirname, "forward-sutta-top5.py")
const updateScorer = join(__dirname, "forward-sutta-close-update.py")
const minute = 60_000

function log(message, details = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...details }))
}

function registrationFailure(error) {
  // execFile's message starts with the command and can hide the Python error.
  const lines = String(error.stderr ?? "").trim().split(/\r?\n/)
  return (lines.at(-1) || error.message).slice(0, 300)
}

async function git(...args) {
  const result = await invoke("git", args, { cwd: root, timeout: 30_000 })
  return result.stdout.trim()
}

async function publish(file, label, cutoff = Infinity) {
  const path = relative(root, file).replaceAll("\\", "/")
  assert(path && !path.startsWith("..") && !path.includes(":"), "Registry must be inside the repository")
  assert.equal(await git("branch", "--show-current"), "main")
  assert(Date.now() < cutoff, "The publication cutoff elapsed.")
  const currentBlob = await git("hash-object", "--path", path, path)
  const committedBlob = await git("rev-parse", "--verify", `HEAD:${path}`).catch(() => null)
  if (currentBlob !== committedBlob) {
    await git("add", "--", path)
    await git("commit", "--only", "-m", label, "--", path)
  }
  // Resolve the actual file commit, even if another task commits concurrently.
  const revision = await git("log", "-1", "--format=%H", "--", path)
  assert(Date.now() < cutoff, "The publication cutoff elapsed.")
  try {
    await git("push", "origin", `${revision}:refs/heads/main`)
  } catch (error) {
    // Another cohort can publish a newer commit containing this registry.
    const remote = (await git("ls-remote", "--heads", "origin", "main")).split(/\s+/)[0]
    if (!remote) throw error
    try { await git("merge-base", "--is-ancestor", revision, remote) }
    catch { throw error }
  }
  assert(Date.now() < cutoff, `Publication for ${revision} crossed the cutoff.`)
  return revision
}

async function publishWithRetry(file, label, cutoff, attempt = publish, now = Date.now, wait = delay) {
  for (let tries = 1; tries <= 3; tries++) {
    assert(now() < cutoff, "The publication cutoff elapsed.")
    try {
      return await attempt(file, label, cutoff)
    } catch (error) {
      const backoff = tries * 2_000
      if (tries === 3 || now() + backoff >= cutoff) throw error
      await wait(backoff)
    }
  }
}

function readRegistration(file) {
  return JSON.parse(readFileSync(file, "utf8"))
}

function eligibleCutoff(registration) {
  assert(registration.forecasts.length > 0, "Registration has no forecasts")
  const cutoff = Math.min(...registration.forecasts.map(row => Date.parse(row.cutoff)))
  assert(Number.isFinite(cutoff), "Registration has an invalid deadline")
  return cutoff
}

async function watch(date, directory, preFile, closeUpdate = false) {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00Z`).toISOString().slice(0, 10) === date)
  const cohort = closeUpdate ? "sutta-top5-close-update-forward" : "sutta-top5-forward"
  const prefix = `${cohort}-${date}-known-`
  const collector = closeUpdate ? updateScorer : scorer
  const windows = closeWindows(date)
  const verified = closeUpdate ? [] : [preFile]
  const recorded = new Set()
  const gitDirectory = await git("rev-parse", "--absolute-git-dir")
  const receiptFile = file => join(gitDirectory, basename(file) + ".published")
  async function publishRegistry(file, document) {
    const revision = await publishWithRetry(file, `Freeze ${date} after-Open Sutta forecasts ${basename(file)}`,
      eligibleCutoff(document))
    writeFileSync(receiptFile(file), JSON.stringify({ revision, publishedAt: new Date().toISOString() }),
      { encoding: "utf8", flag: "wx" })
    verified.push(file)
    log("Published verified after-Open forecasts", { revision, markets: document.forecasts.map(row => row.market) })
  }
  if (!closeUpdate) {
    assert(readRegistration(preFile).forecasts.every(row => row.date === date), "Wrong pre-Open cohort date")
  }
  for (const file of readdirSync(directory).filter(name => name.startsWith(prefix) && name.endsWith(".json"))) {
    const path = join(directory, file)
    const document = readRegistration(path)
    for (const row of document.forecasts) recorded.add(row.market)
    // Only registries with an on-time publication receipt participate after a restart.
    try {
      const receipt = readRegistration(receiptFile(path))
      if (Date.parse(receipt.publishedAt) < eligibleCutoff(document)) verified.push(path)
    } catch (error) {
      if (error.code !== "ENOENT") throw error
      try {
        await publishRegistry(path, document)
      } catch (failure) {
        log("Registry lacks an on-time publication receipt", { file, reason: failure.message.slice(0, 300) })
      }
    }
  }
  const first = Math.min(...Object.values(windows).map(window => window.start))
  const last = Math.max(...Object.values(windows).map(window => window.end))
  log("Watching one Sutta draw date", { date, cohort, pid: process.pid, firstWindow: new Date(first).toISOString() })
  while (Date.now() < last) {
    const now = Date.now()
    const active = activeMarketNames(windows, recorded, now)
    if (!active.length) {
      const next = Math.min(last, ...Object.values(windows).map(window => window.start).filter(start => start > now))
      await delay(Math.min(minute, Math.max(1000, next - now)))
      continue
    }
    const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
    if (readyMarketNames(board, date, active).length) {
      const stamp = new Date().toISOString().slice(11, 23).replace(/\D/g, "")
      const file = join(directory, `${prefix}${stamp}.json`)
      try {
        const skip = [...recorded].flatMap(market => ["--exclude-market", market])
        const phase = closeUpdate ? [] : ["known"]
        await invoke("python", [collector, "register", ...phase, date, file, ...skip], { cwd: root, timeout: 90_000 })
        const document = readRegistration(file)
        for (const row of document.forecasts) recorded.add(row.market)
        await publishRegistry(file, document)
      } catch (error) {
        log("After-Open registration attempt did not finish", { reason: registrationFailure(error) })
      }
    }
    await delay(minute)
  }

  const settleAt = last + 40 * minute
  while (Date.now() < settleAt) await delay(Math.min(minute, settleAt - Date.now()))
  const output = join(directory, `${cohort}-${date}-score.json`)
  if (!verified.length) {
    log("No after-Open forecasts met the publication cutoff", { date, cohort })
    return
  }
  for (let attempt = 1; attempt <= 5; attempt++) {
    let result
    try {
      result = await invoke("python", [collector, "score", ...verified], { cwd: root, timeout: 90_000 })
    } catch (error) {
      if (attempt === 5) throw error
      log("Retrying outcome capture", { attempt })
      await delay(minute)
      continue
    }
    const score = JSON.parse(result.stdout)
    writeFileSync(output, JSON.stringify({
      date, scoredAt: new Date().toISOString(), registries: verified.map(file => relative(root, file).replaceAll("\\", "/")),
      ...score,
    }, null, 2) + "\n", { encoding: "utf8", flag: "wx" })
    const revision = await publishWithRetry(output, `Score the ${date} prospective Sutta cohort`, Infinity)
    log("Published the paired Sutta results", { revision, output })
    return
  }
}

if (require.main === module) {
  const [date, directory, preFile] = process.argv.slice(2)
  const closeUpdate = preFile === "--close-update-only"
  watch(date, resolve(directory), closeUpdate ? null : resolve(preFile), closeUpdate).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

module.exports = { eligibleCutoff, publishWithRetry, registrationFailure }
