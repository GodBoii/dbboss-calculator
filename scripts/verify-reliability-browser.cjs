/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = JSON.parse(fs.readFileSync('backtest_reports/2026-10-18/reliability/source.json'))
require('../research/dp_panel_v3/ts-loader.cjs')
const { getRecordISODate } = require('../src/lib/db.ts')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')
const supreme = require('./fixtures/supreme-markets.json').markets
for (const line of require("node:zlib").gunzipSync(fs.readFileSync("backtest_reports/2026-12-25/replay.csv.gz")).toString().trim().split("\n")) {
  const [date,market,open,close] = line.split(",")
  if (market === "Supreme Day" && date < "2024-07-02") supreme[market].push([date,open,close])
}
const { ANALYSIS_MARKET_URLS } = require('../src/lib/analysis-markets.ts')
const baseURL = process.env.TEST_URL || 'http://localhost:3000'

function fixtureRow(market, day, openPanel, closePanel = '') {
  return { market, dateRangeStart:'12/10/2026', dateRangeEnd:'18/10/2026', day, openPanel, closePanel }
}

function historyFixture() {
  return Object.fromEntries(Object.keys(ANALYSIS_MARKET_URLS).map(market => {
    const history = source.markets[market] ?? supreme[market].map(row=>record(market,row))
    const rows = history.filter(row => getRecordISODate(row) < '2026-10-15')
    const yesterday = history.find(row => getRecordISODate(row) === '2026-10-15' && row.openPanel && row.closePanel)
    return [market, [...rows, yesterday ?? fixtureRow(market, 'Thursday', '123', '124')]]
  }))
}

function readSavedSnapshot(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('dbboss_v2')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['panels', 'historyVerification'])
        const panels = tx.objectStore('panels').getAll()
        const verification = tx.objectStore('historyVerification')
        const markets = verification.getAllKeys()
        const checks = verification.getAll()
        tx.oncomplete = () => resolve({ panels:panels.result, checks:Object.fromEntries(markets.result.map((market, index) => [market, checks.result[index]])) })
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  })
}

