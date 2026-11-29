# V2 Close forecasting at 60 panels

The fitted Close shortlist and V2's original merged shortlist each contain exactly 60 distinct panels. The fitted model chooses its own mix of panel types. Results measure exact matches in the shortlist.

| Forecast | October–November, original | October–November, fitted | November, original | November, fitted |
| --- | ---: | ---: | ---: | ---: |
| Close before Open | 113/368 (30.71%) | 146/368 (39.67%) | 47/159 (29.56%) | 66/159 (41.51%) |
| Jodi Close after full Open | 120/368 (32.61%) | 142/368 (38.59%) | 53/159 (33.33%) | 65/159 (40.88%) |

Across the full July–November replay, the pre-Open shortlist went from 320 to 387 hits out of 1,028, and known-Open Close went from 367 to 409. July–September was used for screening. In October–November, pre-Open Close gained 8.97 percentage points (95% date-bootstrap interval +3.61 to +14.51). Known-Open Close gained 5.98 points (+2.30 to +9.97). The one-sided date-grouped p-values, Holm-adjusted across six selected model-family and forecast-channel comparisons, were 0.0081 and 0.0120, respectively. The earlier 1,000-variant study used overlapping outcomes. Treat those intervals and tests as retrospective diagnostics. They do not establish prospective accuracy.

## Models and results by market

Conditional logit fits the distribution over 220 possible panels jointly, using pooled historical frequency, recency, panel structure, digit patterns and transitions. Three feature sets, three ridge penalties and three blend weights produced 27 configurations per channel. Training used 3,955 completed weekday draws from January 6, 2025 through June 30, 2026. July–August screened for nonnegative gains, and September selected among those that outperformed V2. Frozen choices were then replayed on October and November. Each historical feature uses earlier draws only. [Conditional logit method](https://eml.berkeley.edu/reprints/mcfadden/zarembka.pdf)

- **Before Open.** The selected variant uses two historical windows of 90 and 450 draws, pooled weights, and market-specific adjustments. It gained hits in eight markets, tied two, and lost hits in three over October–November. Sridevi rose from 6 to 18 hits out of 33, and Kalyan Night fell from 12 to 6 out of 28.
- **After full Open.** The selected variant blends a simpler 450-draw fitted ranking with the existing known-Open V2 ranking at equal weight. The known Open enters through the V2 component. It gained hits in nine markets, tied two, and lost hits in Madhur Day and Milan Day. The fitted known-Open score was lower than the pre-Open fitted score in November. Entering Open therefore did not improve this particular November comparison.
- **Open.** The best fitted model gained 19 hits out of 368 in October–November, with a date interval spanning zero. A second study calibrated the chance of each panel type and reallocated the same 60 slots across the types. Its strongest Open candidate went from 118 to 143 hits out of 368. Its adjusted p-value was 0.059, so it remains a research result. The alternative also improved pre-Open Close, but gained fewer held-period hits than the fitted Close model.

The optional **Copy model-ranked Close 60** button uses the fitted shortlist. The existing 60-panel merge copy, separate Top 10, SP-30 and DP-20 lists, and Sutta and Jodi-digit results retain their existing rankings. The fitted control is available Monday–Thursday before Open or after a full Open panel, given sufficient chart history.

## Reproduce

Export the baseline ledger as described in the [initial V2 study](REPORT.md). With that replay directory, run `learn_joint.py <replay-dir> <chart.csv.gz> <joint-results.json>` and `allocate.py <replay-dir> <allocation-results.json>` from this directory. Use `export_joint_weights.py <chart.csv.gz> <replay-dir> <joint-results.json> <weights.json> <expected-shortlists.json>` to refit the selected configurations and reproduce the calibration. The runtime check `node verify-joint.cjs <chart.csv.gz> <replay-dir> <expected-shortlists.json>` matched every panel and its order on all 2,056 Close forecasts.
