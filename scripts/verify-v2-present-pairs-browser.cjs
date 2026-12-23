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
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')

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
const before = buildCombinedAnalysis(market, histories[market], histories, now, null, null, {
  includeDigitProbabilities: true, includePanelTypeForecast: true,
})
const after = buildCombinedAnalysis(market, histories[market], histories, now, null, '550', { includePanelTypeForecast: true })
assert(before.status === 'ready' && after.status === 'ready')
const single = predictPanelOpenDigit(market, target, histories, before.open.appearanceProbabilities)
assert.notEqual(single, null, 'Browser fixture must exercise the new Open panel model')
const singleDigits = [single, bestAppearanceDigit(before.close.appearanceProbabilities)]
const oddsText = ({ dpProbability }) => {
  const dp = Math.round(dpProbability * 1000)
  return `SP ${((1000 - dp) / 10).toFixed(1)}% · DP ${(dp / 10).toFixed(1)}%`
}

// These fixtures predate the two selectable markets outside the fitted pool.
function fixturePanels(payload, name) {
  if (name === 'Supreme Day' || name === 'Supreme Night') return []
  assert(payload[name], `Unexpected chart for ${name}`)
  return payload[name]
}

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
      return route.fulfill({ json: { panels: fixturePanels(charts, name), scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://localhost:3128')
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await page.locator('#market-kalyan').click()
    await page.locator('#btn-analyze').click()
    await page.getByText('Top 10 Open panels - V2 combined', { exact: true }).waitFor({ timeout: 60000 })
    const forecast = page.getByRole('region', { name: 'SP or DP forecast' })
    const picks = page.locator('.picks-section')
    async function checkSingleForecast() {
      assert.equal(await forecast.count(), 1)
      assert.equal(await forecast.locator('.kind-forecast-card').count(), 2)
      assert.equal(await page.locator('.kind-forecast-card').count(), 2)
      assert.equal(await page.locator('.kind-forecast-dp').count(), 0)
    }
    await checkSingleForecast()
    await picks.getByRole('button', { name: 'Close', exact: true }).click()
    await checkSingleForecast()
    await picks.getByRole('button', { name: 'Open', exact: true }).click()
    for (const [index, side] of ['open', 'close'].entries()) {
      const card = forecast.locator('.kind-forecast-card').nth(index)
      await card.getByText(oddsText(before[side].panelType), { exact: true }).waitFor()
      await card.getByText(`${before[side].panelType.favored} favored`, { exact: true }).waitFor()
      assert(await card.evaluate(node => node.scrollWidth <= node.clientWidth), 'Panel type forecast fits its column')
    }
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
    const closeForecast = forecast.locator('.kind-forecast-card').nth(1)
    await closeForecast.getByText('After Open 550', { exact: true }).waitFor()
    await closeForecast.getByText(oddsText(after.close.panelType), { exact: true }).waitFor()
    await picks.getByRole('button', { name: 'Jodi Close', exact: true }).click()
    await checkSingleForecast()
    await picks.getByRole('button', { name: 'Open', exact: true }).click()
    if (process.env.FORECAST_SCREENSHOT_DIR) {
      await forecast.screenshot({ path: `${process.env.FORECAST_SCREENSHOT_DIR}/panel-type-${viewport.width}.png` })
    }
    await page.locator('.analysis-settings summary').click()
    await page.locator('#analysis-v1').click()
    await forecast.waitFor({ state: 'hidden' })
    await page.locator('.kind-forecast-dp').first().waitFor()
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
      return route.fulfill({ json: { panels: fixturePanels(payload, name), scrapedAt: captureTime.toISOString() } })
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

async function checkCloseOffsets(browser) {
  const archive = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-10-digit-extension-charts.json.gz'))).charts
  for (const fixture of [
    { date: '2026-12-04', market: 'kalyan-night', group: 'Night', open: null, expected: [0, 7] },
    { date: '2026-12-09', market: 'kalyan', group: 'Day', open: '280', expected: [6, 9] },
  ]) {
    const soon = new Date(`${fixture.date}T10:00:00+05:30`)
    const payload = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, archive[name]
      .filter(([date]) => date < fixture.date).map(row => record(name, row))]))
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    try {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.clock.install({ time: soon })
      await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
      await page.route('**/api/scrape?**', route => {
        const name = new URL(route.request().url()).searchParams.get('market')
        return route.fulfill({ json: { panels: fixturePanels(payload, name), scrapedAt: soon.toISOString() } })
      })
      await page.goto(process.env.TEST_URL || 'http://localhost:3128')
      await page.locator('#tab-analysis').click()
      await page.getByRole('button', { name: fixture.group, exact: true }).click()
      await page.locator(`#market-${fixture.market}`).click()
      await page.locator('#btn-analyze').click()
      await page.getByText('Top 10 Open panels - V2 combined', { exact: true }).waitFor({ timeout: 60000 }).catch(async error => {
        const status = await page.locator('[role="alert"], [role="status"], .analysis-status').allTextContents()
        throw new Error(`${fixture.market} ${fixture.date} ${status.join(' | ')}`, { cause: error })
      })
      await page.getByLabel('Choose digit prediction').selectOption('present')
      if (fixture.open) {
        // Both original pairs conflicted in this pre-Open replay.
        const selector = page.getByLabel('Choose digit prediction')
        const digits = page.locator('.avoid-digit-number')
        await digits.nth(3).waitFor()
        assert.deepEqual((await digits.allTextContents()).map(Number), [5, 9, 0, 1])
        await selector.selectOption('absent')
        assert.deepEqual((await digits.allTextContents()).map(Number), [4, 6, 8, 9])
        await selector.selectOption('present')
        await page.locator('#tab-stats').click()
        const heading = page.getByText('7-day digit pair backtest', { exact: true })
        await heading.waitFor({ timeout: 60000 })
        // Kalyan, December 2–8. Six completed dates, two panels per date.
        for (const [label, expected] of [
          ['Both digits present', '8.3% (1/12)'],
          ['Both digits absent', '50.0% (6/12)'],
          ['Both pairs correct', '8.3% (1/12)'],
        ]) {
          const row = page.locator('.stat-row').filter({ has: page.getByText(label, { exact: true }) })
          assert.equal(await row.locator('.stat-value').textContent(), expected)
          assert(await row.evaluate(node => node.scrollWidth <= node.clientWidth))
        }
        if (process.env.FORECAST_SCREENSHOT_DIR) {
          await heading.evaluate(node => node.scrollIntoView({ block: 'center' }))
          await page.screenshot({ path: `${process.env.FORECAST_SCREENSHOT_DIR}/digit-pairs.png` })
        }
        await page.locator('#tab-picks').click()
        await page.locator('.analysis-open-result summary').click()
        await page.getByPlaceholder('e.g. 368').fill(fixture.open)
      }
      const close = page.locator('.avoid-digit-column').nth(1)
      await close.getByText(String(fixture.expected[0]), { exact: true }).waitFor({ timeout: 60000 })
      await close.getByText(String(fixture.expected[1]), { exact: true }).waitFor({ timeout: 60000 })
      assert.deepEqual((await close.locator('.avoid-digit-number').allTextContents()).map(Number), fixture.expected)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    await check(browser, { width: 390, height: 844 })
    await check(browser, { width: 1366, height: 900 })
    await checkNewAbsence(browser)
    await checkCloseOffsets(browser)
    console.log('V2 panel type, digit pairs, single-digit and calibrated Open absence forecasts verified in Chrome')
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
