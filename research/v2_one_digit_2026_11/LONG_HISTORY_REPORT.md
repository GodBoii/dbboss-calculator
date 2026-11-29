# V2 one-digit follow-up with longer history

The follow-up compared 276 additional settings on 7,392 Monday–Thursday forecasts. The second half of 2025 supplied selection data. Across 4,726 matched 2026 forecasts, the unmodified V2 one-digit rule scored 1,385 hits (29.31%). None of the rules selected before reading the 2026 scores beat it across both 2026 periods.

| Rule selected using 2025 outcomes | Jan 1–Jul 2, 2026 (2,670) | Jul 6–Nov 26, 2026 (2,056) | Nov subset (318) | Full 2026 change |
| --- | ---: | ---: | ---: | ---: |
| V2 one-digit baseline | 766 | 619 | 85 | — |
| 25% local frequency, last 500 draws | 765 | 613 | 86 | −7 hits (−0.15 pp) |
| Same weekday, last 730 days | 738 | 572 | 93 | −75 hits (−1.59 pp) |
| Separate Open and Close frequency rules | 730 | 590 | 103 | −65 hits (−1.38 pp) |
| Recalibrated V2 probabilities | 737 | 578 | 77 | −70 hits (−1.48 pp) |

The simple 500-draw blend was closest. Its full-2026 95% paired weekly interval was −0.92 to +0.63 percentage points. A smaller, 10% frequency blend tied V2 across all 4,726 outcomes, with two fewer hits in the early window and two more in the late window. That weight is a post-check diagnostic because the 2025 selection had chosen 25%. For a future comparison, freeze the candidate at 90% standardized V2 probability plus 10% standardized 500-draw local frequency, with ties resolved in favor of the lower digit. The separately chosen long-history Open rule lost 14 hits, and its Close route retained V2.

The weekday frequency screen produced the strongest November gains, yet both finalists lost in each broader 2026 period. The separate-side rule's November lift of +5.66 points had an interval of −3.91 to +12.11 points. Its increased November score does not justify a model switch. The recalibration finalist's full-2026 interval was −2.81 to −0.25 points.

![Lift relative to V2 across replay windows](long-history-comparison.png)

## What changed in the experiment

- **Long-history models (30 settings).** Independent probabilities came from local and market-pooled digit frequencies, full and two-year rolling logistic models, a digit-prior logistic model, and shallow boosted trees. The input pool had 11,226 historical panel examples from 2018 onward. Each quarterly fit used only labels dated before the quarter. Its features include rolling market and cross-market rates, weekday effects, lagged presence and digit transitions. Each model was blended with V2 at five weights.
- **Local and pooled frequencies (192 settings, 177 distinct sequences).** Six calendar windows from 60 to 2,920 days, all-days and same-weekday subsets, four degrees of shrinkage toward pooled same-side frequencies, and four weights against V2. The screen chose a shared rule and then allowed independent Open and Close choices using 2025 data. All targets contribute one pick per side.
- **Probability recalibration (54 settings).** Correct V2's probabilities by a time-decayed average of historical digit-presence residuals with shrinkage for the pooled and local terms. The combinations varied lookback, adjustment strength, local weight and weekday grouping. Results from any target date were excluded when estimating its corrections. The rule was selected by October–December 2025 hit gain.
- The model target is digit presence anywhere in the three-digit panel, with a fixed one-digit output. Open and Close are both before Open. Each run uses the same chart snapshot and timing. The added V2 baseline matches the uncached production replay exactly on all ten digit marginals for 78 checked Open and Close forecasts. The added July 2025–July 2026 forecasts used source revision ee88de3. The existing July–November baseline was reused verbatim.
- Weekly intervals compare paired outcomes and resample whole weeks across markets and sides. They are pointwise. The 2026 windows were replay checks for these additions. The underlying V2 policy, earlier studies, and the known November results can overlap those dates, so this study supplies retrospective evidence.

## Reproduce

From the repository root, use the same Python dependencies as the [primary study](REPORT.md). The extended frozen forecast archive is in this directory. Only the research files were added.

~~~powershell
$study = 'research/v2_one_digit_2026_11'
$source = 'backtest_reports/2026-11-29/weekday-panel-source.csv.gz'
$marginals = "$study/long-history-v2-marginals.jsonl.gz"
python "$study/long_history_one_digit.py" $source $marginals "$study/long-history-results.json"
python "$study/hierarchical_one_digit.py" $source $marginals "$study/hierarchical-one-digit-results.json"
python "$study/calibrate_one_digit.py" $source $marginals "$study/calibrated-one-digit-results.json"
python "$study/plot_long_history.py" $study
~~~

Extended forecast archive SHA-256 is a860ca83c286bc4dab0cfbd13eb55cd12dbfd7d6337b1801596a580e56dce1811.
