# Do pre-Open DP patterns reset weekly or monthly?

**No clear evidence of a regular reset.** The charts measure results, without any record of operator decisions, stake exposure, constraints or time of publication. They cannot identify deliberate intervention. This study concerns changes in DP occurrence conditional on SP or DP. Changes in exact numbers that leave occurrence rates and dependence unchanged could go undetected.

The [plan](CADENCE_PLAN.md) was committed at d57d66d before the tests, using the [existing 1.0.82 replay](REPORT.md) of 6,365 market-days across 14 markets. Both Open and Close are estimated before Open. No same-day result enters any forecast. These dates have been examined repeatedly. The follow-up comparisons below were designed after viewing the primary results.

## Calendar boundaries

If a persistent preference changes at a fixed boundary, the same market's earlier and later forecast errors should move together less across that boundary. A balancing rule could instead produce negative dependence. We compared both directions against shifted boundaries, for complete weeks from July 7, 2025 through December 13, 2026.

| Comparison | Boundary windows | Open contrast | Open p | Close contrast | Close p |
|---|---:|---:|---:|---:|---:|
| Monday vs Thursday, three days each side | 74 Mondays | +0.002418 | 0.5012 | −0.001915 | 0.3968 |
| First vs 15th, 14 days each side | 16 month starts | +0.001729 | 0.2924 | +0.000092 | 0.9468 |

Contrasts are control minus boundary mean products of paired residuals. Positive values mean less persistence across the proposed reset. Results fall within ordinary variation in 4,999 calendar-preserving shuffles. The table shows unadjusted two-sided p-values. All four Bonferroni-adjusted values are 1. The Close contrasts changed sign between halves. Only 16 month starts limit sensitivity. These reference tests assume exchangeability within 13-week groups, preserve same-day market co-movement and move complete weeks for month tests. They cannot rule out irregular or subtle changes. [Full boundary data](boundaries.json)

## Would an adaptive model improve predictions?

The predictors track excess DPs versus production in the current and previous period, separately for the market and its peers, using both historical sides. A positive fitted effect can capture persistence and a negative one can capture balancing. Inputs use eight pseudo-observations for one market and 80 for peers. Rolling alternatives use seven and 28 prior days. The adaptive blend discounts accumulated log loss by half each month. All adjustments refit monthly on prior data only. A model's assumed reset day differs from its refit date.

| August–November 2026 | Open Brier | Pre-Open Close Brier |
|---|---:|---:|
| Production | 0.195737 | 0.183483 |
| Monday week | 0.195775 | 0.183335 |
| Thursday week | 0.195731 | 0.183284 |
| Calendar month | 0.195714 | 0.183491 |
| Month starting on 15th | 0.195806 | 0.183607 |
| Rolling | 0.195719 | 0.183443 |
| Combined | 0.195734 | 0.183393 |
| Adaptive blend | 0.195748 | 0.183410 |

Lower Brier is better. The [primary comparisons](cadence.json) include intercept and Sunday controls, daily ranking, average precision and log loss. Week-block intervals resample 19 audit weeks 20,000 times.

- **Open.** Monday was the lowest-error May–July challenger but already trailed production. Audit top-five hits rose from 146 to 160 of 555, while probability error worsened. The 97.5% Brier gain interval was −0.000341 to +0.000245. December also worsened.
- **Close.** Thursday won May–July selection. Audit average precision improved from 28.47% to 29.71% and top-five hits from 129.40 to 148 of 555. The Brier gain interval of −0.000255 to +0.000628 crossed zero. December log loss rose from 0.508467 to 0.508770. Neither selected candidate passed.

## Follow-up checks

**Is there a preferred weekday?** Across [all seven weekly starts](rotation.json), the best Close start by Brier was Saturday in May–July, Thursday in August–November and Friday in December. All seven Open starts trailed production in May–July and December. This gives little reason to choose one fixed weekday.

**Is there a quota?** After an excess of same-market Close DPs earlier in a Thursday-based week, the next Close's observed DP rate minus production was −1.57 percentage points in May–July (406 observations), +4.44 in the audit (486), and −7.40 in December (99). A simple balancing mechanism would predict a consistently negative difference. These are descriptive comparisons, with periods having no earlier evidence excluded.

**What survived?** The Thursday model using only past peer errors improved Close Brier in all three windows. We then combined peer errors and Sunday calibration, averaging seven separately fitted start days equally. The candidate uses earlier Open and Close errors from other markets only, with no need to posit a particular reset day.

| Pre-Open Close | Production Brier | Sunday correction | Sunday + peer average |
|---|---:|---:|---:|
| May–July, 1,125 | 0.177199 | 0.177089 | 0.176880 |
| August–November, 1,396 | 0.183483 | 0.183392 | 0.183235 |
| December 1–17, 214 | 0.163679 | 0.163483 | 0.163535 |

Audit average precision rose from 28.47% to 29.59%. Top-five hits rose from 129.40 to 139 out of 555. Ties receive proportional credit. Production was tied within each day, so 129.40 represents expected hits under random tie-breaking. Daily participation was known retrospectively. The highest candidate audit probability was 26.37%, producing zero calls above 50%. A peer aggregate excludes the target market, so some apparent market differentiation can come mechanically from subtracting its own history. This is no evidence of coordinated decisions.

Across all 2,735 Closes, the exploratory average improved seven of eight months and 11 of 14 markets against production. Mean Brier gain was 0.000269 (97.5% week interval +0.000007 to +0.000501). Versus Sunday alone it was 0.000162 (−0.000008 to +0.000320), with a small December regression. Circular four-week block intervals were positive against both controls. These intervals do not adjust for post-hoc model search. All periods influenced the follow-up design. [Peer results and sensitivity](peer_check.json)

**Decision.** Keep production unchanged. For a fresh evaluation, freeze the equal-average Close adjustment in peer_check.py, compare it with production and Sunday alone on the same independently recorded pre-Open forecasts, and score Brier, log loss and ranking separately. No prospective forecasts or operator records were collected.

## Reproduce

Use the dependencies and replay command in [the original report](REPORT.md). From the repository root, run the following with the same ledger.

```powershell
python research/dp_preopen/boundaries.py $ledger
python research/dp_preopen/cadence.py $ledger
python research/dp_preopen/rotation.py $ledger
python research/dp_preopen/peer_check.py $ledger
python -m unittest discover -s research/dp_preopen
```

The tests cover month and year changes, shifted anchors, prior-only peer and own inputs, missing triples, correct pair counts, preservation of weekday and whole-week structure, future-label perturbations, tie scoring and week grouping. Rerunning the primary forecasts after adding the weekday sensitivity analysis reproduced the original output byte for byte.
