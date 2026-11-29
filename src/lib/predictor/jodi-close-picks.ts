import { buildCombinedAnalysis } from "../combined-prediction";
import type { PanelRecord } from "../db";
import { indiaISODate } from "../india-time";
import { PANEL_PREDICTION_COUNT } from "../prediction-contract";
import { ALL_PANELS } from "./panel-utils";
import { mergeRankings } from "./merge-rankings";
import type { JodiAnalysis } from "./types";
import { isPriorityPanelDay } from "./weekday-panels";

export function improveJodiClosePicks(
  jodi: JodiAnalysis,
  market: string,
  records: PanelRecord[],
  allMarkets: Record<string, PanelRecord[]>,
  date: Date,
): JodiAnalysis {
  if (!jodi.openPanel || !jodi.fullClosePanelOrder || !isPriorityPanelDay(indiaISODate(date))) return jodi;
  const combined = buildCombinedAnalysis(market, records, allMarkets, date, jodi.openSutta, jodi.openPanel);
  if (combined.status !== "ready") return jodi;
  const order = mergeRankings(
    jodi.fullClosePanelOrder,
    [...new Set([...combined.close.panelPicks, ...combined.close.rankedPanels].map(pick => pick.panel))],
    ALL_PANELS,
    0.25,
  );
  const templates = new Map(combined.close.rankedPanels.map(pick => [pick.panel, pick]));
  return {
    ...jodi,
    adjustedClosePanelPicks: order.slice(0, PANEL_PREDICTION_COUNT).map((panel, index) => {
      const pick = templates.get(panel);
      if (!pick) throw new Error(`Missing Jodi Close panel: ${panel}`);
      return { ...pick, score: jodi.adjustedClosePanelPicks[index]?.score ?? pick.score };
    }),
  };
}
