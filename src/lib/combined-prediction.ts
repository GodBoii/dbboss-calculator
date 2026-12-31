import { getRecordISODate, type PanelRecord } from "./db"
import { historicalCutoffISO } from "./prediction-contract"
import { analyzeMarket } from "./predictor/analyze"
import { ALL_PANELS, DOUBLE_PANELS, calculateSutta, canonicalPanel } from "./predictor/panel-utils"
import { scorePanelsTop10Model } from "./predictor/panel-top10-model"
import { predictDpPanels } from "./predictor/dp-panel-model"
import { blendCloseDp } from "./close-dp-frequency"
import { adjustAdditionalDp } from "./additional-dp"
import { buildDpDigitFocus, buildKindPrediction } from "./predictor/scoring"
import type { PanelPick, PredictionResult } from "./predictor/types"
import { buildV2CloseRanking, buildV2OpenRanking, toIstIsoDate } from "./sutta-model/v2-recency"
import type { SuttaPick } from "./sutta-model/types"
import { applyRankProbabilities } from "./sutta-model/shared"
import { buildAbsentDigitsPredictionFromPanels } from "./absent-digits"
import { buildPresentDigitsPredictionFromPanels } from "./present-digits"
import { buildPooledPresentDigits } from "./combined-present-digits"
import { closePresentOffsetWeights, CLOSE_PRESENT_OFFSET_START } from "./combined-close-present"
import { calibrateOpenAbsence, OPEN_ABSENCE_CALIBRATION_START } from "./combined-open-absence"
import { COMBINED_POLICY, type CombinedChannel, type CombinedEndpoint, type CombinationWeights } from "./combined-policy"
import { buildSelectiveCombinedOutputs } from "./combined-selective"
import { isPriorityPanelDay, rankWithPanelFrequencies, weekdayPanelCounts } from "./predictor/weekday-panels"
import { mergeRankings } from "./predictor/merge-rankings"
import { rankFittedClosePanels } from "./combined-close-model"
import { rankFittedOpenDp } from "./combined-open-dp-model"
import { marketAbsence, marketClose40 } from "./combined-market"
import { analysisMarketDate, nextExpectedMarketDate } from "./market-history-freshness"
import { COMBINED_PANEL_SHORTLIST_COUNT } from "./prediction-contract"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { buildImprovedSuttas, IMPROVED_SUTTA_COUNT } from "./sutta-model/top5"
import { marketCloseFive, marketOpenFive, recoverFive } from "./sutta-model/market-top5"
import { expertTopFive } from "./sutta-model/expert-top5"
import { buildPanelTypeForecaster, combinedDpMass, type PanelTypeForecast } from "./combined-panel-type"

export type AnalysisVersion = "v1" | "v2"
const LEGAL = new Set(ALL_PANELS)
const PANEL_INDEX = new Map(ALL_PANELS.map((panel, i) => [panel, i]))
const PAIRS = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, offset) => [a, a + offset + 1])).flat()
const DIGITS = ALL_PANELS.map((panel) => [...new Set([...panel].map(Number))])
const PAIR_PANELS = PAIRS.map(digits => ({
  digits,
  present: DIGITS.flatMap((panel, i) => digits.every(d => panel.includes(d)) ? [i] : []),
  absent: DIGITS.flatMap((panel, i) => digits.every(d => !panel.includes(d)) ? [i] : []),
}))
const DP_INDICES = DOUBLE_PANELS.map((panel) => PANEL_INDEX.get(panel)!)
const SUTTAS = ALL_PANELS.map(calculateSutta)

// Each of the 45 positive pairs permits 28 disjoint negative pairs.
const JOINT_PAIRS = PAIR_PANELS.flatMap(({ digits, present }) =>
  PAIRS.filter(avoid => !avoid.some(d => digits.includes(d))).map(avoid => ({
    digits, avoid,
    panels: present.filter(i => avoid.every(d => !DIGITS[i].includes(d))),
  })))

