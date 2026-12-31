"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import ProfilePanel from "@/components/ProfilePanel";
import { formatRandomBetForCopy } from "@/lib/bet-copy-format";

const AnalysisSection = dynamic(() => import("@/components/AnalysisSection"), {
  ssr: false,
  loading: () => (
    <div className="loading-placeholder" role="status">
      <div className="loading-placeholder-spinner" />
      <span>Loading analysis…</span>
    </div>
  ),
});

const LiveResultsSection = dynamic(() => import("@/components/LiveResultsSection"), {
  ssr: false,
  loading: () => (
    <div className="loading-placeholder" role="status">
      <div className="loading-placeholder-spinner" />
      <span>Loading results…</span>
    </div>
  ),
});

const GameSection = dynamic(() => import("@/components/GameSection"), {
  ssr: false,
  loading: () => <div className="loading-placeholder" role="status">Loading game…</div>,
});

const RepeatedDpSection = dynamic(() => import("@/components/RepeatedDpSection"), {
  ssr: false,
  loading: () => <div className="loading-placeholder" role="status">Loading repeated DP…</div>,
});

type Tab = "calculator" | "analysis" | "live-results" | "game" | "repeated-dp";
type CalcMode = "SP" | "DP" | "TP" | "MPSP" | "MPDP";
type PanelKind = "SP" | "DP" | "TP";

const CALC_MODES: CalcMode[] = ["SP", "DP", "TP", "MPSP", "MPDP"];
const PANEL_DIGIT_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

interface PanelOption {
  panel: string;
  digits: number[];
  sutta: number;
  kind: PanelKind;
}

const getPanelKind = (digits: number[]): PanelKind => {
  const uniqueCount = new Set(digits).size;
  if (uniqueCount === 3) return "SP";
  if (uniqueCount === 2) return "DP";
  return "TP";
};

const ALL_PANEL_OPTIONS: PanelOption[] = (() => {
  const panels: PanelOption[] = [];

  for (let i = 0; i < 10; i++) {
    for (let j = i; j < 10; j++) {
      for (let k = j; k < 10; k++) {
        const digits = [PANEL_DIGIT_ORDER[i], PANEL_DIGIT_ORDER[j], PANEL_DIGIT_ORDER[k]];
        panels.push({
          panel: digits.join(""),
          digits,
          sutta: digits.reduce((sum, digit) => sum + digit, 0) % 10,
          kind: getPanelKind(digits),
        });
      }
    }
  }

  return panels;
})();

const getBaseKindForMode = (mode: CalcMode): PanelKind => {
  if (mode === "MPSP") return "SP";
  if (mode === "MPDP") return "DP";
  return mode;
};

const isMultiPanelMode = (mode: CalcMode) => mode === "MPSP" || mode === "MPDP";

