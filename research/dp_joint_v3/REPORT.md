# DP and one-digit prediction, third comparison

**Keep the previous model for comparison and leave alerts off.** The new hybrid matched 14 more sessions across 25,738. All 14 additional matches came from Close in aggregate (683 versus 669). Open was tied at 742. On sessions with estimated DP probability at least 30%, the hybrid lost 22 matches. Timing did not improve.

A match requires both a DP outcome and the predicted digit in that panel. Every evaluated session has one digit prediction. SP and triple outcomes count as misses. These retrospective comparisons use the [existing archive](../dp_joint_v1/REPORT.md) and [30-minute schedule assumption](../dp_joint_v2/REPORT.md). Market publication times are unverified.

## Direct digit experiment

Fit one shared logistic model for the ten digit events. Include declared Open for Close, lagged digit roles and sums by session and weekday, pooled history through the previous date, and eligible earlier markets. Compare against the previous cluster timing tree and both-role panel model. Also test a timing blend with regularized market-weekday effects. Select by mean squared probability error across all ten digit events on 2025, then refit through 2025.

In 2025 the selected direct digit estimates normalized to the previous timing probability matched 496 of 8,758 versus 475. In 2026 through December 17 they matched 462 of 8,378 versus 468. The Brier score barely changed (0.04801665 versus 0.04801806). The alternative timing blend scored 0.1871223 versus 0.1869991 for the previous tree, where lower is better.

## Exploratory hybrid

After inspecting those results, fit the two digit roles within the 90-panel model. Give the repeated digit and singleton separate coefficients on the same histories. Sum probabilities over the 18 panels containing each digit. Retain the previous DP timing model. Refit each January using preceding years only, with features updating from past observations. Years here have been explored before and cannot serve as fresh validation.

| Period | Sessions | Previous hits | Hybrid hits | Equal logit blend hits |
|---|---:|---:|---:|---:|
| 2024 | 8,602 | 468 | 471 | 450 |
| 2025 | 8,758 | 475 | 477 | 472 |
| 2026 through Dec 17 | 8,378 | 468 | 477 | 483 |
| Total | 25,738 | 1,411 | 1,425 | 1,405 |

The pooled change was +0.054 percentage points. A paired 5,000-sample calendar-week bootstrap gave a 95% interval from −0.247 to +0.359 points. It does not adjust for model searches. At the 30% timing cutoff the hybrid recorded 185/2,816 versus 207/2,816. At 35% it recorded 41/584 versus 43/584. No cutoff here is a verified alert.

The [December 19–25 forecasts](../dp_joint_v2/REPORT.md) remain frozen. They evaluate the earlier pre-day model only. No new model was promoted.

## Reproduce

From the repository root with the prior replay dependencies, run the following. The CSVs contain historical results.

```sh
python -B -m research.dp_joint_v3.direct --output direct-review.csv
python -B -m research.dp_joint_v3.hybrid --output hybrid-review.csv
python -B -m unittest research.dp_joint_v3.test_direct
```
