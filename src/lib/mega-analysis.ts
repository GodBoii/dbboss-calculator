import { buildAbsentDigitsPredictionFromPanels } from "./absent-digits"
import { completedDrawOn, historyBeforeDraw, offsetDrawDate } from "./analysis-draw"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { buildCombinedAnalysis } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { indiaNoon } from "./india-time"
import { analysisMarketDate, nextExpectedMarketDate } from "./market-history-freshness"
import { bestAppearanceDigit, predictAdaptiveOpenDigit } from "./one-digit-open"
import { analyzeMarket, buildContextFromResult, computeJodiAnalysis } from "./predictor"
import { improveJodiClosePicks } from "./predictor/jodi-close-picks"
import { calculateSutta, getPanelKind, isTriple } from "./predictor/panel-utils"
import { buildPresentDigitsPredictionFromPanels } from "./present-digits"
import { buildCloseSuttaRanking, buildJodis, buildOpenSuttaRanking, v1TopFiveRanking } from "./sutta-model/production"
import { suttaRanking } from "./sutta-model/top5"

type Histories = Record<string, PanelRecord[]>
type Metric = "Sutta" | "Panels" | "Come" | "Avoid" | "Type" | "SP" | "DP" | "Jodi" | "Shortlist" | "Single"
type Phase = "Open" | "Close" | "Jodi Close" | "Grid"
type Forecast = { phase: Phase; metric: Metric; v1: string[] | null; v2: string[] }
type Score = { v1: number; v2: number; total: number }

export function scorePick(metric: Metric, picks: string[], panel: string): boolean | null {
  if (metric === "Jodi" || metric === "Panels" || metric === "Shortlist") return picks.includes(panel)
  if (metric === "Sutta") return picks.includes(String(calculateSutta(panel)))
  if (metric === "Come" || metric === "Single") return picks.every(digit => panel.includes(digit))
  if (metric === "Avoid") return picks.every(digit => !panel.includes(digit))
  if (isTriple(panel)) return null
  const kind = getPanelKind(panel)
  if (metric === "Type") return picks.includes(kind)
  return kind === metric ? picks.includes(panel) : null
}

export function winner(score: Score) {
  return score.total === 0 ? null : score.v1 > score.v2 ? "V1" : "V2"
}

const panels = (picks: { panel: string }[]) => picks.map(p => p.panel)
const digits = (picks: { sutta: number }[]) => picks.map(p => String(p.sutta))

// The single-digit model replays overlapping 60-day windows. Reuse only within
// one immutable chart batch and the same set of input markets.
type DigitCache = Map<string, number[] | null>

function singleOpen(market: string, target: string, prior: Histories, probabilities: number[], cache: DigitCache) {
  const pool = Object.keys(prior).join("|")
  return predictAdaptiveOpenDigit(market, target, probabilities, prior, (name, date) => {
    const key = [pool, name, date].join(":")
    const saved = cache.get(key)
    if (saved !== undefined) return saved
    const earlier = historyBeforeDraw(prior, date)
    const replay = buildCombinedAnalysis(name, earlier[name], earlier, indiaNoon(date), null, null,
      { panelPolicy: "baseline", includeDigitProbabilities: true })
    const values = replay.status === "ready" ? replay.open.appearanceProbabilities ?? null : null
    cache.set(key, values)
    return values
  })
}

