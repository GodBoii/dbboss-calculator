const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const source = JSON.parse(gunzipSync(readFileSync("backtest_reports/2026-12-02/market-sync-source.json.gz")))
const date = "2026-12-01"
const now = new Date(`${date}T16:15:00+05:30`)

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || "chrome" })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" })
    const page = await context.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.clock.install({ time: now })
    await page.route("https://sattamatkaapi.live/api/results/board", route => route.fulfill({ json: { data: [] } }))
    await page.route("**/api/scrape?**", route => {
      const market = new URL(route.request().url()).searchParams.get("market")
      assert(source.markets[market], `Unexpected chart request for ${market}`)
      const panels = source.markets[market].filter(row => row.id.split("|").at(-1) < date)
      if (market === "Kalyan") {
        const current = source.markets[market].find(row => row.id === `Kalyan|${date}`)
        assert(current)
        panels.push({ ...current, closePanel: "", closeSutta: -1, jodi: "" })
      }
      return route.fulfill({ json: { panels, scrapedAt: now.toISOString() } })
    })
    await page.goto(process.env.TEST_URL || "http://localhost:3108")
    await page.locator("#tab-analysis").click()
    await page.getByRole("button", { name: "Day", exact: true }).click()
    await page.locator("#market-kalyan").click()
    await page.locator("#btn-analyze").click()
    await page.getByText("Top 10 Open panels - V2 combined", { exact: true }).waitFor({ timeout: 60000 })
    await page.getByRole("button", { name: "Copy Sutta / Jodi", exact: true }).click()
    await page.getByRole("button", { name: "Decrease count" }).click()
    await page.locator(".analysis-open-result summary").click()
    const input = page.getByPlaceholder("e.g. 368")
    assert.equal(await input.inputValue(), "")
    await page.getByRole("group", { name: "Sutta ranking" }).getByRole("button", { name: "Close", exact: true }).click()
    await page.getByRole("list", { name: "Adjusted Close Sutta" }).waitFor({ timeout: 60000 })
    await page.getByText("Model details", { exact: true }).click()
    const accuracy = page.locator(".status-item").filter({ hasText: "Adjusted Close accuracy · Top 5" })
    await accuracy.locator(".status-value").waitFor({ timeout: 60000 })
    assert.equal(await accuracy.locator(".status-value").innerText(), "66.7% (4/6)")
    await input.fill("550")
    await accuracy.locator(".status-value").waitFor({ timeout: 60000 })
    assert.equal(await accuracy.locator(".status-value").innerText(), "66.7% (4/6)")
    const open = page.locator(".analysis-open-result")
    if (!(await input.isVisible())) await open.locator("summary").click()
    const zero = open.getByRole("button", { name: "0", exact: true })
    // Selecting an already-declared digit clears it. Select zero again as a digit-only input.
    if (await zero.getAttribute("aria-pressed") === "true") await zero.click()
    await zero.click()
    assert.equal(await input.inputValue(), "")
    assert.equal(await zero.getAttribute("aria-pressed"), "true")
    await page.getByText(/Updating V2|Backtesting V2/).waitFor({ timeout: 3000 })
    assert.equal(await accuracy.count(), 0)
    await accuracy.locator(".status-value").waitFor({ timeout: 60000 })
    assert.equal(await accuracy.locator(".status-value").innerText(), "66.7% (4/6)")
    assert.deepEqual(errors, [])
    console.log("Verified chart-confirmed, manually entered, and Sutta-zero Close accuracy in Chrome.")
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
