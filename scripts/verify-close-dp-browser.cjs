// Run against npm start on TEST_URL with Playwright and Chrome.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')

const day = '2026-12-16'
const { charts } = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz')))
const latest = require('../backtest_reports/2026-12-18-sutta-input.json').charts
const open = latest['Milan Night'].find(([date]) => date === day)[1]
// Independent Python replay, alternating before Open and reciprocal rank fusion after.
const before = '266 550 466 155 277 122 669 225 233 114 226 588 166 118 600 667 556 339 229 144'
const after = '266 667 277 550 155 226 220 122 446 225 677 114 366 466 588 118 244 223 339 144'

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const now = new Date(day + 'T09:30:00+05:30')
  await page.clock.setFixedTime(now)
  await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
  await page.route('**/api/scrape?**', route => {
    const market = new URL(route.request().url()).searchParams.get('market')
    const rows = new Map([...charts[market], ...latest[market]].filter(([date]) => date < day).map(row => [row[0], row]))
    const panels = [...rows.values()].map(row => record(market, row))
    return route.fulfill({ json: { panels, scrapedAt: now.toISOString() } })
  })
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3128')
  await page.locator('#tab-analysis').click()
  await page.getByRole('button', { name: 'Night', exact: true }).click()
  await page.locator('#market-milan-night').click()
  await page.locator('#btn-analyze').click()

  async function verify(label, expected) {
    await page.locator('.picks-section').getByRole('button', { name: label, exact: true }).click()
    const heading = page.getByText('20 additional ' + label + ' DP panels', { exact: true })
    const panels = heading.locator('../../..').locator('.pick-panel')
    await panels.nth(19).waitFor()
    assert.deepEqual(await panels.allTextContents(), expected.split(' '))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await verify('Close', before)
  await page.locator('.analysis-open-result summary').click()
  await page.getByPlaceholder('e.g. 368').fill(open)
  await page.getByText('After Open ' + open, { exact: true }).waitFor()
  await verify('Jodi Close', after)
  assert.deepEqual(errors, [])
  await page.close()
  console.log(width, 'Milan Night Close and Jodi Close passed')
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const width of [390, 1366]) await check(browser, width)
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
