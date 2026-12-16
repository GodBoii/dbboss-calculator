const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')

const { charts } = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-10-digit-extension-charts.json.gz')))
const panels = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [
  market, rows.filter(([d]) => d < '2026-12-09').map(row => record(market, row)),
]))

// Frozen December 9 forecasts. Accuracy uses December 2-8 outcomes only.
async function check(browser, width, market = 'time-bazar') {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const now = new Date('2026-12-09T09:30:00+05:30')
    await page.clock.setFixedTime(now)
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const market = new URL(route.request().url()).searchParams.get('market')
      return route.fulfill({ json: { panels: panels[market], scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3128')
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: market.endsWith('-night') ? 'Night' : 'Day', exact: true }).click()
    await page.locator('#market-' + market).click()
    await page.locator('#btn-analyze').click()
    const toggle = page.getByRole('group', { name: 'Sutta ranking' })
    async function checkPicks(side, expected, accuracy) {
      await toggle.getByRole('button', { name: side === 'Open' ? 'Open' : 'Close', exact: true }).click()
      const list = page.getByRole('list', { name: side + ' Sutta', exact: true }).locator('strong')
      await list.nth(9).waitFor()
      const digits = await list.allTextContents()
      assert.equal(new Set(digits).size, 10)
      assert.equal(digits.slice(0, 5).join(''), expected)
      const metric = page.locator('.status-item').filter({ has: page.getByText(side + ' accuracy · Top 5', { exact: true }) })
      await metric.waitFor({ timeout: 90000 })
      assert.equal(await metric.locator('.status-value').textContent(), accuracy)
    }
    await page.getByText('Model details', { exact: true }).click()
    if (market !== 'time-bazar') {
      if (market === 'sridevi') {
        await checkPicks('Close', '49762', '85.7% (6/7)')
        await page.locator('.analysis-settings summary').click()
        await page.locator('#analysis-v1').click()
        await checkPicks('Close', '58963', '71.4% (5/7)')
        await page.locator('.analysis-open-result summary').click()
        await page.getByPlaceholder('e.g. 368').fill('290')
        await checkPicks('Adjusted Close', '58963', '57.1% (4/7)')
        await page.locator('#analysis-v2').click()
        await page.getByText('After Open 290', { exact: true }).waitFor()
        await checkPicks('Adjusted Close', '74369', '57.1% (4/7)')
      } else if (market === 'milan-night') {
        await checkPicks('Open', '78234', '83.3% (5/6)')
        await page.locator('.analysis-open-result summary').click()
        await page.getByPlaceholder('e.g. 368').fill('459')
        await page.getByText('After Open 459', { exact: true }).waitFor()
        await checkPicks('Adjusted Close', '65432', '100.0% (6/6)')
      } else if (market === 'sridevi-night') {
        await checkPicks('Close', '58316', '85.7% (6/7)')
      } else if (market === 'supreme-day') {
        await checkPicks('Open', '20176', '100.0% (7/7)')
      } else {
        if (market === 'kalyan-night') {
          await checkPicks('Open', '64108', '80.0% (4/5)')
          await checkPicks('Close', '09417', '100.0% (5/5)')
        }
        await page.locator('.analysis-settings summary').click()
        await page.locator('#analysis-v1').click()
        if (market === 'madhur-day') {
          await checkPicks('Open', '19683', '57.1% (4/7)')
        } else {
          await checkPicks('Close', '53041', '100.0% (5/5)')
          await page.locator('.analysis-open-result summary').click()
          await page.getByPlaceholder('e.g. 368').fill('799')
          await checkPicks('Adjusted Close', '53041', '100.0% (5/5)')
          await page.locator('#analysis-v2').click()
          await page.getByText('After Open 799', { exact: true }).waitFor()
          await checkPicks('Adjusted Close', '09471', '100.0% (5/5)')
        }
      }
      assert.deepEqual(errors, [])
      console.log('Verified Top 5 swaps and seven-day scores for', market)
      return
    }
    await checkPicks('Open', '83549', '50.0% (3/6)')
    await checkPicks('Close', '28073', '66.7% (4/6)')
    await page.locator('.analysis-settings summary').click()
    await page.locator('#analysis-v1').click()
    await checkPicks('Open', '89103', '83.3% (5/6)')
    await checkPicks('Close', '23407', '66.7% (4/6)')
    await page.locator('.analysis-open-result summary').click()
    await page.getByPlaceholder('e.g. 368').fill('125')
    await checkPicks('Adjusted Close', '23407', '66.7% (4/6)')
    await page.locator('#analysis-v2').click()
    await page.getByText('After Open 125', { exact: true }).waitFor()
    await checkPicks('Adjusted Close', '28730', '66.7% (4/6)')
    assert.deepEqual(errors, [])
    console.log('Verified V1 and V2 Top 5, adjusted Close and seven-day scores at width', width)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const width of [390, 1366]) await check(browser, width)
    for (const market of ['madhur-day', 'supreme-day', 'kalyan-night', 'sridevi', 'milan-night', 'sridevi-night']) {
      await check(browser, 390, market)
    }
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
