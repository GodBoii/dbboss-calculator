import calendar from "./combined-panel-type-calendar.json"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import closeInteractions from "./combined-close-interactions.json"
import { classifyPanelType, panelTypePatternOffsets, type PanelTypeHistory } from "./combined-panel-type-patterns"
import { getRecordISODate, type PanelRecord } from "./db"
import { ALL_PANELS } from "./predictor/panel-utils"

const DP_PRIOR = 0.25
const OPEN_TYPE_EFFECTS: Readonly<Record<string, number | undefined>> = closeInteractions
const DAY_MS = 86_400_000
const PANEL_TYPES = new Map(ALL_PANELS.map(panel => [panel, classifyPanelType(panel)]))
const PANEL_TYPES_IN_ORDER = ALL_PANELS.map(panel => PANEL_TYPES.get(panel))

// Regularized fits on earlier replays. The pre-Open Close distribution adds
// little after weekday calibration, so only the other two phases use V2 mass.
const COEFFICIENTS = {
  open: { offset: 0.093, weekday: 0.1699, sunday: -0.2752, model: 0.2412, knownOpen: 0 },
  close: { offset: -0.071, weekday: 0.1367, sunday: -0.3604, model: 0, knownOpen: 0 },
  closeKnown: { offset: -0.0339, weekday: 0.1306, sunday: -0.333, model: 0.4112, knownOpen: 0.1885 },
}

export interface PanelTypeForecast {
  favored: "SP" | "DP"
  dpProbability: number
}

interface Totals {
  dp: number
  panels: number
}

function rate({ dp, panels }: Totals, prior: number, strength: number) {
  return (dp + strength * prior) / (panels + strength)
}

function logOdds(p: number) {
  const probability = Math.max(1e-6, Math.min(1 - 1e-6, p))
  return Math.log(probability) - Math.log1p(-probability)
}

/** DP probability conditional on the panel being SP or DP. */
export function combinedDpMass(distribution: readonly number[]): number {
  let dp = 0
  let sp = 0
  for (const [index, type] of PANEL_TYPES_IN_ORDER.entries()) {
    if (type === "DP") dp += distribution[index]
    if (type === "SP") sp += distribution[index]
  }
  return dp / (sp + dp)
}

/** The caller supplies the same validated, deduplicated charts used by V2. */
export function buildPanelTypeForecaster(
  histories: Readonly<Record<string, readonly PanelRecord[]>>,
  target: string,
  weekday: string,
  declaredOpen: string | null,
  history?: PanelTypeHistory,
) {
  const cutoff = new Date(Date.parse(target) - 365 * DAY_MS).toISOString().slice(0, 10)
  const overall = { open: { dp: 0, panels: 0 }, close: { dp: 0, panels: 0 } }
  const sameWeekday = { open: { dp: 0, panels: 0 }, close: { dp: 0, panels: 0 } }
  const sameOpenType = { dp: 0, panels: 0 }
  const sameWeekdayAndOpen = { dp: 0, panels: 0 }
  const openType = declaredOpen ? PANEL_TYPES.get(declaredOpen) : undefined
  const patternOffsets = history ? panelTypePatternOffsets(history, target, openType) : null

  for (const market of POOLED_ANALYSIS_MARKETS) {
    for (const row of histories[market] ?? []) {
      const date = getRecordISODate(row)
      if (!date || date < cutoff || date >= target) continue
      const matchingDay = row.day === weekday
      const historicalOpen = PANEL_TYPES.get(row.openPanel)
      const historicalClose = PANEL_TYPES.get(row.closePanel)
      if (!historicalOpen || !historicalClose) continue
      if (historicalOpen !== "TP") {
        const dp = Number(historicalOpen === "DP")
        overall.open.panels++
        overall.open.dp += dp
        if (matchingDay) {
          sameWeekday.open.panels++
          sameWeekday.open.dp += dp
        }
      }
      if (historicalClose !== "TP") {
        const dp = Number(historicalClose === "DP")
        overall.close.panels++
        overall.close.dp += dp
        if (matchingDay) {
          sameWeekday.close.panels++
          sameWeekday.close.dp += dp
        }
        if (historicalOpen === openType) {
          sameOpenType.panels++
          sameOpenType.dp += dp
          if (matchingDay) {
            sameWeekdayAndOpen.panels++
            sameWeekdayAndOpen.dp += dp
          }
        }
      }
    }
  }

  function forecast(side: "open" | "close", modelDpProbability: number): PanelTypeForecast {
    const phase = side === "close" && openType ? "closeKnown" : side
    const weights = COEFFICIENTS[phase]
    const baseRate = rate(overall[side], DP_PRIOR, 100)
    const weekdayRate = rate(sameWeekday[side], baseRate, 160)
    const knownRate = rate(sameOpenType, baseRate, 160)
    const priorOdds = logOdds(DP_PRIOR)
    const modelOdds = logOdds(modelDpProbability) - priorOdds
    const score = priorOdds + weights.offset + weights.model * modelOdds
      + weights.weekday * 20 * (weekdayRate - baseRate)
      + weights.knownOpen * 20 * (knownRate - baseRate)
      + weights.sunday * Number(weekday === "Sunday")
    let adjustment = phase === "close" ? 0 : patternOffsets?.[phase] ?? 0
    const calibrated = history && target >= "2026-01-01"
    const effect = calibrated && side === "close" && openType !== "TP"
      ? OPEN_TYPE_EFFECTS[history.market] : undefined
    if (typeof effect === "number" && openType) {
      // V2 already models Open type. Add half the market deviation from the shared effect.
      adjustment += 0.5 * effect * (Number(openType === "DP") - DP_PRIOR)
    }
    let dpProbability = 1 / (1 + Math.exp(-(score + adjustment)))
    if (calibrated && phase !== "closeKnown") {
      const fit = calendar[phase]
      const offsets: Readonly<Record<string, number | undefined>> = fit.market
      const offset = offsets[history.market]
      if (typeof offset === "number") {
        const day = (new Date(target).getUTCDay() + 6) % 7
        const calendarScore = fit.intercept + offset + fit.weekday * day + fit.sunday * Number(day === 6)
        dpProbability = (dpProbability + 1 / (1 + Math.exp(-calendarScore))) / 2
      }
    }
    if (typeof effect === "number" && weekday === "Sunday") {
      const priorSundays = openType ? sameWeekdayAndOpen : sameWeekday.close
      dpProbability = rate(priorSundays, dpProbability, 160)
    }
    return { favored: dpProbability > 0.5 ? "DP" : "SP", dpProbability }
  }

  return forecast
}
