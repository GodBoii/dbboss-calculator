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
const initial = '266 233 566 669 599 466 660 667 677 699 477 335 799 770 166 244 446 177 277 449'

async function check(browser, width, replay = null) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
  const errors = []
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => {window.testCopy = text}}})
  })
  page.on('pageerror', error => errors.push(error.message))
  const now = new Date(day + 'T09:30:00+05:30')
  await page.clock.setFixedTime(now)
  await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({ json: { data: [] } }))
  await page.route('**/api/scrape?**', route => {
    const market = new URL(route.request().url()).searchParams.get('market')
    const rows = new Map([...charts[market], ...latest[market]].filter(([date]) =>
      date < day || (replay && market === 'Milan Night' && date === day)).map(row => [row[0], row]))
    const panels = [...rows.values()].map(row => record(market, row))
    return route.fulfill({ json: { panels, scrapedAt: now.toISOString() } })
  })
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3128', {timeout:90000})
  await page.locator('#tab-analysis').click()
  await page.getByRole('button', { name: 'Night', exact: true }).click()
  await page.locator('#market-milan-night').click()
  await page.locator('#btn-analyze').click()
  const card = page.locator('[aria-labelledby="panel-type-title"]')
  const odds = card.locator('p.kind-forecast-label')
  await card.getByText(day, { exact:true }).waitFor()
  assert(await card.locator('.kind-forecast-label').evaluateAll(labels =>
    labels.length >= 4 && labels.every(label => label.scrollWidth <= label.clientWidth)
  ), 'Open and Close labels and both DP percentages must be visible')
  if (replay) {
    await card.getByText('Reconstructed Close after chart Open ' + open + ' · ' + replay.close, { exact:true }).waitFor()
    assert.deepEqual(await odds.allTextContents(), replay.before)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    if (process.env.DP_SCREEN_DIR) await card.screenshot({path:process.env.DP_SCREEN_DIR + '/dp-' + width + '.png'})
    await page.close()
    console.log(width, 'Reconstructed pre-Open and after-Open odds match live stages')
    return
  }
  const original = await odds.allTextContents()
  assert.equal(original.length, 2)

  async function verify(label, baseline, removed, added) {
    await page.locator('.picks-section').getByRole('button', { name: label, exact: true }).click()
    const heading = page.getByText('20 additional ' + label + ' DP panels', { exact: true })
    const panels = heading.locator('../../..').locator('.pick-panel')
    await panels.nth(19).waitFor()
    const expected = baseline.split(' ').filter(p=>!removed.includes(p)).concat(added)
    assert.deepEqual(await panels.allTextContents(), expected)
    await page.getByRole('button', {name: 'Copy '+label+' DP 20'}).click()
    assert.deepEqual((await page.evaluate(()=>window.testCopy)).match(/\d+/g), expected)
    const summary = page.getByText(/^Compare original 20/)
    await summary.click()
    assert.deepEqual(await summary.locator('..').locator('.pick-panel').allTextContents(), baseline.split(' '))
    await page.getByRole('button', {name:'Copy original '+label+' DP 20'}).click()
    assert.deepEqual((await page.evaluate(()=>window.testCopy)).match(/\d+/g), baseline.split(' '))
    if (process.env.DP_SCREEN_DIR && label === 'Close') {
      await heading.evaluate(el=>el.scrollIntoView({block:'start'}))
      await page.screenshot({path:process.env.DP_SCREEN_DIR + '/lists-' + width + '.png'})
    }
    await summary.click()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await verify('Open', initial, ['466'], ['339'])
  await verify('Close', before, ['550','155'], ['990','400'])
  await page.locator('.analysis-open-result summary').click()
  await page.getByPlaceholder('e.g. 368').fill(open)
  await page.getByText('After Open ' + open, { exact: true }).waitFor()
  await verify('Jodi Close', after, ['550','155'], ['990','229'])
  const adjusted = await odds.allTextContents()
  assert.equal(adjusted[0], original[0])
  assert.notEqual(adjusted[1], original[1])
  assert.match(await card.innerText(), /Manual Open input/)
  assert.deepEqual(errors, [])
  await page.close()
  console.log(width, 'Milan Night Close and Jodi Close passed')
  return { before:original, close:adjusted[1] }
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const width of [390, 1366]) await check(browser, width, await check(browser, width))
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
