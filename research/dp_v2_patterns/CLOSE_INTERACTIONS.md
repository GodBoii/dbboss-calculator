# Close DP probability update in 1.0.85

The [first PR](https://github.com/GodBoii/dbboss-calculator/pull/1) separates the two Close stages and explains the need for prospective validation. The [second PR](https://github.com/GodBoii/dbboss-calculator/pull/2) found an association between the declared Open type and Close DP frequency. Earlier [pre-Open research](../dp_preopen/REPORT.md) identified lower Sunday Close rates. The [calendar update](CALENDAR.md) improved pre-Open forecasts but the attempted whole-model blend for after-Open Close regressed in early 2026.

## What changed

- Keep Open, panel rankings and the 50% SP/DP decision rule unchanged.
- After a declared SP or DP Open, adjust the existing Close log odds by half the market-specific deviation in the effect of a DP Open. Estimate deviations on 2024–25 with regularized logistic regression, controlling for weekday slope, Sunday, market and overall Open type. The Open indicator is centered at 0.25. For example, a DP Open raises the existing estimate in Milan Day and lowers it in Rajdhani Day.
- On Sunday, combine the Close forecast with the 12 reference markets' preceding 365 days of Sunday Closes. Count the forecast as 160 prior observations. After Open, match its type. Triple Opens retain the previous after-Open model. Triple Closes are excluded from the rate and evaluation.
- Apply these changes only to fitted markets from January 2026 onward. A Sutta alone does not declare the Open panel.

## Results and limitations

The 2026 replay used 4,229 market-days through December 22 with 4,219 non-triple Closes including 1,002 DPs. The two stages score the same outcomes. All 12,687 stage probabilities agreed with an independent calculation within 1e-10. Open probabilities and raw DP masses were identical across releases.

| 2026 score | Before Open, old → new | After Open, old → new |
| --- | --- | --- |
| Brier error | 0.179338 → 0.179281 | 0.178654 → 0.178311 |
| Log loss | 0.543029 → 0.542807 | 0.541105 → 0.540092 |
| DP average precision | 27.6652% → 27.6645% | 29.2176% → 29.4107% |
| DPs in highest 422 probabilities | 129 → 129 | 135 → 135 |
| Maximum DP probability | 29.42% → 29.42% | 33.87% → 37.75% |

**No additional correct SP/DP labels.** Every estimate favored SP. The highest 54 after-Open estimates contained 30 DPs before and 28 after. At an exploratory 30% threshold, coverage expanded from 54 to 157 and hits from 30 to 47, reducing precision from 55.6% to 29.9%. The threshold is not an app decision rule. The probability gains do not establish an advantage for picking individual DPs.

Pre-Open changed 250 Sunday estimates. After-Open improved Brier in 10 of 14 markets but was effectively flat in January–June and worse in December by 0.000272. On the [40 later draws](../dp_preopen/VALIDATION.md) from December 18–22, pre-Open Brier worsened by 0.000947 and after-Open improved by 0.001564. Descriptive 95% intervals for Brier reduction from 10,000 paired week resamples include zero in both stages, [−0.000017, 0.000125] and [−0.000031, 0.000718].

A 2025 sensitivity check on 4,341 eligible Closes refitted the interaction using 2023–24. For pre-Open only, it reconstructed an analogous calendar blend trained from August 5, 2023 through 2024 because 1.0.84 gates its calendar component to 2026 onward. Brier dropped from 0.175440 to 0.175394 before Open and 0.173677 to 0.173422 after Open. The existing fixed V2 model includes later fits, so this cannot simulate an actual 2025 release.

These archives have been examined repeatedly. Exploration included two, three and five years of history, weekday interactions, replacing or blending probabilities, and changing only the market effect. The two-year adjustment improved after-Open Brier and average precision in both years. Open alternatives gave inconsistent ranking gains. Selection used these results and the intervals omit that uncertainty. Publication times and prospective performance remain unverified.

## Reproduction

From the repository root, generate the pooled archive with the existing overlap rules, then run the same replay with the predictor at a1a3584 for old.jsonl and 6a23214 for new.jsonl. Keep the research scripts from the new version for preparation and comparison. The old ledger includes 2025 for the sensitivity analysis.

```powershell
node research/dp_preopen/replay.cjs --history > history.csv
python research/dp_v2_patterns/close_interactions.py history.csv --charts charts.json.gz
node research/dp_v2_patterns/replay.cjs charts.json.gz 2025-01-01 2026-12-22 --all-markets > old.jsonl
node research/dp_v2_patterns/replay.cjs charts.json.gz 2026-01-01 2026-12-22 --all-markets > new.jsonl
python research/dp_v2_patterns/close_interactions.py history.csv --old old.jsonl --new new.jsonl
node --test research/dp_v2_patterns/close_interactions.test.cjs
```

Use --write-fit to regenerate the market effects. To reproduce the ranking checks, exclude triple Closes, sort by descending unrounded stage probability per version over 2026 and count two-distinct-digit Closes in the first 54 or 422 rows.
