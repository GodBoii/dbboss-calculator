const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')

const market = 'Milan Day'
const day = '2026-12-16'
const { charts } = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz')))
const latest = require('../backtest_reports/2026-12-18-sutta-input.json').charts
const open = latest[market].find(([date]) => date === day)[1]

async function verify(browser, width, mode) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block',
    reducedMotion: width === 390 ? 'reduce' : 'no-preference' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    const now = new Date(day + (mode === 'manual' ? 'T09:30:00' : 'T15:45:00') + '+05:30')
    await page.clock.setFixedTime(now)
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const name = new URL(route.request().url()).searchParams.get('market')
      const rows = new Map([...charts[name], ...latest[name]].filter(([date]) =>
        date < day || (mode === 'replay' && name === market && date === day)).map(row => [row[0], row]))
      if (mode === 'chart' && name === market) rows.set(day, [day, open, ''])
      return route.fulfill({ json: { panels: [...rows.values()].map(row => record(name, row)), scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3142', { timeout: 90000 })
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: 'Day', exact: true }).click()
    await page.locator('#market-milan-day').click()
    await page.locator('#btn-analyze').click()
    const card = page.getByRole('region', { name: 'SP or DP forecast' })
    const signal = card.getByRole('status').filter({ hasText: 'Close DP pattern' })
    const input = page.locator('#analysis-open-panel')
    await card.getByText(day, { exact: true }).waitFor()
    if (mode === 'manual') {
      assert.equal(await signal.count(), 0)
      await page.locator('.analysis-open-result summary').click()
      await input.fill(open)
    }
    await signal.waitFor({timeout:15000})
    assert.match(await signal.innerText(), /Open 550 is a DP/)
    assert.match(await card.innerText(), /DP 37\.7%/)
    assert.equal(await card.getByText('SP favored', {exact:true}).count(), 2)
    assert.equal(await signal.count(), 1)
    assert.equal(await signal.evaluate(node => node.scrollWidth <= node.clientWidth), true)
    if (process.env.DP_SCREEN_DIR) await card.screenshot({path:process.env.DP_SCREEN_DIR + '/dp33-' + mode + '-' + width + '.png'})
    if (mode === 'manual') {
      await input.fill('123')
      await card.getByText('After Open 123', {exact:true}).waitFor()
      assert.equal(await signal.count(), 0)
      await input.fill(open)
      await signal.waitFor()
      await input.fill('')
      await card.getByText(/Before Open/).waitFor()
      assert.equal(await signal.count(), 0)
    }
    assert.deepEqual(errors, [])
    console.log(width, mode, 'verified')
  } catch (e) {
    console.error(await page.locator('#panel-type-title').locator('..').allTextContents())
    throw e
  } finally {
    await page.close()
  }
}

async function main() {
  const browser = await chromium.launch({channel: process.env.TEST_BROWSER_CHANNEL || 'chrome'})
  try {
    for (const width of [390, 1366]) {
      for (const mode of ['manual', 'chart', 'replay']) await verify(browser, width, mode)
    }
  } finally {
    await browser.close()
  }
}
main().catch(e => {console.error(e); process.exitCode = 1})
