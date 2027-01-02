const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const assert = require("node:assert/strict")
const { histories, expected, opens } = JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"))
const url = process.env.TEST_URL || "http://localhost:3108"
async function check(browser, market, width) {
  const page = await browser.newPage({viewport:{width,height:900},serviceWorkers:"block",timezoneId:"Asia/Kolkata"})
  const now = new Date("2027-01-01T09:00:00+05:30")
  await page.clock.install({time:now})
  await page.route("**/api/scrape?**",route=>{
    const m = new URL(route.request().url()).searchParams.get("market")
    return route.fulfill({json:{market:m,panels:histories[m],scrapedAt:now.toISOString()}})
  })
  await page.route("**/api/results/board**",route=>route.fulfill({json:{data:[]}}))
  page.on("pageerror",e=>console.error(e.message))
  try {
    await page.goto(url)
    await page.locator("#tab-analysis").click()
    await page.getByRole("button",{name:"Day",exact:true}).click()
    await page.locator("#market-"+market.toLowerCase()).click()
    await page.locator("#btn-analyze").click()
    for (const side of ["open","close"]) {
      if (side==="close") {
        await page.locator(".analysis-open-result summary").click()
        await page.getByPlaceholder("e.g. 368").fill(opens[market])
        await page.locator(".picks-section").getByRole("button",{name:"Jodi Close",exact:true}).click()
      }
      const section = page.locator(".scheduled-game:visible")
      await section.locator("summary").click({timeout:20000})
      const lists = await section.locator("section").evaluateAll(nodes=>nodes.map(n=>Array.from(n.querySelectorAll("span"),s=>s.textContent)))
      assert.deepEqual(lists,expected[market+side])
      assert(await section.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
      console.log(market,side,width,"matched all 90")
      if (process.env.SCREENSHOT && side==="open") await section.screenshot({path:process.env.SCREENSHOT+market+".png"})
    }
  } catch (e) {
    console.error((await page.locator("body").innerText()).slice(-1400))
    throw e
  } finally { await page.close() }
}
async function main(){
  const browser=await chromium.launch({channel:"chrome"})
  try {
    await check(browser,"Sridevi",390)
    await check(browser,"Kalyan",1440)
  } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
