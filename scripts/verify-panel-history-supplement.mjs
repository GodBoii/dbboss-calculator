import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { gunzipSync } from 'node:zlib'
const require = createRequire(import.meta.url)
require('../research/dp_panel_v3/ts-loader.cjs')
const { GET } = require('../src/app/api/scrape/route.ts')
const { getRecordISODate } = require('../src/lib/db.ts')
const { indiaISODate } = require('../src/lib/india-time.ts')
const { supplementPanelHistory } = require('../src/lib/panel-history-supplement.ts')
const { historicalCutoffISO } = require('../src/lib/prediction-contract.ts')

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function shift(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function displayDate(isoDate) {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

function rowForDate(isoDate, openPanel = '123', closePanel = '145') {
  const openSutta = [...openPanel].reduce((sum, digit) => sum + Number(digit), 0) % 10
  const closeSutta = [...closePanel].reduce((sum, digit) => sum + Number(digit), 0) % 10
  return {
    resultDate: isoDate,
    panOpen: openPanel,
    bracket: `${openSutta}${closeSutta}`,
    panClose: closePanel,
  }
}

function primaryForDate(isoDate) {
  const source = rowForDate(isoDate)
  const date = new Date(`${isoDate}T00:00:00Z`)
  const weekday = date.getUTCDay()
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday
  const rangeStart = shift(isoDate, mondayOffset)
  return {
    market: 'Kalyan',
    dateRangeStart: displayDate(rangeStart),
    dateRangeEnd: displayDate(shift(rangeStart, 6)),
    day: DAY_NAMES[weekday],
    openPanel: source.panOpen,
    openSutta: Number(source.bracket[0]),
    jodi: source.bracket,
    closePanel: source.panClose,
    closeSutta: Number(source.bracket[1]),
  }
}

const start = '2026-06-01'
const primary = Array.from({ length: 24 }, (_, index) => primaryForDate(shift(start, index)))
const matchingRows = Array.from({ length: 24 }, (_, index) => rowForDate(shift(start, index)))
const newDate = shift(start, 24)
const validSupplement = supplementPanelHistory(
  primary,
  [...matchingRows, rowForDate(newDate)],
  'Kalyan',
)

assert.equal(validSupplement.audit.identityAccepted, true)
assert.equal(validSupplement.audit.validationOverlap, 24)
assert.equal(validSupplement.audit.addedRows, 1)
assert.equal(validSupplement.panels.length, primary.length + 1)
assert.equal(validSupplement.panels.at(-1)?.openPanel, '123')

const duplicatePrimaryWins = supplementPanelHistory(
  primary,
  [...matchingRows, matchingRows[0]],
  'Kalyan',
)
assert.equal(duplicatePrimaryWins.panels[0], primary[0])

const conflictingRows = matchingRows.map((row) => ({ ...row }))
conflictingRows[3] = rowForDate(conflictingRows[3].resultDate, '124', '145')
const rejectedConflict = supplementPanelHistory(
  primary,
  [...conflictingRows, rowForDate(newDate)],
  'Kalyan',
)
assert.equal(rejectedConflict.audit.identityAccepted, false)
assert.equal(rejectedConflict.audit.addedRows, 0)
assert.equal(rejectedConflict.panels, primary)

const invalidNewRow = {
  resultDate: newDate,
  panOpen: '987',
  bracket: '00',
  panClose: '654',
}
const rejectedMalformed = supplementPanelHistory(
  primary,
  [...matchingRows, invalidNewRow],
  'Kalyan',
)
assert.equal(rejectedMalformed.audit.identityAccepted, true)
assert.equal(rejectedMalformed.audit.addedRows, 0)

const excludedMarket = supplementPanelHistory(primary, matchingRows, 'Rajdhani Day')
assert.equal(excludedMarket.audit.supported, false)
assert.equal(excludedMarket.panels, primary)

// Exercise the scrape route with a real chart shape and a truncated primary window.
const today = indiaISODate()
const lastDraw = shift(today, -1)
const chartStart = shift(today, -210)
// A pending Open may sit one day beyond the last seven completed dates.
const archiveStart = historicalCutoffISO(shift(lastDraw, -7))
const recentStart = shift(today, -89)
const archiveHistory = []
for (let date = archiveStart; date <= lastDraw; date = shift(date, 1)) {
  archiveHistory.push(rowForDate(date))
}
const recentHistory = archiveHistory.filter(row => row.resultDate >= recentStart)
const primaryUrl = 'https://dpboss.tax/panel-chart-record/kalyan-night.php'
const request = { nextUrl: new URL('https://app.example/api/scrape') }
request.nextUrl.search = new URLSearchParams({ url: primaryUrl, market: 'Kalyan Night' })

function chartHtml(rows) {
  return `<table>${rows.map(row => {
    const panel = primaryForDate(row.resultDate)
    const leading = '<td></td>'.repeat(3 * ((DAY_NAMES.indexOf(panel.day) + 6) % 7))
    return `<tr><td>${panel.dateRangeStart} to ${panel.dateRangeEnd}</td>${leading}`
      + `<td>${row.panOpen}</td><td>${row.bracket}</td><td>${row.panClose}</td></tr>`
  }).join('')}</table>`
}

async function scrape(primaryStart, archive, recent = recentHistory) {
  const requestedStarts = []
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async input => {
      const url = new URL(input)
      if (url.href === primaryUrl) {
        const html = chartHtml(archiveHistory.filter(row => row.resultDate >= primaryStart))
        const response = new Response(html)
        Object.defineProperty(response, 'url', { value: primaryUrl })
        return response
      }

      assert.equal(url.hostname, 'api.cloudsoft.one')
      assert.equal(url.searchParams.get('urlSlug'), 'kalyan-night')
      assert.equal(url.searchParams.get('toDate'), today)
      const from = url.searchParams.get('fromDate')
      requestedStarts.push(from)
      if (from === recentStart) return Response.json({ results: recent })
      assert.equal(from, archiveStart)
      if (archive === null) return Response.json({}, { status: 503 })
      return Response.json({ results: archive })
    }

    const response = await GET(request)
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body.error))
    const starts = requestedStarts.splice(0)
    const source = new URL(request.nextUrl)
    source.searchParams.set('format', 'source')
    const raw = await GET({ nextUrl: source })
    assert.equal(raw.status, 200)
    assert.equal(raw.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(raw.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(raw.headers.get('vercel-cdn-cache-control'), 'public, max-age=30')
    assert.ok(Number.isFinite(Date.parse(raw.headers.get('x-scraped-at'))))
    source.searchParams.set('fresh', '1')
    assert.equal((await GET({ nextUrl: source })).headers.get('vercel-cdn-cache-control'), 'no-store')
    assert.deepEqual(requestedStarts, [], 'The proxy must never fetch independent history in source mode')
    const { assembleChart } = require('../src/lib/assemble-chart.ts')
    const { fetchIndependentChartRows } = require('../src/lib/panel-history-supplement.ts')
    const client = await assembleChart(await raw.text(), 'Kalyan Night', new URL(primaryUrl).pathname,
      fetchIndependentChartRows('Kalyan Night'))
    const draws = rows => rows.map(row => [getRecordISODate(row), row.openPanel, row.closePanel])
    assert.deepEqual(draws(client.panels), draws(body.panels))
    assert.deepEqual(client.audit.independentSupplement, body.historySources.independentSupplement)
    assert.deepEqual(requestedStarts, starts)
    return { history: body.panels.map(getRecordISODate), audit: body.historySources.independentSupplement, requestedStarts }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const restored = await scrape(chartStart, [null, ...archiveHistory])
assert.deepEqual(restored.requestedStarts, [recentStart, archiveStart])
assert.deepEqual(restored.history, archiveHistory.map(row => row.resultDate))
assert.equal(restored.audit.identityAccepted, true)
assert.equal(restored.audit.addedRows, archiveHistory.length - 210)

const healthy = await scrape(archiveStart, archiveHistory)
assert.deepEqual(healthy.requestedStarts, [recentStart])
assert.deepEqual(healthy.history, restored.history)

const archiveConflict = archiveHistory.map(row => row.resultDate === chartStart
  ? rowForDate(row.resultDate, '124') : row)
for (const archive of [archiveConflict, null, recentHistory]) {
  const short = await scrape(chartStart, archive)
  assert.deepEqual(short.requestedStarts, [recentStart, archiveStart])
  assert.deepEqual(short.history, restored.history.slice(-210))
  assert.equal(short.audit.addedRows, 0)
}

const recentConflict = [rowForDate(recentStart, '124'), ...recentHistory.slice(1)]
const rejected = await scrape(chartStart, archiveHistory, recentConflict)
assert.deepEqual(rejected.requestedStarts, [recentStart])
assert.deepEqual(rejected.history, restored.history.slice(-210))
assert.equal(rejected.audit.identityAccepted, false)

// The December 7 incident returned only six days from the 28-month window.
const snapshot = JSON.parse(gunzipSync(readFileSync(new URL(
  '../backtest_reports/2026-12-06/sutta-top5-1.0.44-charts.json.gz', import.meta.url,
))))
const madhurRelease = snapshot.charts['Madhur Day']
const latestWeek = madhurRelease.slice(-7, -1).map(([date, open, close]) => rowForDate(date, open, close))
const madhurUrl = 'https://dpboss.tax/panel-chart-record/madhur-day.php'
const madhurRequest = { nextUrl: new URL('https://app.example/api/scrape') }
madhurRequest.nextUrl.search = new URLSearchParams({ url: madhurUrl, market: 'Madhur Day' })

async function scrapeMadhur(rows) {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async input => {
      if (input === madhurUrl) {
        return Object.defineProperty(new Response(chartHtml(rows)), 'url', { value: madhurUrl })
      }
      return Response.json({}, { status: 503 })
    }
    const response = await GET(madhurRequest)
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body.error))
    return {
      draws: body.panels.map(row => [getRecordISODate(row), row.openPanel, row.closePanel]),
      releaseArchive: body.historySources.releaseArchive,
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const recovered = await scrapeMadhur(latestWeek)
assert.equal(recovered.releaseArchive, '2026-12-06')
assert.deepEqual(recovered.draws, madhurRelease)

const healthyMadhur = await scrapeMadhur(madhurRelease.map(([date, open, close]) => rowForDate(date, open, close)))
assert.equal(healthyMadhur.releaseArchive, undefined)
assert.deepEqual(healthyMadhur.draws, recovered.draws)

const newOpen = { ...rowForDate('2026-12-07', '123'), bracket: '', panClose: '' }
const withLiveOpen = await scrapeMadhur([...latestWeek, newOpen])
assert.deepEqual(withLiveOpen.draws, [...madhurRelease, ['2026-12-07', '123', '']])

const disagreeingDraw = rowForDate(latestWeek[0].resultDate, '123')
const conflictingMadhur = await scrapeMadhur([disagreeingDraw, ...latestWeek.slice(1)])
assert.equal(conflictingMadhur.releaseArchive, undefined)
assert.equal(conflictingMadhur.draws.length, latestWeek.length)
assert.deepEqual((await scrapeMadhur([])).draws, [])

console.log('Panel history supplement verification passed.')
