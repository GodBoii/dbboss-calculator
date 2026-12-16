# How V1 and V2 Top 5 Sutta accuracy changed

**Production snapshot** · PWA 1.0.76 · Sutta model `2.3.0-market-top5` · [release 68d495b](https://github.com/GodBoii/dbboss-calculator/commit/68d495b) · December 16, 2026

The largest improvement came from changing how each market selects its five digits. For example, V2 Close went from **81 to 116 hits** with the first market-specific rules. Two rounds of swaps then took it to **123 of 186**. V1 Open finished highest at **133 of 186 (71.5%)**.

**These are retrospective results.** We used December 1–15 both to discover the rules and to decide where to enable them. The browser replay confirms what the released code would have displayed on those dates. It cannot establish the same accuracy on future draws.

[Results by release](#results-by-release) · [All 14 markets](#all-14-markets) · [How the rankings work](#how-the-rankings-work) · [Production rules](#production-rules) · [Research findings](#research-findings) · [Verification](#verification)

## Results by release

Each column uses the same 186 completed market-days. Each entry counts hits among exactly five distinct digits. The last column measures the change from 1.0.73 to 1.0.76 in percentage points, computed before rounding.

| Model and forecast | 1.0.73 | 1.0.74 | 1.0.75 | 1.0.76 | Change |
|---|---:|---:|---:|---:|---:|
| V1 Open | 101 (54.3%) | 130 | 133 | 133 (71.5%) | +17.20 |
| V1 Close | 95 (51.1%) | 119 | 122 | 124 (66.7%) | +15.59 |
| V1 Jodi Close | 95 (51.1%) | 119 | 119 | 122 (65.6%) | +14.52 |
| V2 Open | 100 (53.8%) | 115 | 119 | 123 (66.1%) | +12.37 |
| V2 Close | 81 (43.5%) | 116 | 119 | 123 (66.1%) | +22.58 |
| V2 Jodi Close | 82 (44.1%) | 114 | 114 | 121 (65.1%) | +20.97 |

### What each number counts

A **panel** contains three digits. The **Sutta** is their sum modulo 10. For example, `460` gives 0 and `180` gives 9. Both zero and a leading zero in a Jodi must be preserved.

| Forecast | Information available | Hit condition |
|---|---|---|
| Open | Completed history before the draw date | Open Sutta is among the five digits |
| Close | Same pre-Open history | Close Sutta is among the five digits |
| Jodi Close | Earlier history plus the declared three-digit Open panel | Close Sutta is among the refreshed five digits |

Close and Jodi Close predict **the same outcome at different times**. For a two-sided pre-Open rate, add Open and Close hits and divide by 372. That gives V1 **257/372 (69.1%)** and V2 **246/372 (66.1%)**. Using refreshed Close instead gives V1 **255/372 (68.5%)** and V2 **244/372 (65.6%)**. Adding all three timings would count each Close twice.

A **Jodi grid** is a separate metric. The [Jodi builder](../src/lib/sutta-model/jodi.ts) forms all 25 combinations of five Open and five Close digits. A grid hit requires both actual digits to be covered on the same market-day. Matching the two pre-Open lists in the release ledger gives V1 **91/186** and V2 **85/186** grid hits. The Jodi Close column above only tests the Close digit.

A **joint miss** occurs when neither model covers the winning digit for a given market, date and timing. A **recovery** changes a miss into a hit. A **displaced hit** changes a hit into a miss. Net gain equals recoveries minus displaced hits. A changed list can leave the hit count unchanged.

## All 14 markets

Each cell gives hits and accuracy for 1.0.76. The draw count in the second column is the denominator for all six cells in that row. Overall accuracy weights each draw equally. One extra hit changes a market’s rate by 6.7–9.1 percentage points in this sample.

| Market | Draws | V1 Open | V1 Close | V1 Jodi Close | V2 Open | V2 Close | V2 Jodi Close |
|---|---:|---:|---:|---:|---:|---:|---:|
| Kalyan | 13 | 8 (61.5%) | 9 (69.2%) | 9 (69.2%) | 8 (61.5%) | 9 (69.2%) | 8 (61.5%) |
| Kalyan Night | 11 | 7 (63.6%) | 9 (81.8%) | 9 (81.8%) | 8 (72.7%) | 8 (72.7%) | 7 (63.6%) |
| Madhur Day | 15 | 10 (66.7%) | 7 (46.7%) | 7 (46.7%) | 9 (60.0%) | 10 (66.7%) | 11 (73.3%) |
| Madhur Night | 13 | 12 (92.3%) | 8 (61.5%) | 8 (61.5%) | 8 (61.5%) | 5 (38.5%) | 5 (38.5%) |
| Main Bazar | 11 | 7 (63.6%) | 8 (72.7%) | 8 (72.7%) | 10 (90.9%) | 7 (63.6%) | 6 (54.5%) |
| Milan Day | 13 | 10 (76.9%) | 7 (53.8%) | 7 (53.8%) | 6 (46.2%) | 6 (46.2%) | 6 (46.2%) |
| Milan Night | 13 | 9 (69.2%) | 7 (53.8%) | 7 (53.8%) | 9 (69.2%) | 10 (76.9%) | 13 (100.0%) |
| Rajdhani Day | 13 | 9 (69.2%) | 9 (69.2%) | 9 (69.2%) | 8 (61.5%) | 9 (69.2%) | 10 (76.9%) |
| Rajdhani Night | 11 | 9 (81.8%) | 6 (54.5%) | 6 (54.5%) | 7 (63.6%) | 8 (72.7%) | 7 (63.6%) |
| Sridevi | 15 | 12 (80.0%) | 11 (73.3%) | 9 (60.0%) | 9 (60.0%) | 10 (66.7%) | 10 (66.7%) |
| Sridevi Night | 15 | 10 (66.7%) | 11 (73.3%) | 11 (73.3%) | 11 (73.3%) | 12 (80.0%) | 9 (60.0%) |
| Supreme Day | 15 | 9 (60.0%) | 13 (86.7%) | 13 (86.7%) | 14 (93.3%) | 11 (73.3%) | 11 (73.3%) |
| Supreme Night | 15 | 10 (66.7%) | 10 (66.7%) | 10 (66.7%) | 10 (66.7%) | 12 (80.0%) | 12 (80.0%) |
| Time Bazar | 13 | 11 (84.6%) | 9 (69.2%) | 9 (69.2%) | 6 (46.2%) | 6 (46.2%) | 6 (46.2%) |
| All | 186 | 133 (71.5%) | 124 (66.7%) | 122 (65.6%) | 123 (66.1%) | 123 (66.1%) | 121 (65.1%) |

Milan Night V2 Jodi Close reached 13/13 after two recovered hits. Those 13 draws were part of the selection process. The result is too small and too closely tied to the search to support a 100% forecast.

## How the rankings work

### Inputs and timing

The browser loads the [12 pooled markets](../src/lib/analysis-markets.ts) plus the selected market when it is outside that pool. Supreme Day and Supreme Night can be selected independently. Historical dates use India time. [V2 history preparation](../src/lib/combined-prediction.ts) checks legal panels, rejects conflicting rows for a date, recalculates the Suttas, and requires 180 completed draws. Its normal history limit is 28 calendar months.

For December scoring, each target used only earlier dated records. Older months supplied history. Only December outcomes contributed to the tables. The full target Open panel was supplied exclusively for Jodi Close. The archive lacked dependable intraday timestamps for other markets, so same-day peer results were excluded from these deployed recovery rules.

### V1 base ranking

The V1 selector says **Recency model**. Its internal engine is named `v2-recency` in [production.ts](../src/lib/sutta-model/production.ts). That name refers to a ranking algorithm and is distinct from the V2 Analysis option.

- **Open** orders digits by how recently they appeared as Open Suttas. Each distinct digit enters the ranking at its most recent occurrence.
- **Close** counts each Close digit in the last 30 completed draws, prefers lower counts and strongly demotes the previous draw’s Open and Close digits. The base Close order stays the same after Open.
- The [recency engine](../src/lib/sutta-model/v2-recency.ts) needs 31 completed draws. Market and date determine its tie break. V1 retains the earlier fallback path when history is insufficient.

### V2 base ranking and Top 5 blend

[Combined prediction](../src/lib/combined-prediction.ts) computes a probability distribution over 220 legal panels. It sums the probability of all panels in each Sutta house. With a declared panel on priority weekdays, the base Close ranking also uses the native Close order.

When the count is five and all pooled histories are available, [top5.ts](../src/lib/sutta-model/top5.ts) builds a dedicated order.

1. **Open** averages four rank scores with equal weights. They come from the combined distribution, native recency, local same-weekday counts and lag patterns. The lag component uses the previous 1, 2, 3, 5 and 7 draws with weights 4, 3, 2, 1 and 1.
2. **Offsets** measure the difference between digits modulo 10. The offset score gives 75% to the same side and 25% to the opposite side. Open uses local rates smoothed toward the shared history. The blend uses a 730-day cutoff for its local history and pooled outcome dates.
3. **Close** averages pooled offset estimates at lags 1 and 7. With a full Open, the score adds 0.10 times the log ratio of the smoothed Close probability given the Open Sutta to its marginal probability, on top of the log offset score.
4. **Digit-only Open** follows a separate path. It skips the full-panel Close adjustment and the new Jodi Close swaps. Zero is a valid known digit.

The dedicated Top 5 rules apply only to a count of five. Other counts use the base rankings. A Top 6 list can therefore differ from the Top 5 plus one digit. The UI ratings belong to rank positions and are relative scores. A displayed rating does not give a calibrated probability that the five-digit list will hit.

## Production rules

### 1.0.74 — market-specific selection

[Release 65960a8](https://github.com/GodBoii/dbboss-calculator/commit/65960a8) introduced separate choices by version, market and forecast timing. We compared 10,770 pattern configurations across versions and timings, including recent frequency, gaps, weekday counts, offsets, transitions, panel digits, expert votes, conditional Open features and combinations. We also evaluated all `C(10,5) = 252` five-position subsets of a ten-digit ranking.

The production decision used the **net December gain for each individual market and timing**. It enabled 54 of 84 combinations and retained the baseline in 30, including ties. V1 uses the same base adjustment in both Close timings. The later recovery rules distinguish those timings.

| Rule | Markets enabled |
|---|---|
| V1 Open | Kalyan, Madhur Night, Milan Day, Rajdhani Day, Rajdhani Night, Sridevi, Supreme Night, Time Bazar |
| V2 Open | Kalyan, Madhur Day, Madhur Night, Main Bazar, Rajdhani Night, Supreme Night, Time Bazar |
| V1 Close and Jodi Close | Madhur Day, Madhur Night, Main Bazar, Milan Night, Rajdhani Day, Rajdhani Night, Sridevi Night, Supreme Day, Time Bazar |
| V2 Close | Kalyan, Madhur Day, Madhur Night, Main Bazar, Milan Day, Milan Night, Rajdhani Day, Sridevi, Supreme Day, Supreme Night, Time Bazar |
| V2 Jodi Close | Same as V2 Close except Sridevi |

**Open changes.** V1 takes positions 1, 4, 5, 8 and 9 in that order. The other digits follow in their original relative order. V2 exchanges positions 3 and 8. These are one-based positions, so rank 8 can hold any digit.

**Close changes.** V1 examines the last three local Close panels. V2 examines the last five. A digit counts at most once per panel. For example `577` adds one occurrence to 5 and one to 7. The algorithm scores all ten digits as follows.

```text
rank[d]      = negative zero-based position of digit d
frequency[d] = number of recent Close panels containing d
z(x)         = clamp((x − mean(x)) / (population_stddev(x) + 0.00001), −3, 3)
score[d]     = z(rank)[d] − 2 × z(frequency)[d]
```

Sort by descending score and then ascending digit. This reduces the weight of digits recently present in panels. The counts come from the panel digits themselves, which can differ from the Sutta. With insufficient completed panels, the existing ranking remains in place.

The first release changed 717 of 1,116 lists. Some changes cost hits. V2 Close gained 50 and lost 15 for a net gain of 35. Applying the proposed V1 Open rule everywhere would have produced 120 hits. Restricting it to the eight markets with positive historical changes produced 130. That extra gain illustrates why a later test on fresh dates matters.

### 1.0.75 and 1.0.76 — recovering digits omitted by both models

[Release 5d88304](https://github.com/GodBoii/dbboss-calculator/commit/5d88304) added four rules. [Release 68d495b](https://github.com/GodBoii/dbboss-calculator/commit/68d495b) added nine. The authoritative definitions are in [market-top5.ts](../src/lib/sutta-model/market-top5.ts).

The algorithm can see that a digit is absent from both lists before the result. It cannot know whether that digit will win. A rule makes a **conditional substitution** using only information then available.

1. Obtain both original ten-digit rankings after the base market adjustments and before any recovery. Use the same market, date and forecast timing for both.
2. Find the rule for the requested version, market and timing. With no rule or an incomplete peer ranking, keep the original list.
3. Count how many digits the two original Top 5 lists share. Require at least the minimum in the table.
4. Confirm every outgoing digit is in the requested model’s Top 5 and every incoming digit is outside **both** Top 5 lists. If one check fails, cancel the entire group.
5. Exchange the approved positions in a copy of the ranking. Return ten unique digits with the original rank scores. Only the first five count toward the hit.

**Reading the table.** R means rank. D means literal digit. `R4 → R7` promotes the digit at rank seven into slot four. `D2 → D1` replaces digit two with digit one regardless of position. “Changed” counts lists modified. “Hits” compares the release with its immediate predecessor.

| Release | Market | Model | Forecast | Swap | Min shared | Changed | Hits before → after |
|---|---|---|---|---|---:|---:|---:|
| 1.0.75 | Madhur Day | V1 | Open | R5 → R10 | 0 | 14 | 7 → 10 / 15 |
| 1.0.75 | Supreme Day | V2 | Open | R5 → R10 | 0 | 15 | 10 → 14 / 15 |
| 1.0.75 | Kalyan Night | V1 | Close | D2 → D1 | 0 | 3 | 6 → 9 / 11 |
| 1.0.75 | Kalyan Night | V2 | Close | D6 → D1 | 0 | 5 | 5 → 8 / 11 |
| 1.0.76 | Kalyan Night | V1 | Jodi Close | D2 → D1 | 1 | 3 | 6 → 9 / 11 |
| 1.0.76 | Kalyan Night | V2 | Jodi Close | D5 → D1 | 1 | 6 | 4 → 7 / 11 |
| 1.0.76 | Sridevi | V1 | Close | R4 → R7, R5 → R10 | 2 | 5 | 9 → 11 / 15 |
| 1.0.76 | Sridevi | V2 | Close | R3 → R10 | 3 | 5 | 8 → 10 / 15 |
| 1.0.76 | Sridevi | V2 | Jodi Close | R2 → R10 | 1 | 13 | 8 → 10 / 15 |
| 1.0.76 | Sridevi Night | V2 | Close | R3 → R6, R4 → R8 | 2 | 4 | 10 → 12 / 15 |
| 1.0.76 | Kalyan Night | V2 | Open | R2 → R6, R4 → R8 | 2 | 6 | 6 → 8 / 11 |
| 1.0.76 | Milan Night | V2 | Open | R2 → R7, R5 → R8 | 2 | 11 | 7 → 9 / 13 |
| 1.0.76 | Milan Night | V2 | Jodi Close | R2 → R7, R4 → R10 | 4 | 9 | 11 → 13 / 13 |

### Worked example from Sridevi on December 2

The original pre-Open Close lists were `0 2 8 3 6` for V1 and `4 1 6 3 2` for V2. The shared digits were 2, 3 and 6. Both overlap conditions passed.

- V1 promoted ranks 7 and 10, giving `0 2 8 9 7`.
- V2 promoted rank 10, giving `4 1 9 3 2`.

The actual Close panel was `180`, so the winning Sutta was 9. Both versions recovered it. Checking V2 against the already modified V1 list would have blocked that promotion incorrectly.

### Counting the recoveries once

| Version | Open missed by both | Close missed by both | Jodi Close missed by both |
|---|---:|---:|---:|
| 1.0.73 | 74 | 56 | 57 |
| 1.0.74 | 33 | 36 | 38 |
| 1.0.75 | 26 | 33 | 38 |
| 1.0.76 | 22 | 29 | 31 |

Version 1.0.75 changed 37 lists and added 13 model hits on 10 distinct results. Version 1.0.76 changed 62 lists and added 20 model hits. Counting a recovery once per market, date and timing gives **4 Open + 4 Close + 7 Jodi Close = 15**. Counting the two Close timings as one real-world outcome gives **14 distinct results**, because Sridevi Close on December 13 was recovered at both timings. Neither release displaced an existing hit in the selection sample. We explicitly favored rules with no observed losses.

## Research findings

### Earlier work on panel and digit forecasts

The earlier studies established how to measure coverage without increasing the number of picks. Their targets and date windows differ from the December Top 5 table.

**Compatible pairs in [1.0.67](https://github.com/GodBoii/dbboss-calculator/commit/82cd085).** A present pair requires both digits to appear in the panel. An absent pair requires neither to appear. Independent choices sometimes required the same digit to appear and be absent. When that happens, [compatiblePairs](../src/lib/combined-prediction.ts) evaluates 45 possible present pairs and 28 disjoint absent pairs for each. It sums the panel probability mass satisfying all four conditions for each of the 1,260 choices, using per-panel weights rounded to billionths. It keeps the original pairs if they are compatible.

| August 14–December 11, 2026 · 2,772 pre-Open panels | Before | After |
|---|---:|---:|
| Contradictory pairs | 707 | 0 |
| Both present digits correct | 147 | 150 |
| Both absent digits correct | 1,422 | 1,441 |
| Both pairs correct on the same panel | 83 | 118 |

The last row improved from 2.99% to 4.26%. The often quoted 42.2% is a **relative** increase of 35 hits. Random compatible pairs gave an expectation of about 120 hits for that mix of panel types. Eliminating contradictions made the output usable together, while the evidence for a predictive advantage remained weak.

**Market-specific panel and absence rules in [1.0.68](https://github.com/GodBoii/dbboss-calculator/commit/cac28b5).** The [market fit](../src/lib/combined-market.ts) uses [frozen coefficients](../src/lib/combined-market-fit.json) and recomputes inputs from prior history. The browser comparison covered October 13–December 12, 2026. Each row refers only to the affected market and timing.

| Market | Forecast | Method | Before → after |
|---|---|---|---:|
| Rajdhani Night | Close Top 40 | Fitted joint panel distribution | 7 → 13 / 38 |
| Milan Day | Close Top 40 | Pooled 365-day frequency | 8 → 12 / 45 |
| Time Bazar | Close Top 40 | Fitted reranking using prior errors | 10 → 11 / 45 |
| Supreme Night | Close Top 40 | Previous Close context and weighted experts | 12 → 14 / 61 |
| Supreme Day | Jodi Close Top 40 | Fitted reranking with full Open | 13 → 18 / 61 |
| Main Bazar | Open absent pair | Rerank compatible absent pairs while preserving the present pair | 17 → 23 / 38 |

Top 40 coverage on the five affected forecasts rose from 50/250 to 68/250. Time Bazar lost one hit in the shorter 30-day window. The production pool and frozen coefficients differ from the larger research simulation, so the table uses browser results. The update also removed duplicate V2 SP/DP cards from Predictions. The single forecast near Analyze displays estimates conditional on SP or DP. SP has three distinct digits, DP has two, and TP has one. Always favoring SP can score well when SP is common, so check DP recall and call coverage separately.

### What we tried and declined to generalize

| Question | Evidence | Decision |
|---|---|---|
| Can one expert win everywhere? | The 241-day study compared 4,813 configurations across tasks and timings. Of 142 market changes positive in both earlier blocks, 50 improved again, 58 lost hits and 34 tied. | Evaluate each market, timing and output separately. |
| Does automatic weighting keep improving accuracy? | We tried exponential weighting of experts, recent local results, conditional probabilities, historical peer relationships and online regression on successes and failures. The failure learner gained 12 initial and 14 adjusted Close Top 40 hits in the final block, but lost 59 initial Close absence hits. | Production uses selected fixed rules. It does not retrain itself after each draw. |
| Do earlier markets predict later ones? | We examined 182 directed market pairs. Simulations used 30-, 60- and 90-minute schedule buffers. Publication times were unavailable for most historical draws. | Keep same-day peer effects out of these Top 5 rules. |
| Can we infer operator intentions? | The [operator evidence review](../research/dp_operator_sources_v1/REPORT.md) found no verified liability ledger or result-setting rule. | Treat crowd avoidance as a hypothesis. Do not infer the cause of a result from the ranking error. |
| Should every list reserve DP slots? | A fixed allocation of 30 SP plus 10 DP reduced exact-panel hits against 40 SP in the simple frequency experiments. | Compare exact hits at equal list size and monitor type-specific coverage. |
| Should the app automatically switch V1 and V2? | On 1.0.75, choosing the best source for each market after seeing the results produced 142 Open, 132 Close and 131 Jodi Close hits. Daily selection based on previous dates gave 133, 120 and 119, against V1’s 133, 122 and 119. | Keep the versions selectable. V2 remains the default. |

For more background see the [weekday ranking study](../research/v2_weekday_1000/REPORT.md), [pair adjustments](../research/v2_weekday_1000/PAIR_SCREEN_REPORT.md), [joint panel study](../research/v2_weekday_1000/JOINT_REPORT.md) and [Top 40 audit](panel-top40-audit.md).

### How we looked for joint misses

We recorded the actual winning digit’s position in each full ranking, the digits common to both shortlists, which digits both excluded, and the effect of replacing one or more picks. On a known joint miss any original digit can be removed safely. Before a draw, a false alarm can remove the actual winner. That is why the search measured both recoveries and losses.

The 1.0.75 replay had 26 Open, 33 Close and 38 Jodi Close joint misses. The two Close columns share many outcomes. We tested the following finite sets separately across 14 markets and three timings.

| Search | Size and meaning |
|---|---|
| Single swaps | 5 removal slots × 5 promotion slots × 1,116 forecasts = 27,900 individual substitutions |
| Fixed digit and rank sets | 252 literal five-digit sets and 252 rank subsets per model |
| Paired rank voting | 252 × 252 pairs, with three ways to break ties. Each model nominates five digits. Two votes outrank one. |
| Full set and vote comparison | 42 × (252 + 2 × 252 + 3 × 63,504) = 8,033,256 comparisons. Some produce identical predictions. |
| Conditional and multi-position tests | 9,444 conditional configurations across models and phases, plus 73,584 market-specific tests of grouped substitutions and overlap requirements |

The nine final candidates had positive gains in December 1–10 and December 11–15 and no displaced hits across the two periods. We inspected both periods when choosing among alternatives, preferring larger gains, fewer replacements and fewer changed lists. That made the second period part of selection.

### Why the 95% target remains unverified

With 186 draws per timing, 95% requires at least 177 hits. When we let the search see all outcomes, the rank-sum voting variant reached 180, 181 and 181 hits. Running that same search on uniformly randomized labels reached the threshold in 28, 36 and 40 of 120 simulations respectively. The simulation tests the flexibility of the search, not the process used to generate the real outcomes.

When we selected rules on December 1–10 and evaluated them on December 11–15, automatic selection often made things worse. These results use **1.0.75 as the starting point** and 58 later market-days. The source models themselves already used some of these dates.

| Timing | V1 unchanged | V2 unchanged | Paired votes, rank-sum ties | V1 with selected single swap | V2 with selected single swap |
|---|---:|---:|---:|---:|---:|
| Open | 45 | 42 | 44 | 41 | 37 |
| Close | 45 | 39 | 34 | 39 | 31 |
| Jodi Close | 44 | 35 | 38 | 37 | 32 |

The deployed rules are specific historical exceptions. For example, on 1.0.76 even a perfect choice among digits in either current list could cover at most **164 Open, 157 Close and 155 Jodi Close** results. Those ceilings are 186 minus the joint misses. Any further attempt to reach 177 would have to find winners outside both lists and avoid dropping correct picks.

## Verification

### Where to trace a prediction

| Area | Implementation and checks |
|---|---|
| V1 live rankings and saved picks | [AnalysisSection](../src/components/AnalysisSection.tsx) uses `v1TopFiveRanking`. [Daily snapshots](../src/lib/analysis-draw.ts) store the Top 5 separately from the ordinary ranking. Previously saved forecasts can retain their original picks. |
| V1 scoring | [Sutta accuracy](../src/lib/sutta-accuracy.ts) passes the real Open panel only for adjusted Close. The V1 recovery path asks V2 for `beforeTopFiveSwap` so it sees the original peer list. |
| V2 scoring | [Combined prediction](../src/lib/combined-prediction.ts) builds the panel shortlist first. It then applies market Top 5 changes and recovery. This protects the Top 40 model’s original house inputs. [Combined accuracy](../src/lib/combined-accuracy.ts) scores each timing separately. |
| Browser execution | [Combined worker](../src/lib/combined-analysis.worker.ts) computes live predictions and caches reports using the app version, build and input history. [V1 worker](../src/lib/analysis-metrics.worker.ts) computes V1 reports. |
| History | [History cutoff](../src/lib/prediction-contract.ts), [scrape route](../src/app/api/scrape/route.ts) and [device storage](../src/lib/db.ts) retain an extra week so an earlier replay date can access its original 28 months. The model still applies its own date cutoff. |
| Interface | In Analysis choose V1 or V2, select a market, and set **Copy Sutta / Jodi → Top count** to 5. Check Open and Close under Sutta rankings. Enter a full Open panel for adjusted Close. **Model details** shows the rolling seven-day scores. The Stats panel list and digit-pair reports have different targets. |

### What the browser replay verified

We used archived chart responses, fixed the browser clock to each December target in India time, excluded target-day history and read the first five displayed digits. We then entered the actual Open panel and read the adjusted Close list. The full replay skipped background metrics to avoid running a nested backtest for every draw. Separate Chrome tests exercised the normal metrics workers and checked seven-day scores on mobile and desktop. The public deployment was checked with frozen chart fixtures.

There were **1,116 lists per release** from 186 market-days × 2 models × 3 forecast timings. Every 1.0.76 list matched the expected research list. Every list contained five distinct digits. The comparison also checked that the previous list on each row matched the preceding release, keyed by date, market, version and phase. These checks demonstrate implementation consistency. They do not establish what a device actually displayed before a historical result was published.

### Run the repository checks

Use the project’s Node environment with dependencies installed. Run the following from the repository root.

```powershell
node --test scripts/test-market-top5-swaps.cjs scripts/test-v2-present-pairs.cjs scripts/test-v2-one-digit-panel.cjs
node scripts/verify-analysis-versions.cjs
npm run lint
npm run build
npm run start -- -p 3128 -H 127.0.0.1
```

In a second PowerShell terminal, run the browser checks with Playwright available and Chrome installed. If Playwright is outside the project, set `PLAYWRIGHT_MODULE` to its installed module directory.

```powershell
$env:TEST_URL = 'http://127.0.0.1:3128'
node scripts/verify-market-top5-browser.cjs
node scripts/verify-market-fit-browser.cjs
node scripts/verify-v2-present-pairs-browser.cjs
```

The [swap tests](../scripts/test-market-top5-swaps.cjs) cover ranking integrity, optional peer data, eligibility, other counts and cancellation of partial swaps. The [browser test](../scripts/verify-market-top5-browser.cjs) uses December 9 forecasts and December 2–8 score windows. The 1.0.76 release passed 23 automated tests, 21 V1 cases, 189 V2 list comparisons and the production build. Lint reported three pre-existing warnings and zero errors.

### Audit the full December totals

The local research directory is `Sutta-December-2026-16` under Downloads on the original workstation. It contains the frozen chart and replay data. These files are external to the repository. The repository tests above cover selected fixtures. Recomputing the complete historical tables requires the external ledgers.

| Relative path in the research directory | Contents |
|---|---|
| `charts.json` | Dated Open and Close panels for the 14 markets |
| `frontend.csv` | 1.0.73 baseline and 1.0.74 displayed picks |
| `frontend-75.csv` and `frontend-76.csv` | Successive release comparisons |
| `combined-75/market-results.csv` | V1/V2 selection and daily switching results |
| `recovery-75/research-leads.csv` | Nine chosen rules and eligibility thresholds |
| `recovery-75/production-forecast-ledger.csv` | Final browser lists, outcomes and hit changes |
| `recovery-75/production-market-accuracy.csv` | All 84 market, model and timing summaries |
| `recovery-75/Recovery-75.zip` | Search scripts, frozen inputs and controls prepared before the release replay |

Run this Python check from that research directory to independently score the three ledgers. It uses only the standard library and does not modify files.

```python
import csv
import json
from pathlib import Path

charts = json.loads(Path("charts.json").read_text(encoding="utf-8"))["charts"]
phases = ["Open", "Close before Open", "Close after Open"]
outcomes = {
    (market, date): [str(sum(map(int, panel)) % 10) for panel in (op, cl)]
    for market, rows in charts.items()
    for date, op, cl in rows
    if "2026-12-01" <= date <= "2026-12-15"
}
assert len(outcomes) == 186
previous = {}
for file in ["frontend.csv", "frontend-75.csv", "frontend-76.csv"]:
    current = {}
    with open(file, encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            key = tuple(row[k] for k in ("Market", "Date", "Version", "Phase"))
            market, date, version, phase = key
            actual = outcomes[market, date][int(phase != "Open")]
            assert row["Result"] == actual and key not in current
            old, new = row["Previous"].split(), row["Displayed"].split()
            for picks in (old, new):
                assert len(picks) == len(set(picks)) == 5
                assert all(d in list("0123456789") for d in picks)
            if previous:
                assert previous[key] == old
            assert int(row["OldHit"]) == int(actual in old)
            assert int(row["Hit"]) == int(actual in new)
            current[key] = new
    assert len(current) == 1116
    for version in ("V1", "V2"):
        for phase in phases:
            hits = sum(
                values[int(phase != "Open")] in current[market, date, version, phase]
                for (market, date), values in outcomes.items()
            )
            print(file, version, phase, hits, "/ 186")
    previous = current
```

### How to assess the next release

1. Freeze the application commit, market rules and baseline before the first new result. Record the input cutoff in India time and the forecast timestamp.
2. Save the original and proposed lists for every eligible market, including unchanged lists. Preserve separate Open, Close and Jodi Close records. Store the declared Open panel only for the last phase.
3. Score every forecast against a verified chart outcome. Record unresolved conflicts and missing draws separately. Keep zero as a valid digit.
4. Report the denominator, changes, recoveries, displaced hits and net gain per market and timing. Compare rules on identical dates and identical pick counts. Group uncertainty estimates by date or week because markets can move together.
5. Evaluate on dates that played no part in selecting the rules. Keep failed comparisons in the report. If a rule is revised after examining the test period, start a fresh evaluation period.

For release checks, [verify-pwa-assets.cjs](../verify-pwa-assets.cjs) requires consistent versions in [package.json](../package.json), [package-lock.json](../package-lock.json), [manifest.json](../public/manifest.json), [sw.js](../public/sw.js) and [app-version.ts](../src/lib/app-version.ts). Change the separate Sutta model version when the ranking behavior changes. Verify the deployed manifest, service worker and browser behavior after the production build.
