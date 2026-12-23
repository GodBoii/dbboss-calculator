# Selective DP calls through December 22, 2026

**The only current-card filter above 50% in the later test was for Close after Open, at about one call per week.** The most directly readable version used a displayed Close DP percentage of at least 33.0% after the same market's full Open panel was declared. This was an exploratory rounding check after the primary analysis. The filter caught 30 of 56 (53.6%), with 26 misses. The exact 95% interval was 39.7–67.0%. The result is consistent with a true rate below 50%. Keep the SP/DP forecast and threshold unchanged.

## What the app would have shown

All 56 qualifying Opens were DPs. Milan Day supplied 55 calls and all 30 hits. Time Bazar supplied one miss. The filter fired on 56 separate dates, in 38 of 52 calendar weeks touched by the sample, averaging 1.10 calls per seven days. It had 14 silent weeks. January–June yielded 13/24, July–December 22 yielded 17/32, and December alone yielded 2/6. In the later window, one fewer hit would have left exactly 50%. The app still correctly displays SP favored when its underlying SP probability is higher.

The [call ledger](selective_results.csv) contains the union of three after-Open screens. Filter display_33 to 1 for the 56 calls and close_dp to 1 for hits. The two other flags identify the prespecified current tail and the older 30% comparison. Flags were computed before exporting rounded probabilities. All displayed calls and outcomes were cross-checked against the shipping TypeScript display formatter. These are reconstructed calls.

## Primary comparison

The [plan](SELECTIVE_PLAN.md) was committed at b0c3d0f before scoring. Choose cutoffs using the highest 26, 52 and 104 unrounded V2 scores per stage during January–June. Apply each fixed cutoff on later dates without using later ranks or outcomes. A target of one, two or four weekly calls can yield fewer or more in practice. Each cell below shows actual DP hits / calls in July 1–December 22, followed by the average weekly call count. The two Close stages share outcomes.

| 1.0.85 stage | All draws | Target 1/week | Target 2/week | Target 4/week |
| --- | --- | --- | --- | --- |
| Open | 518/2,040 (25.4%) | 5/15 · 0.60 | 13/36 · 1.44 | 27/72 · 2.88 |
| Close before Open | 494/2,040 (24.2%) | 5/16 · 0.64 | 14/47 · 1.88 | 27/94 · 3.76 |
| Close after Open | 494/2,040 (24.2%) | **17/32 · 1.28** | 18/43 · 1.72 | 43/110 · 4.40 |

The primary after-Open threshold was 0.3289798937621168 before rounding. It gave 13/26 in the first half, 17/32 in the second (53.1%, exact 95% interval 34.7–70.9%), and 30/58 overall. The 33.0% display check omitted two early misses and kept all 32 later calls. It is a sensitivity check on largely the same calls. The older 1.0.84 after-Open 30% filter had 50/133 in 2025 (37.6%), 13/23 in early 2026 and 17/31 later. Its 30/54 full-2026 result had already been observed before this analysis. Applying that old cutoff directly to the current scores would mix model versions.

## Other patterns

Screened 3,731,563 supported one-, two- and three-condition combinations across six searches, including correlated and repeated conditions across targets. Calendar, prior Open and Close shapes, gaps, frequency, lag, prior peer activity and declared Open features are defined in [selective_features.py](selective_features.py). The 1,500 strongest training rules per size and scenario were retained where available. After support checks and deduplication within each search, none of the 15,336 finalists exceeded 50% in all three development periods. No union qualified. Results for the separately selected rule and model in each scenario follow.

| Stage | Rule | Model | Rule with earlier peers | Model with earlier peers |
| --- | --- | --- | --- | --- |
| Open | 6/14 | 9/29 | 3/10 | 5/20 |
| Close before Open | 0/12 | 20/57 | 6/15 | 23/59 |
| Close after Open | 4/13 | 36/89 | 6/13 | 8/17 |

The leading Open rule was Supreme Day on Monday when the previous Open day's Close had no adjacent digit values. It fell from 7/13 in early 2026 to 6/14 later. Earlier peers are hypothetical. Both schedule tables had to put the peer event at least 45 minutes before the target stage's cutoff. Historical publication timestamps were unavailable.

An additional exploratory agreement test trained a logistic model through 2025. It required both that score and the app score to reach their own 90th percentiles from the preceding 90 calendar days. Later results were Open 30/79, before-Open Close 33/92 and after-Open Close 33/78. The full [score file](selective_results.json) includes definitions, active weeks, exact intervals and one-sided lower bounds with a 32-comparison allowance and calendar-week resampling. No policy passed the reliability criteria. Empty windows in card comparisons represent unavailable earlier scores. Weekly averages use elapsed days divided by seven, while active weeks use Monday–Sunday boundaries including partial weeks.

## Scope and reproduction

The search uses 14 markets, at least 180 prior draws and the [long archive and December extension](CLOSE_INTERACTIONS.md). Triples count as misses. All dates are retrospective and have appeared in prior research. Some shipped weights were developed on overlapping dates. Dates after December 17 cover a subset of markets. No live forecast was registered. No production code changed.

Follow the [Close replay instructions](CLOSE_INTERACTIONS.md#reproduction) to generate history.csv, old.jsonl and new.jsonl. Use the old predictor at a1a3584 for 2025–26 and 6a23214 for 2026. Then from the repository root run

```powershell
python research/dp_v2_patterns/selective.py history.csv --old old.jsonl --new new.jsonl --out research/dp_v2_patterns/selective_results.json
python research/dp_v2_patterns/test_selective.py
```

The script also writes the matching CSV. The tests cover date isolation, declared Open and peer timing, final-period label isolation during rule selection, ties, triples and silent weeks.
