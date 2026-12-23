import type { PanelTypeForecast } from "./combined-panel-type"

export function panelTypeDisplay(forecast?: PanelTypeForecast | null) {
  if (!forecast) return null
  const p = forecast.dpProbability
  if (!Number.isFinite(p) || p < 0 || p > 1 || forecast.favored !== (p > 0.5 ? "DP" : "SP")) return null
  const dp = Math.round(p * 1000)
  return {
    badge: p === 0.5 ? "Even" : dp === 500 ? "Rounded tie" : `${forecast.favored} favored`,
    odds: `SP ${((1000 - dp) / 10).toFixed(1)}% · DP ${(dp / 10).toFixed(1)}%`,
  }
}
