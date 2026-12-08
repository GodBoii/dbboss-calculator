const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { buildCombinedAnalysis } = require('../src/lib/combined-prediction.ts')
const { normalizeRecords } = require('../src/lib/db.ts')
const { POOLED_ANALYSIS_MARKETS } = require('../src/lib/analysis-markets.ts')
const { MARKET_TIMINGS } = require('../src/lib/market-schedule.ts')
const { predictPanelOpenDigit } = require('../src/lib/one-digit-open-panel.ts')
const { bestAppearanceDigit } = require('../src/lib/one-digit-open.ts')
const { calculateSutta } = require('../src/lib/predictor/panel-utils.ts')

const target = '2026-12-01'
const market = 'Kalyan'
const now = new Date(`${target}T14:55:00+05:30`)
const source = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-02/market-sync-source.json.gz')))
const cutoff = MARKET_TIMINGS[market].openMinutes - 45
const charts = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => {
  const rows = source.markets[name].filter(row => row.id.split('|').at(-1) < target)
  const today = source.markets[name].find(row => row.id.split('|').at(-1) === target)
  if (today?.openPanel && MARKET_TIMINGS[name].openMinutes < cutoff) {
    rows.push(MARKET_TIMINGS[name].closeMinutes < cutoff ? today : {
      ...today, closePanel: '', closeSutta: -1, jodi: String(today.openSutta),
    })
  }
  return [name, rows]
}))
const histories = Object.fromEntries(Object.entries(charts).map(([name, rows]) => [name, normalizeRecords(rows, name, now.getTime())]))
const before = buildCombinedAnalysis(market, histories[market], histories, now, null, null, { includeDigitProbabilities: true })
const after = buildCombinedAnalysis(market, histories[market], histories, now, null, '550')
assert(before.status === 'ready' && after.status === 'ready')
const single = predictPanelOpenDigit(market, target, histories, before.open.appearanceProbabilities)
assert.notEqual(single, null, 'Browser fixture must exercise the new Open panel model')
const singleDigits = [single, bestAppearanceDigit(before.close.appearanceProbabilities)]

async function check(browser, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.clock.install({ time: now })
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const name = new URL(route.request().url()).searchParams.get('market')
      assert(charts[name], `Unexpected chart for ${name}`)
      return route.fulfill({ json: { panels: charts[name], scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://localhost:3128')
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await page.locator('#market-kalyan').click()
    await page.locator('#btn-analyze').click()
    await page.getByText('Top 10 Open panels - V2 combined', { exact: true }).waitFor({ timeout: 60000 })
    const selector = page.getByLabel('Choose digit prediction')
    await selector.selectOption('present')
    const digits = page.locator('.avoid-digit-number')
    await digits.nth(3).waitFor()
    assert.deepEqual((await digits.allTextContents()).map(Number), [...before.open.presentDigits, ...before.close.presentDigits])
    await selector.selectOption('absent')
    assert.deepEqual((await digits.allTextContents()).map(Number), [...before.open.absentDigits, ...before.close.absentDigits])
    await selector.selectOption('single')
    await page.waitForFunction(expected => Array.from(document.querySelectorAll('.avoid-digit-number'), node => Number(node.textContent))
      .join(',') === expected, singleDigits.join(','), { timeout: 60000 })
    await selector.selectOption('present')
    await page.locator('.analysis-open-result summary').click()
    await page.getByPlaceholder('e.g. 368').fill('550')
    await page.waitForFunction(expected => Array.from(document.querySelectorAll('.avoid-digit-number'), node => Number(node.textContent))
      .join(',') === expected, [...after.open.presentDigits, ...after.close.presentDigits].join(','), { timeout: 60000 })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

async function checkNewAbsence(browser) {
  const targetDate = '2026-12-08'
  const captureTime = new Date(`${targetDate}T10:00:00+05:30`)
  const registry = require('../backtest_reports/2026-12-08/digit-absence-production-forward.json')
  const frozen = registry.forecasts.find(row => row.market === 'Time Bazar')
  assert.notDeepEqual(frozen.v2, frozen.challenger)
  const archive = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-08/digit-charts-through-dec07.json.gz'))).charts
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const payload = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, archive[name].map(([date, opened, closed]) => {
    const week = new Date(`${date}T00:00:00Z`)
    const weekday = week.getUTCDay()
    week.setUTCDate(week.getUTCDate() - (weekday + 6) % 7)
    const openSutta = calculateSutta(opened), closeSutta = calculateSutta(closed)
    return { id: `${name}|${date}`, market: name, day: weekdays[weekday], dateRangeEnd: date,
      dateRangeStart: week.toISOString().slice(0, 10).split('-').reverse().join('/'),
      openPanel: opened, closePanel: closed, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}` }
  })]))
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    await page.clock.install({ time: captureTime })
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const name = new URL(route.request().url()).searchParams.get('market')
      assert(payload[name], `Unexpected chart for ${name}`)
      return route.fulfill({ json: { panels: payload[name], scrapedAt: captureTime.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://localhost:3128')
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await page.locator('#market-time-bazar').click()
    await page.locator('#btn-analyze').click()
    await page.getByText('Top 10 Open panels - V2 combined', { exact: true }).waitFor({ timeout: 60000 })
    await page.getByLabel('Choose digit prediction').selectOption('absent')
    const open = page.locator('.avoid-digit-column').first().locator('.avoid-digit-number')
    await open.nth(1).waitFor()
    assert.deepEqual((await open.allTextContents()).map(Number), frozen.challenger)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    await check(browser, { width: 390, height: 844 })
    await check(browser, { width: 1366, height: 900 })
    await checkNewAbsence(browser)
    console.log('V2 pair, single-digit, and calibrated Open absence picks verified in Chrome')
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
