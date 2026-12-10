const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

const baseURL = process.env.TEST_URL || "http://localhost:3108"
const legal = new Set(ALL_PANELS)
const source = JSON.parse(gunzipSync(readFileSync("backtest_reports/2026-12-02/market-sync-source.json.gz")))
const now = new Date("2026-12-01T09:00:00+05:30")

async function verifyViewport(browser, viewport) {
  const context = await browser.newContext({ viewport, timezoneId: "America/Los_Angeles", serviceWorkers: "block" })
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL })
    const page = await context.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.clock.install({ time: now })
    await page.route("https://sattamatkaapi.live/api/results/board", route => route.fulfill({ json: { data: [] } }))
    await page.route("**/api/scrape?**", route => {
      const market = new URL(route.request().url()).searchParams.get("market")
      assert(source.markets[market], `Unexpected chart request for ${market}`)
      const panels = source.markets[market].filter(row => row.id.split("|").at(-1) < "2026-12-01")
      return route.fulfill({ json: { panels, scrapedAt: now.toISOString() } })
    })
    await page.goto(baseURL)
    await page.locator("#tab-analysis").click()
    await page.getByRole("button", { name: "Day", exact: true }).click()
    await page.locator("#market-kalyan").click()
    await page.locator("#btn-analyze").click()
    try {
      await page.getByText("Top 10 Open panels - V2 combined", { exact: true }).waitFor({ timeout: 45000 })
    } catch (error) {
      throw new Error(`Analysis did not load: ${await page.locator("main").innerText()}`, { cause: error })
    }
    const picks = page.locator(".picks-section")
    async function copy(label, count = 40) {
      await page.evaluate(() => navigator.clipboard.writeText(""))
      const button = page.getByRole("button", { name: new RegExp(`${label}$`) })
      await button.waitFor({ timeout: 120000 })
      await button.focus()
      await page.keyboard.press("Enter")
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).length > 0)
      const panels = (await page.evaluate(() => navigator.clipboard.readText())).match(/\d+/g) ?? []
      assert.equal(panels.length, count)
      assert.equal(new Set(panels).size, count)
      assert(panels.every(panel => legal.has(panel)))
      return panels
    }
    async function verifySeparate(prefix) {
      const top = await copy(`Copy ${prefix} 10`, 10)
      const spSection = picks.locator(".combined-sp-section:visible")
      if (!(await spSection.evaluate(section => section.open))) await spSection.locator("summary").click()
      const sp = await copy(`Copy ${prefix} SP 30`, 30)
      const dpButton = page.getByRole("button", { name: new RegExp(`Copy ${prefix} DP 20$`), includeHidden: true })
      if (!(await dpButton.isVisible())) await dpButton.locator("xpath=ancestor::details[1]").locator("summary").click()
      const dp = await copy(`Copy ${prefix} DP 20`, 20)
      assert(sp.every(panel => new Set(panel).size === 3))
      assert(dp.every(panel => new Set(panel).size === 2))
      assert.equal(new Set([...top, ...sp, ...dp]).size, 60)
    }
    await copy("Copy Open Top 40")
    await verifySeparate("Open")
    await picks.getByRole("button", { name: "Close", exact: true }).click()
    const before = await copy("Copy Close Top 40")
    await verifySeparate("Close")
    await page.locator(".analysis-open-result summary").click()
    await page.getByPlaceholder("e.g. 368").fill("550")
    await picks.getByRole("button", { name: "Jodi Close", exact: true }).click({ timeout: 120000 })
    const after = await copy("Copy Jodi Close Top 40")
    await verifySeparate("Jodi Close")
    assert.notDeepEqual(after, before, "Declared Open did not affect the Close shortlist")
    await page.getByRole("button", { name: "Stats", exact: true }).click()
    await page.getByRole("heading", { name: "7-day Top 40 panel backtest" }).waitFor({ timeout: 120000 })
    for (const label of ["Open", "Close before Open", "Close after full Open"]) {
      const row = page.locator(".stat-row").filter({ has: page.getByText(label, { exact: true }).and(page.locator(".stat-label")) })
      assert.match(await row.locator(".stat-value").textContent(), /^\d+\.\d% \(\d+\/\d+\)$/)
      const specialists = page.locator(".stat-row").filter({ has: page.getByText(`${label} SP / DP`, { exact: true }) })
      assert.match(await specialists.locator(".stat-value").textContent(), /^\d+\.\d% \(\d+\/\d+\) \/ \d+\.\d% \(\d+\/\d+\)$/)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    console.log(`Verified Top 40, disjoint specialist copies and stats at ${viewport.width}×${viewport.height}`)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || "chrome" })
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
      await verifyViewport(browser, viewport)
    }
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