export function forecastDraw(market: string, prior: Histories, target: string, declared: string | null, cache: DigitCache | null = null) {
  const date = indiaNoon(target)
  const rows = prior[market]
  const v1 = analyzeMarket(market, rows, prior, date)
  const options = { suttaCount: 5, includePanelTypeForecast: true, includeDigitProbabilities: cache !== null }
  const v2 = buildCombinedAnalysis(market, rows, prior, date, null, null, options)
  if (v2.status !== "ready") throw new Error(v2.reason)
  const come = buildPresentDigitsPredictionFromPanels(market, rows, date)
  const avoid = buildAbsentDigitsPredictionFromPanels(market, rows, date)
  if (!v1?.spPanelPicks || !come || !avoid) throw new Error("Incomplete V1 inputs.")

  const open = buildOpenSuttaRanking(v1.openPicks, v1.openSuttaDroughts, rows, market, date, prior)
  const close = buildCloseSuttaRanking(v1.closePicks, v1.closeSuttaDroughts, rows, market, null, prior, date)
  const first = {
    open: v1TopFiveRanking("open", market, open, rows, prior, date, false).slice(0, 5),
    close: v1TopFiveRanking("close", market, close, rows, prior, date, false).slice(0, 5),
  }
  const second = { open: suttaRanking(v2.open, 5).slice(0, 5), close: suttaRanking(v2.close, 5).slice(0, 5) }
  const forecasts: Forecast[] = []
  for (const side of ["open", "close"] as const) {
    const phase = side === "open" ? "Open" : "Close"
    const type = v2[side].panelType
    const additional = v2.prediction.additionalPanelPicks?.[side]
    const dp = side === "open" ? v1.openDpPicks : v1.closeDpPicks
    const probabilities = v2[side].appearanceProbabilities
    const shortlist = v2.prediction.panelShortlist40?.[side]
    if (shortlist) forecasts.push({ phase, metric: "Shortlist", v1: null, v2: shortlist })
    if (cache && probabilities) {
      const digit = side === "open" ? singleOpen(market, target, prior, probabilities, cache) : bestAppearanceDigit(probabilities)
      forecasts.push({ phase, metric: "Single", v1: null, v2: [String(digit)] })
    }
    forecasts.push(
      { phase, metric: "Sutta", v1: digits(first[side]), v2: digits(second[side]) },
      { phase, metric: "Panels", v1: panels(side === "open" ? v1.openPanelPicks : v1.closePanelPicks), v2: panels(v2[side].panelPicks) },
      { phase, metric: "Come", v1: come[side].predictedDigits.map(String), v2: v2[side].presentDigits.map(String) },
      { phase, metric: "Avoid", v1: avoid[side].candidateAvoidDigits.map(String), v2: v2[side].absentDigits.map(String) },
      { phase, metric: "SP", v1: panels(v1.spPanelPicks[side]), v2: panels(additional?.sp ?? v2[side].spPicks) },
      { phase, metric: "DP", v1: panels(dp.slice(0, 20)), v2: panels(additional?.dp ?? v2[side].dpPicks) },
    )
    if (type) forecasts.push({ phase, metric: "Type", v1: [(side === "open" ? v1.openKindPrediction : v1.closeKindPrediction).predictedKind], v2: [type.favored] })
  }
  forecasts.push({ phase: "Grid", metric: "Jodi", v1: buildJodis(first.open, first.close), v2: buildJodis(second.open, second.close) })
  if (declared) {
    const sutta = calculateSutta(declared)
    const adjusted = buildCombinedAnalysis(market, rows, prior, date, null, declared, options)
    if (adjusted.status !== "ready") throw new Error(adjusted.reason)
    const jodi = improveJodiClosePicks(computeJodiAnalysis(sutta, declared, rows, buildContextFromResult(v1),
      v1.closeDpKindContext, { includeFullPanelOrder: true }), market, rows, prior, date)
    const ranking = buildCloseSuttaRanking(jodi.adjustedClosePicks, v1.closeSuttaDroughts, rows, market, sutta, prior, date)
    const five = v1TopFiveRanking("close", market, ranking, rows, prior, date, true, declared)
    const additional = adjusted.prediction.additionalPanelPicks?.close
    const shortlist = adjusted.prediction.panelShortlist40?.close
    if (shortlist) forecasts.push({ phase: "Jodi Close", metric: "Shortlist", v1: null, v2: shortlist })
    if (adjusted.close.panelType) forecasts.push({ phase: "Jodi Close", metric: "Type",
      v1: [jodi.kindPrediction.predictedKind], v2: [adjusted.close.panelType.favored] })
    forecasts.push(
      { phase: "Jodi Close", metric: "Sutta", v1: digits(five.slice(0, 5)), v2: digits(suttaRanking(adjusted.close, 5).slice(0, 5)) },
      { phase: "Jodi Close", metric: "Panels", v1: panels(jodi.adjustedClosePanelPicks), v2: panels(adjusted.close.panelPicks) },
      { phase: "Jodi Close", metric: "Come", v1: come.close.predictedDigits.map(String), v2: adjusted.close.presentDigits.map(String) },
      { phase: "Jodi Close", metric: "Avoid", v1: avoid.close.candidateAvoidDigits.map(String), v2: adjusted.close.absentDigits.map(String) },
      { phase: "Jodi Close", metric: "SP", v1: null, v2: panels(additional?.sp ?? adjusted.close.spPicks) },
      { phase: "Jodi Close", metric: "DP", v1: panels(jodi.adjustedCloseDpPicks.slice(0, 20)), v2: panels(additional?.dp ?? adjusted.close.dpPicks) },
    )
  }
  return forecasts
}

export function analyzeMegaMarket(market: string, histories: Histories, now: Date,
  progress: (done: number, total: number) => void, cache: DigitCache | null = new Map()) {
  const rows = histories[market]
  const today = analysisMarketDate(market, now, rows)
  const target = nextExpectedMarketDate(rows, today, !!completedDrawOn(rows, today))
  const declared = rows.find(row => getRecordISODate(row) === target)?.openPanel || null
  const pool = Object.fromEntries([...new Set([...POOLED_ANALYSIS_MARKETS, market])].map(name =>
    [name, histories[name].filter(row => row.openPanel && row.closePanel)]))
  const start = offsetDrawDate(target, -28)
  const draws = pool[market].flatMap(row => {
    const date = getRecordISODate(row)
    return date && date >= start && date < target ? [{ date, row }] : []
  })
  const scores = new Map<string, Score>()
  progress(0, draws.length)
  const live = forecastDraw(market, historyBeforeDraw(pool, target), target, declared, cache)
  for (const [index, { date, row }] of draws.entries()) {
    const prior = historyBeforeDraw(pool, date)
    if (prior[market].length >= 180) {
      for (const pick of forecastDraw(market, prior, date, declared ? row.openPanel : null, cache)) {
        const actual = pick.phase === "Grid" ? row.jodi : pick.phase === "Open" ? row.openPanel : row.closePanel
        const one = pick.v1 ? scorePick(pick.metric, pick.v1, actual) : false
        const two = scorePick(pick.metric, pick.v2, actual)
        if (one === null || two === null) continue
        const key = pick.phase + pick.metric
        const score = scores.get(key) ?? { v1: 0, v2: 0, total: 0 }
        score.v1 += Number(one)
        score.v2 += Number(two)
        score.total++
        scores.set(key, score)
      }
    }
    progress(index + 1, draws.length)
  }
  const results = live.map(({ phase, metric, v1, v2 }) => {
    const score = scores.get(phase + metric) ?? { v1: 0, v2: 0, total: 0 }
    const version = winner(score)
    return { phase, metric, score, version, onlyV2: v1 === null,
      picks: version === "V1" && v1 ? v1 : version === "V2" ? v2 : [] }
  })
  return { market, target, start, end: offsetDrawDate(target, -1), declared, results }
}

export type MegaReport = ReturnType<typeof analyzeMegaMarket>