async function main() {
  const browser = await chromium.launch({headless:true,channel:process.env.TEST_BROWSER_CHANNEL || 'chrome'})
  try {
    for(const viewport of [{width:390,height:844},{width:1440,height:1000}]) {
      const context = await browser.newContext({viewport,timezoneId:'America/Los_Angeles',serviceWorkers:'block'})
      const page = await context.newPage()
      const errors=[], requested=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.addInitScript(() => {
        window.historyActivity = { writes:0, panelPuts:[], failMarket:null }
        const transact = IDBDatabase.prototype.transaction
        IDBDatabase.prototype.transaction = function (...args) {
          if (this.name === 'dbboss_v2' && args[1] === 'readwrite' && [args[0]].flat().some(name=>['panels','historyVerification'].includes(name))) window.historyActivity.writes++
          return Reflect.apply(transact, this, args)
        }
        const put = IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put = function (row, ...rest) {
          if (this.name === 'panels') {
            if (row.market === window.historyActivity.failMarket) throw new DOMException('Simulated full storage', 'QuotaExceededError')
            window.historyActivity.panelPuts.push(row.id)
          }
          return Reflect.apply(put, this, [row, ...rest])
        }
      })
      const fixture = historyFixture()
      const board = new Map()
      let now, failMarket=null, delay=0
      const setTime = async time => {
        now = new Date(time)
        await page.clock.setFixedTime(now)
      }
      await setTime('2026-10-16T10:30:00+05:30')
      const publish = (market, openPana, closePana = null) => board.set(market, {
        slug:market.toLowerCase().replaceAll(' ','-'), marketDate:'2026-10-16', resultDate:'2026-10-16',
        source:'dpboss-boston', verified:true, status:closePana ? 'closed' : 'open',
        openPana, closePana, updatedAt:now.toISOString(),
      })
      await page.route('https://api.cloudsoft.one/**',route=>route.fulfill({json:{results:[]}}))
      await page.route('https://sattamatkaapi.live/api/results/board', route => route.fulfill({
        headers:{'access-control-allow-origin':'*'},json:{data:[...board.values()]},
      }))
      await page.route('**/api/scrape?**',async route=>{
        if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
        const market=new URL(route.request().url()).searchParams.get('market')
        requested.push(market)
        if(market===failMarket)return route.fulfill({status:502,json:{error:'Deliberate source outage'}})
        return route.fulfill({json:{market,panels:fixture[market],scrapedAt:now.toISOString()}})
      })
      await page.goto(baseURL)
      // Inject the real legacy IndexedDB conflict, not a mocked storage API.
      await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('dbboss_v2',1);req.onupgradeneeded=()=>{const store=req.result.createObjectStore('panels',{keyPath:'id'});store.createIndex('market','market');store.createIndex('savedAt','savedAt')};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
        await new Promise((resolve,reject)=>{const tx=db.transaction('panels','readwrite');const store=tx.objectStore('panels');for(const [id,openPanel] of [['legacy-a','478'],['legacy-b','123']])store.put({id,market:'Madhur Day',dateRangeStart:'24/06/2024',dateRangeEnd:'30/06/2024',day:'Monday',openPanel,closePanel:'569',openSutta:9,closeSutta:0,jodi:'90',savedAt:0});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close()
      })
      await page.locator('#tab-analysis').click()
      await page.getByRole('button',{name:'Night',exact:true}).click()
      await page.locator('#market-main-bazar').click()
      const analyze = async () => {
        requested.length=0
        await page.evaluate(() => { window.historyActivity.writes=0;window.historyActivity.panelPuts=[] })
        const start = performance.now()
        await page.locator('#btn-analyze').click()
        const ready = page.getByRole('heading',{name:'Sutta rankings'})
        const failure = page.locator('.error-msg')
        await ready.or(failure).waitFor({timeout:25000})
        assert.equal(await failure.count(),0,await failure.allTextContents())
        return Math.round(performance.now() - start)
      }
      const activity = () => page.evaluate(() => window.historyActivity)
      const cold = await analyze()
      assert.deepEqual([...requested].sort(),Object.keys(ANALYSIS_MARKET_URLS).sort())
      assert.equal((await readSavedSnapshot(page)).panels.some(row => row.id.startsWith('legacy-')),false)
      const rankings = page.getByRole('list',{name:'Open Sutta'}).getByRole('listitem')
      const coldRanks = await rankings.allTextContents()
      assert.equal(coldRanks.length,10)
      const warm = await analyze()
      assert.deepEqual(requested,[])
      assert.equal((await activity()).writes,0)
      assert.deepEqual(await rankings.allTextContents(),coldRanks)
      await page.reload()
      await page.locator('#tab-analysis').click()
      await page.getByRole('button',{name:'Night',exact:true}).click()
      await page.locator('#market-main-bazar').click()
      await analyze()
      assert.deepEqual(requested,[])
      assert.equal((await activity()).writes,0)

      // Night analysis checks a due day-market result. An unavailable result is
      // visible, and an immediate repeat does not hit the chart again.
      await setTime('2026-10-16T11:46:00+05:30')
      await analyze()
      assert.deepEqual(requested,['Sridevi'])
      assert.deepEqual((await activity()).panelPuts,[])
      await page.getByText(/Sridevi Open for 2026-10-16 is pending.*IST/).waitFor()
      await analyze()
      assert.deepEqual(requested,[])
      assert.equal((await activity()).writes,0)
      let openObservedAt
      for (const [time, closePanel] of [['11:46:25',''],['12:24:00','124']]) {
        await setTime(`2026-10-16T${time}+05:30`)
        publish('Sridevi','123',closePanel || null)
        fixture.Sridevi = [...fixture.Sridevi.filter(row => getRecordISODate(row) < '2026-10-16'),
          fixtureRow('Sridevi','Friday','123',closePanel)]
        await analyze()
        assert.deepEqual(requested,['Sridevi'])
        assert.deepEqual((await activity()).panelPuts,['Sridevi|2026-10-16'])
        const updated = (await readSavedSnapshot(page)).panels.find(row => row.id === 'Sridevi|2026-10-16')
        assert.equal(updated.closePanel,closePanel)
        if (!closePanel) openObservedAt = now.getTime()
        assert.equal(updated.openObservedAt,openObservedAt)
        assert.equal(updated.closeObservedAt,closePanel ? now.getTime() : undefined)
      }
      await page.getByText('Result availability',{exact:false}).click()
      await page.locator('.analysis-availability li').filter({has:page.getByText('Sridevi',{exact:true})})
        .getByText('Open Confirmed · Close Confirmed',{exact:true}).waitFor()
      assert.equal(await page.locator('.analysis-availability li').count(),14)
      if (process.env.VERIFY_SCREENSHOT_DIR) {
        await page.locator('.analysis-availability').screenshot({path:require('node:path').join(process.env.VERIFY_SCREENSHOT_DIR,`dbboss-availability-${viewport.width}.png`)})
      }
      assert.equal(await page.getByText(/Sridevi Open for 2026-10-16 is pending/).count(),0)
      await page.getByRole('button',{name:'Copy Sutta / Jodi',exact:true}).click()
      assert.equal(await page.getByLabel('Top count',{exact:true}).inputValue(),'5')
      await page.getByRole('button',{name:'Increase count'}).click()
      await page.waitForFunction(()=>document.querySelector('.copy-count-input')?.value==='6')
      await page.locator('.analysis-open-result summary').click()
      await page.getByPlaceholder('e.g. 368').fill('000')
      await page.waitForFunction(()=>!document.body.textContent.includes('Updating V2'))
      await page.locator('.analysis-settings summary').click()
      await page.locator('#analysis-v1').click()
      await page.locator('.analysis-method > summary').click()
      await page.locator('.confidence-badge').first().waitFor()
      assert.equal(await page.getByText('Panel@30',{exact:false}).count(),0)
      await setTime('2026-10-16T13:41:00+05:30')
      publish('Time Bazar','123')
      fixture['Time Bazar'].push(fixtureRow('Time Bazar','Friday','123'))
      const priorFailure = (await readSavedSnapshot(page)).checks['Madhur Day']
      failMarket='Madhur Day'
      await page.locator('#btn-analyze').click()
      await page.locator('.error-title').waitFor()
      const before=await readSavedSnapshot(page)
      assert.equal(before.checks['Madhur Day'],priorFailure)
      assert.equal(before.panels.find(row => row.id === 'Time Bazar|2026-10-16').openPanel,'123')
      failMarket=null
      await page.evaluate(() => {window.historyActivity.failMarket='Kalyan'})
      fixture.Kalyan = [...fixture.Kalyan.slice(0,-1), {...fixture.Kalyan.at(-1),openPanel:'000'}]
      fixture['Madhur Day'] = [...fixture['Madhur Day'].slice(0,-1), {...fixture['Madhur Day'].at(-1),openPanel:'000'}]
      // Expire every market since Refresh is hidden after an error.
      await setTime('2026-10-16T18:40:00+05:30')
      await page.locator('#btn-analyze').click()
      await page.locator('.error-msg').filter({hasText:'Simulated full storage'}).waitFor()
      assert.deepEqual(await readSavedSnapshot(page),before,'Panels and verification times must roll back together')
      await page.evaluate(() => {window.historyActivity.failMarket=null})
      failMarket=null;delay=250
      await page.getByRole('button',{name:'Change market',exact:true}).click()
      await page.locator('#btn-analyze').click()
      await page.getByRole('button',{name:'Day',exact:true}).click()
      await page.locator('#market-kalyan').click()
      await page.locator('#btn-analyze').click()
      await page.getByRole('heading',{name:'Sutta rankings'}).waitFor({timeout:25000})
      await page.getByRole('button',{name:'Stats',exact:true}).click()
      await page.locator('.stat-row').filter({has:page.locator('.stat-label',{hasText:/^Market$/})}).getByText('Kalyan',{exact:true}).waitFor()
      assert.equal(await page.locator('.error-title').count(),0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false)
      assert.deepEqual(errors,[])
      if(process.env.VERIFY_SCREENSHOT_DIR)await page.screenshot({path:require('node:path').join(process.env.VERIFY_SCREENSHOT_DIR,`dbboss-reliability-${viewport.width}.png`)})
      await context.close()
      console.log(`Browser reliability passed at ${viewport.width}px. First picks ${cold} ms cold, ${warm} ms warm. Warm Analyze used zero chart requests and history writes.`)
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
