# DP forecast accuracy research — complete 2026 retrospective

Research closed December 22, 2026. Parts I–III cover the 4,191-chart-day replay through December 17. [Part IV](#part-iv-separate-2026-only-dp-occurrence-audit) covers a separate 4,189-market-day occurrence study through December 17 and its retrospective check on 20 additional market-days, December 18–20. These source selections overlap; do not add them together. No study established a reliable start-of-analysis DP call. This report changes no forecast logic or production data.

## Part I. Original investigation and pattern families

### DP forecast research ledger | 2026 only

**Prepared December 22, 2026 (IST). Evidence ends December 17, 2026.**

### Executive summary

**The 2026 replay does not support a reliable “DP favored” call.** In 4,191 complete chart-days from January 1 to December 17, Open was DP in 1,135 cases (27.08%) and Close in 988 (23.57%). The shipped card was ready on 1,671 of those chart-days when history was reset on January 1. Its highest DP probabilities were 29.63% for Open, 25.75% for Close before Open, and 34.59% for Close after Open. None crossed 50%.

Three things are worth keeping:

- **A complete, verified Open panel helps estimate Close.** In a simple historical benchmark, allowing a declared Open to inform Close improved probability scoring. Entering only the Open summary digit did not reliably help.
- **Show the card’s date, stage and input source.** A manual panel can override a conflicting chart-confirmed Open without the card explaining which it used. When the target rolls at India midnight, a prior unfinished Close can also look like a before-Open replay if you return to yesterday.
- **Earlier coverage is possible, but it isn’t stronger evidence.** A fixed 60-row estimate would cover 80.0% of the 2026-only replay instead of 39.9%. Its chart-specific adjustment did not consistently beat the simpler pooled weekday estimate on the extra cases.

**How to read the evidence:** *Measured* means historical, matched 2026 records, not a forecast issued live. *Synthetic* means a controlled software or sensitivity fixture. *Inconclusive* means a candidate did not show a stable improvement. Nothing here changed the app, model, dataset or schedule.

### Data and method

- **Scope:** 4,191 complete, unique chart-days on 348 dates across 14 charts. All observations and new fits start January 1, 2026. The checked-in model was replayed at version **1.0.81** (source revision **817db2c**). Its existing fitted constants are held fixed; those constants were not certified to have been trained on 2026 alone.
- **Label:** DP means exactly two distinct decimal digits. SP and triples are both non-DP for the binary evaluation, and missing is never non-DP. Open contains 3,048 SP and 8 triples; Close contains 3,193 SP and 10 triples. The card itself shows P(DP given SP or DP), excluding triples from its displayed denominator.
- **Chronology:** Predict each day before feeding any of that day’s results back. Use only earlier same-chart outcomes for lagged features. The after-Open Close stage may use that chart’s declared Open, never the same-day Close or another chart’s results. The two Close stages share a target label and are not independent observations. We verified source date filtering, not historical publication timestamps.
- **Comparisons:** All changes are scored against a comparator on identical dates and eligibility. Brier is the mean squared probability error; log loss penalizes confident misses. Positive Brier gain means the candidate reduced error. Week-block intervals preserve co-movement across charts on a date. July–November and September–November are retrospective; December 1–17 has only three weeks and was repeatedly inspected, so its point estimates are exploratory.
- **Integrity:** All 8,382 archive panel labels matched an independent digit-count classifier. Reordered records and identical dated duplicates produced identical card probabilities. Two older stored Jodi (combined summary) values disagreed with the panel digits; recomputing them from those panels left DP probabilities unchanged. Three older alternate panel pairs left every SP/DP/TP label unchanged; swapping only those pairs in memory moved later Open estimates by at most 0.15 percentage points and verified-Open Close by at most 0.007 points.
- **Reproduction identifier:** The frozen 2026 input through December 17 has SHA-256 `14ab1dde2e28642ceb491fece4eb44e9c4334529da0a0afb8307454c728237f3`. Reproduce using the same deduplicated archive, source revision, stage gates, calendar dates, cohort rules and fixed methods below. This ledger contains no raw result rows.

### What held up

| Finding | Evidence | What it does not show |
|---|---|---|
| A declared full Open panel adds information for Close | In 1,222 matched later cases, conditioning a fixed pooled weekday Close model on the verified Open’s DP/non-DP type improved Brier by 0.00130 (95% week-block interval, 0.00054 to 0.00220). | This is not an improvement over the product’s already conditioned stage, nor a before-Open signal. |
| Recorded Sundays had fewer DPs | In 248 Sunday observations matched to the same chart’s Mon–Sat mean in the same week, Open was 19.8% vs 29.3% and Close was 10.1% vs 25.3%; all five represented charts showed the same directions. Separately, requiring at least three Mon–Fri observations in the same chart-week gave 243 Sunday matches: Open 19.8% vs 30.3%, Close 9.5% vs 26.5%. The two comparisons have different eligibility and are not pooled. | This is an observed archive contrast, not a schedule or an explanation of how results are generated. |
| Marginal digit frequencies alone miss the Close rate | With only earlier 2026 digit frequencies, hypothetical independent placement predicted about 27.1% DP. Close was 24.1% on 3,116 April–December cases, a 2.99-point overestimate for the weekday-aware version (95% interval, 1.80–4.19 points). The direct historical weekday rate had lower Brier by 0.00220. | The hypothetical counting benchmark is not a claim about the result-generation process. |

### Tested pattern families

| Family | What changed relative to the matched baseline | Result |
|---|---|---|
| Gap since DP, gaps between observed dates, previous type and streaks | Tested recent repeats, intervals and gaps, with calendar and chart controls. | Some small point gains, but inconsistent across periods and often only a handful of supported changes. No supported positive rule. |
| Transition motifs and similar past sequences | Fixed short binary motifs and approximate sequence matches on earlier completed results. | No reproducible improvement over simpler history/count controls. |
| Recent prevalence and fixed hidden-state filter | Tested short-window prevalence and a two-state filter with 85% persistence and symmetric ±5-point emissions on the last 30 prior records. | The fixed filter’s July–November Brier gains were small and intervals crossed zero. Before-Open Close looked stronger than most shuffled histories, then reversed in December. |
| Calendar and chart interactions | Tested weekday, within-month timing, and calendar cadence with fixed comparisons. | The Sunday contrast was visible. More detailed calendar and chart interactions did not provide a stable new rule. |
| Digit composition, order and total | Tested prior composition, overlap and fixed prior-total bands of ≤9, 10–17 and ≥18, beyond previous type. | Absolute bands slightly worsened both stages in 1,788 July–November cases per phase. A small December Close gain did not replicate earlier. |
| Summary digit alone | Used fixed, conservatively pooled 0–9 categories after Open, without full panel information. | On 1,222 matched rows, Close Brier was 0.177691 vs 0.177649 before adding the digit. The week interval included zero. |
| Phase-to-phase and cross-chart history | Tested the previous completed Close in the same chart, overlap/transition context, and lagged cross-chart context where timing could be controlled. | Some exploratory contrasts, none stable enough for a rule. No same-day peer outcomes were used. |
| Small models and blends | Compared predefined regularized adjustments and small trees against simpler historical baselines. | No advantage robust enough to promote. The archive has been revisited, so the best historical slice is not independent evidence. |
| Fixed digit relabeling | Two artificial digit renamings preserved all panel-type labels and dates. | Before-Open Close was identical. Open and after-Open Close moved at most 0.038 points, entirely through the digit-derived model component. This is sensitivity, not a forecast or a recommendation to rename digits. |

### Card reliability findings and the rare-triple outlier

The interface checks are **synthetic**, run against the pinned source with mocked responses. The chart-error and missing-row comparisons are **measured** on the listed historical replays, not claims about a live service. The card can mathematically show **DP favored** when its raw conditional probability is strictly above 50%. It did in a deliberately extreme synthetic fixture. The independent verified-call function still returns no call; the label is not that verification. The displayed percentage rounds separately.

- **Date and stage:** The date picker is outside the card, which does not show its own target date or explicit replay/before-Open status. In the configured after-midnight Close fixture, the card defaulted to a new date at midnight. Returning to the prior date displayed a before-Open replay while a conditioned Close result existed separately. A synthetic date with no chart row could still render a forecast for that selected date. A completed target correctly excluded its actual result from replay input. Next used the selected estimated date without manufacturing a missing outcome.
- **Manual input:** A full manual Open panel won over a conflicting confirmed chart panel. The card said “After Open” but did not identify the source or conflict. Clearing the field, refreshing or switching date/chart removed the override; delayed worker responses did not leak it. Selecting only the summary digit returned DP Close to the before-Open probability, although the form reported Close and Jodi updates.
- **Refresh:** A successful chart update replaced the displayed pre-Open Close estimate with the conditioned one. While the board reported an Open that had not reached the chart, the app could show its before-Open card with “Awaiting chart” only in separate status information. Failed refreshes preserved the previous verification timestamp and visibly warned or blocked; an ordinary canceled request did not resurrect its prior card.
- **Rare triple:** One checked-in last-panel term uses a raw same-panel/same-type ratio. With only one prior matching triple, the term moved an anonymized Open estimate from 26.3% to 11.8%. In a separate controlled replay, removing one or two latest otherwise complete rows moved a typical Open estimate by 0.14 points, but eight of 1,216 matched cases in each scenario moved at least 2 points, up to 15.54 points. Every large move was a triple disappearing or becoming the latest. Holding that term fixed reduced those movements to under 0.11 points. This is a small-sample stability issue, not proof the proposed support guard improves forecast accuracy; it changed only four eligible rows in the separate tested comparison.

### 60-row fallback: coverage and reliability stay separate

Fixed method: start with a phase rate using 10 pseudo-rows at 25%; shrink the pooled weekday to that rate with strength 80, then the chart’s matching weekday to the pooled weekday with strength 60. Require 60 earlier completed rows in the chart. No after-Open variant or parameter retuning.

| Eligibility | Matched comparison | Evidence |
|---|---|---|
| Below 60 earlier complete rows | No fallback estimate | 840 rows. |
| 60–179 earlier complete rows | Fixed fallback vs pooled weekday, not shipping | 1,680 rows added. Brier gains were −0.000404 Open and −0.000053 before-Open Close; both intervals included zero. Median matching-weekday support was 19. Early Open forecasts in the fixed 35%+ bin averaged 36.4%, but 19/80 (23.8%) actually were DP. |
| 180+ earlier complete rows | Same fallback vs exact shipping, on the overlap only | 1,671 rows. Gains were −0.000393 Open and +0.000156 before-Open Close; both intervals included zero. |

The 1,680 added rows were March 235, April 372, May 373, June 369, July 236, August 64 and September 31. Each chart contributed 120; dropping any one chart left early Open worse than pooled. The early Close comparison changed sign under chart leave-outs. No fallback probability crossed 50%. A labeled early pooled estimate is a benchmark to test, not a product claim.

### Frozen plan for any genuinely later 2026 evidence

1. **Eligible dates:** Only verified 2026 completions dated December 18–31 and not already examined. Keep the January 1 reset and one outcome per chart, date and stage. Preserve missing status, exclude contradictory duplicates without documented resolution, and never score synthetic results. This window has at most 196 chart-days and only three calendar weeks.
2. **Lock the comparison:** Hold the version above, the original independent weekday/market baseline and its fixed prior-DP-gap comparison, and the strict greater-than-50% badge threshold fixed. The 60–179 early fallback vs pooled weekday remains a separate descriptive cohort; use 180+ matched rows for shipping. Do not pick a rule, cohort or threshold after examining new labels.
3. **Preserve issue-time evidence:** Log target date, stage, software/input identifiers, probability and an independently verifiable issuance time before outcome publication. For after-Open Close, additionally record Open verification before Close. A later archival replay is an untouched retrospective extension if its labels were previously unseen, not a forecast issued before the result.
4. **Report the whole comparison:** Record the eligible denominators, missing cases, DP/TP counts, mean predicted vs observed, paired Brier/log loss and fixed calibration bins. If there are no positive calls, say precision is undefined rather than 0%. Three weeks are too few for the six-week minimum used here for interval reporting. If no qualifying later labels are available, say so; don’t use a prior year or arrange a scheduled check.

## Part II. Statistical robustness, app findings and validation addendum

### DP forecast research addendum | 2026 only

**Evidence cutoff: December 17, 2026. Software checked: v1.0.81, revision 817db2c.** This is a standalone supplement to the original research ledger. It separates historical measurements, tests of app behavior, and the requirements for proving a forecast was issued before a result.

### Bottom line

The 2026 archive does not support a reliable **DP favored** call or a new rule to change the forecast. The better-supported finding is narrower: knowing whether the declared Open was SP or DP helped one fixed historical Close baseline. Neither the summary digit nor the tested gap rules showed a dependable extra improvement. The clearest opportunities are to make the card's date, stage, input source and missing states visible, and to stop presenting other metrics as if they validate its probability.

### What was measured

- The frozen archive contains **4,191 complete chart-days** across 14 charts and 348 dates from January 1 through December 17. Open was DP in **1,135** cases and Close in **988**. With history reset January 1, the exact shipped card was eligible on **1,671** chart-days. Its highest probabilities, rounded here to two decimals, were **29.63% Open**, **25.75% Close before Open**, and **34.59% Close after Open**. None crossed the raw **greater-than-50%** threshold.
- DP means exactly two distinct digits; SP means three; TP means all three digits are the same. The card estimates DP **conditional on SP or DP**. Historical comparisons that counted TP as non-DP are identified below; that denominator is different. Missing is not non-DP. The checked-in coefficients were held fixed; this does not certify they were originally fitted only on 2026.
- All scored forecasts were reconstructed with January 1 onward histories. The tested archive is reused, including December. No independently verified as-issued DP forecast and outcome pair was found in these checked records.

### Which findings held up

The comparison uses Brier error (squared probability error); a positive gain means lower error. A follow-up used matched whole-week resampling, a simple 12-comparison Bonferroni screen and two disjoint stability windows: July 6 to September 27 and September 28 to December 13. This is a robustness check for the audited contrasts, not a correction for every exploratory test ever run.

| Historical finding | What the stricter check says |
|---|---|
| **Adding declared Open type to a fixed 2026 Close baseline** | Brier gain **+0.001287** on 1,008 September–November matches; adjusted interval **+0.000114 to +0.002500**. Both fixed windows had positive nominal intervals. This is not an improvement over the app's already conditioned estimate. |
| **Full shipped after-Open update versus its pre-Open estimate** | Gain **+0.001488** on 1,671 matched rows with TP counted as non-DP. Nominal interval **+0.000401 to +0.002685**; adjusted **−0.000066 to +0.003297**. The previously defined 1,587-row, full-week SP/DP-only subset barely cleared the adjusted band, but its later fixed window still included zero. Suggestive overall, not stable across both windows. |
| **Adding the existing DP-gap adjustment to the shipped Close estimate** | The two nominal September–November gains, **+0.000531** before Open and **+0.000533** after Open, both lost support after correction. Both point estimates reversed in the shorter December slice, which had only three weeks. The local-only gap showed the same weakness. |
| **Open summary-digit groups** | Across **1,587** matched rows and **23** full weeks, none of 10 fixed Open type × digit-pair cells showed clear extra separation. The group-average adjustments had a root-mean-square size of **0.14 percentage points**, with inconclusive calibration gain. Matching within the same date and Open type reached the same conclusion. |
| **Sunday outcome contrast** | In 248 same-chart matched comparisons, recorded Sundays had **15.27 percentage points** fewer Close DPs than the same week's recorded Mon–Sat mean. The adjusted interval was **8.53 to 21.64 points**, and both fixed windows retained the direction with positive nominal intervals. The Open contrast was weaker in the earlier window. This describes recorded outcomes, not a schedule or a mechanism. |

Other already-tested families include prior type and gaps, streaks and transition motifs, changing prevalence, weekday and chart interactions, previous digit composition, and cross-phase history. None produced a stable new DP rule. Rank lift over an overall event rate is not improvement over a matched baseline, nor a DP-positive call.

### App behavior: verified issues versus expected behavior

These are **offline software checks using synthetic 2026 fixtures**, not reports about a live incident.

| Area | Verified issue or expected behavior |
|---|---|
| **Date, stage and input source** | The card does not carry its own date or distinguish chart-confirmed from manual Open. A full manual Open can win over a conflicting chart Open without the card saying which it used. Entering only a summary digit can change other outputs while DP Close remains pre-Open. An after-midnight target switch can leave the prior unfinished Close accessible only through a pre-Open card in replay, even though a conditioned replay is computed separately. |
| **Corrections and result labels** | A board-reported Open correction could stay stale after a successful check retrieved the old chart. While a Close correction was pending in the chart, the header still said “Actual Close”; only the separate availability section said “Awaiting chart.” Once the full chart matched, the actual label changed. **Expected:** the selected date's frozen and replay DP odds did not change when that day's Close arrived or was corrected; the revised row could change the next draw's estimate. |
| **Saved and unavailable states** | A saved pre-Open result is a local snapshot, not a complete issuance log; the after-Open DP estimate is not separately frozen there. A malformed synthetic cached entry could display 0.0% or NaN%. **Expected:** a genuinely unavailable fresh estimate normally clears the card and shows a reason rather than reporting 0%. A late result from a canceled date request did not replace the active card. |
| **Stats and reports** | V2's 30-day “DP precision” and “kind hit” use a separate legacy type output, not the displayed DP probability. In that path the type rule always selects SP and counts triples as non-DP. The 30-day V2 Close and Jodi Close metrics use the same ranking on complete draws; partial records can still make their denominators differ. The 30-day header's “draws replayed” is the largest phase count, not the number of distinct or complete dates. **Expected:** the 7-day and 30-day headings describe calendar windows, not draw counts. V2's seven-day report ends at the last complete chart date, while the 30-day report can end on a partial record. Panel-list hit rates are valid measures of list membership, not of DP probability. A matching-type list with no eligible outcomes should say so instead of “0.0% (0/0).” |
| **Export and history** | No app CSV preserves the card. The separate plain-text report keeps the target date, coarse phase labels and ranked-item hit counts, but drops the DP percentage and whether it was saved or replayed. The History link opens an outcome chart, not a forecast history. |
| **Chart coverage versus model eligibility** | The loader requires roughly 28 calendar months of chart span (allows a one-week start tolerance). It blocked an otherwise valid 346-row 2026-only chart before the worker ran and called it truncated, without explaining the needed span. **Expected:** the separate worker rejected 179 completed rows with an explicit count and was ready at 180; the same 346 rows also worked in isolation. This is an intake restriction, not evidence the DP model failed. |

No repository, model, production data or schedule was changed.

### What would count as prospective evidence

1. **Freeze the comparison before seeing the labels.** Keep the January 1, 2026 history reset, the pinned model and baseline, the exact eligible stages, the strict **greater-than-50%** label, the matching rules and scoring metrics. Do not select a cutoff or chart after seeing the outcomes.
2. **Keep a verifiable issue record.** Record the exact India session date, opaque chart identifier, stage, issued probability, model revision and locked input fingerprint. Independently corroborate the time and contents of issuance. For each actual input revision used, verify it was available **strictly before** issue; an earlier session date does not prove availability if its Close was delayed. Do not use same-day peer outcomes.
3. **Verify the phase order against publication evidence.** Open must have been issued strictly before Open publication. Before-Open Close must precede both Open and Close. After-Open Close requires the exact verified same-chart Open, then issuance strictly after that Open and strictly before Close. Equal timestamps do not prove order. Independently verify the actual outcome and follow a fixed revision policy; missing sides are not failures or non-DP.
4. **Keep the evidence types separate.** A saved snapshot, a file named “forward,” or a well-formed input manifest does not prove issue time or what was available. The offline checker validates declared chronology, not the truth or completeness of those claims. An untouched replay run after publication is a retrospective extension, even if nobody used its labels for selection. Never mix those rows with independently verified as-issued rows.
5. **Report counts before claiming a gain.** Match candidate and baseline on identical eligible chart/date/stage records; report missing and TP exclusions, Brier, log loss, fixed calibration bins, and the number of positive calls. Precision is undefined when there are no positive calls. The frozen late-2026 extension is December 18–31, at most three ISO weeks. That alone does not meet the six matched ISO-week minimum for paired uncertainty, and six is only a reporting floor, not proof of adequate precision.

## Part III. Follow-up audits, robustness and offline evaluation work

The following extends Parts I and II with the later research completed by December 22, 2026. All historical outcome tests in Part III use only sessions from January 1 through December 17, 2026. Every UI test uses fictional 2026 data and isolated mocks. There is no new production implementation in this report. Reported uncertainty is retrospective and must not be interpreted as a demonstrated forecasting advantage on independently issued predictions.

### 1. Archive eligibility, integrity and representativeness

- Independently reproduced all 1,671 eligible replay keys out of 4,191 complete chart-days (39.9%). The first 180 completed rows of each chart are unavailable for the model comparison. Coverage was 0/2,189 in January–June, 150/386 in July, 299/363 in August, 338/369 in September and 884/884 from October through December 17. Individual chart coverage ranged from 25.0–48.3%. September–December had 1,222/1,253 eligible rows (97.5%).
- Eligible Open DP prevalence was 429/1,671 (25.67%) versus 1,135/4,191 (27.08%) overall; Close was 393/1,671 (23.52%) versus 988/4,191 (23.57%). Reweighting month frequencies explained approximately 1.39 percentage points of the 1.41-point Open gap. This is a composition effect, not a model-performance claim. Do not generalize the backtest to the first half of the year.
- Six archive copies contained 20,092 row appearances, but exactly 4,191 unique complete chart/date records. 15,901 appearances were repeated representations. There were no within-file duplicate keys or label conflicts in those copies. Matching panel pairs alone would wrongly collapse 233 legitimate dated observations, so deduplicate by chart plus session date, not by panel values.
- The unfilled calendar slots were concentrated on weekends (628 of 723). This describes absent observations, not why they were absent. The Dec 18 adjacent record had empty result fields. Historical week headings can straddle December/January: at least 36 valid January 2026 records were under a previous-year week header. Filter using the session date.
- Excluding the one conditionally recovered December 17 record left the DP counts unchanged. Excluding sparse calendar dates or incomplete boundary ISO weeks changed full-archive DP rates by at most 0.10 percentage points and did not produce any above-50% card estimate.
- The exact historical report intake rejected malformed/out-of-order variants; conflicting complete repeats were rejected. A broad replay can merge agreeing complementary partials, but a strict timing archive rejects incomplete tuples. The application filters historical rows before the target and recomputes derived metadata. Low-level kind helpers alone are not an appropriate input-validation gate.

### 2. Detailed statistical comparison: the existing after-Open update

These are different diagnostics of the same already-inspected archive, not independent confirmations.

| Comparison | Exact cohort | Result |
|---|---|---|
| Whole shipped after-Open vs before-Open Close | 1,671 matched outcomes, TP treated as non-DP for this diagnostic | Brier 0.178382 → 0.176894; gain +0.001488. Nominal whole-week interval positive; adjusted interval crosses zero. |
| Full calendar weeks, conditional SP/DP-only | 1,587 matched pairs, 23 full weeks (Jul 6–Dec 13) | Brier 0.180985 → 0.179376; gain +0.001608; log gain +0.004527. |
| Per-row / equal-chart / equal-date weighting | 1,671 matched rows | Brier gains +0.001488 / +0.001309 / +0.001739 respectively. Full-window nominal intervals positive; later-window row/chart intervals include zero. |
| Balanced chart coverage | 924 of the conditional pairs, 11 weeks with ≥4 per chart, equal chart and week weights | Gain +0.001056, interval −0.000579 to +0.003003. Point gain survives balancing, not conclusive. |
| Warm-history only | 1,244 pairs with ≥210 prior completions | Gain +0.001331, interval −0.000107 to +0.002971. First 180–209 cohort: +0.001983 (419 pairs). Difference uncertain. |

On all 1,671 matched Close outcomes, the median absolute probability change after Open was 1.85 percentage points. 77.2% moved at least one point, 23.3% at least three, and 4.25% at least five. The last group was small (71 observations; 1–6 per represented week) and made a disproportionate contribution to the apparent score improvement. Mean calibration did not improve: the average forecast moved further below the observed rate (−0.17 to −0.54 points). The variance of errors fell, rather than improvement in mean bias explaining the gain. No historical stage crossed the DP-favored threshold.

- Stratifying on recorded Open type: among 1,667 non-TP Opens, 429 DP Opens contributed about 64% of the total Brier gain. The direct difference in gain between DP and SP Opens had an interval spanning zero; the later subset was inconclusive for both. This is not evidence for selecting forecasts by type.
- Placebo check on 1,587 conditional pairs: shuffling the already-computed adjustment within fixed date × Open type retained approximately 69% of Brier gain (0.001111 vs 0.001608). Within chart × Open type in fixed two-week blocks, around 95% remained (0.001528). Both intervals for the residual exact-row benefit included zero. Log score agreed in direction. This is a descriptive alignment diagnostic, not a valid assumption that observations are exchangeable.
- Fixed bin Brier decomposition on 1,587 conditional pairs: between-bin resolution +0.001935; calibration −0.000653; within-bin remainder +0.000326, summing to +0.001608. Each component interval crossed zero. The 30–35% after-Open bin contained only 26 observations. A coarser fixed binning reallocates the components without changing the raw score.
- On the 1,663 all-eligible conditional pairs, dropping any one of 25 ISO weeks leaves the gain positive (Brier +0.001106 to +0.001721). The balanced 11-week sample likewise remains positive on each omission (+0.000322 to +0.001470), but one 85-pair week accounts for about 69% of its estimated Brier gain. The balanced interval still crosses zero.
- In the 23 full weeks, both Brier and log improved in 16 weeks, disagreed in 2, and both worsened in 5. On the balanced subset both improved in 7/11 and both worsened in 4/11. Pooled improvement is not consistent week-by-week improvement.

### 3. Original V2 versus newer pattern-adjusted V2

This comparison uses the same frozen stored predictions, 1,663 matched conditional SP/DP outcomes, 14 equally weighted charts and paired whole-week resampling. The original archived V2 comparator retains declared Open, calendar context and the original V2 mass but omits later pattern offsets. It is an ablation, not an independently trained count-only comparator.

| Metric | Current | Original archived V2 | Interpretation |
|---|---:|---:|---|
| After-Open average precision | 28.84% | 29.74% | Difference −0.90 pp, paired 95% interval −2.27 to +0.69. No reliable gain or harm. |
| Brier (lower is better) | 0.177519 | 0.177984 | Gain +0.000465, interval −0.000282 to +0.001214. |
| Log loss (lower is better) | 0.538530 | 0.539932 | Gain +0.001402, interval −0.000626 to +0.003443. |
| Fixed-bin calibration error | 0.884 pp | 1.715 pp | Gain +0.832 pp, interval −1.562 to +1.714. |
| Signed mean error | −0.249 pp | −0.043 pp | Current point estimate is farther below the observed rate; absolute-bias difference uncertain. |

The current forecasts are not meaningfully validated as an accuracy improvement on the original V2. There is no verified paired unconditional series for these two conditional forecasts, so do not compare them under an unconditional DP target.

Additional chart-equal ranking check versus constant-score prevalence: Open AP 28.29% vs 26.04%, before-Open Close 25.15% vs 23.54%, after-Open Close 28.84% vs 23.54%. Only the last clears the fixed three-stage multiplicity screen (lift +5.31 pp, adjusted interval +1.78 to +10.47). This is retrospective ranking versus an uninformative baseline, not improved calibration or a benefit over the stronger original V2. The independent shrunk empirical comparator has aggregate results but unverified matching row-level scores; do not reconstruct it just to make the comparison.

### 4. Additional robustness and falsification

| Diagnostic | Result |
|---|---|
| Summary digit independent of full Open type | On 1,587 conditional matches across 23 full weeks, none of the 10 fixed Open type × adjacent summary-digit cells had a reliable simultaneous contrast. Within-date/type control was inconclusive. |
| Serial error dependence | Signed-error correlations for the exact first, second and third earlier completed observations: Open +.030/−.020/+.028; Close pre-Open +.014/−.013/−.011; Close after-Open +.010/−.013/−.011. All nine intervals cross zero even before correction. No short-lag correction supported. |
| Open/Close calibration error compared across recorded Sundays | On the 113 fully scored matched pairs in each fixed weekday comparison, Close's Sunday-minus-weekday relative error was +8.6 to +9.1 pp before multiplicity correction. All six corrected intervals include zero; this does not support a new calendar multiplier. |
| Sunday observed prevalence, strict non-triple sample | Equal-chart 242 Mon–Fri comparisons: 9.49% vs 26.50% Close DP; 247 Mon–Sat comparisons: 10.10% vs 25.37%. Both differences remained positive after dropping any chart or calendar month. Descriptive data property only; no mechanism or future claim. |
| Rounding | Display has 0.1 percentage-point resolution. Pure rounding changed chart-equal calibration error by no more than 0.0006 pp and Brier by at most 0.0000065. But 28 rows on two dates crossed the 25% fixed reporting-bin edge in pre-Open Close, making binned error appear to rise from 1.084 to 1.519 pp; scores barely moved. This is a diagram/binning artifact, not model degradation. |
| Six-week reporting floor | Across 11 overlapping six-week windows of the fixed later comparison, Brier point estimates changed sign in every stage; median interval widths were 1.40–2.00× the full 16-week interval. Under illustrative week noise the detectable effect was greater than observed point gains. Six weeks is a minimum reporting rule only, not proof of adequate sample size. |

The finite 2026 archive was revisited many times. Nominal positive intervals are exploratory. The minimum multiple-testing sensitivity and fixed disjoint full-week stability checks in Part II cannot correct for every prior search. No observed stable binary DP-positive classification emerged. The analysis neither proves independence nor establishes a causal result-generation mechanism.

### 5. Detailed app correctness findings (synthetic, source-verified)

Pinned source: v1.0.81 at `817db2c00b74fd8ff4ce0a2f47761e867a4cbfc8`. No production incident or actual user data was tested.

| Area | Reproduced behavior and acceptance recommendation |
|---|---|
| Pending corrected Open | A successful chart fetch can still contain the previous valid Open. Its whole-chart timestamp advances; Analyze may then skip the chart even when the correction is available. The card retains the old after-Open odds; the pending indicator is in the collapsed availability panel. A board outage can change Awaiting chart to Confirmed without changing values. A successful forced refresh helps only if it actually returns the correction; failure retry may revert to ordinary Analyze. Keep mismatch pending by exact value, not check stamp; keep a clear stale/unavailable state on the card and preserve forced-refresh retry intent. |
| Confirmed Open versus summary | Correct, absent and contradictory stored summary metadata yielded identical card odds for the same full panel in the exact chart loading paths. Derived zero remained known; a summary-only field did not change DP Close. No issue in this matching-correction path. |
| Close publication and replay | Recording or correcting that date's Close left both its before-Open and after-Open raw DP estimates identical. Next used the revised prior row correctly. A disputed Close could still be labeled Actual Close while Awaiting chart was hidden elsewhere. Show disagreement alongside the actual label. Do not feed target outcome into its own replay. |
| Missing chosen session | No nearest-date fallback observed: dates and charts remained exact; own partial Open may be legitimate after-Open context while actual Close is unavailable. Same-day peer and future changes did not alter the selected replay. Keep missing separate from negative. |
| Saved replay | Exact same-day cached pre-Open card can outlive a chart correction or a new build within V2. Preserve genuine saved historical evidence, but disclose saved time, engine and history revision. The cache records the latest local issue for a session, not a complete audit trail; after-Open odds are not separately snapshotted. |
| Invalid cached values | Fifteen synthetic cases reproduced eleven unsafe presentation outcomes, including null→0.0%, missing/NaN→NaN%, nonfinite or out-of-range numbers, and missing side hiding the card. A bad snapshot can override a healthy fresh replay or hide a 179-row reason. Valid zero is distinct and must remain valid. Wrong-date/no-cache fallback worked. Validate both stages and probability ranges/tags before using a snapshot; valid fresh replay should be labeled reconstructed, otherwise show explicit unavailable state. |
| Badge tie | Exact raw 0.5 currently produces SP favored; 0.4995 and 0.5001 both display 50.0% while their favored labels differ. At 0.5005 JavaScript scaling also displays 50.0%. Malformed stored favored tags were trusted by renderer. Normal producer cannot emit malformed tags. Distinguish raw tie from rounded tie and validate stored tags; none occurred in real historical replay. |
| Intake vs selected model minimum | Exact loader requires 50 parse-valid dated rows and a roughly 28-calendar-month span (7-day start tolerance). 346 fictional 2026 completions were blocked before worker with truncated history; saved cache also failed the span check. Exact worker accepts 180 selected prior complete rows and rejects 179 even if more raw partial rows exist. These are separate requirements; show actual range, required span and selected completed count. |
| Required/optional supporting chart | Worker can compute with selected chart alone, but loader blocks if required peer has no usable history. Required peer failure with fresh cache may work on normal Analyze and block on forced Refresh. Missing/conflicting optional peer is quarantined by loader and leaves DP unchanged with a separate Top 5 notice. With 50 parse-valid rows a required peer may have zero completed pre-target outcomes; same-day Confirmed is not historical support. A single historical triple can satisfy a separate Top 5 presence test without usable SP/DP type-rate support. Show per-source intake, strictly prior complete, and stage-usable counts. Do not silently use different context as an equivalent forecast or introduce a model gate without evidence. |
| Stats | V2 30-day kind hit and DP precision use a legacy type rule, not the numeric card. That path defaults to SP, counts triples as non-DP, and does not measure the card. Observed DP rate uses all scored panels. Close/Jodi Close on complete V2 outcomes use identical conditioned lists; a partial row can change denominators without demonstrating improvement. Label actual membership hit rates separately. Zero matching outcomes is not 0% accuracy. |
| Stats windows | 7 and 30 days are inclusive calendar windows, not numbers of completed results. V2 7-day ends at last complete row; 30-day may end on partial row. Synthetic partial fixture had 6 distinct scored dates / 4 complete, Open 5, Close 5, both 4, while heading said 5 draws replayed. V1 separately handles partial sides in its seven-day summary. Show exact date window and phase counts, rather than conflating counts. |
| Report/History | No runtime CSV export or dedicated DP-card prediction history found. Mega plain text keeps target date, coarse phase and ranked hit counts but drops DP percentages and saved/replayed/unavailable provenance. On a completed date Mega can advance while the selected single-card stays at that date's replay. History link goes to an outcome chart, not forecast history. Exports should distinguish these products if expanded. |

Representative implementation anchors in the checked-in revision (paths are relative to repository root):

- [DP card and state](../../src/components/AnalysisSection.tsx)
- [Combined worker/model](../../src/lib/combined-prediction.ts), [panel-type probability](../../src/lib/combined-panel-type.ts), [rare-panel pattern term](../../src/lib/combined-panel-type-patterns.ts)
- [History loader](../../src/lib/analysis-history.ts), [freshness](../../src/lib/market-history-freshness.ts), [result availability](../../src/lib/result-availability.ts), [saved draw selector](../../src/lib/analysis-draw.ts)
- [Backtest](../../src/lib/backtest.ts), [combined accuracy](../../src/lib/combined-accuracy.ts)

The report describes behavior at the pinned revision, not necessarily the current deployed binary. Retest exact acceptance criteria against the target revision before any changes.

### 6. Offline evaluation, regression and specification work

All tools below were isolated research artifacts; this pull request records the work rather than importing unreviewed executable research tooling or altering the application.

| Artifact/workstream | Verified result |
|---|---|
| Intake validator | 18 synthetic tests, including session-date preservation across India midnight and the year boundary. Validates complete canonical 2026 outcomes, rejects conflicting duplicates and excludes incomplete/malformed records. Does not generate predictions. |
| Offline scorecard v1 | 18 evaluator tests plus 18 intake regressions. Separates stages and historical replay vs claimed issuance, reports matched Brier/log loss, fixed bins, strict badge counts, raw/display ties, midrank AUC and fractional cutoff-tie diagnostics. Confidence interval requires at least six matched ISO weeks and both binary classes. |
| Chronology audit and v2 | 100 independent ordering assertions and 320 timezone encoding checks. Date-only history cutoff did not establish availability of a delayed previous outcome, so v2 adds per-input revision/availability manifest checks. 19 new tests plus 36 original regressions passed. Rejects tie/late target inputs; never independently verifies claims. |
| Explicit target v3 | Same belief can be expressed through unconditional DP or DP conditional on SP/DP; mixing them reversed synthetic Brier gain direction (±0.017778) without any underlying belief difference. V3 requires a declared target, rejects mixed/cross-target comparisons, filters TP on the scored stage only, and never converts without separately supported probabilities. 21 new tests plus original v1/v2 regressions passed. |
| Independent v3 validation | Correctly withheld intervals when per-stage conditional matching reduced six weeks to five, even if each model individually had six weeks. Session dates stayed correct across midnight. Equivalent timestamps/panel permutations deduped; conflicting revisions and tied availability were rejected. Valid no-result input returns empty counts, not fabricated scores. |
| Readiness companion | 17 new tests plus 21 v3 regressions. Distinguishes malformed input, zero matched, descriptive-only and an available comparative interval. A positive readiness state is not evidence of improvement or independent timing proof. |
| Card presentation regression | 15 fictional cached-replay cases; observed mode passed, proposed-contract mode detected eleven violations. No app fix applied. |
| Correction history scenario checks | 17 offline cases, including ordinary versus forced refresh and board/chart disagreement. Exact source behavior preserved when fixtures worked. |
| Evidence label matrix | Eight evidence states, distinguishing confirmed/pending/corrected result, local saved claim, checked manifest claim, reconstructed and unavailable forecast. Valid zero is not missing; no score or interval is not negative evidence. |
| Reliability diagrams | Separate raw/displayed probability curves, row/equal-chart weighting, stage bins and week-level support; sparse/empty cells explicitly shown. |
| Same-session revision provenance spec | 15 fictional acceptance cases, not implemented. First publication must be independent of later Open/Close corrections, exact revision consumed and final scoring label separate. |
| Frozen model identity spec | Ten fictional acceptance cases. Reused model labels cannot pool unrelated build epochs into a nominal six-week interval. Tie each forecast to declared immutable build/configuration/training cutoff, and still independently verify claims. |

### 7. Prospective validation gaps and requirements

No independently timestamped, as-issued DP forecast pair was identified. Current historical records and even perfectly formatted declarations are insufficient evidence of live issuance. Parts I–III used an archive frozen through December 17; a later file name is not proof of a completed result. Those workstreams did not validate newer observations. The separate study in Part IV checked 20 later historical records against its frozen comparison. None was a forecast issued before the draw.

- Require exact session date (IST), stage, probability target, model release/configuration/training-selection cutoff and same-scope comparator. Do not pool separate algorithm builds under one alias.
- Record independent first publication and every revision with actual available time and distinguish the exact revision used from final scoring outcome. After-Open issuance must be after the exact verified full Open made available and before first Close publication. A correction timestamp is not a new initial publication boundary.
- In the synthetic revision test, first-published and final Close had identical aggregate class counts yet three of five realized labels changed. Conditional matching retained four observations under each view but only three overlapped. Pair model versions against the same frozen outcome policy, exact stage, same input revision at the predeclared checkpoint; never treat different information sets as matched.
- Reject mixed probability targets; conditional DP must exclude TP on the target stage, while independently verified TP Open may still be context for a non-TP Close. Do not silently recast the card into an unconditional estimate.
- Require identical scored rows and minimum matched support; separate skipped reasons, missing outcomes, zero counts, one-class samples, descriptive scores, intervals and independently verified status. Do not turn a successful parser exit into an accuracy claim.
- Report both discrimination and proper scoring, with explicit support and source/time caveats. Keep reused retrospective data distinct from untouched retrospective extension and independently corroborated issuance. Six matched weeks merely permits a descriptive interval under the stated resampling assumptions; even that may not support meaningful inference.
- Keep the Jan 1, 2026 cutoff. The remaining late-December extension alone cannot meet the six-week floor. Do not substitute older years or claim validation from fitted/reused outcomes.

### 8. Prioritized improvement proposals (not implemented)

| Priority | Proposed work | Acceptance evidence |
|---|---|---|
| Highest | Clarify target and input provenance on DP card; separate stage/date and pending/corrected/manual/reconstructed states; validate cached forecasts. | Invalid cache never displays a number; valid zero remains valid; verified updates and pending mismatch clearly distinguished. |
| Highest | Correct Stats labels and DP-specific evaluation/export. | Numeric probability metrics use the actual numeric forecast with declared outcome definition; list hit rates clearly separate; no-match shows unavailable. |
| High | Preserve independent issue timestamps, immutable exact build identity and input/label revision history. | Correction and version-epoch test cases cannot falsely enter matched prospective cohorts. |
| High | Communicate coverage limits, required/optional context and actual completed pre-target support. | Distinguish chart span/availability from selected-history count; no unsupported fallback confidence claim. |
| Research only | Reassess calibration or model simplification on genuinely new, independently verified evidence. | Freeze comparison before outcomes, same target/cohort, absolute scoring and uncertainty with fixed support. No adjustment promoted on reused archive alone. |

**Overall conclusion:** This research improved our understanding of historical behavior, measurement, provenance and software correctness. The strongest evidence is descriptive or retrospective. It does **not** establish an accuracy improvement suitable for shipping, a reliably DP-favored call, or a tested new prediction algorithm. Preserve current production logic until a proposed improvement passes an independently verifiable comparison. No code changes, production actions, or monitoring schedules were made as part of this research.

## Part IV. Separate 2026-only DP occurrence audit

**Question:** Before any result for a market-day is known, does an Open or Close panel have exactly two distinct digits? The answer the study could substantiate is **no reliable positive call**. A more informative result appeared only *after* the same market's Open was declared. That improved one simple Close benchmark, not the start-of-analysis card or a forecast issued live.

### Archive, target and information available

This study used only the [December 4 chart archive](../../backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz) and the charts in the [December 18 input file](../../backtest_reports/2026-12-18-sutta-input.json) at revision `817db2c`. The latter's last complete session is December 17. The inputs contained 4,022 and 214 eligible rows. All 47 overlapping market/date pairs agreed, leaving **4,189** complete observations over 348 dates and 14 markets. Parts I–III reconciled six archive copies and counted 4,191. The two selections have the same aggregate DP and triple counts; the broader ledger counts two more SP observations on each side. That count comparison is not a record-by-record reconciliation or an independent replication on 4,189 new draws. Even their late cohorts differ: 882 observations here versus 884 eligible in Part III. Use each result's own denominator.

- Sessions were filtered to 2026 **before** constructing histories. Inputs had to contain complete, canonical panels in the 220-panel universe; missing/partial results were not negative examples. DP has two distinct digits; SP has three and a triple has one. Open was DP on 1,135/4,189 (27.1%); Close on 988/4,189 (23.6%). The eight Open and ten Close triples count as **non-DP** here.
- The [card](../../src/components/AnalysisSection.tsx) estimates DP **conditional on SP or DP**. The [verified alert](../../src/lib/verified-dp-call.ts) has a separate 90% *precision* requirement: the proportion of calls that turn out to be DP. A conditional ranking of exact panels is a third task. None of those definitions makes a panel 90% likely to be DP.
- All markets' histories were advanced only after a calendar date was complete. Open and pre-Open Close had no same-day results from any market. Only the after-Open Close comparison could see its own declared Open. It and pre-Open Close score the **same** Close events. Date ordering prevents mechanical look-ahead but does not verify publication time or past revisions.
- January–March supplied 1,075 initialization observations; April–September supplied 2,232 development observations. Each regression used strictly earlier months. October 1–December 17 supplied 882 observations from 12 calendar-week blocks, including 226 Open and 204 Close DPs. These later dates had already been studied elsewhere. The chronological split is a retrospective comparison, not a fresh prospective test.

### Walk-forward probabilities, calibration drift and positive calls

Controls were a fixed 25% reference (not assumed odds), the expanding phase rate, an own-market rate shrunk toward the pool, and an additive market-plus-weekday logistic model. The last won the development comparison in all phases. At the after-Open stage it could also use the declared Open type. With fixed regularization (`C=0.12`), four groups were tested separately and together: earlier types, runs, gaps and frequencies; earlier digit totals, spreads, parity and overlap; draw-count and exact-calendar-week lags; and previous-date peer-market deviations. No result ranking or pretrained production weight was an input.

| Stage, 882 matched cases each | Expanding rate Brier | Market + weekday Brier | All pattern groups Brier | All groups minus calendar, 95% paired week interval |
|---|---:|---:|---:|---|
| Open, before results | 0.190906 | 0.190142 | 0.195942 | +0.005800 [+0.003162, +0.008723] |
| Close, before Open | 0.177881 | 0.176967 | 0.180143 | +0.003176 [+0.000230, +0.006149] |
| Close, after own Open | 0.177881 | 0.175332 | 0.178814 | +0.003482 [+0.000648, +0.006404] |

Here a **positive difference means more error**, unlike the gain convention in Parts I–III. The all-groups model increased Brier in October, November and partial December in all three stages; aggregate log loss also increased. With 6,000 resamples of entire calendar weeks across markets and 98.33% intervals for the three primary contrasts, Open and after-Open Close still showed greater error; pre-Open Close's interval included zero. When development was allowed to choose a single family, it chose no addition for Open. Its choice of prior peer rates for both Close stages increased evaluation Brier by 0.000377 and 0.000319 respectively; neither interval excluded zero.

A separate drift test used past probability errors rather than digit patterns. It compared pooled, market-specific and mixed adjustments with 7-, 28- and 84-day half-lives. The fixed blend changed evaluation Brier by +0.000080, +0.000395 and +0.000381 in phase order; all three intervals included zero. Development selected the unadjusted control for each stage. Using only the 12 markets in the app's pooling set did not change the direction of those differences.

| Stage | All-groups model at ≥50%: correct / calls | Coverage; DP recall | Calendar model at its fixed development 90th-percentile cutoff: correct / calls |
|---|---:|---:|---:|
| Open | 3/5 | 0.57%; 1.33% | 15/52 (28.8%) |
| Close, before Open | 2/5 | 0.57%; 0.98% | 32/120 (26.7%) |
| Close, after own Open | 3/5 | 0.57%; 1.47% | 42/135 (31.1%) |

The calendar model made **zero** ≥50% calls in every stage: recall was zero and precision undefined. Five calls per stage by the more variable model do not establish reliability. The 90th percentile is a cutoff on development scores, **not** 90% precision. The research used ≥50% for this diagnostic; the shipping badge uses strictly >50%.

**What changed after a declared Open:** Close was DP on 324/1,135 days after a DP Open (28.5%), versus 664/3,054 after a non-DP Open (21.7%). On the 882 late days those counts were 71/226 versus 133/656. Adding only declared Open kind to the same calendar model lowered Brier from 0.176967 to 0.175332 (difference −0.001635; paired weekly 95% interval −0.002779 to −0.000738). The direction held in each of the three late months, the 12-market subset and all 14 leave-one-market-out checks. In partial December the model with known Open still lost to a simple expanding rate (0.166306 vs 0.164351). This is an association, not a mechanism or an incremental win over the app, which already uses Open type.

### What could be compared to the V2 card?

The [production pattern fit](../../src/lib/combined-panel-type-pattern-fit.json) used [training that included July 2025 through April 2026](../../research/dp_v2_patterns/REPORT.md). Resetting the input history on January 1 does not remove earlier information from the fitted parameters. Parts I–III replay fixed product settings; Part IV's strict 2026-only candidates did not use them.

First, a calendar refit on SP/DP outcomes was converted to an all-panel probability using the triple rate estimated from earlier draws only. Scored on the same 882 draws in each phase, Brier was 0.190088, 0.176934 and 0.175320 versus 0.190142, 0.176967 and 0.175332 for the direct binary refits. Dropping triples instead leaves **881 Open and 880 Close outcomes**: that is a different question, regardless of the small numerical differences.

The [pre-Open Close formula](../../src/lib/combined-panel-type.ts) permits a narrower comparison. Before Open the raw panel-model weight is zero and fitted pattern offsets do not apply. What remains is an intercept, a pooled weekday-minus-overall Close-rate feature and a Sunday indicator. There are [12 reference markets](../../src/lib/analysis-markets.ts) and 14 possible target markets. Basis-vector evaluations of the original TypeScript function matched the independent Python feature calculation within `1e-12` across 348 dates. Substituting 1% or 99% for the unused raw model probability did not change the feature check. This equivalence does **not** extend to Open, after-Open Close, the whole UI or the historically deployed probabilities.

| Pre-Open Close model, refit monthly on earlier 2026 data | Brier: 882 all-panel outcomes | Brier: 880 non-triples only |
|---|---:|---:|
| Intercept only | 0.177839 | 0.178123 |
| Card's effective feature formula | 0.176675 | 0.176958 |
| Same formula plus a per-market intercept | 0.176955 | 0.177225 |
| Separate market + weekday reference | 0.176934 | 0.177208 |

All 882 evaluation cases had at least 180 earlier 2026 draws for their own market. The calendar-minus-formula Brier difference was +0.000259 (95% paired week interval −0.001287 to +0.001748). Adding market intercepts changed Brier by +0.000281 (−0.001256 to +0.001743). Neither difference established superiority. The formula's highest all-panel probability was **27.25%**; it made no ≥50% calls. Also requiring 180 preceding draws for every *training* row reduced the October training set from 3,299 non-triples to 785. Corresponding all-panel scores were 0.176995 for the formula, 0.179026 with market intercepts and 0.178919 for the separate calendar model, again with no ≥50% formula calls. These are research estimates, not shipped scores.

### Did explicit patterns survive a second period?

Interpretable single conditions and cross-family pairs were tested separately from the probability models: earlier types, digit geometry and overlap, summary digits, gaps, weekdays and prior-day peers. Each candidate needed at least 35 observations, six weeks and three markets. In April–June (1,114 market-days), up to ten distinct decision sets per stage were nominated by standardized excess DP hits over the calendar model on *the same records*. July–September (1,118) required matching support, positive excess overall and positive excess in two months; only then was one rule selected by a lower precision bound, or none. No October–December result could nominate or replace a rule.

| Stage | Supported rules screened | Nominees retained | Frozen hits / calls on 882 cases | Coverage; recall | Precision, 95% weekly interval |
|---|---:|---:|---:|---:|---|
| Open | 2,995 | 0/10 | No calls | 0%; 0% | Undefined |
| Close, before Open | 2,947 | 6/10 | 61/243 | 27.6%; 29.9% | 25.1% [19.8%, 30.5%] |
| Close, after own Open | 4,011 | 8/10 | 51/238 | 27.0%; 25.0% | 21.4% [17.3%, 25.2%] |

The selected pre-Open Close condition grouped previous-panel digit composition/overlap. It found 61 DPs where the matched calendar model expected 57.9: +1.26 percentage points of precision (paired weekly interval −4.35 to +6.77). The after-Open condition combined declared-Open overlap with prior-week type and found **fewer** cases than the matched expectation of 56.5. A calendar cutoff chosen during confirmation produced 26.4% precision in both Close phases, at different coverage. Screening many overlapping rules makes some developed results look strong by chance; a 2,000-resample weekly sign diagnostic met or exceeded the observed screening extremes 70.6%, 9.6% and 6.8% of the time by phase. It is not a formal independent significance test.

### December 18–20: a frozen archival check, not a live forecast

The comparison, rule identities, source-admission criteria and scoring code were frozen **after all three dates had passed but before retrieval**. The local record shows December 21 at 18:03:06 UTC for the freeze and 18:03:18 UTC for the first retrieval. These are process records, not independently timestamped evidence of prior issuance. The [existing historical source mapping](../../src/lib/panel-history-supplement.ts) covered 11 markets. Admission required at least 20 common earlier complete observations per market, agreement on every overlapping Open, Close and derived summary, and a known operating weekday. Ten markets passed **610** previous overlap checks. Madhur Night had one conflict in 58 overlaps and was excluded entirely. Rajdhani Day, Supreme Day and Supreme Night had no mapping. Agreement checks cannot identify every historical source error or revision.

**20** later market-days qualified: 10 on December 18, seven on December 19 and three on December 20. Five of 20 Opens and five of 20 Closes were DP; there were no triples. The models kept their December coefficients fitted before December 1; earlier completed extension days could update only later dates' history. No selections or thresholds changed.

| Stage | Frozen rule: correct / calls | Coverage; DP recall | Calendar Brier | All groups Brier |
|---|---:|---:|---:|---:|
| Open | No calls | 0%; 0/5 | 0.180969 | 0.210701 |
| Close, before Open | 0/3 | 15%; 0/5 | 0.195274 | 0.182311 |
| Close, after own Open | 0/5 | 25%; 0/5 | 0.192110 | 0.170682 |

The two Close rows score the same 20 outcomes; their calls can overlap. Rich probabilities lost to calendar for Open and beat it for Close on these three dates, unlike the larger retrospective Close comparison. Three dates with uneven coverage do not support a meaningful week interval, a conclusion that the direction reversed, or a recommendation to use the opposite rule.

### Checks and closing decision

The original independent checker reproduced all **4,189** data keys, **27** monthly split boundaries and **30** evaluation Brier scores. Outcome mutations on a target date left pre-Open features unchanged; changing its peers or its own Close could not alter its after-Open Close features. Later observations did not change earlier features. A separate perturbation left the drift forecasts unchanged through the altered date. Changing the final day's labels did not change historical rule nominations or that day's selection mask. The archived extension verifier reproduced the admission/exclusion counts; repeating the frozen scoring yielded byte-identical results. These are integrity checks on the completed work. They do not create new trials or establish when information first became public.

**Decision at close:** The study found no validated improvement to the binary DP decision at the start of analysis. Knowing a declared Open can help a later Close probability but cannot answer the earlier question. No candidate, threshold or card change was promoted. This record contains aggregate findings, not raw session results; no new research, live forecasts, production changes or monitoring were initiated to prepare it.
