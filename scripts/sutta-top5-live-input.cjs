/* Collect the same chart inputs and V2 rankings used by Analysis. */
require("../research/dp_panel_v3/ts-loader.cjs")
const { ANALYSIS_MARKET_URLS, POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { buildCombinedAnalysis, priorHistory } = require("../src/lib/combined-prediction.ts")
const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
const { buildOpenSuttaRanking } = require("../src/lib/sutta-model/production.ts")
const { calculateSutta, ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { fetchIndependentChartRows } = require("../src/lib/panel-history-supplement.ts")
const { getRecordISODate, normalizeRecords } = require("../src/lib/db.ts")
const { indiaISODate } = require("../src/lib/india-time.ts")
const { nextExpectedMarketDate } = require("../src/lib/market-history-freshness.ts")
const { MARKET_TIMINGS, RESULT_CHECK_TIMINGS } = require("../src/lib/market-schedule.ts")
const { boardConfirmsLiveResult, readResultBoard } = require("../src/lib/result-availability.ts")
const DAY_MS = 86_400_000
const LEAD_MINUTES = 10
const legalPanels = new Set(ALL_PANELS)

function independentOpen(rows, date, declaration) {
  if (declaration?.kind !== "reported" || declaration.date !== date || declaration.close !== null) return null
  const dated = (rows ?? []).filter(row => row.resultDate === date)
  if (dated.length !== 1) return null
  const { panOpen, panClose, bracket } = dated[0]
  if (panOpen !== declaration.open || !legalPanels.has(panOpen) || (panClose != null && panClose !== "")
    || String(bracket) !== String(calculateSutta(panOpen))) return null
  return { openPanel: panOpen, closePanel: "" }
}

// The app can use a verified, dated declaration while today's chart is still absent.
function gameOpen(date, declaration, independentRows) {
  if (declaration?.kind !== "reported" || declaration.date !== date ||
      declaration.close !== null || !legalPanels.has(declaration.open)) return null
  if (independentRows?.some(r => r.resultDate === date)) {
    return independentOpen(independentRows, date, declaration)
  }
  return { openPanel: declaration.open, closePanel: "" }
}

function entryWindow(market, date, phase, now, row, board, allowEarlyChart = false, game = false) {
  const target = Date.parse(`${date}T00:00:00+05:30`)
  const today = indiaISODate(now)
  const tomorrow = indiaISODate(new Date(now.getTime() + DAY_MS))
  const previous = indiaISODate(new Date(now.getTime() - DAY_MS))
  const timing = RESULT_CHECK_TIMINGS[market]
  const fitted = MARKET_TIMINGS[market]
  const side = phase === "pre" ? "openMinutes" : "closeMinutes"
  // Game sends follow the published timetable. Retain the earlier cutoff for research registrations.
  const publication = game ? timing[side] : Math.min(timing[side], fitted[side])
  const cutoff = target + (publication - LEAD_MINUTES) * 60_000
  if (now.getTime() >= cutoff) return null
  if (phase === "pre") {
    const earlyChart = allowEarlyChart && now.getTime() < target + 6 * 60 * 60_000
    if ((date !== today && date !== tomorrow) || row || (!board.has(market) && !earlyChart)) return null
    const declaration = board.get(market)
    if (declaration?.date === date && declaration.kind === "reported") return null
  } else {
    if ((date !== today && date !== previous) || !row?.openPanel || row.closePanel
      || !boardConfirmsLiveResult(board, market, date, { openPanel: row.openPanel, closePanel: null })) return null
  }
  return new Date(cutoff).toISOString()
}

async function workerChart(market, pathname) {
  const signal = AbortSignal.timeout(20000)
  try {
    const { assembleChart } = require("../src/lib/assemble-chart.ts")
    const direct = AbortSignal.timeout(9000)
    const independent = fetchIndependentChartRows(market, { signal: direct }).catch(() => null)
    const response = await fetch("https://dpbossss.com" + pathname, { signal: direct, redirect: "manual", cache: "no-store" })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error("chart HTTP " + response.status)
    }
    const { panels, audit } = await assembleChart(await response.text(), market, pathname, independent, direct)
    if (!panels.length) throw Error("empty chart")
    return { records: normalizeRecords(panels, market, Date.now()),
      independentIdentityAccepted: audit.independentSupplement?.identityAccepted === true }
  } catch (primary) {
    // The links.txt host can time out from Ubuntu. The deployed scraper resolves
    // its current destination without following a Location supplied to the bot.
    const query = new URLSearchParams({ market, url: "https://dpbossss.boston" + pathname })
    try {
      const response = await fetch("https://dbboss-calculator.vercel.app/api/scrape?" + query,
        { signal, redirect: "error", cache: "no-store" })
      if (!response.ok) throw Error("HTTP " + response.status)
      const body = await response.json()
      const timestamp = Date.parse(body.scrapedAt)
      if (body.market !== market || !body.panels?.length || !Number.isFinite(timestamp)
        || Math.abs(Date.now() - timestamp) > 60000) throw Error("invalid or stale chart")
      const records = normalizeRecords(body.panels, market, timestamp)
      console.warn(market + ": using chart fallback after " + primary.message)
      return { records, independentIdentityAccepted: body.historySources?.independentSupplement?.identityAccepted === true }
    } catch (backup) {
      throw Error(market + ": " + primary.message + ", chart fallback: " + backup.message, { cause: backup })
    }
  }
}

async function readChart(market, url) {
  if (process.env.V2_TEST_GROUP && Object.hasOwn(ANALYSIS_MARKET_URLS, market) && url === ANALYSIS_MARKET_URLS[market]) {
    return workerChart(market, new URL(url).pathname)
  }
  const { NextRequest } = require("next/server")
  const { GET: scrape } = require("../src/app/api/scrape/route.ts")
  const query = new URLSearchParams({ market, url })
  const response = await scrape(new NextRequest(`http://localhost/api/scrape?${query}`))
  const body = await response.json()
  if (!response.ok || !body.panels?.length) throw new Error(`${market}: ${body.error ?? "missing chart"}`)
  return {
    records: normalizeRecords(body.panels, market, Date.parse(body.scrapedAt)),
    independentIdentityAccepted: body.historySources?.independentSupplement?.identityAccepted === true,
  }
}

// Share only simultaneous reads. A later attempt must observe a newly published result.
const inFlight = new Map()
function sharedChart(market, url) {
  if (!inFlight.has(market)) {
    inFlight.set(market, readChart(market,url).finally(() => inFlight.delete(market)))
  }
  return inFlight.get(market)
}

function gameCharts(market, fetchChart = sharedChart) {
  if (!Object.hasOwn(ANALYSIS_MARKET_URLS,market)) throw Error("Unknown game market")
  const names = new Set([...POOLED_ANALYSIS_MARKETS, market])
  return loadCharts(false, fetchChart, Object.fromEntries([...names].map(name=>[name,ANALYSIS_MARKET_URLS[name]])))
}

async function loadCharts(allowPartial, fetchChart = readChart, urls = ANALYSIS_MARKET_URLS) {
  const markets = Object.entries(urls)
  const pending = markets.map(async ([market, url]) => [market, await fetchChart(market, url)])
  if (!allowPartial) return { sources: Object.fromEntries(await Promise.all(pending)), unavailable: [] }
  const settled = await Promise.allSettled(pending)
  const sources = Object.fromEntries(settled.flatMap(result => result.status === "fulfilled" ? [result.value] : []))
  const unavailable = markets.map(([market]) => market).filter(market => !Object.hasOwn(sources, market))
  if (!Object.keys(sources).length) throw new Error("No verified outcome charts could be loaded.")
  return { sources, unavailable }
}

async function liveInput(mode, target, panelStudy = false, earlyPreOpen = panelStudy, includeNative = false,
  useIndependentOpen = false, includePresentDigits = false, compareOpenAbsence = false, includeCloseAbsence = false,
  gameMarket = null, scheduled = false) {
  const { sources, unavailable } = gameMarket ? await gameCharts(gameMarket) : await loadCharts(mode === "outcomes-partial")
  const histories = Object.fromEntries(Object.entries(sources).map(([market, source]) => [market, source.records]))
  const charts = Object.fromEntries(Object.entries(histories).filter(([name]) => !gameMarket || name === gameMarket).map(([market, records]) => [
    market, records.map(row => [getRecordISODate(row), row.openPanel, row.closePanel]),
  ]))
  if (mode === "outcomes") return { charts, capturedAt: new Date().toISOString() }
  if (mode === "outcomes-partial") return { charts, unavailable, capturedAt: new Date().toISOString() }
  const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  if (!board.size && !(earlyPreOpen && mode === "pre")) throw new Error("A dated result board is required for forecast registration.")
  const forecasts = []
  const observedRows = new Map()
  const skipped = {}
  const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, histories[name]]))
  for (const [market, records] of Object.entries(histories)) {
    if (gameMarket && market !== gameMarket) continue
    const primaryRow = records.find(item => getRecordISODate(item) === target)
    const declaration = board.get(market)
    let row = primaryRow
    if (!row && useIndependentOpen && mode === "known" && (gameMarket || sources[market].independentIdentityAccepted)
      && declaration?.kind === "reported" && declaration.date === target && declaration.close === null) {
      const rows = sources[market].independentIdentityAccepted
        ? await fetchIndependentChartRows(market, { fromDate: target, throughDate: target }).catch(() => null) : null
      row = gameMarket ? gameOpen(target, declaration, rows) : independentOpen(rows, target, declaration)
    }
    const cutoff = entryWindow(market, target, mode, new Date(), row, board, earlyPreOpen, !!gameMarket)
    const latestComplete = charts[market].findLast(([date, open, close]) => date < target && open && close)?.[0]
    const oldestRecent = indiaISODate(new Date(Date.parse(`${target}T00:00:00+05:30`) - 3 * DAY_MS))
    const priorResult = declaration?.kind === "reported" && declaration.date < target ? declaration : null
    const chartAgrees = !priorResult || charts[market].some(([date, open, close]) =>
      date === priorResult.date && open === priorResult.open && close === priorResult.close)
    if (!cutoff || !chartAgrees || nextExpectedMarketDate(records, target) !== target
      || !latestComplete || latestComplete < oldestRecent) {
      skipped[market] = "Outside the verified phase window, inactive weekday, or stale chart"
      continue
    }
    const openPanel = mode === "known" ? row.openPanel : null
    const date = new Date(`${target}T12:00:00+05:30`)
    const options = { includeLegacyPanelShortlists: panelStudy, includePanelProbabilities: panelStudy || includeCloseAbsence,
      ...(includeCloseAbsence && { closePresentPolicy: 'baseline' }) }
    const result = buildCombinedAnalysis(market, records, pool, date, null, openPanel, options)
    if (result.status !== "ready" || result.targetDate !== target ||
        (gameMarket && openPanel && result.prediction.declaredOpenPanel !== openPanel)) {
      skipped[market] = "Production ranking unavailable for target date"
      continue
    }
    const digits = side => result[side].suttas.map(pick => pick.sutta)
    const rankings = mode === "pre"
      ? { open: digits("open"), close_pre: digits("close") }
      : { close_known: digits("close") }
    const before = panelStudy && mode === "known"
      ? buildCombinedAnalysis(market, records.filter(item => getRecordISODate(item) < target), pool, date, null, null, options)
      : null
    if (before && before.status !== "ready") {
      skipped[market] = "Before-Open comparison ranking unavailable"
      continue
    }
    const panelLists = panelStudy ? Object.fromEntries(Object.keys(rankings).map(channel => {
      const side = channel === "open" ? "open" : "close"
      const { panelExperts } = require("./panel-top40-experts.cjs")
      const { weekdayWithinSutta } = require("./panel-top40-within-sutta.cjs")
      const { rankBandOpen, rankBandDp } = require("./panel-top40-rank-band.cjs")
      const { absenceGuidance } = require("./panel-top40-digit-guidance.cjs")
      const experts = panelExperts(result, side, market, { ...pool, [market]: records })
      const legacy60 = result.prediction.combinedPanelShortlist[side]
      const production40 = result.prediction.panelShortlist40[side]
      return [channel, {
        experts,
        weekdaySutta40: side === "open" ? weekdayWithinSutta(result, market, histories, experts) : undefined,
        rankBand40: side === "open" ? rankBandOpen(result.open.panelProbabilities, result.prediction.panelShortlist40.open, target) : undefined,
        dpRankBand20: channel === "close_known" ? rankBandDp(result.close.panelProbabilities, legacy60.slice(40), legacy60.slice(0, 10), target) : undefined,
        openPanel,
        production40,
        absenceGuidance: absenceGuidance(channel, target, market, result[side].panelProbabilities, production40, legacy60),
        legacy60,
        fitted60: side === "close" ? result.prediction.fittedCloseShortlist ?? null : null,
        full40: result[side].rankedPanels.slice(0, 40).map(pick => pick.panel),
        before40: before?.prediction.panelShortlist40.close ?? null,
      }]
    })) : undefined
    const nativeOpen = includeNative
      ? buildOpenSuttaRanking([], {}, records, market, date).map(pick => pick.sutta) : undefined
    observedRows.set(market, row)
    const evidence = row && !primaryRow ? "dated-board-and-verified-independent-chart"
      : board.has(market) ? "dated-board-and-chart" : "early-pre-open-chart"
    const presentDigits = includePresentDigits
      ? Object.fromEntries(Object.keys(rankings).map(channel => [channel, result[channel === 'open' ? 'open' : 'close'].presentDigits]))
      : undefined
    let absenceComparison
    if (compareOpenAbsence && mode === 'pre') {
      const original = buildCombinedAnalysis(market, records, pool, date, null, null, { ...options, openAbsencePolicy: 'baseline' })
      if (original.status !== 'ready' || original.targetDate !== target) {
        skipped[market] = 'Original V2 absence pick is unavailable'
        continue
      }
      absenceComparison = { v2: original.open.absentDigits, challenger: result.open.absentDigits }
    }
    const closeAbsence = includeCloseAbsence && mode === 'known'
      ? { baseline: result.close.absentDigits, distribution: result.close.panelProbabilities } : undefined
    if (gameMarket) {
      const side = mode === "pre" ? "open" : "close"
      const picks = result[side]
      const forecast = { market, date: target, side, cutoff, suttas: digits(side),
        present: picks.presentDigits, absent: picks.absentDigits, dp: picks.dpPicks.map(p => p.panel), panels: picks.rankedPanels.map(p => p.panel) }
      forecasts.push(scheduled ? scheduledPanels(forecast, pool, openPanel) : forecast)
      continue
    }
    forecasts.push({ market, date: target, cutoff, openPanel, rankings, panelLists, nativeOpen, evidence,
      presentDigits, absenceComparison, closeAbsence })
  }
  const latestBoard = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  const capturedAt = new Date().toISOString()
  const stillEligible = forecasts.filter(row => {
    const chartRow = observedRows.get(row.market)
    if (entryWindow(row.market, target, mode, new Date(capturedAt), chartRow, latestBoard, earlyPreOpen, !!gameMarket)) return true
    skipped[row.market] = "Phase window could no longer be verified at registration"
    return false
  })
  return { capturedAt, charts, forecasts: stillEligible, skipped }
}

