/* eslint-disable @typescript-eslint/no-require-imports -- Load the TypeScript hook before production imports. */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')
const { NIGHT_MARKETS } = require('../src/lib/analysis-markets.ts')

const { charts } = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-10-digit-extension-charts.json.gz')))
const latest = require('../backtest_reports/2026-12-18-sutta-input.json').charts
const expected = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c',
  "import sys,json;sys.path.insert(0,'scripts');from check_sutta_december_experts import replay;print(json.dumps(replay()))"
], { encoding: 'utf8' }))
const panels = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [
  market, [...rows.filter(([d]) => d < '2026-12-01'), ...latest[market]].map(row => record(market, row)),
]))

async function check(browser, market, day, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors = []
  const label = market + ' ' + day
  try {
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
    page.on('requestfailed', r => { if (!r.failure()?.errorText.includes('ABORTED')) errors.push(r.url()) })
    const now = new Date(day + 'T09:30:00+05:30')
    await page.clock.setFixedTime(now)
    await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
    await page.route('**/api/scrape?**', route => {
      const name = new URL(route.request().url()).searchParams.get('market')
      return route.fulfill({ json: { panels: panels[name].filter(r => r.dateRangeEnd < day), scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3128')
    await page.locator('#tab-analysis').click()
    await page.getByRole('button', { name: NIGHT_MARKETS.includes(market) ? 'Night' : 'Day', exact: true }).click()
    await page.locator('#market-' + market.toLowerCase().replaceAll(' ', '-')).click()
    await page.locator('#btn-analyze').click()
    const toggle = page.getByRole('group', { name: 'Sutta ranking' })
    const start = new Date(Date.parse(day) - 7 * 86400000).toISOString().slice(0, 10)
    const results = []
    async function verify(version, phase) {
      const side = { open: 'Open', close: 'Close', adjusted: 'Adjusted Close' }[phase]
      const policy = version === 1 ? 'guard1' : phase === 'open' ? 'guard2' : 'hedge2'
      const rows = expected.filter(r => r.market === market && r.phase === phase)
      const prior = rows.filter(r => r.date >= start && r.date < day)
      const hits = prior.filter(r => r[policy].includes(r.actual)).length
      const accuracy = (100 * hits / prior.length).toFixed(1) + '% (' + hits + '/' + prior.length + ')'
      const row = rows.find(r => r.date === day)
      await toggle.getByRole('button', { name: phase === 'open' ? 'Open' : 'Close', exact: true }).click()
      const list = page.getByRole('list', { name: side + ' Sutta', exact: true }).locator('strong')
      await list.nth(9).waitFor()
      const digits = await list.allTextContents()
      assert.equal(new Set(digits).size, 10)
      const description = label + ' ' + policy + ' ' + side
      assert.equal(digits.slice(0, 5).join(''), row[policy], description)
      const metric = page.locator('.status-item').filter({ has: page.getByText(side + ' accuracy · Top 5', { exact: true }) })
      await metric.waitFor({ timeout: 90000 })
      assert.equal(await metric.locator('.status-value').textContent(), accuracy, description)
      results.push([version, phase, row[policy], row.actual, accuracy])
    }
    await page.getByText('Model details', { exact: true }).click()
    await verify(2, 'open')
    await verify(2, 'close')
    await page.locator('.analysis-settings summary').click()
    await page.locator('#analysis-v1').click()
    await verify(1, 'open')
    await verify(1, 'close')
    const panel = latest[market].find(([d]) => d === day)?.[1]
    if (panel) {
      await page.locator('.analysis-open-result summary').click()
      await page.getByPlaceholder('e.g. 368').fill(panel)
      await verify(1, 'adjusted')
      await page.locator('#analysis-v2').click()
      await page.getByText('After Open ' + panel, { exact: true }).waitFor()
      await verify(2, 'adjusted')
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ market, day, width, results }))
  } catch (error) {
    throw new Error(label + ' ' + errors.join(', ') + ' ' + error.stack)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    const jobs = ['16', '17', '18'].flatMap(d => Object.keys(charts).map((m, i) => [m, '2026-12-' + d, i % 2 ? 1366 : 390]))
    jobs.push(['Time Bazar', '2026-12-09', 390], ['Time Bazar', '2026-12-09', 1366])
    const failures = []
    async function run() {
      while (jobs.length) {
        try { await check(browser, ...jobs.shift()) }
        catch (error) { console.error(error.message); failures.push(error) }
        if (failures.length >= 3) return
      }
    }
    await Promise.all(Array.from({ length: 4 }, run))
    assert.equal(failures.length, 0)
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
