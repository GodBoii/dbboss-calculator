import { getRecordISODate, type PanelRecord } from "./db"
import { historicalCutoffISO } from "./prediction-contract"
import { isDoublePanel, isTriple } from "./predictor/panel-utils"
import fit from "./combined-panel-type-pattern-fit.json"

type PanelType = "SP" | "DP" | "TP"
const TYPE_INDEX = { TP: 1, DP: 2, SP: 3 } satisfies Record<PanelType, number>

export function classifyPanelType(panel: string): PanelType {
  if (isTriple(panel)) return "TP"
  return isDoublePanel(panel) ? "DP" : "SP"
}

export interface PanelTypeHistory {
  market: string
  rows: readonly PanelRecord[]
}

export function panelTypePatternOffsets(history: PanelTypeHistory, target: string, openType?: PanelType) {
  const cutoff = historicalCutoffISO(target)
  // V2 passes validated rows in ascending draw date order.
  const rows = history.rows.filter(row => {
    const day = getRecordISODate(row)
    return day && day >= cutoff && day < target
  })
  const last = rows.at(-1)
  if (!last || rows.length < 180) return { open: 0, closeKnown: 0 }

  const lastOpenType = classifyPanelType(last.openPanel)
  let sameType = 0
  let samePanel = 0
  let sameJodi = 0
  let sameCloseSutta = 0
  let matchingOpen = 0
  let matchingCloseDp = 0
  for (const row of rows) {
    const type = classifyPanelType(row.openPanel)
    sameType += Number(type === lastOpenType)
    samePanel += Number(row.openPanel === last.openPanel)
    sameCloseSutta += Number(row.closeSutta === last.closeSutta)
    sameJodi += Number(row.jodi === last.jodi)
    if (type === openType && !isTriple(row.closePanel)) {
      matchingOpen++
      matchingCloseDp += Number(isDoublePanel(row.closePanel))
    }
  }

  const open = fit.open.intercept
    + fit.open["popularity/last_panel_share"] * 10 * samePanel / sameType
    + fit.open["popularity/last_jodi_share"] * 10 * sameJodi / rows.length
    + fit.open["popularity/last_close_sutta_share"] * sameCloseSutta / rows.length
  if (!openType) return { open, closeKnown: 0 }

  const weights: Readonly<Record<string, number | undefined>> = fit.closeKnown
  const kind = TYPE_INDEX[openType]
  const weekday = (new Date(target).getUTCDay() + 6) % 7
  const knownRate = (matchingCloseDp + 2) / (matchingOpen + 8)
  const closeKnown = fit.closeKnown.intercept
    + (weights[`open_kind/kind=${kind}`] ?? 0)
    + (weights[`open_kind/market_kind=${history.market}|${kind}`] ?? 0)
    + (weights[`open_kind/weekday_kind=${weekday}|${kind}`] ?? 0)
    + fit.closeKnown["open_kind/matching_open_kind_rate"] * 4 * (knownRate - 0.25)
  return { open, closeKnown }
}
