export interface PredictionResult {
  scheduledGame?: Partial<Record<"open" | "close", NonNullable<ReturnType<typeof import("../scheduled-panels").scheduledPreview>>>>;
  market: string;
  analysisDateISO: string;
  /** Original request instant when a completed result advances the target. */
  analysisAsOfISO?: string;
  analysisDayName: string;
  calibration: MarketCalibration;
  volumeTier: "High" | "Medium" | "Low";
  temporalMode: "Payday" | "Month-End" | "Normal";
  temporalMultiplier: number;
  liquidityMultiplier: number;
  liquiditySourceMarket: string | null;
  liquiditySourceHadPopular: boolean;
  honeyPotAlert: boolean;
  recordsSinceLastSequence: number;
  averageDroughtLength: number;
  combinedSuttaDroughts: Record<string, number>;
  openSuttaDroughts: Record<string, number>;
  closeSuttaDroughts: Record<string, number>;
  suttaDroughts: Record<string, number>;
  saturatedSuttas: string[];
  suttaSignalCounts: Record<SuttaSignalState, number>;
  topPicks: PanelPick[];
  openPicks: PanelPick[];
  openPanelPicks: PanelPick[];
  closePicks: PanelPick[];
  closePanelPicks: PanelPick[];
  spPanelPicks?: { open: PanelPick[]; close: PanelPick[] };
  panelShortlist40?: { open: string[]; close: string[] };
  additionalPanelPicks?: Readonly<Record<"open" | "close", { sp: PanelPick[]; dp: PanelPick[]; originalDp?: PanelPick[] }>>;
  /** Opt-in 60-panel reference sets for historical replays. */
  combinedPanelShortlist?: { open: string[]; close: string[] };
  fittedCloseShortlist?: string[];
  /** Opt-in full orders for combined analysis. Absent from the V1 result. */
  panelRankings?: { open: PanelPick[]; close: PanelPick[] };
  /** Which ranker produced closePanelPicks. */
  closePanelModel: "top10-with-open" | "legacy-pre-open" | "pooled-pre-open";
  /** Today's declared Open panel used by the Close model, if any. */
  declaredOpenPanel: string | null;
  openDpPicks: PanelPick[];
  closeDpPicks: PanelPick[];
  openDpDigitFocus: DpDigitFocus | null;
  closeDpDigitFocus: DpDigitFocus | null;
  openKindPrediction: PanelKindPrediction;
  closeKindPrediction: PanelKindPrediction;
  openDpKindContext: DpKindContext;
  closeDpKindContext: DpKindContext;
  openOperatorContext: OperatorContext;
  closeOperatorContext: OperatorContext;
  totalRecordsAnalysed: number;
  totalDraws: number;
  stats: MarketStats;
}

/**
 * Contextual DP/SP bias computed from proven statistical patterns.
 * dpBias > 1.0 → more DP likely; < 1.0 → more SP likely.
 */
export interface DpKindContext {
  /** Final multiplier applied to DP panel scores before kind prediction. */
  dpBias: number;
  /** Weekday component of the bias. */
  weekdayBias: number;
  /** Human-readable list of active signals and their multipliers. */
  signals: string[];
}

export interface OperatorContext {
  panelAdjustments: Record<string, number>;
  dpBiasMultiplier: number;
  signals: string[];
  mood: "balanced" | "defensive" | "hooking";
  regime: "iron" | "conservative" | "standard" | "hooking" | "hot" | "trap";
  generosityIndex: number;
}

export type PanelKind = "SP" | "DP";

export interface PanelKindPrediction {
  predictedKind: PanelKind;
  confidence: number;
  estimatedDpRate: number;
  dpBias: number;
  dpSignals: string[];
  scores: Record<PanelKind, number>;
  top30Counts: Record<PanelKind, number>;
}

export interface PanelPick {
  panel: string;
  sutta: number;
  kind: PanelKind;
  score: number;
  isHoneyPotPick: boolean;
  isSequential: boolean;
  isTriple: boolean;
  breakdown: {
    recencyScore: number;
    seqPenalty: number;
    luckyPenalty: number;
    triplePenalty: number;
    saturationPenalty: number;
    cooldownPenalty: number;
    dayBoost: number;
    jodiPenalty: number;
    operatorAdjustment?: number;
  };
}

export interface JodiAnalysis {
  openSutta: number;
  openPanel: string | null;
  calibration: MarketCalibration["jodi"];
  jodiStrength: number;
  jodiFrequencies: Array<{
    jodi: string;
    closeSutta: number;
    count: number;
    percentage: number;
    ratio: number;
    edge: "favored" | "avoid" | "neutral";
  }>;
  favoredCloseSuttas: number[];
  avoidedCloseSuttas: number[];
  blacklistedCloseSuttas: number[];
  safeCloseSuttas: number[];
  closeSuttaPenalties: Record<number, number>;
  adjustedClosePicks: PanelPick[];
  /** Displayed Top-10 Close panels (Top-10 model when the Open panel is known). */
  adjustedClosePanelPicks: PanelPick[];
  fullClosePanelOrder?: string[];
  adjustedCloseDpPicks: PanelPick[];
  adjustedCloseDpDigitFocus: DpDigitFocus | null;
  kindPrediction: PanelKindPrediction;
  totalMatchingDraws: number;
}

export interface DpDigitFocus {
  digits: [string, string];
  pairKey: string;
  score: number;
  confidence: number;
  depth: number;
  supportPanels: string[];
}

export type SuttaSignalState =
  "fresh" | "warming" | "danger" | "cooling" | "snapback" | "unknown";

export interface SuttaSignal {
  state: SuttaSignalState;
  label: string;
  scorePenalty: number;
  color: string;
  description: string;
}

export interface MarketStats {
  totalRecords: number;
  totalDraws: number;
  openPanelCount: number;
  closePanelCount: number;
  sequenceCount: number;
  sequenceRate: number;
  openSequenceCount: number;
  openSequenceRate: number;
  closeSequenceCount: number;
  closeSequenceRate: number;
  tripleCount: number;
  tripleRate: number;
  openTripleCount: number;
  openTripleRate: number;
  closeTripleCount: number;
  closeTripleRate: number;
  jodiCount: number;
  topOpenPanels: Array<{ panel: string; count: number }>;
  topClosePanels: Array<{ panel: string; count: number }>;
  topJodis: Array<{ jodi: string; count: number }>;
  suttaDistribution: Record<string, number>;
  openSuttaDistribution: Record<string, number>;
  closeSuttaDistribution: Record<string, number>;
}

export type CalibrationLevel = "weak" | "fair" | "strong";

export interface ModelCalibration {
  panel30: number;
  sutta30: number;
  level: CalibrationLevel;
  suttaLevel: CalibrationLevel;
  scoreBias: number;
  recencyScale: number;
  suttaPressureScale: number;
  popularPenaltyScale: number;
}

export interface JodiCalibration extends ModelCalibration {
  strength: number;
}

export interface MarketCalibration {
  open: ModelCalibration;
  close: ModelCalibration;
  jodi: JodiCalibration;
}

