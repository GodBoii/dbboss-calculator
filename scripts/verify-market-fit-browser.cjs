const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')
const { NIGHT_MARKETS } = require('../src/lib/analysis-markets.ts')

const url = process.env.TEST_URL || 'http://127.0.0.1:3128'
const now = new Date('2026-12-09T10:00:00+05:30')
const { charts } = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-10-digit-extension-charts.json.gz')))
const history = Object.fromEntries(Object.entries(charts).map(([name, rows]) =>
  [name, rows.filter(([date]) => date < '2026-12-09').map(row => record(name, row))]))

// SHA-256 of each ordered 40-panel copy and December 2–8 hits from the release replay.
const cases = [
  ['Time Bazar', '5e1a95db18e4ad589a90dd26602b15d65119503dc6e3d2bf52cc17a3bf41c0df', '0.0% (0/6)'],
  ['Milan Day', '93c05bf206232aafd281a2cfe94ae0031dc6798a8413685523524d85c6226666', '50.0% (3/6)'],
  ['Rajdhani Night', '787831b61bc62ba7a71286ea4ce3daaf3093f769a2c8889a2657f09b1b83a878', '60.0% (3/5)'],
  ['Supreme Night', 'bf41eb60241e6ac0849eda3242dcc69f0c691620e3c8c5c7cf7c2e9128b664c4', '0.0% (0/7)'],
  ['Supreme Day', 'f6c5d99efaf1ced6a6d4de827a438d50444388cbc9e85ca328ff17ceb6c0a6d5', '28.6% (2/7)'],
  ['Main Bazar'],
]
async function check(browser, [market, digest, expected]) {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.lastCopy = text } } })
    })
    await page.clock.install({ time: now })
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const name = new URL(route.request().url()).searchParams.get('market')
      assert(history[name])
      return route.fulfill({ json: { panels: history[name], scrapedAt: now.toISOString() } })
    })
    await page.goto(url)
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: NIGHT_MARKETS.includes(market) ? 'Night' : 'Day', exact: true }).click()
    await page.locator('#market-' + market.toLowerCase().replaceAll(' ', '-')).click()
    await page.locator('#btn-analyze').click()
    const picks = page.locator('.picks-section')
    await page.getByText('Top 10 Open panels - V2 combined', { exact: true }).waitFor({ timeout: 60000 })
    assert.equal(await page.locator('.kind-forecast-card').count(), 2)
    if (market === 'Main Bazar') {
      await page.getByLabel('Choose digit prediction').selectOption('absent')
      assert.deepEqual(await page.locator('.avoid-digit-column').first().locator('.avoid-digit-number').allTextContents(), ['3', '5'])
    } else {
      const known = market === 'Supreme Day'
      if (known) {
        await page.locator('.analysis-open-result summary').click()
        await page.getByPlaceholder('e.g. 368').fill('399')
        await page.getByText('After Open 399', { exact: true }).waitFor()
      }
      const side = known ? 'Jodi Close' : 'Close'
      await picks.getByRole('button', { name: side, exact: true }).click()
      await picks.getByRole('button', { name: new RegExp('Copy ' + side + ' Top 40$') }).click()
      await page.waitForFunction(() => Boolean(window.lastCopy))
      const panels = (await page.evaluate(() => window.lastCopy)).match(/\d+/g)
      assert.equal(new Set(panels).size, 40)
      assert.equal(createHash('sha256').update(panels.join('-')).digest('hex'), digest, market)
      await page.locator('#tab-stats').click()
      const row = page.locator('.stat-row').filter({ has: page.getByText(known ? 'Close after full Open' : 'Close before Open', { exact: true }) })
      await row.waitFor({ timeout: 90000 })
      assert.equal(await row.locator('.stat-value').textContent(), expected, market)
    }
    assert.deepEqual(errors, [])
    console.log('Verified', market)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const fixture of cases) await check(browser, fixture)
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
