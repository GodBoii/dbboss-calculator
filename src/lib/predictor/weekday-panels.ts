import { POOLED_ANALYSIS_MARKETS } from "../analysis-markets";
import { getRecordISODate, type PanelRecord } from "../db";
import { historicalCutoffISO } from "../prediction-contract";
import { ALL_PANELS } from "./panel-utils";
import { applyPanelOrder } from "./panel-top10-model";
import type { PanelPick } from "./types";

type Side = "open" | "close";
const legalPanels = new Set(ALL_PANELS);
const panelIndex = new Map(ALL_PANELS.map((panel, index) => [panel, index]));

export function isPriorityPanelDay(targetISO: string): boolean {
  const day = new Date(`${targetISO}T00:00:00Z`).getUTCDay();
  return day >= 1 && day <= 4;
}

export function weekdayPanelCounts(
  market: string,
  allMarkets: Record<string, PanelRecord[]>,
  targetISO: string,
): Record<Side, Map<string, number>> | null {
  if (!isPriorityPanelDay(targetISO)) return null;
  const cutoff = historicalCutoffISO(targetISO);
  const counts = { open: new Map<string, number>(), close: new Map<string, number>() };
  let draws = 0;
  for (const name of POOLED_ANALYSIS_MARKETS) {
    if (name === market) continue;
    const byDate = new Map<string, PanelRecord>();
    for (const row of allMarkets[name] ?? []) {
      const date = getRecordISODate(row);
      if (!date || date < cutoff || date >= targetISO) continue;
      if (!legalPanels.has(row.openPanel) || !legalPanels.has(row.closePanel)) continue;
      byDate.set(date, row);
    }
    for (const row of byDate.values()) {
      counts.open.set(row.openPanel, (counts.open.get(row.openPanel) ?? 0) + 1);
      counts.close.set(row.closePanel, (counts.close.get(row.closePanel) ?? 0) + 1);
      draws++;
    }
  }
  return draws >= 1000 ? counts : null;
}

export function rankWithPanelFrequencies(
  picks: PanelPick[],
  counts: ReadonlyMap<string, number>,
  baselineWeight: 0 | 0.5 | 0.75,
): PanelPick[] {
  const baseRanks = new Map(picks.map(({ panel }, rank) => [panel, rank]));
  const ranks = ALL_PANELS.filter(panel => baseRanks.has(panel))
    .map(panel => ({ panel, frequency: counts.get(panel) ?? 0 }))
    .sort((a, b) => b.frequency - a.frequency);
  const order = ranks.map(({ panel }, rank) => ({
    panel, index: panelIndex.get(panel) ?? ALL_PANELS.length,
    score: baselineWeight * (baseRanks.get(panel) ?? picks.length) + (1 - baselineWeight) * rank,
  })).sort((a, b) => a.score - b.score || a.index - b.index).map(({ panel }) => panel);
  return applyPanelOrder(picks, order);
}
