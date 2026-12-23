/* Focused behavior check for scheduled Open/Close cache invalidation. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

require.extensions['.ts'] = function registerTs(module, filename) {
  const source = fs.readFileSync(filename, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText
  module._compile(output, filename)
}

const { analysisMarketDate, getMarketHistoryStatus, isMarketHistoryFresh, nextExpectedMarketDate } = require(path.join(__dirname, '..', 'src', 'lib', 'market-history-freshness.ts'))
const { boardReportsChange, parseResultBoard } = require(path.join(__dirname, '..', 'src', 'lib', 'result-availability.ts'))
const { completedDrawOn, historyBeforeDraw, isPreOpenRun, offsetDrawDate } = require(path.join(__dirname, '..', 'src', 'lib', 'analysis-draw.ts'))

function record(date, market, openPanel, closePanel, savedAt) {
  const [year, month, day] = date.split('-')
  return {
    id: `${market}|${date}`, market, dateRangeStart: `${day}/${month}/${year}`,
    dateRangeEnd: `${day}/${month}/${year}`, day: 'Monday',
    openPanel, closePanel, openSutta: 0, closeSutta: 0, jodi: '', savedAt,
  }
}

function history(market, savedAt) {
  const dates = Array.from({ length: 59 }, (_, index) => {
    const day = new Date('2024-05-28T00:00:00Z')
    day.setUTCDate(day.getUTCDate() + index * 14)
    return day.toISOString().slice(0, 10)
  })
  return [...dates, '2026-09-27'].map((date) => record(date, market, '123', '124', savedAt))
}

const beforeOpen = new Date('2026-09-28T05:20:00Z') // 10:50 IST
const afterOpen = new Date('2026-09-28T06:20:00Z') // 11:50 IST
const afterClose = new Date('2026-09-28T07:20:00Z') // 12:50 IST
const savedAt = afterOpen.getTime() - 60 * 60 * 1000
const sridevi = history('Sridevi', savedAt)
assert.equal(isMarketHistoryFresh(sridevi, 'Sridevi', beforeOpen), true)
assert.equal(isMarketHistoryFresh(sridevi, 'Sridevi', afterOpen), false)

const todayOpen = [...sridevi, record('2026-09-28', 'Sridevi', '123', '', savedAt)]
assert.equal(isMarketHistoryFresh(todayOpen, 'Sridevi', afterOpen), true)
assert.equal(isMarketHistoryFresh(todayOpen, 'Sridevi', afterClose), false)
const todayComplete = [...sridevi, record('2026-09-28', 'Sridevi', '123', '124', savedAt)]
assert.equal(isMarketHistoryFresh(todayComplete, 'Sridevi', afterClose), true)

const checkOpen = new Date('2026-09-28T11:26:00+05:30')
const waiting = (rows, market, now, verifiedAt) => getMarketHistoryStatus(rows, market, new Date(now), verifiedAt)
assert.deepEqual(waiting(sridevi, 'Sridevi', checkOpen, savedAt), {
  kind: 'waiting', date: '2026-09-28', side: 'open', overdue: false, shouldRetry: true,
})
assert.equal(waiting(sridevi, 'Sridevi', checkOpen, checkOpen.getTime()).shouldRetry, false)
assert.equal(waiting(sridevi, 'Sridevi', '2026-09-28T11:27:00+05:30', checkOpen.getTime()).shouldRetry, true)
assert.equal(waiting(sridevi, 'Sridevi', '2026-09-28T17:26:00+05:30', checkOpen.getTime()).kind, 'refresh')
const hint = {
  slug:'sridevi', marketDate:'2026-09-28', resultDate:'2026-09-28', status:'open',
  source:'dpboss-boston', verified:true, openPana:'123', closePana:null, updatedAt:checkOpen.toISOString(),
}
const saved = { records:sridevi, verifiedAt:checkOpen.getTime()-10_000 }
assert.equal(boardReportsChange(parseResultBoard({data:[hint]},checkOpen),'Sridevi',saved),true)
const checked = { ...saved, verifiedAt:checkOpen.getTime()+1000, records:todayOpen }
const correction = parseResultBoard({data:[{...hint,openPana:'456'}]},checkOpen)
assert.equal(boardReportsChange(correction,'Sridevi',checked),true)
assert.equal(boardReportsChange(parseResultBoard({data:[hint]},checkOpen),'Sridevi',checked),false)
assert.equal(parseResultBoard({data:[hint,hint]},checkOpen).size,0)
assert.equal(parseResultBoard({data:[{...hint,updatedAt:afterOpen.toISOString()}]},checkOpen).size,0)
assert.equal(parseResultBoard({data:[{...hint,openPana:'321'}]},checkOpen).size,0)
assert.equal(waiting(todayOpen, 'Sridevi', '2026-09-29T00:25:00+05:30', Date.parse('2026-09-28T22:00:00+05:30')).overdue, true)
const nextOpen = new Date('2026-09-29T11:36:00+05:30')
const nextDayWithGap = [...todayOpen, record('2026-09-29', 'Sridevi', '123', '', nextOpen.getTime())]
assert.equal(waiting(nextDayWithGap, 'Sridevi', nextOpen, nextOpen.getTime()).date, '2026-09-28')

const sunday = new Date('2026-09-27T10:30:00Z') // 16:00 IST
const sundaySavedAt = sunday.getTime() - 60 * 60 * 1000
const closedHistory = history('Kalyan', sundaySavedAt).filter((item) => {
  const day = item.dateRangeStart.split('/').reverse().join('-')
  return day < '2026-07-05' || new Date(`${day}T00:00:00Z`).getUTCDay() !== 0
})
for (let offset = 0; offset < 84; offset++) {
  const date = new Date('2026-07-05T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + offset)
  if (date.getUTCDay() === 0) continue
  closedHistory.push(record(date.toISOString().slice(0, 10), 'Kalyan', '123', '124', sundaySavedAt))
}
assert.equal(isMarketHistoryFresh(closedHistory, 'Kalyan', sunday), true)
assert.equal(nextExpectedMarketDate(closedHistory.filter(row => row.dateRangeStart !== '27/09/2026'), '2026-09-26', true), '2026-09-28')
const activeSundayHistory = [...closedHistory, record('2026-09-20', 'Sridevi', '123', '124', sundaySavedAt)]
assert.equal(isMarketHistoryFresh(activeSundayHistory, 'Sridevi', sunday), false)

const midnight = new Date('2026-09-28T18:50:00Z') // Sep 29, 00:20 IST
const mainBazar = history('Main Bazar', midnight.getTime() - 60 * 60 * 1000)
mainBazar.push(record('2026-09-28', 'Main Bazar', '123', '', midnight.getTime() - 60 * 60 * 1000))
assert.equal(analysisMarketDate('Main Bazar', midnight, mainBazar),'2026-09-28')
assert.equal(isMarketHistoryFresh(mainBazar, 'Main Bazar', midnight), false)
assert.deepEqual(waiting(mainBazar, 'Main Bazar', midnight, midnight.getTime() - 3600000), {
  kind: 'waiting', date: '2026-09-28', side: 'close', overdue: true, shouldRetry: true,
})
assert.equal(isMarketHistoryFresh(mainBazar, 'Main Bazar', new Date('2026-09-28T20:00:00Z')), false)
mainBazar[mainBazar.length - 1].closePanel = '124'
assert.equal(analysisMarketDate('Main Bazar', midnight, mainBazar),'2026-09-29')
assert.equal(isMarketHistoryFresh(mainBazar, 'Main Bazar', midnight), true)
assert.equal(isMarketHistoryFresh(mainBazar, 'Main Bazar', new Date('2026-09-28T20:00:00Z')), true)

const drawDate = '2026-12-09'
assert.equal(offsetDrawDate('2026-12-10', -1), drawDate)
assert.equal(offsetDrawDate('2027-01-01', -1), '2026-12-31')
const previousMadhur = record('2026-12-08', 'Madhur Day', '123', '124', savedAt)
const madhurOpen = record(drawDate, 'Madhur Day', '789', '', savedAt)
const madhurComplete = { ...madhurOpen, closePanel: '145' }
const previousSridevi = record('2026-12-08', 'Sridevi', '130', '140', savedAt)
const nextSridevi = record('2026-12-10', 'Sridevi', '234', '456', savedAt)
const sameDaySridevi = record(drawDate, 'Sridevi', '234', '456', savedAt)
assert.equal(completedDrawOn([previousMadhur, madhurOpen], drawDate), null)
assert.equal(completedDrawOn([previousMadhur, madhurComplete], drawDate), madhurComplete)
assert.equal(nextExpectedMarketDate([previousMadhur, madhurComplete], drawDate, true), '2026-12-10')
assert.deepEqual(historyBeforeDraw({
  'Madhur Day': [previousMadhur, madhurComplete],
  Sridevi: [previousSridevi, sameDaySridevi, nextSridevi],
}, drawDate), {
  'Madhur Day': [previousMadhur],
  Sridevi: [previousSridevi],
})
assert.equal(isPreOpenRun('Madhur Day', drawDate, new Date('2026-12-09T13:29:59+05:30')), true)
assert.equal(isPreOpenRun('Madhur Day', drawDate, new Date('2026-12-09T13:30:00+05:30')), false)
assert.equal(isPreOpenRun('Madhur Day', drawDate, new Date('2026-12-10T00:01:00+05:30')), false)

console.log('Scheduled cache freshness checks passed')
