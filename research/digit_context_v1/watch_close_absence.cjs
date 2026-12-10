const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { relative, resolve, sep } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { register, score } = require('./forward_close_absence.cjs')
const { activeMarketNames, closeWindows, readyMarketNames } = require('../../scripts/watch-panel-top40.cjs')
const { liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { readResultBoard } = require('../../src/lib/result-availability.ts')

const minute = 60_000
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 20_000 }).trim()
const log = (event, details) => console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }))

async function publish(file, label, cutoff = Infinity) {
  assert.equal(git('branch', '--show-current'), 'main')
  const parent = git('rev-parse', 'HEAD')
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0], parent,
    'Publish requires local and remote main to agree before committing the research file')
  assert(Date.now() < cutoff, 'Publication cutoff elapsed')
  git('add', '--', file)
  git('commit', '--only', '-m', label, '--', file)
  const revision = git('rev-parse', 'HEAD')
  assert.equal(git('rev-parse', `${revision}^`), parent)
  for (let attempt = 0; attempt < 3; attempt++) {
    assert(Date.now() < cutoff, 'Publication cutoff elapsed')
    try {
      git('push', 'origin', `${revision}:refs/heads/main`)
      return { revision, beforeCutoff: Date.now() < cutoff }
    } catch (error) {
      if (attempt === 2) throw error
      await delay(4000)
    }
  }
}

async function watch(date, directory, push) {
  const prefix = `digit-close-absence-${date}-batch-`
  const windows = closeWindows(date)
  const end = Math.max(...Object.values(windows).map(window => window.end))
  const first = Math.min(...Object.values(windows).map(window => window.start))
  const started = Date.now()
  assert(started < end + 40 * minute, 'This research window has ended')
  const root = resolve(git('rev-parse', '--show-toplevel'))
  directory = resolve(root, directory)
  const folder = relative(root, directory)
  assert(folder.startsWith(`backtest_reports${sep}`), 'Use a report directory under backtest_reports')
  mkdirSync(directory, { recursive: true })
  const files = readdirSync(directory).filter(name => name.startsWith(prefix) && name.endsWith('.json')).sort()
  const entries = files.map(name => JSON.parse(readFileSync(resolve(directory, name), 'utf8')))
  score(entries, {})
  const recorded = new Set(entries.flatMap(entry => entry.forecasts.map(row => row.market)))
  const publication = []
  log('watching', { date, pid: process.pid, firstCutoffWindow: new Date(first).toISOString(),
    finalCutoff: new Date(end).toISOString(), alreadyRecorded: recorded.size })
  while (Date.now() < end) {
    const now = Date.now()
    if (activeMarketNames(windows, recorded, now).length) {
      try {
        const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
        if (readyMarketNames(board, date, activeMarketNames(windows, recorded, Date.now())).length) {
          const entry = await register(date, entries)
          if (entry) {
            const stamp = entry.recordedAt.slice(11, 23).replace(/\D/g, '')
            const file = resolve(directory, `${prefix}${stamp}.json`)
            writeFileSync(file, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
            entries.push(entry)
            for (const row of entry.forecasts) recorded.add(row.market)
            log('registered', { file, markets: entry.forecasts.map(row => row.market) })
            if (push) {
              const cutoff = Math.min(...entry.forecasts.map(row => Date.parse(row.cutoff)))
              const receipt = { file, ...await publish(file, `Freeze ${date} Close absence research forecasts ${stamp}`, cutoff) }
              publication.push(receipt)
              log('published', receipt)
            }
          }
        }
      } catch (error) { log('capture or publication error', { error: error.message }) }
    }
    const next = Math.min(end, ...Object.values(windows).map(window => window.start).filter(start => start > now))
    await delay(Math.max(1000, Math.min(2 * minute, next - Date.now())))
  }
  const settle = end + 40 * minute
  if (Date.now() < settle) await delay(settle - Date.now())
  let best
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const snapshot = await liveInput('outcomes-partial')
      const totals = score(entries, snapshot.charts)
      if (!best || totals.pending <= best.pending) best = { capturedAt: snapshot.capturedAt, ...totals }
      if (!totals.pending) break
    } catch (error) { log('settlement error', { error: error.message }) }
    if (attempt < 4) await delay(5 * minute)
  }
  assert(best, 'Outcome charts unavailable after settlement retries')
  const file = resolve(directory, `digit-close-absence-${date}-score.json`)
  writeFileSync(file, `${JSON.stringify({ date, ...best, recordedMarkets: [...recorded].sort(),
    unregisteredMarkets: Object.keys(windows).filter(market => !recorded.has(market)), publication }, null, 2)}\n`, { flag: 'wx' })
  if (push) log('published score', await publish(file, `Score ${date} confirmed-Open Close absence research forecasts`))
  log('settled', { file, ...best })
}

const [date, directory, flag] = process.argv.slice(2)
assert(/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && directory && (!flag || flag === '--publish'),
  'Use DATE backtest_reports/DIRECTORY [--publish]')
watch(date, directory, flag === '--publish').catch(error => { log('stopped', { error: error.message }); process.exitCode = 1 })