function compatiblePairs(presentDigits: number[], absentDigits: number[], distribution: number[]) {
  if (!presentDigits.some(d => absentDigits.includes(d))) return { presentDigits, absentDigits }

  // Match the research ledger's per-panel precision and numeric pair order on ties.
  const weights = distribution.map(p => Math.round(p * 1e9))
  let best = JOINT_PAIRS[0], maximum = -1
  for (const candidate of JOINT_PAIRS) {
    let mass = 0
    for (const i of candidate.panels) mass += weights[i]
    if (mass > maximum) { best = candidate; maximum = mass }
  }
  return { presentDigits: [...best.digits], absentDigits: [...best.avoid] }
}

export interface CombinedSide {
  panelPicks: PanelPick[]
  spPicks: PanelPick[]
  dpPicks: PanelPick[]
  rankedPanels: PanelPick[]
  suttas: SuttaPick[]
  topFiveSuttas?: SuttaPick[]
  presentDigits: number[]
  appearanceProbabilities?: number[]
  /** Uncapped research inputs in ALL_PANELS order. */
  panelProbabilities?: number[]
  absentDigits: number[]
  panelType?: PanelTypeForecast
}

function buildLegacyPanelShortlist(side: CombinedSide): string[] {
  const picks = new Set(side.panelPicks.map(pick => pick.panel))
  for (const { kind, count, preferred } of [
    { kind: "SP", count: 30, preferred: side.spPicks },
    { kind: "DP", count: 20, preferred: side.dpPicks },
  ]) {
    let remaining = count
    for (const pick of [...preferred, ...side.rankedPanels]) {
      if (remaining === 0) break
      if (picks.has(pick.panel) || pick.isTriple || pick.kind !== kind) continue
      picks.add(pick.panel)
      remaining--
    }
  }
  return [...picks]
}

function additionalPanelPicks(side: CombinedSide, shortlist: string[]) {
  const picks = new Map([...side.rankedPanels, ...side.spPicks, ...side.dpPicks].map(pick => [pick.panel, pick]))
  const findPick = (panel: string) => {
    const pick = picks.get(panel)
    if (!pick) throw new Error(`Missing shortlist panel ${panel}`)
    return pick
  }
  return { sp: shortlist.slice(10, 40).map(findPick), dp: shortlist.slice(40).map(findPick) }
}

export type CombinedAnalysis = {
  status: "ready"
  targetDate: string
  prediction: PredictionResult
  open: CombinedSide
  close: CombinedSide
  knownOpenSutta: number | null
} | { status: "unavailable"; reason: string }

function probabilities(scores: number[]) {
  const maximum = Math.max(...scores)
  const weights = scores.map((score) => Math.exp(score - maximum))
  const total = weights.reduce((sum, value) => sum + value, 0)
  return weights.map((value) => value / total)
}

function logit(value: number) {
  const p = Math.max(1e-6, Math.min(1 - 1e-6, value))
  return Math.log(p) - Math.log1p(-p)
}

