import { getRecordISODate, type PanelRecord } from "../db";
import { analysisMarketDate, nextExpectedMarketDate } from "../market-history-freshness";
import { indiaISODate, indiaDayOfMonth, indiaDayIndex, indiaNoon } from "../india-time";
import type { PredictionResult } from "./types";
import { historicalCutoffISO, PANEL_PREDICTION_COUNT } from "../prediction-contract";
import { getMarketCalibration } from "./calibration";
import {
  HIGH_VOL_SET,
  LIQUIDITY_FLOW_MAP,
  MEDIUM_VOL_SET,
  VOL_MULTIPLIER,
} from "./market-config";
import { ALL_PANELS, isSequential, isTriple } from "./panel-utils";
import { computeSuttaDroughts, countSuttaSignals, getSuttaSignal } from "./sutta-signals";
import { flattenRecords } from "./data";
import {
  preservePanelPrefix,
  rerankOpenPanelsByProfile,
  rerankPanelsByFrequencyBlend,
  rerankPanelsByProfile,
} from "./panel-profile";
import { computeStats } from "./stats";
import {
  applyPanelOrder,
  findDeclaredOpenPanel,
  rankPanelsTop10Model,
} from "./panel-top10-model";
import { computeDpKindContext } from "./dp-kind-context";
import {
  buildOperatorContext,
  mergeOperatorIntoDpContext,
} from "./operator-psychology";
import { applyPrecisionKindOverride } from "./precision-kind-overrides";
import { predictDpPanels, type DpPanelPrediction } from "./dp-panel-model";
import { rankWithPanelFrequencies, weekdayPanelCounts } from "./weekday-panels";
import {
  CLOSE_SCORE_TUNING,
  CURRENT_SCORE_TUNING,
  OPEN_SCORE_TUNING,
  buildDpDigitFocus,
  buildKindPrediction,
  boostDoublePanelFocusPicks,
  scoreDoublePanelsForPosition,
  scorePanelsForPosition,
} from "./scoring";

const CLOSE_LAG3_PROFILE_MARKETS = new Set([
  "Milan Day",
  "Rajdhani Day",
  "Kalyan",
  "Sridevi Night",
  "Main Bazar",
]);
const LEGAL_PANELS = new Set(ALL_PANELS);

export { PANEL_PREDICTION_COUNT } from "../prediction-contract";

function previousMainBazarPanels(
  allMarketsRecords: Record<string, PanelRecord[]>,
  analysisDate: Date,
): string[] {
  const targetISO = indiaISODate(analysisDate);
  const previous = (allMarketsRecords["Main Bazar"] ?? [])
    .map((record) => ({ record, isoDate: getRecordISODate(record) }))
    .filter((item): item is { record: PanelRecord; isoDate: string } =>
      Boolean(item.isoDate && item.isoDate < targetISO),
    )
    .sort((a, b) => a.isoDate.localeCompare(b.isoDate))
    .at(-1)?.record;
  return previous
    ? [previous.openPanel, previous.closePanel].filter((panel) => panel?.length === 3)
    : [];
}

