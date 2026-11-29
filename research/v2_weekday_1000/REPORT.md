# V2 Monday–Thursday prediction study

V2 now offers an optional copy of 60 unique panels on Open, Close, and Jodi Close. The shortlist retains the existing Top 10, SP-30, and DP-20 picks. Each overlap is filled by the next available panel of the same type from the full V2 ranking. Hit-rate gains from this output reflect additional unique coverage. The same-budget ranking experiments did not earn a production change.

| V2 forecast | Original union, all 1,028 draws | 60 unique, all 1,028 draws | Original union, November 159 | 60 unique, November 159 |
| --- | ---: | ---: | ---: | ---: |
| Open | 316/1,028 (30.74%) | 357/1,028 (34.73%) | 42/159 (26.42%) | 49/159 (30.82%) |
| Close before Open | 302/1,028 (29.38%) | 320/1,028 (31.13%) | 42/159 (26.42%) | 47/159 (29.56%) |
| Close after full Open | 347/1,028 (33.75%) | 367/1,028 (35.70%) | 52/159 (32.70%) | 53/159 (33.33%) |

The original union averaged 51.75 Open, 56.91 pre-Open Close, and 57.63 known-Open Close unique panels per draw. The added entries explain why the coverage gain is largest on Open. Every previously covered outcome remains covered. The underlying lists and their probabilities are the same.

## Ranking experiments

Each panel screen used 25 feature families × 5 lookbacks × 2 directions × 4 blend weights, totaling 1,000 parameterized variants. These cover exact frequency, recent change, pooled frequencies, weekday counts, panel gaps, digit and pair prevalence, panel geometry, previous-draw overlap, and transitions. A variant adjusts the normalized V2 rank by a signed standardized historical feature. The analysis reused this bank at the merged, Top-10, SP-30, and DP-20 budgets in three forecast channels. The merged comparison preserved each draw's original unique-panel count but allowed a different mix of types.

| Same-count merged finalist | Development gain | September gain | October gain | November baseline → finalist | November change, 95% date-bootstrap interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open, pooled 30-draw digit frequency | +16 | +15 | +16 | 42 → 44 / 159 | +1.26 pp (−7.46 to +8.98) |
| Pre-Open Close, local 120-draw digit frequency | +16 | +13 | +14 | 42 → 53 / 159 | +6.92 pp (+0.64 to +14.84) |
| Known-Open Close, 60-draw transition by panel type | +14 | +13 | +15 | 52 → 59 / 159 | +4.40 pp (−1.55 to +10.60) |

These pointwise intervals do not adjust for multiple comparisons. The pre-Open Close winner’s one-sided date sign-flip p-value was 0.044 before adjustment and 0.796 after Holm adjustment across the 18 screened channel and endpoint decisions. No candidate cleared 0.05 after adjustment. The best endpoint results included pre-Open Close SP-30 at 22 → 32 hits out of 117 eligible outcomes and known-Open Close Top-10 at 10 → 14 out of 159. Neither replicated strongly enough to change the current rankings.

Two follow-up screens tested smaller changes:

- **Duplicate slots only.** Each channel tried 100 ways to rank only the added slots, keeping the original picks and the 60-panel total. The selected strategies scored 49, 44, and 55 November hits, versus 49, 47, and 53 for the simple fill. The known-Open gain was two hits, with a date-bootstrap interval spanning zero.
- **Sutta.** Each channel tried 250 ways to aggregate the features into digit scores and blend them with V2's Top-6 order. The selected alternatives lost 8 Open, 10 pre-Open Close, and 13 known-Open Close Top-6 hits in November. Their 36-entry pre-Open Jodi grid fell from 67 to 55 hits. With Open known, the six-entry Jodi hit count equals Close Sutta Top-6.

Daily dates were chronological and the history available before each target drove its features. July 6–August 31 (429 events) was development. September (231) and October (209) were separate validation periods. Eligibility required no development loss and positive gains in each validation month. November (159) was held out from selection in these screens. This is retrospective. The inherited V2 model and other prior studies have used overlapping data. The date sign-flip and bootstrap group markets by date and do not account for all possible serial dependence. [Rolling-origin evaluation](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation) · [Specification search and data reuse](https://doi.org/10.1111/1468-0262.00152)

The replay covers 13 markets and uses the frozen source from the earlier Jodi Close report. It uses 12 corroborated alternate outcomes for scoring only and omits disabled Supreme Night. Friday–Sunday can contribute to earlier histories. The research signals use up to 850 calendar days of available history, capped by their configured draw lookbacks, while production applies its own 28-calendar-month rule. Open is supplied only to the known-Open channel. [Chart data and audit](../../backtest_reports/2026-11-29/jodi-close-audit.md)

## Reproduce

From the repository root, run `node research/v2_weekday_1000/export.cjs` and save stdout to `v2-1000-0.jsonl` in a dedicated scratch directory. Optional shard and shard-count arguments follow the date range. Use one file for each shard with the same filename prefix. Then run `python research/v2_weekday_1000/study.py <replay-directory> backtest_reports/2026-11-29/weekday-panel-source.csv.gz research/v2_weekday_1000`. This writes the variant catalogue, aggregate hit comparisons, and historical figure. New rankings should be judged against future outcomes with the candidate definitions frozen before scoring.