export function priorHistory(records: PanelRecord[], target: string): PanelRecord[] {
  const cutoff = historicalCutoffISO(target)
  const dated = new Map<string, PanelRecord>()
  for (const row of records) {
    const iso = getRecordISODate(row)
    if (!iso || iso >= target || iso < cutoff || !LEGAL.has(row.openPanel) || !LEGAL.has(row.closePanel)) continue
    const existing = dated.get(iso)
    if (existing && (existing.openPanel !== row.openPanel || existing.closePanel !== row.closePanel)) {
      throw new Error(`Conflicting ${row.market} history on ${iso}`)
    }
    const openSutta = calculateSutta(row.openPanel)
    const closeSutta = calculateSutta(row.closePanel)
    dated.set(iso, { ...row, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}` })
  }
  return [...dated.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row)
}

function suttaProbabilities(picks: SuttaPick[]) {
  const values = Array<number>(10).fill(0)
  for (const pick of picks) values[pick.sutta] = pick.probabilityPct / 100
  return values
}

export function buildCombinedAnalysis(
  market: string,
  records: PanelRecord[],
  allMarkets: Record<string, PanelRecord[]>,
  analysisDate = new Date(),
  knownOpenSutta: number | null = null,
  knownOpenPanel: string | null = null,
  options: { additionalDpPolicy?: "original"; panelPolicy?: "baseline"; openDpPolicy?: "baseline"; openAbsencePolicy?: "baseline"; closePresentPolicy?: "baseline"; pairPolicy?: "baseline"; includeLegacyPanelShortlists?: boolean; includeDigitProbabilities?: boolean; includePanelProbabilities?: boolean; includePanelTypeForecast?: boolean; useMarketCalendar?: boolean; suttaCount?: number; beforeTopFiveSwap?: boolean } = {},
): CombinedAnalysis {
  let target = options.useMarketCalendar ? analysisMarketDate(market, analysisDate, records) : toIstIsoDate(analysisDate)
  const explicitOpen = knownOpenSutta !== null || knownOpenPanel !== null
  const today = records.find((row) => getRecordISODate(row) === target)
  const complete = !!today && LEGAL.has(today.openPanel) && LEGAL.has(today.closePanel)
  if (!explicitOpen && options.useMarketCalendar) {
    target = nextExpectedMarketDate(records, target, complete)
  } else if (!explicitOpen && complete) {
    target = new Date(Date.parse(`${target}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
  }
  const declaredPanel = explicitOpen ? canonicalPanel(knownOpenPanel)
    : today && getRecordISODate(today) === target && LEGAL.has(today.openPanel) && !LEGAL.has(today.closePanel) ? today.openPanel : null
  const declaredSutta = declaredPanel ? calculateSutta(declaredPanel) : knownOpenSutta
  if (declaredSutta !== null && (!Number.isInteger(declaredSutta) || declaredSutta < 0 || declaredSutta > 9)) {
    return { status: "unavailable", reason: "Enter an Open Sutta from 0 to 9." }
  }
  const date = new Date(`${target}T12:00:00+05:30`)
  let prior: PanelRecord[]
  const priorMarkets: Record<string, PanelRecord[]> = {}
  try {
    prior = priorHistory(records, target)
    for (const [name, history] of Object.entries(allMarkets)) {
      priorMarkets[name] = history === records ? prior : priorHistory(history, target)
    }
  } catch (error) {
    return { status: "unavailable", reason: error instanceof Error ? error.message : "Unable to validate combined history." }
  }
  priorMarkets[market] = prior
  if (prior.length < 180) return { status: "unavailable", reason: `V2 requires 180 completed draws. ${prior.length} are available.` }
  const dp = predictDpPanels(market, prior, priorMarkets, date, { includeProbabilities: true, knownOpenPanel: declaredPanel })
  const base = analyzeMarket(market, prior, priorMarkets, date, {
    knownOpenPanel: null, includeFullPanelRankings: true, panelPolicy: "baseline", dpPrediction: dp,
  })
  const absent = buildAbsentDigitsPredictionFromPanels(market, prior, date)
  const present = buildPresentDigitsPredictionFromPanels(market, prior, date)
  if (!base?.panelRankings || !absent || !present || !dp?.probabilities) {
    return { status: "unavailable", reason: "Not enough complete model inputs for V2." }
  }
  const dpProbabilities = dp.probabilities
  const baseResult = base
  const fullRankings = base.panelRankings
  const absentInputs = absent
  const presentInputs = present
  // Read the base recency ranks directly so V1 can request the unswapped
  // combined ranking without recursively applying the other model's swap.
  const rawOpen = buildV2OpenRanking(prior, market, date)
  const rawClose = buildV2CloseRanking(prior, market, date)
  if (!rawOpen || !rawClose) return { status: "unavailable", reason: "Insufficient Sutta history." }
  const nativeOpenRanking = applyRankProbabilities(rawOpen)
  const openSutta = suttaProbabilities(nativeOpenRanking)
  const nativeCloseRanking = applyRankProbabilities(rawClose)
  const closeSutta = suttaProbabilities(nativeCloseRanking)
  const conditionalCounts = Array.from({ length: 10 }, () => Array<number>(10).fill(0))
  const closeCounts = Array<number>(10).fill(0)
  for (const row of prior) { conditionalCounts[row.openSutta][row.closeSutta]++; closeCounts[row.closeSutta]++ }
  const conditional = conditionalCounts.map((row) => {
    const n = row.reduce((sum, value) => sum + value, 0)
    return row.map((count, s) => (count + 100 * (closeCounts[s] + 2) / (prior.length + 20)) / (n + 100))
  })
  const preConditional = closeSutta.map((_, c) => openSutta.reduce((sum, p, o) => sum + p * conditional[o][c], 0))
  const pooledClose = options.panelPolicy !== "baseline" && declaredSutta === null
    ? weekdayPanelCounts(market, priorMarkets, target)?.close : undefined
  const pooledPresent = buildPooledPresentDigits(market, priorMarkets, target)
  const panelTypeForecast = options.includePanelTypeForecast
    ? buildPanelTypeForecaster(priorMarkets, target, baseResult.analysisDayName, declaredPanel, { market, rows: prior })
    : null

  const useMarketFit = options.panelPolicy !== "baseline" && options.pairPolicy !== "baseline"
  let closeMass: number[] = []
  function buildSide(channel: CombinedChannel): CombinedSide {
    const side = channel === "open" ? "open" : "close"
    const templates = new Map(fullRankings[side].map((pick) => [pick.panel, pick]))
    const raw = scorePanelsTop10Model(prior, side, baseResult.analysisDayName, channel === "close_known" ? declaredPanel : null)
    const baselineScores = Array<number>(220).fill(0)
    if (raw) for (const row of raw) {
      const index = PANEL_INDEX.get(row.panel)
      if (index === undefined) throw new Error(`Illegal combined panel: ${row.panel}`)
      baselineScores[index] = row.score
    }
    else fullRankings[side].forEach((pick, rank) => {
      const index = PANEL_INDEX.get(pick.panel)
      if (index === undefined) throw new Error(`Illegal combined panel: ${pick.panel}`)
      baselineScores[index] = -rank / 40
    })
    const q = probabilities(baselineScores)
    const nativeSutta = side === "open" ? openSutta : closeSutta
    const conditioned = channel === "open" ? openSutta : declaredSutta === null ? preConditional : conditional[declaredSutta]
    const dedicatedDp = dpProbabilities[side]
    const dpMass = DP_INDICES.reduce((sum, index) => sum + q[index], 0)
    function distribution(endpoint: CombinedEndpoint) {
      const policy = COMBINED_POLICY[channel][endpoint]
      const selected = policy.markets[market] ?? policy.weights
      const weights: CombinationWeights = channel === "close_known" && !declaredPanel
        ? { ...selected, conditional_close: Math.max(.25, selected.conditional_close) } : selected
      const adjusted = [...q]
      DP_INDICES.forEach((index, d) => {
        adjusted[index] = (1 - weights.dp_blend) * adjusted[index] + weights.dp_blend * dpMass * dedicatedDp[d]
      })
      const suttaMass = Array<number>(10).fill(0)
      const digitMass = Array<number>(10).fill(0)
      adjusted.forEach((p, i) => { suttaMass[SUTTAS[i]] += p; for (const d of DIGITS[i]) digitMass[d] += p })
      return probabilities(adjusted.map((p, i) => {
        const digits = DIGITS[i]
        const appearance = digits.reduce((sum, d) => sum + logit(absentInputs[side].digitProbabilities[d].appearanceProbability) - logit(digitMass[d]), 0)
        return Math.log(p) + weights.sutta * Math.log(nativeSutta[SUTTAS[i]] / suttaMass[SUTTAS[i]])
          + weights.appearance * appearance
          + Math.log(weights.avoid_multiplier) * absentInputs[side].candidateAvoidDigits.filter((d) => digits.includes(d)).length
          + Math.log(weights.present_multiplier) * presentInputs[side].predictedDigits.filter((d) => digits.includes(d)).length
          + weights.conditional_close * Math.log(conditioned[SUTTAS[i]] / suttaMass[SUTTAS[i]])
      }))
    }
    function ranked(p: number[], kind?: "SP" | "DP", selective = false) {
      return ALL_PANELS.map((panel, index) => ({ panel, index, probability: p[index] }))
        .filter(({ index }) => !kind || DIGITS[index].length === (kind === "SP" ? 3 : 2))
        .sort((a, b) => (selective ? Math.round(b.probability * 1e12) - Math.round(a.probability * 1e12) : b.probability - a.probability) || a.index - b.index)
        .map(({ panel, probability }) => {
          const template = templates.get(panel)
          if (!template) throw new Error(`Missing combined panel template: ${panel}`)
          return { ...template, score: Math.min(100, 50 * probability * ALL_PANELS.length), breakdown: { ...template.breakdown } }
        })
    }
    const full = distribution("sp30")
    if (side === "close") closeMass = full
    const selective = buildSelectiveCombinedOutputs(market, channel, prior, full, target)
    const suttaMass = Array<number>(10).fill(0)
    full.forEach((p, i) => { suttaMass[SUTTAS[i]] += p })
    let suttas = suttaMass.map((p, sutta) => ({ sutta, probabilityPct: p * 100, score: p * 100, rank: 0 }))
      .sort((a, b) => b.score - a.score || a.sutta - b.sutta).map((pick, index) => ({ ...pick, rank: index + 1 }))
    if (options.panelPolicy !== "baseline" && channel === "close_known" && declaredPanel && isPriorityPanelDay(target)) {
      const ranking = mergeRankings(suttas.map(pick => pick.sutta), nativeCloseRanking.map(pick => pick.sutta),
        suttaMass.map((_, digit) => digit), 0.75)
      suttas = applyRankProbabilities(ranking.map((sutta, index) => ({
        sutta, rank: index + 1, score: 100 - index * 10, probabilityPct: 0,
      })))
    }
    const pair = (absentPair: boolean, values = full, rounded = false) => {
      let best = PAIRS[0], maximum = -1
      for (const candidate of PAIR_PANELS) {
        const indices = absentPair ? candidate.absent : candidate.present
        const mass = indices.reduce((sum, i) => sum + values[i], 0)
        const probability = rounded ? Math.round(mass * 1e12) / 1e12 : mass
        if (probability > maximum) { maximum = probability; best = candidate.digits }
      }
      return [...best]
    }
    const panelRanking = selective?.kind === "sridevi-open" ? ranked(selective.panel, undefined, true) : ranked(distribution("all10"))
    const panelPicks = (channel === "close_pre" && pooledClose
      ? rankWithPanelFrequencies(panelRanking, pooledClose, 0) : panelRanking).slice(0, 10)
    const dpRanking = selective?.kind === "sridevi-open" ? ranked(selective.dp, "DP", true) : ranked(distribution("dp20"), "DP")
    const rankedPanels = ranked(full)
    const dpPicks = channel === "open" && options.panelPolicy !== "baseline" && options.openDpPolicy !== "baseline"
      ? rankFittedOpenDp({ market, target, weekday: baseResult.analysisDayName, histories: priorMarkets,
        full: rankedPanels, specialist: dpRanking, top: panelPicks, suttas })
      : dpRanking.slice(0, 20)
    const absentBaseline = selective?.kind === "sridevi-open" ? pair(true, selective.absent, true) : pair(true)
    const absentDigits = channel === "open" && target >= OPEN_ABSENCE_CALIBRATION_START && options.openAbsencePolicy !== "baseline"
      ? calibrateOpenAbsence(market, PAIR_PANELS.map(({ digits, absent }) => ({
        digits, probability: absent.reduce((sum, index) => sum + full[index], 0),
      })), absentBaseline)
      : absentBaseline
    const rawPresent = pair(false)
    let presentDigits = (channel === "close_known" ? null : pooledPresent?.[side]) ?? rawPresent
    if (side === "close" && target >= CLOSE_PRESENT_OFFSET_START && options.closePresentPolicy !== "baseline" &&
      (declaredPanel || declaredSutta === null)) {
      const adjusted = closePresentOffsetWeights({ market, declaredPanel,
        previousClose: prior[prior.length - 1].closePanel, panelDigits: DIGITS, distribution: full })
      if (adjusted) {
        const candidate = pair(false, adjusted)
        if (candidate.some((digit, index) => digit !== rawPresent[index])) presentDigits = candidate
      }
    }
    const picks: CombinedSide = {
      panelPicks,
      spPicks: selective ? ranked(selective.sp, "SP", true).slice(0, 30) : ranked(full, "SP").slice(0, 30),
      dpPicks,
      rankedPanels,
      suttas,
      ...(options.pairPolicy === "baseline" ? { presentDigits, absentDigits } : compatiblePairs(presentDigits, absentDigits, full)),
      ...(options.includePanelProbabilities ? { panelProbabilities: full } : {}),
      ...(options.includeDigitProbabilities ? {
        appearanceProbabilities: Array.from({ length: 10 }, (_, digit) =>
          full.reduce((total, probability, index) => total + (DIGITS[index].includes(digit) ? probability : 0), 0)),
      } : {}),
      ...(panelTypeForecast ? { panelType: panelTypeForecast(side, combinedDpMass(full)) } : {}),
    }
    if (useMarketFit && channel === "open" && options.openAbsencePolicy !== "baseline") {
      picks.absentDigits = marketAbsence({ market, target, prior: priorMarkets, picks, mass: full })
    }
    return picks
  }
  const open = buildSide("open")
  const close = buildSide(declaredSutta === null ? "close_pre" : "close_known")
  const needsCloseHouses = useMarketFit && ((market === "Time Bazar" && declaredSutta === null)
    || (market === "Supreme Day" && declaredPanel !== null))
  if ((options.suttaCount === IMPROVED_SUTTA_COUNT || needsCloseHouses) &&
      POOLED_ANALYSIS_MARKETS.every(name => priorMarkets[name]?.length > 0)) {
    const draws = (history: PanelRecord[]) => history.flatMap(row => {
      const drawDate = getRecordISODate(row)
      return drawDate ? [{ date: drawDate, open: row.openSutta, close: row.closeSutta }] : []
    })
    const improved = buildImprovedSuttas({
      target, localHistory: draws(prior), pool: POOLED_ANALYSIS_MARKETS.map(name => draws(priorMarkets[name])),
      open: open.suttas, close: close.suttas, nativeOpen: nativeOpenRanking,
      knownOpen: declaredSutta, fullOpen: declaredPanel !== null,
    })
    open.topFiveSuttas = improved.open
    close.topFiveSuttas = improved.close
  }
  const shortlist = options.panelPolicy === "baseline" ? undefined
    : { open: buildLegacyPanelShortlist(open), close: buildLegacyPanelShortlist(close) }
  const fittedCloseShortlist = shortlist && (declaredSutta === null || (options.includeLegacyPanelShortlists && declaredPanel))
    ? rankFittedClosePanels({
      market, target, day: baseResult.analysisDayName, histories: priorMarkets,
      open: declaredPanel ? "panel" : "unknown",
      baseOrder: [...new Set([...shortlist.close, ...close.rankedPanels.map(pick => pick.panel)])],
    }) : undefined
  const baselineClose = (declaredSutta === null
    ? fittedCloseShortlist ?? close.rankedPanels.map(pick => pick.panel)
    : shortlist?.close ?? []).slice(0, COMBINED_PANEL_SHORTLIST_COUNT)
  const close40 = useMarketFit && (declaredSutta === null || declaredPanel)
    ? marketClose40({ market, target, prior: priorMarkets, picks: close, mass: closeMass, declared: declaredPanel, baseline: baselineClose })
    : baselineClose
  // Keep the calibrated Top 40 and digit-only Close path independent of DP fusion.
  if (shortlist && (declaredSutta === null || declaredPanel)) {
    const panels = blendCloseDp(market, target, priorMarkets, shortlist.close.slice(0, 10),
      shortlist.close.slice(40), declaredPanel !== null)
    shortlist.close = [...shortlist.close.slice(0, 40), ...panels]
    close.dpPicks = additionalPanelPicks(close, shortlist.close).dp
  }
  const originalDp: Partial<Record<"open" | "close", PanelPick[]>> = {}
  if (shortlist && options.additionalDpPolicy !== "original") {
    for (const side of ["open", "close"] as const) {
      if (side === "open" && options.openDpPolicy === "baseline") continue
      if (side === "close" && declaredSutta !== null && !declaredPanel) continue
      const data = side === "open" ? open : close
      const list = shortlist[side]
      const original = list.slice(40)
      const adjusted = adjustAdditionalDp(side === "close" && declaredPanel ? "after" : side,
        market, target, priorMarkets, list.slice(0, 10), original, data.rankedPanels.map(p => p.panel))
      if (adjusted === original) continue
      originalDp[side] = additionalPanelPicks(data, list).dp
      shortlist[side] = [...list.slice(0, 40), ...adjusted]
      data.dpPicks = additionalPanelPicks(data, shortlist[side]).dp
    }
  }
  // The panel model above was calibrated on the original house order.
  if (options.suttaCount === IMPROVED_SUTTA_COUNT && open.topFiveSuttas && close.topFiveSuttas) {
    open.topFiveSuttas = marketOpenFive("v2", market, open.topFiveSuttas)
    if (declaredSutta === null || declaredPanel) {
      close.topFiveSuttas = marketCloseFive("v2", market, close.topFiveSuttas, prior, target, declaredPanel !== null)
    }
    if (!options.beforeTopFiveSwap) {
      open.topFiveSuttas = recoverFive("v2", market, "open", open.topFiveSuttas,
        () => marketOpenFive("v1", market, nativeOpenRanking))
      open.topFiveSuttas = expertTopFive("v2", "open", market, target, open.topFiveSuttas, priorMarkets)
      if (declaredSutta === null || declaredPanel) {
        close.topFiveSuttas = recoverFive("v2", market, declaredPanel ? "adjusted" : "close", close.topFiveSuttas,
          () => marketCloseFive("v1", market, nativeCloseRanking, prior, target, declaredPanel !== null))
        close.topFiveSuttas = expertTopFive("v2", declaredPanel ? "adjusted" : "close", market, target,
          close.topFiveSuttas, priorMarkets, declaredPanel)
      }
    }
  }
  const prediction: PredictionResult = { ...base, openPanelPicks: open.panelPicks, closePanelPicks: close.panelPicks,
    ...(shortlist ? {
      spPanelPicks: { open: open.spPicks, close: close.spPicks },
      additionalPanelPicks: {
        open: { ...additionalPanelPicks(open, shortlist.open), originalDp: originalDp.open },
        close: { ...additionalPanelPicks(close, shortlist.close), originalDp: originalDp.close },
      },
      panelShortlist40: {
        // The legacy order is Top 10, then 30 additional SP, then 20 DP.
        open: shortlist.open.slice(0, COMBINED_PANEL_SHORTLIST_COUNT),
        close: close40,
      },
    } : {}),
    ...(options.includeLegacyPanelShortlists && shortlist ? {
      combinedPanelShortlist: shortlist,
      ...(fittedCloseShortlist ? { fittedCloseShortlist } : {}),
    } : {}),
    openPicks: open.rankedPanels, closePicks: close.rankedPanels,
    openDpPicks: open.dpPicks, closeDpPicks: close.dpPicks,
    openDpDigitFocus: buildDpDigitFocus(open.dpPicks), closeDpDigitFocus: buildDpDigitFocus(close.dpPicks),
    openKindPrediction: buildKindPrediction(open.rankedPanels), closeKindPrediction: buildKindPrediction(close.rankedPanels),
    declaredOpenPanel: declaredPanel, closePanelModel: declaredPanel ? "top10-with-open" : pooledClose ? "pooled-pre-open" : "legacy-pre-open" }
  return { status: "ready", targetDate: target, prediction, open, close, knownOpenSutta: declaredSutta }
}
