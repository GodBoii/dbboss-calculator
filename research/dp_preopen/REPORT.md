# Can we improve DP forecasts before Open?

**Keep 1.0.82 unchanged.** No Open challenger passed selection. The selected Close challenger lost to production in the audit. A separate Sunday calibration experiment merits forward testing for Close. No tested primary model favored DP on any audit draw.

The target is the probability of exactly two distinct digits given a single or double panel. The study covers both Open and Close **before either result is known**. It does not measure exact panel picks or after-Open odds.

## Comparison

The [protocol](PROTOCOL.md) was committed at f8964db and scoring code at b11f6f7 before the first candidate score run. The [production replay](replay.cjs) uses 0994996, 14 markets, 6,365 eligible market-days from July 2025 through December 17, 2026 and preceding history from August 2024. The same date is withheld across markets. Monthly fits use only earlier months. Archived outcomes and production fit periods overlap earlier studies. This evaluates the current model on reconstructed data, with no claim that a forecast was issued at the time.

The September 1–December 17 production check reproduced the earlier audit at six decimals for Open (1,247 outcomes, 0.191351 Brier) and Close (1,248 outcomes, 0.178805). Excluding a triple on one side preserves the other side. Replay readiness is model-level, separate from live chart availability.

### August–November audit

There were 375 DPs among 1,397 Open outcomes and 342 among 1,396 Close outcomes. Lower Brier means smaller probability errors. Higher average precision (AP) means better ranking across thresholds. Models below are shown together for transparency. Only the May–July selection rule determines which may advance.

| Method | Open Brier | Open AP | Close Brier | Close AP |
|---|---:|---:|---:|---:|
| Production 1.0.82 | 0.195737 | 28.17% | 0.183483 | 28.47% |
| Fixed 25% | 0.196716 | 26.84% | 0.184993 | 24.50% |
| Intercept correction | 0.195777 | 28.21% | 0.183513 | 28.56% |
| Market and weekday | 0.195668 | 29.22% | 0.182644 | 29.15% |
| Slope correction | 0.195760 | 28.20% | 0.183336 | 28.53% |
| Own panel distribution | 0.195940 | 27.37% | 0.183536 | 26.71% |
| Joint distributions | 0.196145 | 27.64% | 0.183451 | 26.95% |
| Shallow boosted residuals | 0.195804 | 28.14% | 0.183157 | 28.07% |
| Adaptive log-loss blend | 0.195832 | 28.05% | 0.183264 | 27.78% |

**Open.** On 1,126 selection outcomes even the best challenger by Brier, market and weekday, lost 0.195660 to 0.195518. In the audit its exploratory gain was 0.000069 (97.5% week interval −0.000704 to +0.000819). It improved two of four months and six of fourteen markets, tied daily top-five hits at 146/555, and increased December log loss from 0.527192 to 0.529551 on 213 outcomes.

**Close.** On 1,125 selection outcomes both slope and own distribution qualified. Own distribution won by 0.000015 over slope. It uses the mass assigned to DP, how concentrated the SP and DP rankings are, and excess mass on recently seen panels. Audit Brier gain was −0.000052 (−0.000574 to +0.000483) versus production and negative versus the intercept control. It improved one of four months and seven of fourteen markets. Daily top-five hits fell from 129.40 to 119 out of 555 with proportional credit for ties. December log loss improved slightly from 0.508467 to 0.508370 on 214 outcomes. That does not reverse the audit result.

See [full scores](results.json) for every window, calls, uncertainty and market breakdowns. Intervals resample 19 audit calendar weeks, including partial boundary weeks. They describe historical variation and cannot correct for all prior searches.

## Follow-up diagnostics

**Pre-Open Close gives each market the same probability on all 121 audit dates.** This follows from [the Close coefficients](../../src/lib/combined-panel-type.ts) when all markets share a complete pool. The raw panel mass has zero weight and the market pattern adjustment is disabled in this phase. Different source availability in the live app could break this equality. A market ranking based on tied odds has no same-date discrimination.

To separate date effects from market ranking, we centered outcomes and forecasts within each day for scoring only. Market and weekday improved Close Brier by 0.000839 in audit. Just 0.000002 came from within-date differences. A weekday-only fit gained 0.000837, then lost 0.002272 in December. The market and weekday fit also lost 0.002277 in December. Selecting either from the audit would be misleading.

**Sunday calibration is a follow-up hypothesis.** We fitted an intercept plus a Sunday indicator on production log odds with fixed ridge penalties of 50 and 30 respectively. For pre-Open Close the overall monthly Brier gain was positive in each of May through December, including partial December. Across 2,735 outcomes it averaged only 0.000107 (97.5% interval −0.000055 to +0.000259). Dropping any one market from scoring preserved a positive point estimate. These checks share dates and training history.

On 33 Sundays across five markets, 15/162 Closes were DP (9.26%). The mean probability moved from 15.64% to 13.61%. Sunday-only Brier gain was 0.002098 (−0.000220 to +0.004196). Supreme Night worsened. Open lost in all three windows with this adjustment. This analysis was added after seeing primary scores and has no independent confirmation. [Diagnostics](diagnostics.json) include each ablation and date-centered comparison.

For a fresh evaluation, retain only the Close Sunday challenger alongside the unchanged reference. Record both probabilities, exact prior data revision, build and timestamp before Open. Keep results separate until verified, score all eligible dates including weekdays, and separately check Sunday gain and weekday harm. Freeze the monthly update rule and evaluation horizon before collection. No forward observations were collected here.

## Reproduce

Use the repository root, installed Node dependencies and Python with NumPy, SciPy, scikit-learn and threadpoolctl. Tested with Node 24, NumPy 2.4.5, SciPy 1.17.1 and scikit-learn 1.8.0. Keep the intermediate ledger outside Git.

```powershell
$ledger = Join-Path $env:TEMP 'dp-preopen.jsonl'
node research/dp_preopen/replay.cjs | Set-Content -Encoding utf8 $ledger
python research/dp_preopen/score.py $ledger
python research/dp_preopen/diagnose.py $ledger
python research/dp_preopen/test_score.py
```

For sharded runs, pass zero-based index and count to the replay and all output paths to each Python command. Reversing the four input shards reproduced the primary results byte for byte. Tests cover future-feature and label mutations, fractional cutoff ties, small dates, calendar week boundaries and within-date centering.
