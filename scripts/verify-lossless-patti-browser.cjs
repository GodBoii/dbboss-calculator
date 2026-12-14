const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
require("../research/dp_panel_v3/ts-loader.cjs")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { getRecordISODate, normalizeRecords } = require("../src/lib/db.ts")
const { ALL_PANELS, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")
const { suttaRanking } = require("../src/lib/sutta-model/top5.ts")

const source = JSON.parse(gunzipSync(readFileSync("backtest_reports/2026-12-02/market-sync-source.json.gz")))
const url = process.env.TEST_URL || "http://localhost:3108"
const date = "2026-12-01"
const market = "Sridevi"

async function verifyAvoidTwo(page, side, expected, knownOpen, width) {
  await page.getByLabel("Game name").selectOption({ label: "Avoid 2 in DP Patte" })
  const drawSide = page.getByLabel("Open or Close")
  assert(await drawSide.isEnabled())
  const amount = page.getByLabel("Amount (₹)")
  await drawSide.selectOption("")
  assert.equal(await amount.count(), 0)
  await drawSide.selectOption(side)
  assert.equal(await page.getByLabel("Number of bookies").inputValue(), "4")
  assert.equal(await page.getByLabel("Stake mode").count(), 0)
  const predicted = page.getByRole("group", { name: "Predicted DP avoid digits" }).locator("span")
  await predicted.first().waitFor({ timeout: 55_000 })
  assert.deepEqual(await predicted.allTextContents(), expected[side].absentDigits.map(String))
  const ranked = page.getByRole("group", { name: "Ranked Top-5 Suttas" }).locator("span")
  assert.deepEqual(await ranked.allTextContents(), suttaRanking(expected[side], 5).slice(0, 5).map(pick => String(pick.sutta)))
  if (knownOpen) await page.getByText(`Adjusted from Open ${knownOpen}`).waitFor()
  else assert.equal(await page.getByText("Adjusted from Open", { exact: false }).count(), 0)

  const kept = ALL_PANELS.filter(panel => !isTriple(panel) && (!isDoublePanel(panel) ||
    !expected[side].absentDigits.some(digit => panel.includes(String(digit))))).sort()
  const generate = page.getByRole("button", { name: "Generate slips" })
  const summaries = page.locator("details summary")
  assert(await generate.isDisabled())

  async function verifyCopiedSlips(sp, dp) {
    await generate.click()
    await summaries.first().waitFor()
    assert.equal(await summaries.count(), 4)
    assert((await summaries.allTextContents()).every(text => text.includes("44 panels ·")))
    await page.getByRole("button", { name: "Copy all" }).click()
    const all = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")
    const blocks = all.split("\n\n")
    const label = side === "open" ? "Open" : "Close"
    assert.equal(blocks.filter(block => block === `${market} ${label}\n${date}`).length, 4)
    const copied = []
    let stakeTotal = 0
    for (const block of blocks.filter(block => block.endsWith(" pana"))) {
      const [, line, price, count] = /^(.+) - ₹(\d+) se (\d+) pana$/s.exec(block)
      const panels = line.match(/\d{3}/g)
      assert.equal(panels.length, Number(count))
      copied.push(...panels)
      stakeTotal += Number(price) * panels.length
      for (const panel of panels) {
        assert.equal(Number(price), isDoublePanel(panel) ? dp : sp)
      }
    }
    assert.deepEqual(copied.sort(), kept)
    const totals = blocks.filter(block => block.startsWith("Total - ₹")).map(block => Number(block.slice("Total - ₹".length)))
    assert.equal(totals.length, 4)
    assert.equal(totals.reduce((sum, total) => sum + total, 0), stakeTotal)
    return totals
  }

  await amount.fill("7300")
  await page.getByText("₹100 above entered amount").waitFor()
  await page.getByText("₹7,400", { exact: true }).waitFor()
  const miss = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Excluded DP or TP" }) })
  assert.deepEqual(await miss.getByRole("cell").allTextContents(), ["-₹6,660.00", "-₹6,808.00"])
  assert.deepEqual(await verifyCopiedSlips(50, 25), [1850, 1850, 1850, 1850])

  await amount.fill("1479")
  assert.equal(await summaries.count(), 0)
  assert(await generate.isDisabled())
  await amount.fill("14800")
  await page.getByText("₹14,800", { exact: true }).waitFor()
  assert.deepEqual(await verifyCopiedSlips(100, 50), [3700, 3700, 3700, 3700])
  const fits = await page.locator(".app-content").evaluate(element => element.scrollWidth <= element.clientWidth)
  assert(fits)

  await page.getByRole("button", { name: "Refresh analysis" }).click()
  assert.equal(await summaries.count(), 0)
  assert.equal(await amount.inputValue(), "14800")
  console.log(`Verified Avoid 2 in DP Patte ${side} picks, amount, flat stakes, misses, and clipboard at ${width}px.`)
}

async function verifyDraw(browser, side, now, width, sourceKind = side === "close" ? "chart" : "pending") {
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
    const openRow = source.markets[market].find(row => row.id === `${market}|${date}`)
    const knownOpen = side === "close" ? openRow.openPanel : null
    if (sourceKind === "chart") {
      panels[market].push({ ...openRow, closePanel: "", closeSutta: -1, jodi: "" })
    }
    const histories = Object.fromEntries(Object.entries(panels).map(([name, rows]) => [name, normalizeRecords(rows, name, now.getTime())]))
    const expected = buildCombinedAnalysis(market, histories[market], histories, new Date(`${date}T12:00:00+05:30`),
      null, knownOpen, { useMarketCalendar: false, suttaCount: 5 })
    assert.equal(expected.status, "ready")
    if (knownOpen) {
      const prior = histories[market].filter(row => getRecordISODate(row) < date)
      const beforeOpen = buildCombinedAnalysis(market, prior, { ...histories, [market]: prior }, new Date(`${date}T12:00:00+05:30`),
        null, null, { useMarketCalendar: false, suttaCount: 5 })
      assert.equal(beforeOpen.status, "ready")
      assert.notDeepEqual(expected.close.absentDigits, beforeOpen.close.absentDigits)
      const topFive = analysis => suttaRanking(analysis.close, 5).slice(0, 5).map(pick => pick.sutta)
      assert.notDeepEqual(topFive(expected), topFive(beforeOpen))
    }
    const declaration = { slug: "sridevi", resultDate: date, marketDate: date, source: "dpboss-boston",
      status: "open", verified: true, openPana: knownOpen, closePana: null, updatedAt: now.toISOString() }
    await page.route("https://sattamatkaapi.live/api/results/board", route =>
      route.fulfill({ json: { data: sourceKind === "board" ? [declaration] : [] } }))
    const result = { market_id: "sridevi", result_date: date, status: "open", open_panel: knownOpen,
      open_digit: openRow.openSutta, close_panel: null }
    let results = [{ ...result, result_date: "2026-11-30" }]
    await page.route("**/api/live-results", route => route.fulfill({ json: { results } }))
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
    if (side === "close" && sourceKind === "pending") {
      await page.getByText("Waiting for the published Open panel", { exact: false }).waitFor()
      assert(await generate.isDisabled())
      assert.equal(await page.getByRole("group", { name: "Ranked Top-5 Suttas" }).count(), 0)
      await page.getByLabel("Game name").selectOption("avoid-two-dp-patte")
      await page.getByLabel("Amount (₹)").fill("7400")
      await page.getByText("Waiting for Open result.", { exact: false }).waitFor()
      assert(await generate.isDisabled())
      assert.equal(await page.getByRole("group", { name: "Predicted DP avoid digits" }).count(), 0)
      results = [result]
      await page.clock.fastForward(61_000)
      await page.getByText(`Adjusted from Open ${knownOpen}`).waitFor()
      assert.equal(await amount.inputValue(), "7400")
      assert(await generate.isEnabled())
      await verifyAvoidTwo(page, side, expected, knownOpen, width)
      await page.getByText(`Adjusted from Open ${knownOpen}`).waitFor()
      results = [{ ...result, status: "closed", close_panel: openRow.closePanel }]
      await page.getByRole("button", { name: "Refresh analysis" }).click()
      await page.getByText("The previous Close draw has ended.", { exact: false }).waitFor()
      assert(await generate.isDisabled())
      assert.deepEqual(errors, [])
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
    console.log(`Verified ${market} ${side} ranking, stake adjustment, splits, and clipboard at ${width}px.`)
    await verifyAvoidTwo(page, side, expected, knownOpen, width)
    if (sourceKind === "board") {
      await page.getByText(`Adjusted from Open ${knownOpen}`).waitFor()
      results = [{ ...result, open_panel: "123", open_digit: 6 }]
      await page.getByRole("button", { name: "Refresh analysis" }).click()
      await page.getByText("Conflicting Open panels", { exact: false }).waitFor()
      assert(await generate.isDisabled())
    }
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.TEST_BROWSER_CHANNEL || "chrome" })
  try {
    await verifyDraw(browser, "open", new Date(`${date}T09:00:00+05:30`), 320)
    await verifyDraw(browser, "close", new Date(`${date}T12:00:00+05:30`), 390, "pending")
    await verifyDraw(browser, "close", new Date(`${date}T12:00:00+05:30`), 390, "board")
    await verifyDraw(browser, "close", new Date(`${date}T12:00:00+05:30`), 390)
    await verifyDraw(browser, "open", new Date(`${date}T09:00:00+05:30`), 1440)
    await verifyDraw(browser, "close", new Date(`${date}T12:00:00+05:30`), 1440)
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
