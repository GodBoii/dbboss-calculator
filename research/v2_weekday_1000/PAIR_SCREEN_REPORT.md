# V2 panel prediction with digit-pair adjustments

The replay covered 1,948 Monday–Thursday draw dates and markets from March 2 to November 26, 2026. It tested 1,000 candidate formulas in each Open, pre-Open Close, and known-Open Close forecast. Each candidate preserved the existing number of SP, DP, and triple slots on every evaluated draw. The app rankings stay as they are while two recipes await forward results.

## October–November results

| Forecast and list | October | November | Combined exact-panel hits |
| --- | ---: | ---: | ---: |
| Open, mixed 60 | 69 → 71 / 209 | 49 → 51 / 159 | 118 → 122 / 368 (+1.09 pp) |
| Pre-Open Close, mixed 60 | 66 → 61 / 209 | 47 → 51 / 159 | 113 → 112 / 368 (−0.27 pp) |
| Known-Open Close, mixed 60 | 67 → 66 / 209 | 53 → 53 / 159 | 120 → 119 / 368 (−0.27 pp) |
| Pre-Open Close, SP-30 on SP outcomes | 36 → 38 / 156 | 22 → 27 / 117 | 58 → 65 / 273 (+2.56 pp) |

- **Open.** The selected recipe used 700 calendar days of pooled history. It rewards positive pair residuals using the within-type percentile at a 0.45 weight. It recovered 19 misses and displaced 15 hits. The week-bootstrap interval was −3.09 to +4.76 percentage points. The original, smaller union showed a weaker pattern, gaining two hits overall with a loss in October. The Open Top 10 lost five hits with its own selected recipe.
- **Pre-Open Close SP-30.** The main signal estimates pair lift from draws whose previous local Close Sutta matches the current previous Close Sutta, using 90 calendar days. It gained hits in all six date blocks. A small weekday-pair layer added four selection-period hits and zero in October–November. The combined SP rule recovered 12 misses and displaced five hits. Kalyan and Supreme Day together account for the net gain of seven, with other markets combining to a tie. The week-bootstrap interval was +0.32 to +4.84 points, and the one-sided week-level sign-flip p-value was 0.075 before adjustment and 1.00 after Holm adjustment. Its gains apply to exact SP picks within the SP-30 list.
- **Pre-Open Close DP-20.** The selected rule gained one October hit and lost one in November. Known-Open Close DP-20 gained one October hit and tied November. Neither supports a change.
- **Incremental layers.** Known-Open Close mixed 60 initially gained one October–November hit. Adding recent pair dispersion improved the selection-period total by five and cost two evaluation hits, for a net loss of one. That is the same failure mode as continuing to optimize solely on past scores.
- **Small changes near the cutoff.** A separate screen left the inner ranks intact and let up to 2, 4, or 8 panels per type cross the shortlist boundary. The selected mixed-60 recipes changed the combined hit count by +3 Open, −1 pre-Open Close, and +1 known-Open Close. The week intervals included zero for all three.
- **The original 25% pair recipe.** Replaying it exactly reproduced 113 → 116 pre-Open Close hits in October–November. On the longer March–September comparison it went 521 → 516, including an eight-hit loss in May–June. The wider screen treated that recipe as a historical control because its October and November results were already known.

![The replay scatter shows each of the 1,000 mixed-60 variants and the weekly gains of the selected recipes.](pair-replay.png)

In the scatterplots, numbered red points are the initial and incremental selections. The brown diamond marks the cutoff-only challenger. The weekly plots follow the final incremental recipe against V2 for each forecast timing.

## Which historical patterns carry over

![Heatmaps of pair residuals and their correlations across four periods for Open and Close SP and DP.](pair-history.png)

- The Open SP pair **7/8** moved from 1.03 to 1.18 times its smoothed expected count between July–September and October–November. The **6/7** pair stayed below expectation at 0.81 and 0.84. The correlation across the full Open SP pair map was only **0.09** between those periods.
- For Close DP, **2/9** rose from 1.12 to 1.31 times expectation, while **0/8** fell from 1.03 to 0.85. The full pair map correlated **0.21** between the same periods. Close SP was at **0.03**, and Open DP at **−0.21**.
- Individual pairs can look stable while the overall ordering shifts. In this replay, the long-run positive-pair rule worked better for Open than conditioning on a single recent market pattern. The previous Close Sutta provided a candidate signal within SP-30, but the same family failed to carry its gain into the mixed pre-Open Close list.

The ratios compare smoothed observed counts with expected counts under digit independence within panel type. The charts pool completed Monday–Thursday records and describe the historical windows. They do not select the pair rules.

## Replay design

The catalogue cross-products 25 signal definitions, five calendar lookbacks from 42 to 700 days, two score transforms, and four blend weights. The signal families cover local versus pooled lift, weekday and opposite-side transfer, drift and agreement, strong and weak pair components, repeated and distinct DP pairs, independent digit likelihood, exact-panel and Sutta residuals, and prior-draw and Open-to-Close transitions. This creates 1,000 configurations reused at five endpoints for each of three forecast timings. Configurations can yield identical shortlist decisions. [Formula implementation](pair_features.py)

Each draw uses earlier chart rows. Only known-Open Close can use the current Open panel. Friday–Sunday chart records can enter the historical features, while the forecasts are scored Monday–Thursday. Source-only outcomes from the earlier audit stay out of feature history. The earlier ledger adds 920 newly replayed draws. July 1 and 2 are grouped with May–June. The original July–November ledger contributes the remaining 1,028 draws. [Source notes](../../backtest_reports/2026-11-29/jodi-close-audit.md)

Selection used four blocks with 455, 465, 429, and 231 draws respectively. A candidate needed four or more net gains, improvement in at least three blocks, at most two lost hits in any block, and no September loss. Qualifiers were ordered by selection net gain, worst-block gain, then September gain. Up to two incremental layers could add six or twelve percent weight on a different shortlisted signal, with the same gain requirement against the previous stage. October and November were excluded from selection in this run. Earlier project studies had already used those outcomes. Week intervals use nine evaluation weeks and Holm correction covers 18 final model decisions. These historical results cannot establish a prospective lift.

## Reproduce and score new draws

Export the [July–November baseline ledger](REPORT.md#reproduce) and export the early dates using the same chart snapshot. For the early run, use shard numbers 0 through 3 and save each shard under `early-<shard>.jsonl` in its own replay directory.

```text
node research/v2_weekday_1000/export.cjs backtest_reports/2026-11-29/weekday-panel-source.csv.gz 2026-03-02 2026-07-02 <shard> 4
python research/v2_weekday_1000/pair_screen.py <july-november-replay> <early-replay> backtest_reports/2026-11-29/weekday-panel-source.csv.gz <output-directory>
python research/v2_weekday_1000/plot_pair_screen.py backtest_reports/2026-11-29/weekday-panel-source.csv.gz <output-directory> <output-directory>
```

The forward scorer reads the two frozen recipes from the committed results. With updated chart history and new V2 replay files exported for November 30 onward, it reports the paired hit counts overall and by date. The forward scorer reproduced both October–November results in an internal parity check, and removing the target date from the source did not change its score.

```text
python research/v2_weekday_1000/score_pair_forward.py <updated-chart.csv.gz> <new-replay.jsonl>
```

[Full results and market splits](pair-screen-results.json) · [All 15,000 scored configurations](pair-variants.csv.gz)
