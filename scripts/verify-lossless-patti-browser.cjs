const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
require("../research/dp_panel_v3/ts-loader.cjs")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { normalizeRecords } = require("../src/lib/db.ts")
const { suttaRanking } = require("../src/lib/sutta-model/top5.ts")

const source = JSON.parse(gunzipSync(readFileSync("backtest_reports/2026-12-02/market-sync-source.json.gz")))
const url = process.env.TEST_URL || "http://localhost:3108"
const date = "2026-12-01"
const market = "Sridevi"

async function verifyDraw(browser, side, now, width, publishOpen = side === "close") {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, serviceWorkers: "block",
    reducedMotion: side === "close" ? "reduce" : "no-preference",
  })
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url })
    const page = await context.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.clock.install({ time: now })
    const panels = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name =>
      [name, source.markets[name].filter(row => row.id.split("|").at(-1) < date)]))
    let knownOpen = null
    if (publishOpen) {
      const openRow = source.markets[market].find(row => row.id === `${market}|${date}`)
      knownOpen = openRow.openPanel
      panels[market].push({ ...openRow, closePanel: "", closeSutta: -1, jodi: "" })
    }
    const histories = Object.fromEntries(Object.entries(panels).map(([name, rows]) => [name, normalizeRecords(rows, name, now.getTime())]))
    const expected = buildCombinedAnalysis(market, histories[market], histories, new Date(`${date}T12:00:00+05:30`),
      null, knownOpen, { useMarketCalendar: false, suttaCount: 5 })
    assert.equal(expected.status, "ready")
    await page.route("https://sattamatkaapi.live/api/results/board", route => route.fulfill({ json: { data: [] } }))
    await page.route("**/api/scrape?**", route => {
      const name = new URL(route.request().url()).searchParams.get("market")
      return route.fulfill({ json: { panels: panels[name], scrapedAt: now.toISOString() } })
    })

    await page.goto(url)
    await page.getByRole("button", { name: "Game", exact: true }).click()
    await page.getByLabel("Game name").selectOption("lossless-patti")
    await page.getByLabel("Market", { exact: true }).selectOption(market)
    await page.getByLabel("Open or Close").selectOption(side)
    const amount = page.getByLabel("Amount (₹)")
    const bookies = page.getByLabel("Number of bookies")
    assert.equal(await bookies.inputValue(), "5")
    await amount.fill("33000")
    await page.getByText("₹300 above entered amount").waitFor()
    assert.equal(await page.getByRole("rowheader", { name: "Triple Panna" }).count(), 0)
    const generate = page.getByRole("button", { name: "Generate slips" })
    const generatedStatus = page.getByRole("status").filter({ hasText: "Slips generated" })
    assert.equal(await generatedStatus.count(), 0)
    if (side === "close" && !publishOpen) {
      await page.getByText("Waiting for the published Open panel", { exact: false }).waitFor()
      assert(await generate.isDisabled())
      assert.equal(await page.getByRole("group", { name: "Ranked Top-5 Suttas" }).count(), 0)
      return
    }
    const digits = page.getByRole("group", { name: "Ranked Top-5 Suttas" }).locator("span")
    try {
      await digits.first().waitFor({ timeout: 55_000 })
    } catch (error) {
      throw new Error(await page.locator("main").innerText(), { cause: error })
    }
    assert.deepEqual(await digits.allTextContents(), suttaRanking(expected[side], 5).slice(0, 5).map(pick => String(pick.sutta)))
    if (knownOpen) await page.getByText(`Jodi-adjusted Close · Open panel ${knownOpen}`).waitFor()

    await generate.click()
    await generatedStatus.waitFor({ state: "attached" })
    const toast = page.getByText("Slips generated", { exact: true }).and(page.locator('[aria-hidden="true"]'))
    const toastHandle = await toast.elementHandle()
    await page.waitForFunction(element => getComputedStyle(element).opacity === "1", toastHandle)
    await page.waitForFunction(() => {
      const heading = document.querySelector("#patti-slips-title")
      const content = document.querySelector(".app-content")
      const dock = document.querySelector(".app-tab-bar").getBoundingClientRect()
      const rect = heading.getBoundingClientRect()
      return document.activeElement === heading && content.scrollTop > 0 &&
        rect.top >= content.getBoundingClientRect().top && rect.bottom <= dock.top
    })
    if (side === "close") assert.equal(await toast.evaluate(element => getComputedStyle(element).transitionDuration), "0s")
    await page.clock.fastForward(4_000)
    await generatedStatus.waitFor({ state: "detached" })
    const summaries = page.locator("details summary")
    assert.equal(await summaries.count(), 5)
    assert((await summaries.allTextContents()).every(text => text.includes("42 panels · ₹6,660")))
    await summaries.first().focus()
    await page.keyboard.press("Enter")
    const visiblePanels = await summaries.first().locator("..").locator("p").allTextContents()
    await page.evaluate(() => { Math.random = () => 0.35 })
    await page.getByRole("button", { name: "Copy Bookie 1" }).click()
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")
    const header = `${market} ${side === "open" ? "Open" : "Close"}\n${date}`
    const blocks = copied.split("\n\n")
    assert.equal(blocks[0], header)
    assert.equal(blocks.at(-1), "Total - ₹6660")
    assert.equal(blocks.length, 5)
    const copiedGroups = blocks.slice(1, -1).map(group => {
      const match = /^\*([\d/\n]+)\* - ₹(\d+) se (\d+) pana$/.exec(group)
      assert(match, group)
      return match
    })
    const copiedPanels = copiedGroups.map(match => match[1].match(/\d{3}/g))
    assert.deepEqual(copiedPanels, visiblePanels.map(row => row.split("-")))
    assert.deepEqual(copiedGroups.map(match => match[2]), ["205", "200", "100"])
    assert.deepEqual(copiedGroups.map(match => match[3]), ["12", "12", "18"])
    assert.deepEqual(copiedGroups.map(match => match[1].split("\n").map(row => row.match(/\d{3}/g).length)),
      [[4, 4, 4], [4, 4, 4], [4, 4, 4, 4, 2]])
    await page.getByRole("button", { name: "Copy all" }).click()
    const all = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n").split("\n\n")
    assert.equal(all.filter(block => block === header).length, 5)
    assert.equal(all.filter(block => block === "Total - ₹6660").length, 5)
    assert.equal(all.filter(block => /se (12|18) pana$/.test(block)).length, 15)
    assert(!all.some(block => /Bookie|panels|[×@]/i.test(block)))
    await bookies.fill("6")
    assert.equal(await summaries.count(), 0)
    await generate.click()
    await generatedStatus.waitFor({ state: "attached" })
    assert.equal(await summaries.count(), 6)
    assert((await summaries.allTextContents()).every(text => text.includes("35 panels · ₹5,550")))
    const fits = await page.locator(".app-content").evaluate(element => element.scrollWidth <= element.clientWidth)
    assert(fits)
    assert.deepEqual(errors, [])
    console.log(`Verified ${market} ${side} ranking, stake adjustment, splits, and clipboard at ${width}px.`)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || "chrome" })
  try {
    await verifyDraw(browser, "open", new Date(`${date}T09:00:00+05:30`), 320)
    await verifyDraw(browser, "close", new Date(`${date}T09:00:00+05:30`), 390, false)
    await verifyDraw(browser, "close", new Date(`${date}T12:00:00+05:30`), 390)
    await verifyDraw(browser, "open", new Date(`${date}T09:00:00+05:30`), 1440)
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