if (require.main === module) {
  const [mode, target, ...flags] = process.argv.slice(2)
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(target ?? "")
    && new Date(`${target}T00:00:00Z`).toISOString().slice(0, 10) === target
  if (!["pre", "known", "outcomes", "outcomes-partial"].includes(mode) || (["pre", "known"].includes(mode) && !validDate)
    || flags.some(flag => mode !== "pre" || !["--early-chart", "--native-open"].includes(flag))) {
    throw new Error("Usage: node scripts/sutta-top5-live-input.cjs (pre|known) YYYY-MM-DD [--early-chart] [--native-open] | outcomes | outcomes-partial")
  }
  liveInput(mode, target, false, flags.includes("--early-chart"), flags.includes("--native-open"), mode === "known").then(value => console.log(JSON.stringify(value))).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

// July 4 – December 25 replay in backtest_reports/2026-12-25/bot-panels.md.
// Unlisted combinations (including ties) retain the scheduled V2 order.
const v1Routes = {
  Sridevi: ["closeSP", "closeDP"],
  "Time Bazar": ["openDP"],
  "Rajdhani Day": ["closeSP"],
  Kalyan: ["openSP"],
  "Sridevi Night": ["openSP", "closeSP", "closeDP"],
  "Kalyan Night": ["closeDP"],
  "Milan Night": ["openSP", "closeSP"],
  "Rajdhani Night": ["openDP"],
  "Main Bazar": ["openSP", "closeDP"],
}

function scheduledPanels(row, pool, knownOpenPanel) {
  const { market, date, side } = row
  const routes = v1Routes[market] ?? []
  const sp = routes.includes(side + "SP")
  const dp = routes.includes(side + "DP")
  if (!sp && !dp) return row
  const prior = Object.fromEntries(Object.entries(pool).map(([name, records]) => [name, priorHistory(records, date)]))
  const v1 = analyzeMarket(market, prior[market], prior, new Date(date + "T12:00:00+05:30"), { knownOpenPanel })
  if (!v1 || v1.declaredOpenPanel !== knownOpenPanel) throw Error("V1 forecast unavailable for " + market)
  function top30(picks, digits) {
    const panels = picks.map(p => p.panel)
    if (panels.length !== 30 || new Set(panels).size !== 30 ||
        panels.some(p => !legalPanels.has(p) || new Set(p).size !== digits)) throw Error("Invalid V1 panel list")
    return panels
  }
  const singles = sp ? top30(v1.spPanelPicks[side], 3) : []
  const doubles = dp ? top30(v1[side + "DpPicks"], 2) : []
  // ticket() takes 20 preferred doubles then fills from the full order.
  // Prefix all 30 so it also takes V1 ranks 21–30. Unused V2 singles fill SP block two.
  return { ...row, dp: dp ? doubles.slice(0, 20) : row.dp,
    panels: [...new Set([...singles, ...doubles, ...row.panels])] }
}

async function gameForecast({ market, date, side }, scheduled = false) {
  const input = await liveInput(side === "open" ? "pre" : "known", date, false, false, false,
    true, false, false, false, market, scheduled)
  return input.forecasts[0] ?? null
}

module.exports = { entryWindow, independentOpen, liveInput, loadCharts, gameForecast, scheduledPanels, readChart, gameOpen, gameCharts, sharedChart }