export function analyzeMarket(
  marketName: string,
  records: PanelRecord[],
  allMarketsRecords: Record<string, PanelRecord[]>,
  analysisDate = new Date(),
  options: {
    useOpenPanelProfile?: boolean;
    /** "top10" (default) uses panel-top10-v1; "legacy" keeps the old Top-40 rerankers. */
    panelModel?: "top10" | "legacy";
    /** Today's declared Open panel. Auto-detected from a trailing Open-only record when omitted. */
    knownOpenPanel?: string | null;
    includeFullPanelRankings?: boolean;
    panelPolicy?: "baseline";
    dpPrediction?: DpPanelPrediction | null;
    useMarketCalendar?: boolean;
  } = {},
): PredictionResult | null {
  if (records.length === 0) return null;

  const requestedISO = analysisDate.toISOString();
  const asOfDate = indiaISODate(analysisDate);
  const currentISO = options.useMarketCalendar ? analysisMarketDate(marketName, analysisDate, records) : asOfDate;
  if (currentISO !== asOfDate) analysisDate = indiaNoon(currentISO);
  const declaredOpen = options.knownOpenPanel !== undefined ? options.knownOpenPanel : findDeclaredOpenPanel(records, analysisDate);
  const completeToday = records.some(row => getRecordISODate(row) === currentISO && /^\d{3}$/.test(row.openPanel) && /^\d{3}$/.test(row.closePanel));
  if (options.useMarketCalendar && !declaredOpen && options.knownOpenPanel === undefined) {
    const next = nextExpectedMarketDate(records, currentISO, completeToday);
    if (next !== currentISO) analysisDate = indiaNoon(next);
  } else if (!declaredOpen && completeToday) {
    const next = new Date(`${currentISO}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    analysisDate = indiaNoon(next.toISOString().slice(0,10));
  }
  const targetISO = indiaISODate(analysisDate);
  records = records.filter(row => { const iso = getRecordISODate(row); return iso !== null && iso < targetISO });
  if (records.length === 0) return null;

  const stats = computeStats(records);
  const calibration = getMarketCalibration(marketName);
  const allPanelEntries = flattenRecords(records);
  if (allPanelEntries.length === 0) return null;

  // Split into position-specific entries
  const openEntries = allPanelEntries.filter((e) => e.type === "open");
  const closeEntries = allPanelEntries.filter((e) => e.type === "close");

  // ── 1. Volume Tier ────────────────────────────────────────────────────────
  const tier = HIGH_VOL_SET.has(marketName)
    ? "High"
    : MEDIUM_VOL_SET.has(marketName)
      ? "Medium"
      : "Low";
  const volMultiplier = VOL_MULTIPLIER[tier.toLowerCase()];

  // ── 2. Temporal Payday Cycle (FIXED DIRECTION) ────────────────────────────
  const today = indiaDayOfMonth(analysisDate);
  let temporalMode: "Payday" | "Month-End" | "Normal";
  let temporalMultiplier: number;

  if (today >= 1 && today <= 5) {
    temporalMode = "Payday";
    temporalMultiplier = 0.7;
  } else if (today >= 25) {
    temporalMode = "Month-End";
    temporalMultiplier = 1.3;
  } else {
    temporalMode = "Normal";
    temporalMultiplier = 1.0;
  }

  // ── 3. Honey-Pot Drought Detection ────────────────────────────────────────
  let recordsSinceLastSequence = 0;
  for (let i = allPanelEntries.length - 1; i >= 0; i--) {
    if (isSequential(allPanelEntries[i].panel)) break;
    recordsSinceLastSequence++;
  }

  const droughts: number[] = [];
  let currentDrought = 0;
  for (const entry of allPanelEntries) {
    if (isSequential(entry.panel)) {
      if (currentDrought > 0) droughts.push(currentDrought);
      currentDrought = 0;
    } else {
      currentDrought++;
    }
  }
  const averageDroughtLength =
    droughts.length > 0
      ? droughts.reduce((a, b) => a + b, 0) / droughts.length
      : 21;

  const honeyPotAlert =
    recordsSinceLastSequence > Math.max(30, averageDroughtLength * 1.4);

  // ── 4. Sutta Saturation ───────────────────────────────────────────────────
  const combinedSuttaDroughts = computeSuttaDroughts(allPanelEntries);
  const openSuttaDroughts = computeSuttaDroughts(openEntries);
  const closeSuttaDroughts = computeSuttaDroughts(closeEntries);

  const saturatedSuttas = Object.entries(closeSuttaDroughts)
    .filter(([, d]) => getSuttaSignal(d).state === "danger")
    .map(([s]) => s);

  // ── 5. Liquidity Flow Correlation ─────────────────────────────────────────
  let liquidityMultiplier = 1.0;
  const liquiditySourceMarket = LIQUIDITY_FLOW_MAP[marketName] ?? null;
  let liquiditySourceHadPopular = false;

  if (liquiditySourceMarket) {
    const sourceRecords = allMarketsRecords[liquiditySourceMarket] ?? [];
    const lastRec = options.useMarketCalendar
      ? sourceRecords.findLast(record => {
          const date = getRecordISODate(record);
          return date !== null && date <= asOfDate;
        })
      : sourceRecords.at(-1);
    if (lastRec) {
      const lastOpen = lastRec.openPanel;
      const lastClose = lastRec.closePanel;
      if (
        (lastOpen && (isSequential(lastOpen) || isTriple(lastOpen))) ||
        (lastClose && (isSequential(lastClose) || isTriple(lastClose)))
      ) {
        liquidityMultiplier = 1.5;
        liquiditySourceHadPopular = true;
      } else {
        liquidityMultiplier = 0.9;
      }
    }
  }

  // ── 6. Build scoring context ──────────────────────────────────────────────
  const todayDayName = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ][indiaDayIndex(analysisDate)];

  const baseCtx = {
    honeyPotAlert,
    volMultiplier,
    temporalMultiplier,
    liquidityMultiplier,
    todayDayName,
  };

  // ── 7. Compute DP kind context (research-backed signals for SP/DP bias) ────────
  const openOperatorContext = buildOperatorContext({
    marketName,
    entries: openEntries,
    suttaDroughts: combinedSuttaDroughts,
    position: "open",
    analysisDate,
  });
  const closeOperatorContext = buildOperatorContext({
    marketName,
    entries: closeEntries,
    suttaDroughts: closeSuttaDroughts,
    position: "close",
    analysisDate,
  });

  const openDpKindContext = mergeOperatorIntoDpContext(computeDpKindContext(
    marketName,
    openEntries,
    closeEntries,
    allMarketsRecords,
    todayDayName,
    false,
    analysisDate,
  ), openOperatorContext);
  const closeDpKindContext = mergeOperatorIntoDpContext(computeDpKindContext(
    marketName,
    openEntries,
    closeEntries,
    allMarketsRecords,
    todayDayName,
    true,
    analysisDate,
  ), closeOperatorContext);

  // ── 8. Score panels for Open and Close (pure historical scoring, no dpBias in scores) ─
  // The dpBias is applied only inside buildKindPrediction (reranking for kind decision)
  // so individual panel recommendations stay stable and unaffected.
  const openCtx = {
    ...baseCtx,
    suttaDroughts: combinedSuttaDroughts,
    calibration: calibration.open,
    operatorPanelAdjustments: openOperatorContext.panelAdjustments,
  };
  const closeCtx = {
    ...baseCtx,
    suttaDroughts: closeSuttaDroughts,
    calibration: calibration.close,
    operatorPanelAdjustments: closeOperatorContext.panelAdjustments,
  };

  const scoredOpenPicks = scorePanelsForPosition(
    openEntries,
    openCtx,
    undefined,
    OPEN_SCORE_TUNING,
  );
  // Keep the Sutta input ranking frozen to the scorer used by the Above-90
  // model. Panel-profile research is displayed through openPanelPicks only.
  const openPicks = scoredOpenPicks;
  let openPanelPicks = options.useOpenPanelProfile === false
    ? scoredOpenPicks
    : rerankOpenPanelsByProfile(scoredOpenPicks, openEntries);
  if (options.useOpenPanelProfile !== false && marketName === "Sridevi") {
    openPanelPicks = rerankPanelsByProfile(scoredOpenPicks, openEntries, {
      externalPanels: previousMainBazarPanels(allMarketsRecords, analysisDate),
      externalRelation: "overlap",
      oppositeWeight: 0.25,
    });
  } else if (options.useOpenPanelProfile !== false && marketName === "Sridevi Night") {
    openPanelPicks = rerankPanelsByProfile(scoredOpenPicks, openEntries, {
      oppositeWeight: 0.5,
    });
  } else if (options.useOpenPanelProfile !== false && marketName === "Madhur Night") {
    openPanelPicks = preservePanelPrefix(
      openPicks,
      rerankPanelsByProfile(scoredOpenPicks, openEntries, { oppositeWeight: 0.75 }),
      3,
    );
  } else if (options.useOpenPanelProfile !== false && marketName === "Milan Night") {
    openPanelPicks = rerankPanelsByProfile(scoredOpenPicks, openEntries, {
      sourceRelation: "overlap",
      oppositeWeight: -0.35,
    });
  }
  const scoredClosePicks = scorePanelsForPosition(
    closeEntries,
    closeCtx,
    undefined,
    CLOSE_SCORE_TUNING,
  );
  const closePicks = scoredClosePicks;
  let closePanelPicks = CLOSE_LAG3_PROFILE_MARKETS.has(marketName)
    ? rerankPanelsByProfile(scoredClosePicks, closeEntries, { sourceLag: 3 })
    : scoredClosePicks;
  if (marketName === "Sridevi") {
    closePanelPicks = rerankPanelsByProfile(scoredClosePicks, closeEntries, {
      oppositeWeight: 0,
      structureWeight: 0.35,
      transitionWeight: 0.45,
    });
  } else if (marketName === "Time Bazar") {
    closePanelPicks = preservePanelPrefix(
      scoredClosePicks,
      rerankPanelsByFrequencyBlend(scoredClosePicks, closeEntries),
      10,
    );
  } else if (marketName === "Milan Day") {
    closePanelPicks = rerankPanelsByProfile(scoredClosePicks, closeEntries, {
      sourceRelation: "overlap",
    });
  } else if (marketName === "Madhur Night") {
    closePanelPicks = preservePanelPrefix(
      scoredClosePicks,
      rerankPanelsByProfile(scoredClosePicks, closeEntries, { sourceLag: 7 }),
      3,
    );
  } else if (marketName === "Rajdhani Night") {
    closePanelPicks = preservePanelPrefix(
      scoredClosePicks,
      rerankPanelsByProfile(scoredClosePicks, closeEntries, { sourceLag: 3 }),
      3,
    );
  }
  // ── Top-10 panel model (research/panel_top10_v1) ─────────────────────────
  // Open always uses the model. Close switches to it once today's Open is
  // declared; before that the legacy Close order is kept because the
  // pre-Open variant did not beat it in walk-forward testing.
  const declaredOpenPanel = declaredOpen;
  let closePanelModel: PredictionResult["closePanelModel"] = "legacy-pre-open";
  if (options.panelModel !== "legacy") {
    const openOrder = rankPanelsTop10Model(records, "open", todayDayName);
    if (openOrder) openPanelPicks = applyPanelOrder(scoredOpenPicks, openOrder);
    const closeOrder = declaredOpenPanel
      ? rankPanelsTop10Model(records, "close", todayDayName, declaredOpenPanel)
      : null;
    if (closeOrder) {
      closePanelPicks = applyPanelOrder(scoredClosePicks, closeOrder);
      closePanelModel = "top10-with-open";
    }
  }

  const useWeekdayPanels = options.panelPolicy !== "baseline" && options.panelModel !== "legacy";
  const pooled = useWeekdayPanels ? weekdayPanelCounts(marketName, allMarketsRecords, targetISO) : null;
  let openSpPicks = openPanelPicks.filter(pick => pick.kind === "SP" && !pick.isTriple);
  let closeSpPicks = closePanelPicks.filter(pick => pick.kind === "SP" && !pick.isTriple);
  if (pooled) {
    const completeByDate = new Map<string, PanelRecord>();
    const cutoff = historicalCutoffISO(targetISO);
    for (const row of records) {
      const date = getRecordISODate(row);
      if (date && date >= cutoff && LEGAL_PANELS.has(row.openPanel) && LEGAL_PANELS.has(row.closePanel)) {
        completeByDate.set(date, row);
      }
    }
    if (completeByDate.size >= 180) {
      const openCounts = new Map<string, number>();
      const openWeekdayCounts = new Map<string, number>();
      for (const row of completeByDate.values()) {
        openCounts.set(row.openPanel, (openCounts.get(row.openPanel) ?? 0) + 1);
        if (row.day === todayDayName) {
          openWeekdayCounts.set(row.openPanel, (openWeekdayCounts.get(row.openPanel) ?? 0) + 1);
        }
      }
      const openFrequencies = new Map(openSpPicks.map(({ panel }) => [panel,
        (openCounts.get(panel) ?? 0) + 0.12 * (pooled.open.get(panel) ?? 0) + 0.9 * (openWeekdayCounts.get(panel) ?? 0),
      ]));
      openSpPicks = rankWithPanelFrequencies(openSpPicks, openFrequencies, 0.75);
      if (closePanelModel === "top10-with-open") {
        closeSpPicks = rankWithPanelFrequencies(closeSpPicks, pooled.close, 0.5);
      } else if (!declaredOpenPanel) {
        const recentClose = new Map<string, number>();
        const recentDates = [...completeByDate.keys()].sort().slice(-180);
        for (const date of recentDates) {
          const { closePanel } = completeByDate.get(date)!;
          recentClose.set(closePanel, (recentClose.get(closePanel) ?? 0) + 1);
        }
        const closeFrequencies = new Map(closeSpPicks.map(({ panel }) => [panel,
          2 * (recentClose.get(panel) ?? 0) + 0.12 * (pooled.close.get(panel) ?? 0),
        ]));
        closeSpPicks = rankWithPanelFrequencies(closeSpPicks, closeFrequencies, 0.75);
        closePanelPicks = rankWithPanelFrequencies(closePanelPicks, pooled.close, 0);
        closePanelModel = "pooled-pre-open";
      }
    }
  }

  // DP panel lists come from the v3 conditional-logit model (research/dp_panel_v3).
  // The legacy heuristic scorer is kept only as a fallback.
  const dpModel = options.dpPrediction !== undefined ? options.dpPrediction
    : predictDpPanels(marketName, records, allMarketsRecords, analysisDate, { knownOpenPanel: declaredOpenPanel });
  const openDpPicks = dpModel?.openPicks ?? boostDoublePanelFocusPicks(
    scoreDoublePanelsForPosition(
      openEntries,
      openCtx,
      CURRENT_SCORE_TUNING,
      "open",
    ),
    openDpKindContext,
  );
  const closeDpPicks = dpModel?.closePicks ?? boostDoublePanelFocusPicks(
    scoreDoublePanelsForPosition(
      closeEntries,
      closeCtx,
      CLOSE_SCORE_TUNING,
      "close",
    ),
    closeDpKindContext,
  );

  const topPicks = scorePanelsForPosition(
    allPanelEntries,
    {
      ...baseCtx,
      suttaDroughts: combinedSuttaDroughts,
      calibration: calibration.open,
      operatorPanelAdjustments: openOperatorContext.panelAdjustments,
    },
    undefined,
    OPEN_SCORE_TUNING,
  );

  const openKindPrediction = applyPrecisionKindOverride({
    marketName,
    side: "open",
    records,
    allMarketsRecords,
    analysisDate,
    basePrediction: buildKindPrediction(
      openPicks,
      openDpKindContext,
      1.25,
    ),
    dpContext: openDpKindContext,
  });
  const closeKindPrediction = applyPrecisionKindOverride({
    marketName,
    side: "close",
    records,
    allMarketsRecords,
    analysisDate,
    basePrediction: buildKindPrediction(
      scoredClosePicks,
      closeDpKindContext,
      1.3,
    ),
    dpContext: closeDpKindContext,
  });

  return {
    market: marketName,
    analysisDateISO: analysisDate.toISOString(),
    ...(requestedISO !== analysisDate.toISOString() ? {analysisAsOfISO:requestedISO} : {}),
    analysisDayName: todayDayName,
    calibration,
    volumeTier: tier,
    temporalMode,
    temporalMultiplier,
    liquidityMultiplier,
    liquiditySourceMarket,
    liquiditySourceHadPopular,
    honeyPotAlert,
    recordsSinceLastSequence,
    averageDroughtLength: Math.round(averageDroughtLength * 10) / 10,
    combinedSuttaDroughts,
    openSuttaDroughts,
    closeSuttaDroughts,
    suttaDroughts: closeSuttaDroughts,
    saturatedSuttas,
    suttaSignalCounts: countSuttaSignals(closeSuttaDroughts),
    topPicks: topPicks.slice(0, 30),
    openPicks: openPicks.slice(0, 30),
    openPanelPicks: openPanelPicks.slice(0, PANEL_PREDICTION_COUNT),
    closePicks: closePicks.slice(0, 30),
    closePanelPicks: closePanelPicks.slice(0, PANEL_PREDICTION_COUNT),
    ...(options.panelPolicy !== "baseline" ? { spPanelPicks: { open: openSpPicks.slice(0, 30), close: closeSpPicks.slice(0, 30) } } : {}),
    ...(options.includeFullPanelRankings ? { panelRankings: { open: openPanelPicks, close: closePanelPicks } } : {}),
    closePanelModel,
    declaredOpenPanel: declaredOpenPanel ?? null,
    openDpPicks: openDpPicks.slice(0, 30),
    closeDpPicks: closeDpPicks.slice(0, 30),
    openDpDigitFocus: dpModel ? dpModel.openFocus : buildDpDigitFocus(openDpPicks),
    closeDpDigitFocus: dpModel ? dpModel.closeFocus : buildDpDigitFocus(closeDpPicks),
    openKindPrediction,
    closeKindPrediction,
    openDpKindContext,
    closeDpKindContext,
    openOperatorContext,
    closeOperatorContext,
    totalRecordsAnalysed: allPanelEntries.length,
    totalDraws: records.length,
    stats,
  };
}
