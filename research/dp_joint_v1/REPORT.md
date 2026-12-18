# DP timing and panel forecasts

**Decision: keep the verified alert off.** The best timing model peaked at 42.50%. The panel model improved average probability scores slightly. Every tested return interval includes a loss. The 2026 data has been explored repeatedly, so this is retrospective evidence only.

## Replay

Run from the repository root with Python 3.13, NumPy, pandas, SciPy, scikit-learn (tested with 1.8.0) and threadpoolctl.

```sh
python -B -m unittest discover -s research/dp_joint_v1
python research/dp_joint_v1/replay.py
```

Pass `--output history.csv` to write scored historical outcomes plus `history.panels.csv`. Both use date, market and side as keys. Each panel probability includes the probability that the draw is a DP. The 90 columns sum to dp_probability. The digit probabilities also include DP occurrence. The files contain actual outcomes and must stay separate from any future forecast ledger.

The replay uses [older chart rows](../dp_only_v1/chart_rows.csv) from 2020 through July 28, 2024 for matching markets, the [14-market snapshot](../../backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz) and [December extension](../../backtest_reports/2026-12-18-sutta-input.json). Conflicting duplicates stop the run. Market history lengths differ. Historical revisions and publication times cannot be verified from these files.

2020–21 provides initial history. Fit on 33,932 sessions from 2022–25. Evaluate 8,378 sessions from January 1 through December 17, 2026, including 2,123 DPs. Model coefficients stay fixed. Counts update after each date. Close features may use the same market's declared Open. Every SP and triple counts as a miss for DP coverage.

## When and where

Lower Brier scores mean smaller squared probability errors.

| Model | Brier | Highest probability |
|---|---:|---:|
| Training prevalence | 0.189190 | 25.39% |
| Market and session, weekday and session | 0.187971 | 33.17% |
| Schedule with declared Open DP flag for Close | 0.187572 | 38.73% |
| Also previous result and smoothed 7/60-session rates | 0.187539 | 39.66% |
| Boosted trees on those inputs | 0.187053 | 42.50% |

The tree improved on schedule by 0.000918 (paired 95% interval for change −0.001491 to −0.000326). The primary joint model uses the simpler declared-Open logistic estimate. Among its 155 forecasts at or above 35%, all Close, 58 were DPs. Only 11 contained the predicted digit. These cutoffs are diagnostics.

Before Open, the highest schedule estimate among observed sessions each day hit 28.45% versus a daily average of 24.28% across 348 dates. The difference interval spans −0.31 to +8.60 percentage points. This assumes the day's available markets are known and averages across ties.

## Which digit or panel

The conditional model learns one regularized score across 90 panels using pooled, session, market, weekday and trailing 90-day counts, digit roles, sum and overlap with previous results and declared Open. Digit scores sum the matching panel probabilities. The frequency baseline uses expanding pooled counts plus five per panel. Conditional log loss was 4.49565 versus 4.50020 for frequency and 4.49981 for uniform. The paired difference versus frequency was −0.00807 to −0.00132. This comparison does not establish improvement over the app's separate v3 ranker.

| Target | Frequency hits | Model hits / 8,378 | First 4,378 / last 4,000 | Historical net | 95% interval |
|---|---:|---:|---:|---:|---:|
| Digit anywhere (18 panels) | 450 | 456 | 238 / 218 | +0.71% | −6.65 to +7.83% |
| Repeated digit (9) | 215 | 228 | 118 / 110 | +0.71% | −10.20 to +12.33% |
| Single digit (9) | 216 | 220 | 117 / 103 | −2.47% | −13.58 to +9.05% |
| Highest 18 panel scores | 463 | 480 | 244 / 236 | +5.49% | −1.71 to +12.53% |
| Highest 30 panel scores | 748 | 758 | 392 / 366 | +0.48% | −5.66 to +6.63% |

The first-ranked exact panel matched 29 times versus 27 for frequency. The top nine matched 234 versus 244. The model can improve average scores while losing ground at a specific cutoff.

Historical net per unit of turnover equals 300 × hit fraction / panel count − 0.90. This assumes equal weights, gross payout and an unconditional 10% turnover credit. Loss-only cashback has different arithmetic. At 8% flat credit subtract two percentage points. Intervals resample calendar weeks together 5,000 times with seed 42. They do not account for searching multiple targets, prior inspection of 2026 or changes across years.

## Fresh evaluation

Freeze this version before collecting fresh results. Record probabilities, model version, publication time, known Open and eligible sessions before each outcome. Retain misses and abstentions. Compare timing Brier score and conditional panel log loss against the same baselines and the deployed v3 ranker on matched sessions. Keep the existing 90% gate closed pending separate prospective verification.