export default function LakshmiBossApp() {
  const [activeTab, setActiveTab] = useState<Tab>("calculator");
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    const openLinkedTab = () => {
      if (window.location.hash === "#live-results") setActiveTab("live-results");
    };
    openLinkedTab();
    window.addEventListener("hashchange", openLinkedTab);
    return () => window.removeEventListener("hashchange", openLinkedTab);
  }, []);

  const haptic = (ms = 8) => {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(ms);
  };

  return (
    <div className="app-shell">
      {/* ── Fixed Top Header ──────────────────────────────────────── */}
      <header className="app-header">
        <div className="app-brand">
          <Image src="/lakshmi-boss-192.png" alt="" width={34} height={34} className="app-brand-mark" unoptimized />
          <span className="app-brand-name">Lakshmi Boss</span>
        </div>

        <button
          className="app-profile-btn"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            haptic();
            setProfileOpen(true);
          }}
          aria-label="Open profile and settings"
          aria-haspopup="dialog"
          aria-controls="profile-settings"
          aria-expanded={profileOpen}
          id="btn-profile"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="10" cy="7" r="3.5" stroke="currentColor" strokeWidth="1.5"/>
            <path d="M3 17c0-3.866 3.134-7 7-7s7 3.134 7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
        </button>
      </header>

      <main key={activeTab} className="app-content">
        <div className="app-view">
          {activeTab === "calculator" && <CalculatorSection />}
          {activeTab === "analysis" && <AnalysisSection />}
          {activeTab === "live-results" && <LiveResultsSection />}
          {activeTab === "game" && <GameSection />}
          {activeTab === "repeated-dp" && <RepeatedDpSection />}
        </div>
      </main>

      <nav className="app-tab-bar" aria-label="Main navigation" data-active-tab={activeTab}>
        <button
          id="tab-calculator"
          aria-current={activeTab === "calculator" ? "page" : undefined}
          className={`app-tab-btn ${activeTab === "calculator" ? "app-tab-btn--active" : ""}`}
          onClick={() => { haptic(); setActiveTab("calculator"); }}
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className="app-tab-icon" aria-hidden="true">
            <rect x="2" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.4"/>
            <path d="M5 6h2M5 9h2M5 12h2M9 6h2M9 9h2M9 12h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            <rect x="4.5" y="3.5" width="7" height="2" rx="0.5" fill="currentColor" opacity="0.4"/>
          </svg>
          Calculator
        </button>
        <button
          id="tab-analysis"
          aria-current={activeTab === "analysis" ? "page" : undefined}
          className={`app-tab-btn ${activeTab === "analysis" ? "app-tab-btn--active" : ""}`}
          onClick={() => { haptic(); setActiveTab("analysis"); }}
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className="app-tab-icon" aria-hidden="true">
            <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4"/>
            <path d="M8 4v4l3 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
            <path d="M2 8h1M13 8h1M8 2v1M8 13v1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
          </svg>
          Analysis
        </button>
        <button
          id="tab-live-results"
          aria-current={activeTab === "live-results" ? "page" : undefined}
          className={`app-tab-btn ${activeTab === "live-results" ? "app-tab-btn--active" : ""}`}
          onClick={() => { haptic(); setActiveTab("live-results"); }}
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className="app-tab-icon" aria-hidden="true">
            <path d="M2 4.5h12M2 8h12M2 11.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
            <circle cx="5" cy="4.5" r="1.4" fill="currentColor"/><circle cx="10.5" cy="8" r="1.4" fill="currentColor"/><circle cx="7" cy="11.5" r="1.4" fill="currentColor"/>
          </svg>
          Results
        </button>
        <button
          id="tab-game"
          aria-current={activeTab === "game" ? "page" : undefined}
          className={`app-tab-btn ${activeTab === "game" ? "app-tab-btn--active" : ""}`}
          onClick={() => { haptic(); setActiveTab("game"); }}
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className="app-tab-icon" aria-hidden="true">
            <rect x="3" y="2" width="10" height="12" rx="2" stroke="currentColor" strokeWidth="1.4"/>
            <path d="M6 6h4M6 9h4M6 12h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
          </svg>
          Game
        </button>
        <button
          id="tab-repeated-dp"
          aria-label="Repeated DP"
          aria-current={activeTab === "repeated-dp" ? "page" : undefined}
          className={`app-tab-btn ${activeTab === "repeated-dp" ? "app-tab-btn--active" : ""}`}
          onClick={() => { haptic(); setActiveTab("repeated-dp"); }}
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className="app-tab-icon" aria-hidden="true">
            <path d="M2 7V5a2 2 0 0 1 2-2h9l-2-2m2 2-2 2M14 9v2a2 2 0 0 1-2 2H3l2 2m-2-2 2-2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          <span>Repeated<span className="dp-suffix"> DP</span></span>
        </button>
      </nav>

      {/* ── Profile Side Panel ──────────────────────────────────────── */}
      <ProfilePanel isOpen={profileOpen} onClose={() => setProfileOpen(false)} />
    </div>
  );
}

// ─── Calculator Section ───────────────────────────────────────────────────────
function CalculatorCopyButton({ panels, haptic }: { panels: string[]; haptic: (ms: number) => void }) {
  const [feedback, setFeedback] = useState<"copied" | "failed" | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const disabled = panels.length === 0;
  const isCopied = feedback === "copied";

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const handleCopy = async () => {
    haptic(12);
    try {
      await navigator.clipboard.writeText(formatRandomBetForCopy(panels.join("-")));
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setFeedback(null), 2000);
  };

  return (
    <button
      type="button"
      className={`calc-copy-btn shrink-0 whitespace-nowrap ${isCopied ? "calc-copy-btn--done" : ""} ${disabled ? "calc-copy-btn--disabled" : ""}`}
      onClick={handleCopy}
      disabled={disabled}
    >
      {isCopied ? (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2 7l4 4 6-7" stroke="#34D399" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
      ) : (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="4" y="1" width="9" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.3"/><path d="M1 4.5v7A1.5 1.5 0 002.5 13h7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
      )}
      {isCopied ? "Copied" : feedback === "failed" ? "Copy failed" : "Copy all"}
    </button>
  );
}

