/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
require("../research/dp_panel_v3/ts-loader.cjs")
const { normalizeRecords } = require("../src/lib/db.ts")

const fixture = JSON.parse(fs.readFileSync("scripts/fixtures/supreme-markets.json","utf8"))
const source = JSON.parse(fs.readFileSync("backtest_reports/2026-10-18/reliability/source.json","utf8")).markets
const baseURL = process.env.TEST_URL || "http://localhost:3000"
const now = "2026-11-03T04:30:00.000Z"
for (const [market, draws] of Object.entries(fixture.markets)) {
  const panels = draws.map(([iso,openPanel,closePanel]) => {
    const date = new Date(`${iso}T00:00:00Z`)
    const day = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][date.getUTCDay()]
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+6)%7)
    return {market,day,openPanel,closePanel,dateRangeStart:`${String(date.getUTCDate()).padStart(2,"0")}/${String(date.getUTCMonth()+1).padStart(2,"0")}/${date.getUTCFullYear()}`}
  })
  source[market] = normalizeRecords(panels,market,Date.parse(now))
}

async function main() {
  const browser = await chromium.launch({headless:true,channel:process.env.TEST_BROWSER_CHANNEL || "chrome"})
  try {
    for (const viewport of [{width:390,height:844},{width:1440,height:1000}]) {
      const context = await browser.newContext({viewport,timezoneId:"America/Los_Angeles",serviceWorkers:"block"})
      try {
        const page = await context.newPage()
        const errors = [], consoleErrors = [], requests = []
        let failDay = false
        page.on("pageerror",e=>errors.push(e.message))
        page.on("console",msg=>{if(msg.type()==="error" && /hydration|uncaught|runtime error/i.test(msg.text()))consoleErrors.push(msg.text())})
        await page.clock.install({time:new Date(now)})
        await page.route("https://sattamatkaapi.live/api/results/board",route=>route.fulfill({json:{data:[]}}))
        await page.route("**/api/scrape?**",async route=>{
          const market = new URL(route.request().url()).searchParams.get("market")
          requests.push(market)
          if (market === "Supreme Day" && failDay) return route.fulfill({status:502,json:{error:"Source unavailable"}})
          assert(source[market],`Unexpected market ${market}`)
          return route.fulfill({json:{panels:source[market],scrapedAt:now}})
        })
        await page.goto(baseURL)
        await page.locator("#tab-analysis").click()
        await page.locator(".analysis-settings summary").click()
        const v1Picks = page.getByText(/Open panels - Top-10 panel model/)
        const v2Picks = page.getByText("Top 10 Open panels - V2 combined",{exact:true})
        await page.getByRole("button",{name:"Day",exact:true}).click()
        await page.locator("#market-supreme-day").click()
        await page.locator("#btn-analyze").click()
        await v2Picks.waitFor({timeout:90000})
        assert.equal(requests.length,13)
        assert(!requests.includes("Supreme Night"))
        await page.getByText("Model details",{exact:true}).click()
        await page.getByText("Unrated",{exact:true}).waitFor()
        await page.getByRole("button",{name:"Copy Sutta / Jodi",exact:true}).click()
        await page.getByRole("button",{name:"Increase count"}).click()
        await page.waitForFunction(()=>document.querySelector(".copy-count-input")?.value==="7")
        await page.locator(".analysis-open-result summary").click()
        await page.getByPlaceholder("e.g. 368").fill("000")
        await page.waitForFunction(()=>!document.body.textContent.includes("Updating V2"))
        assert.equal(await page.getByPlaceholder("e.g. 368").inputValue(),"000")
        assert.equal(await page.locator(".copy-count-input").inputValue(),"7")
        await page.locator("#analysis-v1").click()
        await page.locator(".picks-section").getByRole("button",{name:"Open",exact:true}).click()
        await v1Picks.waitFor()
        assert.equal(await page.getByPlaceholder("e.g. 368").inputValue(),"000")
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
        if (process.env.VERIFY_SCREENSHOT_DIR) {
          await v1Picks.scrollIntoViewIfNeeded()
          await page.screenshot({path:path.join(process.env.VERIFY_SCREENSHOT_DIR,`supreme-day-${viewport.width}.png`),animations:"disabled"})
        }

        const readCounts = () => page.evaluate(async()=>{
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("dbboss_v2");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
          const counts=await new Promise((resolve,reject)=>{const r=db.transaction("panels").objectStore("panels").getAll();r.onsuccess=()=>{const totals={};for(const row of r.result)totals[row.market]=(totals[row.market]??0)+1;resolve(totals)};r.onerror=()=>reject(r.error)})
          db.close();return counts
        })
        const before = await readCounts()
        assert.equal(before["Supreme Day"],847)
        failDay = true
        await page.locator("#btn-refresh").click()
        await page.getByRole("alert").filter({hasText:"Could not refresh Supreme Day"}).waitFor({timeout:30000})
        assert.deepEqual(await readCounts(),before,"Failed selected-market refresh replaced the saved snapshot")

        const changeMarket = page.getByRole("button",{name:"Change market",exact:true})
        if (await changeMarket.isVisible()) await changeMarket.click()
        await page.getByRole("button",{name:"Night",exact:true}).click()
        requests.length=0
        await page.locator("#market-supreme-night").focus()
        await page.keyboard.press("Enter")
        await page.locator("#btn-analyze").click()
        await v1Picks.waitFor({timeout:90000})
        assert(requests.includes("Supreme Night"))
        assert(!requests.includes("Supreme Day"))
        await page.locator("#analysis-v2").click()
        await v2Picks.waitFor({timeout:90000})
        assert((await readCounts())["Supreme Night"] >= 800)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
        if (process.env.VERIFY_SCREENSHOT_DIR) {
          await v2Picks.scrollIntoViewIfNeeded()
          await page.screenshot({path:path.join(process.env.VERIFY_SCREENSHOT_DIR,`supreme-night-${viewport.width}.png`),animations:"disabled"})
        }

        // A failed Supreme feed cannot block an existing market or delete its cache.
        if (await changeMarket.isVisible()) await changeMarket.click()
        await page.getByRole("button",{name:"Day",exact:true}).click()
        requests.length=0
        await page.locator("#market-kalyan").click()
        await page.locator("#btn-analyze").click()
        await v2Picks.waitFor({timeout:90000})
        assert(!requests.some(name=>name.startsWith("Supreme")))
        assert.equal((await readCounts())["Supreme Day"],847)
        await page.getByRole("button",{name:"Stats",exact:true}).click()
        await page.locator(".stat-row").filter({has:page.locator(".stat-label",{hasText:/^Market$/})}).getByText("Kalyan",{exact:true}).waitFor()
        assert.deepEqual(errors,[])
        assert.deepEqual(consoleErrors,[])
        console.log(`Supreme browser verification passed at ${viewport.width}px: both markets in V1/V2, real IndexedDB rollback and existing-market isolation.`)
      } finally {await context.close()}
    }
  } finally {await browser.close()}
}

main().catch(error=>{console.error(error);process.exitCode=1})
