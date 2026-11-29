# V2 one-digit research with earlier results

This study tested 1,170 additional settings across 13 markets and 3,696 matched market-dates. The selected challengers did not improve on V2 at the same one-digit budget. The most promising after-the-fact comparison gained 20 Close hits, but its selection-period performance reversed. This work adds research only.

## Matched 2026 results

Each column contains 2,363 panels. Open and before-Open Close remain the primary comparison. After-Open Close is a separate decision with access to the declared Open.

| Method chosen using 2025 quarters | Open | Close before Open | Close after Open |
| --- | ---: | ---: | ---: |
| V2 at matched timing | 680 (28.78%) | 705 (29.83%) | 678 (28.69%) |
| Learners using earlier scheduled results | 673 | 705 (V2 retained) | 678 (V2 retained) |
| Individual source-to-target market relationships | 673 | 693 | 656 |
| Combined V2, learner, and source-to-target scores | 670 | 695 | 665 |

Providing V2 with the actual same-day Open reduced Close hits by 27 on the same results. The paired change was −1.14 percentage points, with a 95% weekly bootstrap interval of −3.19 to +0.81 points.

The best before-Open Close combination found after inspecting 2026 scored **725/2,363 (30.68%), up 20 hits or 0.85 points**. It added 18 hits in the early 2026 window and two in the later window. Across the two 2025 selection quarters it had a combined gain of zero and lost six hits in one quarter. This is an exploratory lead. Its frozen formula is 75% standardized before-Open V2 appearance probability, 10% standardized shallow-tree probability from the 75-minute source cutoff, and 15% standardized source-panel-type effect from 180 calendar days and the 45-minute cutoff. Each row is standardized across its ten digits. Ties go to the lower digit.

The best observed after-Open tree blend scored 697, up 19 versus V2 with Open already known and eight below V2 before Open. This rule also failed the 2025 selection. The winning Open edge rule chosen after observing all 2026 scores gained 15 overall, with +29 in the early window and −14 in the later window.

## Accuracy and coverage

The earlier 39.53% result was a four-choice Sutta test. Picking a single digit to appear anywhere in a three-digit panel is a different event. The primary one-digit baseline in this study was **1,385/4,726 (29.31%)** over Open and before-Open Close combined.

Thresholds for maximum V2 appearance probability and the gap between the two highest scores were set on 2025 data. The highest observed hit rate across the V2 gates was **100/304 (32.89%)**, for before-Open Close using the margin and calling on 12.86% of scored panels. The best combined-model margin gate reached 92/285 (32.28%) for before-Open Close. The tests did not produce evidence for 70–75% accuracy at full coverage or through these gated calls.

![Matched hit rates and accuracy at different call coverage levels](timing-one-digit-comparison.png)

## Timing and checks

1. **90 schedule-aware learner settings.** Quarterly logistic and shallow-tree fits used completed labels from before the quarter. Features used local history, the count and digit composition of earlier announcements, and a 15-, 45-, or 75-minute schedule buffer. The after-Open variant also tested the Open digit mask, Sutta, repeated-digit structure, and their historical Open-to-Close conditional rates.
2. **108 source-to-target settings.** The ordered market links used paired outcomes from before the target day and measured whether a source panel's same-digit state, Sutta or panel type changed the target digit frequency. The screen used three historical windows and four weights. The published Open of the target market was eligible only for after-Open Close.
3. **972 combined settings.** For each channel, six learner scores, nine source-to-target aggregates, and six weight pairs produced 324 distinct pick sequences. The finalist had to improve on V2 in both 2025 selection quarters. The 2026 replay was evaluated after rules were chosen.
4. Same-day timing used the [app schedule](../../src/lib/market-schedule.ts). Archived chart rows have result dates and no observed announcement timestamps. Earlier-market availability is therefore a replay assumption, tested with multiple buffers. The model never used the target Close. A perturbation test confirmed all channels ignored a changed target Close and a late source result, and responded to an eligible earlier result. The after-Open archive matched an uncached V2 export exactly on all ten marginals for 36 market-dates.
5. The archive and replay use Monday–Thursday targets. Data coverage, score-only outcomes and other caveats follow the [long-history study](LONG_HISTORY_REPORT.md). Selection quarters are July–September and October–December 2025. Checks cover January–early July and July–November 2026. Previous studies examined overlapping results. Weekly intervals are paired and pointwise.

## Reproduce

Use the same dependencies as the [first study](REPORT.md). The two stage scripts write intermediate scores alongside the requested JSON outputs. Set BLAS and OpenMP threads to four for the configuration used here.

~~~powershell
$study = 'research/v2_one_digit_2026_11'
$source = 'backtest_reports/2026-11-29/weekday-panel-source.csv.gz'
$before = "$study/long-history-v2-marginals.jsonl.gz"
$after = "$study/after-open-digit-marginals.jsonl.gz"
$schedule = "$study/timing-study-market-minutes.json"
$run = Join-Path ([IO.Path]::GetTempPath()) 'v2-digit-timing-proof'
New-Item -ItemType Directory -Force -Path $run | Out-Null
$env:OMP_NUM_THREADS = '4'
$env:OPENBLAS_NUM_THREADS = '4'
python "$study/timing_one_digit.py" $source $before $after $schedule "$run/timing-one-digit-results.json"
python "$study/edge_one_digit.py" $source $before $after $schedule "$run/edge-one-digit-results.json"
python "$study/fuse_one_digit.py" $source $before $after $run
python "$study/plot_timing_one_digit.py" $run
~~~

After-Open forecast archive SHA-256 is b7d7f9b4b3726ac01d4092227573dac0cf7503e9bdeaf167b3ec47db3a9cd2f5. The V2 export used source revision a907379.