function CalculatorSection() {
  const [mode, setMode] = useState<CalcMode>("SP");
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [selectedPanelDigits, setSelectedPanelDigits] = useState<number[]>([]);
  const [common1, setCommon1] = useState("");
  const [common2, setCommon2] = useState("");
  const [filtersExpanded, setFiltersExpanded] = useState(false);

  const haptic = (ms = 8) => {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(ms);
  };

  const multiPanelMode = isMultiPanelMode(mode);

  const toggleNumber = (n: number) => {
    haptic();
    setSelectedNumbers((prev) =>
      prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]
    );
  };

  const togglePanelDigit = (n: number) => {
    haptic();
    setSelectedPanelDigits((prev) =>
      prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]
    );
  };

  const { results, commonFilteredResults, commonFilterLabel, skippedResults } = useMemo(() => {
    const baseKind = getBaseKindForMode(mode);
    const basePanels = ALL_PANEL_OPTIONS.filter((option) => option.kind === baseKind);
    const common1Digits = common1.match(/\d/g) ?? [];
    const common2Digits = common2.match(/\d/g) ?? [];
    const hasCommon1 = common1Digits.length > 0;
    const hasCommon2 = common2Digits.length > 0;
    const commonFilterLabel = hasCommon1 && hasCommon2
      ? "Common filters"
      : hasCommon1 ? "Common 1" : "Common 2";

    const matched: string[] = [];
    const commonFiltered: string[] = [];
    const skipped: string[] = [];

    for (const option of basePanels) {
      const matchesSutta = selectedNumbers.length === 0 || selectedNumbers.includes(option.sutta);
      const matchesPanelDigits = !multiPanelMode || selectedPanelDigits.length === 0
        || option.digits.every((digit) => selectedPanelDigits.includes(digit));
      if (!matchesSutta || !matchesPanelDigits) {
        skipped.push(option.panel);
        continue;
      }

      const matchesCommon1 = !hasCommon1 || common1Digits.some((digit) => option.panel.includes(digit));
      const matchesCommon2 = !hasCommon2 || common2Digits.some((digit) => option.panel.includes(digit));
      if (matchesCommon1 && matchesCommon2) {
        matched.push(option.panel);
      } else {
        commonFiltered.push(option.panel);
      }
    }

    return { results: matched, commonFilteredResults: commonFiltered, commonFilterLabel, skippedResults: skipped };
  }, [mode, multiPanelMode, selectedNumbers, selectedPanelDigits, common1, common2]);

  return (
    <div className="calc-page">
      {/* ── Configure Card ───────────────────────────────────── */}
      <div className="card calc-configure-card">
        {/* Mode segment */}
        <div id="calculator-mode-label" className="calc-section-label">Mode</div>
        <div className="calc-mode-strip" data-mode={mode} role="group" aria-labelledby="calculator-mode-label">
          {CALC_MODES.map((m) => (
            <button
              key={m}
              id={`mode-${m.toLowerCase()}`}
              aria-pressed={mode === m}
              className={`calc-mode-btn ${mode === m ? "calc-mode-btn--active" : ""}`}
              onClick={() => { haptic(); setMode(m); }}
            >
              {m}
            </button>
          ))}
        </div>

        {/* Sutta grid */}
        <div className="calc-section-row">
          <span id="calculator-sutta-label" className="calc-section-label">Sutta</span>
          {selectedNumbers.length > 0 && (
            <button className="calc-clear-btn" onClick={() => { haptic(); setSelectedNumbers([]); }}>
              Clear
            </button>
          )}
        </div>
        <div className="calc-sutta-grid" role="group" aria-labelledby="calculator-sutta-label">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
            <button
              key={n}
              className={`calc-sutta-btn ${selectedNumbers.includes(n) ? "calc-sutta-btn--active" : ""}`}
              aria-pressed={selectedNumbers.includes(n)}
              onClick={() => toggleNumber(n)}
            >
              {n}
            </button>
          ))}
        </div>

        {multiPanelMode && (
          <div className="calc-extra-digits">
            <div className="calc-section-row">
              <span id="calculator-extra-digits-label" className="calc-section-label">{mode}</span>
              {selectedPanelDigits.length > 0 && (
                <button className="calc-clear-btn" onClick={() => { haptic(); setSelectedPanelDigits([]); }}>
                  Clear
                </button>
              )}
            </div>
            <div className="calc-sutta-grid" role="group" aria-labelledby="calculator-extra-digits-label">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  className={`calc-sutta-btn ${selectedPanelDigits.includes(n) ? "calc-sutta-btn--active" : ""}`}
                  aria-pressed={selectedPanelDigits.includes(n)}
                  onClick={() => togglePanelDigit(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Common filters — collapsible */}
        <button
          className="calc-filters-toggle"
          aria-expanded={filtersExpanded}
          aria-controls="calculator-common-filters"
          onClick={() => { haptic(); setFiltersExpanded((v) => !v); }}
        >
          <span className="calc-section-label">
            Common Filters
            {(common1 || common2) && (
              <span className="calc-filter-dot" aria-hidden="true" />
            )}
          </span>
          <svg
            width="16" height="16" viewBox="0 0 16 16" fill="none"
            className="calc-filters-chevron"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>

        <div className="calc-filters-reveal" id="calculator-common-filters" inert={!filtersExpanded}>
          <div className="calc-filters-clip">
            <div className="calc-filters-body">
              <div className="calc-input-group">
                <label htmlFor="common-1" className="calc-input-label">Common 1</label>
                <input
                  id="common-1"
                  type="text"
                  inputMode="numeric"
                  className="calc-input"
                  placeholder="e.g. 1 3 7"
                  value={common1}
                  onChange={(e) => setCommon1(e.target.value.replace(/[^\d\s,-]/g, ""))}
                />
              </div>
              <div className="calc-input-group">
                <label htmlFor="common-2" className="calc-input-label">Common 2</label>
                <input
                  id="common-2"
                  type="text"
                  inputMode="numeric"
                  className="calc-input"
                  placeholder="e.g. 2 5 9"
                  value={common2}
                  onChange={(e) => setCommon2(e.target.value.replace(/[^\d\s,-]/g, ""))}
                />
              </div>
              {(common1 || common2) && (
                <button
                  className="calc-clear-btn calc-clear-btn--filters"
                  onClick={() => { haptic(); setCommon1(""); setCommon2(""); }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Results Card ─────────────────────────────────────── */}
      <div className="card calc-results-card">
        <div className="calc-results-header">
          <div className="calc-results-title-row">
            <h2 className="calc-results-title">Results</h2>
            <output className="calc-results-count-badge" aria-label="Matching panels">
              <span key={results.length}>{results.length}</span>
            </output>
          </div>
          <CalculatorCopyButton panels={results} haptic={haptic} />
        </div>

        {results.length > 0 ? (
          <div className="calc-results-grid">
            {results.map((r) => (
              <span key={r} className="calc-result-chip">{r}</span>
            ))}
          </div>
        ) : (
          <div className="calc-results-empty">
            <span>∅</span>
            <p>No panels match these filters.</p>
          </div>
        )}
      </div>

      {commonFilteredResults.length > 0 && (
        <section className="card calc-results-card" aria-labelledby="common-filtered-results-title">
          <div className="calc-results-header gap-2">
            <div className="calc-results-title-row">
              <h2 id="common-filtered-results-title" className="calc-results-title">
                Filtered out by {commonFilterLabel}
              </h2>
              <span className="calc-results-count-badge calc-results-count-badge--muted">
                {commonFilteredResults.length}
              </span>
            </div>
            <CalculatorCopyButton panels={commonFilteredResults} haptic={haptic} />
          </div>
          <div className="calc-results-grid">
            {commonFilteredResults.map((panel) => (
              <span key={panel} className="calc-result-chip">{panel}</span>
            ))}
          </div>
        </section>
      )}

      {skippedResults.length > 0 && (
        <details className="card calc-results-card calc-skipped-card">
          <summary className="calc-skipped-summary">
            <span>Skipped panels</span>
            <span className="calc-results-count-badge calc-results-count-badge--muted">{skippedResults.length}</span>
          </summary>
          <div className="calc-skipped-body">
            <CalculatorCopyButton panels={skippedResults} haptic={haptic} />
            <div className="calc-results-grid calc-results-grid--skipped">
              {skippedResults.map((r) => (
                <span key={r} className="calc-result-chip calc-result-chip--skipped">{r}</span>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
