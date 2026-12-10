# V2 digit accuracy through December 7

## Current V2 baseline

Every completed draw contributes one Open panel and one Close panel. A full day across 14 markets has 28 panels. The table counts hits once per panel in each mode. Both digits must match the stated condition for a two-digit pick to hit.

| Calendar window | Completed panels | Two digits absent | Two digits present | One digit present |
| --- | ---: | ---: | ---: | ---: |
| Last 7 days | 172 | 85 (49.42%) | 6 (3.49%) | 44 (25.58%) |
| Last 30 days | 608 | 317 (52.14%) | 30 (4.93%) | 174 (28.62%) |
| Last 90 days | 2,050 | 1,046 (51.02%) | 93 (4.54%) | 580 (28.29%) |
| Last 180 days | 4,230 | 2,152 (50.87%) | 231 (5.46%) | 1,217 (28.77%) |

The 180-day rates correspond to **14.24 absent-pair hits, 1.53 present-pair hits, and 8.06 single-digit hits per 28 panels**. All three predictions hit on the same panel 157 times, or 1.04 times per 28. The [daily data](digit-picks-daily.json) has raw counts for all 180 dates. It reuses previous replays only up to December 5, when the completed input histories still match the [extended chart snapshot](digit-charts-through-dec07.json.gz). December 6 and 7 were replayed against the extended snapshot.

| Date | Completed panels | Two absent hits | Two present hits | One present hit | All three hit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dec 1 | 28 | 12 | 1 | 7 | 1 |
| Dec 2 | 28 | 13 | 1 | 6 | 1 |
| Dec 3 | 28 | 15 | 1 | 8 | 1 |
| Dec 4 | 28 | 16 | 2 | 8 | 2 |
| Dec 5 | 22 | 13 | 1 | 6 | 0 |
| Dec 6 | 10 | 4 | 0 | 1 | 0 |
| Dec 7 | 28 | 12 | 0 | 8 | 0 |

## V2 challengers

The pooled present-pair rule takes the most common pair over the preceding 365 calendar days for the same side. It reached 9/172, 41/608, 128/2,050 and 242/4,230 in the four requested windows. Its gains overlap and come from the same archive. The [December 8 forward registry](digit-present-forward.json) freezes the V2 and pooled pairs for 14 Open and 14 Close panels before the first Open. All 28 were pending at the initial score.

The direct models estimate each digit or pair's probability of meeting its own condition. Logistic and boosted-tree fits use only outcomes before each fit date. Inputs include V2 probability, local and pooled frequencies, previous-panel overlap, how long a pick went without hitting, and scheduled earlier markets. The same-day input check changed the target and late peer panels and verified that the model's features did not change. January through April selected one candidate per objective and side. May through August, September through November 26, and later November and December results measured transfer. [Direct model results](digit-context-results.json)

| V2 challenger | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Two present, pooled frequency | +3 | +11 | +35 | +11 |
| Two present, direct logistic | +5 | +3 | +19 | +9 |
| Two absent, Open boosted model | +1 | +9 | +24 | +30 |
| Two absent, Close boosted model | 0 | +6 | 0 | +30 |
| One present, pooled Open and Close trained model | +3 | +2 | −15 | −22 |

The absence finalists passed the four rolling windows on their own sides, but the Open model lost two hits in the earlier validation block and the Close model lost five hits in the later holdout. The direct present model also lost four validation hits. The learned one-digit finalists each lost hits in at least one requested window. These learned overrides were discarded.

An older-history single-digit test trained on 29,900 panels from 2021 through September 2025. It verified 4,668 of 4,670 overlapping results and used the app chart for overlapping dates. The combined finalist gained one hit in each of the 7-, 30-, and 90-day windows and lost one over 180 days. The Close-only finalist gained 0, 5, 6, and 4 hits respectively, with a five-hit loss in the earlier validation block. [Older-history transfer results](digit-transfer-single.json)

The expert switch tested eight rules that use earlier realized performance and 36 rules that switch only when V2's probability margin is small. No selected rule passed all four windows. The strongest steady Open absence candidate was the confidence-gated shallow tree. It gained nine, ten and 28 hits over 30, 90 and 180 days, and lost one hit over seven days. It stays out of the live model. [Expert switch results](digit-portfolio-results.json)

## V2 present-pair update in 1.0.49

The release uses the app's fixed 12-market pool and adds the selected market when it is outside that pool. The most frequent joint pair over the previous 365 complete calendar days becomes the Open and pre-Open Close pick. The rule counts each distinct pair once per panel. V2 keeps its adjusted Close rule when an Open is declared and falls back to its panel-distribution rule if the pool is unavailable.

| Calendar window | Previous V2 | Updated V2 | Open gain | Close gain |
| --- | ---: | ---: | ---: | ---: |
| Last 7 days | 6/172 (3.49%) | 9/172 (5.23%) | +1 | +2 |
| Last 30 days | 30/608 (4.93%) | 39/608 (6.41%) | +5 | +4 |
| Last 90 days | 93/2,050 (4.54%) | 119/2,050 (5.80%) | +10 | +16 |
| Last 180 days | 231/4,230 (5.46%) | 247/4,230 (5.84%) | +3 | +13 |

The production-pool variant gained six validation hits and 18 holdout hits. On December 7 it hit one of 28 panels, up from zero. The four rolling windows are nested retrospective checks. The [production-pool registry](digit-present-production-forward.json) compares the shipped pairs against controls recorded before the update.

## V2 one-digit Open update in 1.0.50

A conditional likelihood model estimates a joint distribution over the 220 legal panels, then sums the mass of panels containing each digit. It uses the previous completed draw, the local last-180-Open digit frequencies, and published results from the fixed V2 market pool. An earlier market must be scheduled more than 45 minutes before the target Open. The worker falls back to the existing adaptive Open pick if no eligible result is available or if the new model agrees with the raw V2 digit. The Close one-digit pick still uses the pre-Open V2 distribution.

| Calendar window | Open previous → updated | Open and Close previous → updated |
| --- | ---: | ---: |
| Last 7 days | 22 → 31 out of 86 | 44 → 53 out of 172 |
| Last 30 days | 92 → 93 out of 304 | 174 → 175 out of 608 |
| Last 90 days | 280 → 290 out of 1,025 | 580 → 590 out of 2,050 |
| Last 180 days | 596 → 608 out of 2,115 | 1,217 → 1,229 out of 4,230 |

The Open rule added 28 validation hits and 15 holdout hits. Each historical fit used only earlier outcomes. The shipped fit used data through November 26 and reproduced all 130 Python Open forecasts from November 27 through December 7 in TypeScript. On December 7, it moved the full-day single-digit total from 8/28 to 11/28. The longer weekly intervals include zero, and actual peer availability may differ from scheduled availability in the replay. [Panel model results](digit-panel-likelihood-results.json)

The same model's absent-pair Open rule gained 48 hits over 180 days and lost two over 30 days. Requiring a larger score gain or agreement among different fits did not produce a finalist that passed every rolling window. The absence challengers were discarded.

A separate agreement screen required the direct absence model's proposed pair to rank among the joint distribution's leading choices. The pooled finalist gained 14 hits over 180 days and lost three, five, and five over 7, 30, and 90 days. The Open finalist lost two hits in both shorter windows. This screen used the exact production pool for both models. [Absence agreement results](digit-absence-agreement-results.json)

## Close after Open

The full-Open replay scored 5,129 matched Close outcomes. For the two pair modes, it used the current V2 adjusted picks as the control. The one-digit control stayed on V2's before-Open path, which matches what the app displays. The test compared blends of before- and after-Open probabilities and estimated how historical Close frequencies change with the declared Open panel. Every selected override lost hits in at least one requested window. [Confirmed Open results](digit-known-open-results.json)

## V2 two-absent Open update in 1.0.51

The new rule corrects each Open digit's estimated appearance from observed minus forecast presence over the preceding 365 days. Each market's correction is shrunk toward the pooled Open correction. V2 subtracts half of each digit's correction from the joint absence score and keeps the existing choice when the top raw pair stays the same. The released offsets use only data before November 27. Both Close phases retain their existing absence picks.

| Calendar window | Open previous → updated | Open and Close previous → updated |
| --- | ---: | ---: |
| Last 7 days | 38 → 41 out of 86 | 85 → 88 out of 172 |
| Last 30 days | 158 → 161 out of 304 | 317 → 320 out of 608 |
| Last 90 days | 527 → 545 out of 1,025 | 1,046 → 1,064 out of 2,050 |
| Last 180 days | 1,095 → 1,126 out of 2,115 | 2,152 → 2,183 out of 4,230 |

Open gained four hits on validation and 20 on the holdout. On December 7 the full-day absence count rose from 12 to 13 out of 28. TypeScript reproduced all 130 held-out Open picks from the final Python fit. The longer uncertainty intervals are mixed. Fourteen Open comparisons were frozen before December 8 outcomes. [Open residual backtest](digit-absence-residuals.json) · [Forward registry](digit-absence-production-forward.json)

## Further confirmed Close tests

All three screens used the same 5,129 matched Close outcomes and selected one rule per mode on the January–April block. The joint distribution learned how the confirmed Open panel relates to Close. The later-peer variant also used other results scheduled between Open and 20 minutes before Close, and fell back when no such result was present. The similarity screen weighted earlier draws by shared digits, repetition, kind, and Sutta. All inputs came from earlier dates or the scheduled same-day window.

| Two-absent Close finalist | 7-day hit change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Joint distribution after confirmed Open | +5 | −6 | −13 | −14 |
| Joint distribution with later peer results | +9 | 0 | +8 | −2 |
| Weighted similar-Open history | −5 | +3 | −25 | −44 |

The later-peer variant had 3,702 eligible panels and lost seven absence hits on the separate May–August validation block. The selected two-present and one-present Close rules also regressed in at least one rolling window. None of these Close overrides shipped. [Joint distribution](digit-close-likelihood.json) · [Later peer results](digit-close-likelihood-late.json) · [Similar-Open weighting](digit-close-neighbors.json)

## Research-only follow-up on December 8

At 17:21 IST, the research collector froze seven one-digit Open comparisons against the previous adaptive Open rule. Five picks differ. The collector used the V2 history pool for each market, excluded already opened markets, and checked the dated result board again after scoring the forecasts. All seven outcomes were pending at 17:24 IST. [Single-digit forward registry](digit-single-open-forward.json)

Two further Close tests used 5,129 matched panels. The probability blend rewarded experts for their earlier Brier scores across all possible digits or distinct pairs. The SP/DP test used the same odds calculation as V2 1.0.53 to reweight completed replay forecasts while preserving triple mass. It compared the before-Open version with the actual pooled present-pair rule and the after-Open version with the adjusted pair rules. The single-digit control remained the live pre-Open pick in both phases.

| Close challenger | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| After-Open two-absent, Brier-weighted | +4 | +9 | −10 | −32 |
| Pre-Open two-absent, SP/DP odds | −1 | −3 | +7 | +13 |
| Pre-Open one-present, SP/DP odds | 0 | +4 | +4 | 0 |

The pre-Open one-digit challenger also lost eight on the separate May–August validation block. The SP/DP odds shifted which types of panels carried probability without producing a repeatable digit improvement. [Brier blend results](digit-close-brier.json) · [SP/DP digit results](digit-panel-type-digits.json)

### Separate signals by peer market

The confirmed-Open Close replay learned separate digit effects for each available peer market and side. It used the fixed V2 pool, excluded the target market's own Close and peers scheduled at or after the forecast cutoff, and required at least one peer scheduled during the target market's Open-to-Close interval. This left 3,702 eligible panels out of 5,129. A perturbation check changed the target Close and cutoff or later peers and confirmed that the features stayed the same. Chart dates and schedule times establish the replay window. Actual posting times can differ.

The two-present Close challenger gained 7, 9, and 16 hits over 7, 30, and 90 days, then lost seven over 180 days and 15 on validation. A market-specific route selected only when it gained in both January–February and March–April, with at least ten changed picks in each half. That screen selected seven markets for two-present, seven for two-absent, and three for one-present. Its 180-day changes were −13, −57, and −5 hits respectively. [Named peer and market-route results](digit-close-named-peers.json)

At 17:25 IST, five frozen Open outcomes were scorable. The released absence rule had four hits versus five for its control. The released present-pair rule had zero versus one on Open and tied at one on Close. The seven evening one-digit comparisons were still pending.

## December 10 forward scoring

All December 8 frozen comparisons settled. The table compares each released rule with its previous V2 control. The one-digit cohort only covers the seven evening Opens eligible at registration.

| Forecast | Panels | Previous V2 | Released rule |
| --- | ---: | ---: | ---: |
| Two absent, Open | 14 | 8 | 7 |
| Two present, Open | 14 | 1 | 0 |
| Two present, pre-Open Close | 14 | 1 | 1 |
| One present, evening Open | 7 | 2 | 0 |

These are first-cohort results. On December 10, another 14 Open absence comparisons were frozen at 08:49 IST, before the first cutoff. Six pairs differ between the rules. [Settled scores](digit-forward-settled.json) · [December 10 registry](digit-absence-forward-dec10.json)

### Released V2 daily replay for December 8–9

The frozen extension charts have 28 completed panels on each day across all 14 markets. The replay uses the released V2 Open one-digit route and its existing fallback, the released pair rules, and the same pre-Open single digit for both Close phases. Each row below counts the 14 Open panels and the same 14 Close panels under one forecast phase.

| Date and Close phase | Panels | Two absent | Two present | One present | All three |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dec 8, before Open | 28 | 14 | 1 | 13 | 1 |
| Dec 8, after confirmed Open | 28 | 15 | 1 | 13 | 0 |
| Dec 9, before Open | 28 | 12 | 0 | 10 | 0 |
| Dec 9, after confirmed Open | 28 | 16 | 1 | 10 | 0 |

December 8 matched all 42 frozen pair picks. The scheduled-availability replay matched only one of seven evening one-digit picks frozen at 17:21 IST. The replay can use eligible earlier-market results that appeared after that earlier registration. Use the frozen registry to evaluate the picks available at registration. [Released daily replay and picks](../2026-12-10/digit-released-dec08-09.json)

### Open one-digit sensitivity to earlier-market availability

The replay removed same-day peer panels to simulate additional scheduling delays beyond the existing 45-minute buffer. It held the archived adaptive fallback fixed to isolate changes in the panel model. With no extra delay, it reproduced all 130 held-out forecasts and scored 42 hits versus 39 for the fallback.

| Peer availability scenario | Picks changed vs. full availability | Hits / 130 |
| --- | ---: | ---: |
| Existing schedule assumption | 0 | 42 |
| 15 extra minutes | 27 | 45 |
| 30 extra minutes | 46 | 38 |
| 60 extra minutes | 63 | 40 |
| 120 extra minutes | 67 | 50 |
| Latest eligible peer missing | 60 | 44 |

Thinning the peer inputs changed many picks and moved the score in both directions. The result for a two-hour delay came from the same 130 panels used to compare all six scenarios. It can guide a later study based on publication timestamps, but does not establish a better delay setting. [Availability replay](digit-open-peer-availability.json)

A fixed follow-up changed the released digit only when at least three of four restricted input sets selected the same digit. It used the 15-, 30-, and 60-minute scenarios plus removal of the latest eligible result. It lost four hits on the original 130 panels (42 → 38, 31 changed picks) and two on the separate December 8–9 replay (15 → 13, five changed picks). The experiment discarded the switch rule. [Held-out comparison](digit-open-availability-consensus.json) · [Later daily comparison](../2026-12-10/digit-open-availability-consensus-extension.json)

## Close model trained on older charts

A chart-only model used 14,950 Close panels dated January 2021 through September 2025 and scored 5,129 later Close outcomes. The archive agreed on 4,668 of 4,670 overlapping dates. The app chart supplied the overlapping rows. The fit uses the confirmed Open panel, local draw history, market and weekday. The feature set excludes same-day peer results and therefore needs no assumptions about when peer charts posted. Model weights were frozen before the October 2025 replay began. January through April 2026 selected the blend, and May onward checked it.

| Confirmed-Open Close challenger | 7-day change | 30-day change | 90-day change | 180-day change | May–August change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two absent | −3 | −4 | +1 | +25 | +23 |
| Two present | +2 | 0 | −8 | −16 | −4 |
| One present | 0 | +2 | +3 | +5 | −4 |

The one-present challenger passed all four rolling windows and fell short in separate May–August validation. The screen also tried switching only when V2's top two choices were close. Every selected switch lost hits in at least one rolling window. The result stays in research. [Archived transfer results](digit-close-transfer.json)

### October–December 2025 transfer check

The first 1,066 matched Close events were after the September 2025 training cutoff and before January–April 2026 rule selection. The check reproduced the original fit and applied the already selected settings. The rows are a retrospective check from the existing replay archive. The margin gates were still set using January–April, so their application to the earlier months is backward validation, rather than a forecast that could have been issued in 2025.

| Confirmed-Open Close rule | V2 hits | Challenger hits | October / November / December net hits |
| --- | ---: | ---: | ---: |
| Two absent, raw transfer | 508 | 552 | +32 / +21 / −9 |
| Two absent, frozen forward rule | 508 | 512 | +8 / +11 / −15 |
| Two present, raw transfer | 54 | 87 | +14 / +9 / +10 |
| One present, raw transfer | 278 | 288 | +4 / +4 / +2 |

The one-present rule changed 67 picks and added ten hits across the three months, but its later May–August validation loss remains. The two-present rule also lost in later validation and holdout. The variation in the frozen absence rule reinforces the need to score its registered forward cohort. [Preselection-period results](digit-close-preselection.json)

A fixed ridge regression used the January–April disagreements to estimate whether each transfer rule would beat V2. It used the confirmed Open context and both models' probabilities and margins. The fit and scaling froze on May 1. The rule switched only when the fitted paired hit difference was positive.

| Close mode | Later switches | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two absent | 1,669 | −6 | −12 | −10 | +2 |
| Two present | 1,855 | +1 | +2 | −1 | −7 |
| One present | 113 | 0 | +1 | −1 | −2 |

Every switch rule lost hits in at least one requested window. The separate prospective watcher uses the earlier frozen rules. [Paired ridge results](digit-close-paired-ridge.json)

### December 8–9 transfer extension

The December 10 capture added two complete days with all 14 markets. The extension kept the original chart rows through December 7, reproduced the old training fit on 14,950 panels, and scored the three previously selected settings on 28 later Close panels. The confirmed-Open V2 pair forecasts and pre-Open one-digit forecast were the controls.

| Close mode | Current V2 | Frozen selection | Challenger-only / V2-only hits |
| --- | ---: | ---: | ---: |
| Two absent | 19/28 | 17/28 | 6 / 8 |
| Two present | 2/28 | 2/28 | 2 / 2 |
| One present | 8/28 | 8/28 | 0 / 0 |

This later replay supplies no additional hit-rate gain. The December 10 absence registry remained pending at the extension capture. [Extension results](../2026-12-10-digit-close-extension.json) · [Frozen extension charts](../2026-12-10-digit-extension-charts.json.gz)

### Transfer stability across weeks and markets

Removing one calendar week or one market at a time tested whether the 180-day result depended on a single unusually good block. The model settings and forecasts came from the original transfer replay. The ranges show the smallest and largest net hit counts after dropping one block.

| Close mode | Net hits, 180 days | After removing one week | After removing one market | Improving / declining markets |
| --- | ---: | ---: | ---: | ---: |
| Two absent | +25 | +13 to +37 | +4 to +38 | 8 / 6 |
| Two present | −16 | −22 to −11 | −22 to −11 | 3 / 11 |
| One present | +5 | +2 to +9 | +1 to +8 | 5 / 3 |

The long-window gains persisted under this check. Two-absent still lost hits in both short windows and the later replay. One-present still lost hits in May–August validation and tied in the later replay. Removing blocks measures concentration within the archive, and the observations still come from the same replay. [Block-by-block results](digit-close-transfer-stability.json)

### Allowing for the number of Close rules tested

The transfer screen considered 108 rules across all three digit modes, counting each blend and confidence gate. In each comparison period, the audit assigned one random sign to each calendar week and applied it to the paired hit differences of every rule. It repeated this 20,000 times and compared each observed gain against the largest simulated gain across the full screen. This preserves within-week dependence and dependence between the rules. The calculation is a retrospective diagnostic under a symmetric weekly null and does not include model families from earlier studies.

| Period | Weeks | Best observed gain | Unadjusted p | Adjusted p across 108 rules |
| --- | ---: | ---: | ---: | ---: |
| May–August validation | 19 | +39 | <0.001 | 0.246 |
| September–November holdout | 13 | +19 | 0.112 | 0.711 |
| Last 180 days | 27 | +47 | 0.006 | 0.183 |

The same two-absent rule topped all three columns when ranked by gain. It blended half of the old-history model into V2 only below the median V2 probability margin estimated in January–April. The rule is a diagnostic lead because these evaluation periods were used to identify it. The earlier-selected two-absent rule had a 180-day gain of 25 and an adjusted p of 0.722. The audit does not justify changing the live picks. [Search-adjusted results](digit-close-transfer-search-audit.json)

### Prospective Close absence rule

The research collector freezes the diagnostic leader's model, median margin, and 50% blend. It records both forecasts after the dated board and chart agree on Open and while Close is pending. Each registry identifies the frozen model, source inputs and cutoff. Scoring leaves a result pending when Close is unavailable and excludes the comparison if the final chart corrects the Open panel. The JavaScript port matched all 130 November 27–December 7 Python predictions; cutoff, duplicate and corrected-Open behavior passed separate checks. The initial December 10 capture found zero eligible Close windows.

```powershell
node research/digit_context_v1/forward_close_absence.cjs register YYYY-MM-DD NEW_BATCH.json
node research/digit_context_v1/forward_close_absence.cjs register YYYY-MM-DD NEXT_BATCH.json NEW_BATCH.json
node research/digit_context_v1/forward_close_absence.cjs score NEW_BATCH.json NEXT_BATCH.json
```

The one-day watcher polls verified Open results during Close windows, preserves each forecast batch, and scores after the final Close with bounded chart retries. With `--publish`, it commits one research file at a time and records whether that batch reached the remote before its cutoff. A locally captured batch remains visible even if publication fails.

```powershell
node research/digit_context_v1/watch_close_absence.cjs 2026-12-10 backtest_reports/2026-12-10 --publish
```

The frozen Close rule changed 1,033 of 2,115 picks over 180 days (48.8%). On those panels it hit 564 times, versus 517 for V2. Across all 2,115 panels it went from 1,107 to 1,154 hits, a gain of 2.22 percentage points. The 180-day net was positive in nine markets, negative in four and tied in one.

| Window | Close panels | Changed picks | V2 hits | Challenger hits |
| --- | ---: | ---: | ---: | ---: |
| 7 days | 86 | 38 | 46 | 48 |
| 30 days | 304 | 136 | 156 | 153 |
| 90 days | 1,025 | 505 | 542 | 557 |
| 180 days | 2,115 | 1,033 | 1,107 | 1,154 |

The 30-day loss prevents this rule from passing all four rolling checks. The changed-pick totals explain the paired differences and the amount of agreement a prospective test might see. [Frozen rule coverage](digit-close-forward-coverage.json)

The paired replay has 25 complete calendar weeks in the 180-day window, averaging about 82 Close panels a week. Resampling those weeks after removing their mean gain estimates how large a forward result could appear under the null. The simulation assumes independent weeks with historical market coverage and variability. It illustrates study precision and does not establish a future gain.

| Prospective horizon | Expected matched Close panels | Central 95% null range | Estimated detection of a true +2 pp gain |
| --- | ---: | ---: | ---: |
| 4 weeks | 329 | −3.75 to +4.22 pp | 14% |
| 16 weeks | 1,316 | −2.01 to +2.04 pp | 49% |
| 32 weeks | 2,633 | −1.43 to +1.45 pp | 78% |
| 48 weeks | 3,949 | −1.15 to +1.17 pp | 92% |

One forward day can verify collection and scoring. It cannot distinguish a two-point gain from the variation observed in the replay. Coverage below the historical average would generally widen these ranges. [Prospective precision simulation](digit-close-forward-precision.json)

### Pre-Open Close calibration with fixed panel kind and Sutta

This separate research replay adjusted digit appearance using earlier V2 forecast errors while preserving probability mass in every panel-kind and Sutta group. It evaluated 18 settings per mode on 5,129 matched Close panels. The present-pair control used V2's current production market pool. The recalibration excluded the entire target date, so it needed no same-day result or publication-time assumption.

| Selected setting by mode | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Two absent | −5 | −13 | −11 | −7 |
| Two present | +1 | −3 | −8 | −1 |
| One present | 0 | +2 | −4 | −2 |

January–April selected each rule. All three lost hits in the 180-day comparison and the separate September–November holdout. The current V2 picks remain the controls. [Fixed-group calibration results](digit-close-group-calibration.json)

### Close digit-pair dependence

This replay kept each V2 digit's appearance probability fixed and adjusted the odds ratio for co-appearance. The estimate used only earlier dates and could pool markets or shrink each market toward that pool. Each phase compared 18 settings and selected on January–April. The probability reconstruction reproduced the independent case and recovered known joint probabilities in 2,000 simulated tables.

| Selected rule | 7-day change | 30-day change | 90-day change | 180-day change | September–November holdout |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pre-Open Close, two absent | −1 | −4 | −1 | +9 | +3 |
| Pre-Open Close, two present | −3 | −2 | −3 | +2 | −1 |
| Confirmed-Open Close, two absent | +3 | +1 | +2 | +1 | −2 |
| Confirmed-Open Close, two present | 0 | 0 | +7 | −7 | +7 |

The confirmed-Open absence variant used a 25% historical odds blend over 180 prior days. Its one-hit gain over 180 days and loss on the chronological holdout leave it behind the existing forward candidate. [Pre-Open results](digit-close-dependence-before.json) · [Confirmed-Open results](digit-close-dependence-after.json)

The follow-up grouped each candidate pair's earlier Close outcomes by whether zero, one or both digits appeared in the confirmed Open panel. It held V2's individual Close digit probabilities fixed and compared 18 settings on the same 5,129 outcomes. Each historical count excluded the entire target date.

| Selected confirmed-Open rule | 7-day change | 30-day change | 90-day change | 180-day change | September–November holdout |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two absent, local 365-day dependence | −3 | +7 | +6 | +12 | +21 |
| Two present, pooled 180-day dependence | +2 | +2 | −8 | −22 | −13 |

The absence rule also lost seven hits in the November 27–December 7 block. Both variants stay out of the forward cohort and the live app. [Confirmed-Open overlap results](digit-close-dependence-conditioned.json)

### Close rank calibration

This test estimated whether earlier V2 picks at ranks one through five over- or underperformed their forecast probabilities. It shrank local corrections toward the pooled history and froze the probability-margin bands on pre-2026 data. Each correction used only completed earlier dates. In a perturbation check, flipping all target-day and later outcomes left the current forecasts identical for all 18 settings. Both phases used the V2 pre-Open pick as the one-digit control.

| Selected rule | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Pre-Open Close, two absent | −3 | +2 | −12 | −11 |
| Pre-Open Close, two present | −5 | −9 | −24 | −23 |
| Confirmed-Open Close, two absent | +3 | 0 | −12 | −15 |
| Confirmed-Open Close, two present | +1 | +6 | −3 | −13 |
| Close, one present | −3 | −5 | −23 | −39 |

All five selected rules also lost hits in the separate September–November holdout. [Rank calibration results](digit-close-rank-bias.json)

### Switching between before-Open and confirmed-Open picks

This replay estimated the net hit rate of switching between V2's two phases on past disagreements. The 18 settings used pooled history, declared Open kind and relative confidence, or market-level corrections. Each comparison retained the normal pick size. The pair controls used confirmed-Open picks, while one-present used the app's pre-Open pick. A perturbation test verified that changing same-day and future outcomes could not affect that date's switches.

| Selected switch | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Two absent | 0 | 0 | 0 | −26 |
| Two present | −1 | −1 | −1 | −7 |
| One present | 0 | 0 | 0 | −2 |

Earlier apparent advantages did not repeat over the 180-day window. This rules out the tested historical switch policies and leaves the confirmed-Open absence forward comparison as a separate experiment. [Disagreement and switch results](digit-close-phase-switch.json)

### Fixed historical Close digit priors

Eighteen settings blended V2 with fixed historical panel frequencies using charts dated before October 1, 2025. The frequencies were global, market-specific, or backed off by weekday and declared Open kind. January–April selected the blend. Its inputs remained frozen throughout the 5,129-panel replay. The December 8–9 extension reused those settings to score another 28 Close panels.

| Close rule | 7-day change | 30-day change | 90-day change | 180-day change | Later 28-panel change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pre-Open two absent | +2 | 0 | +7 | +2 | −1 |
| Pre-Open two present | 0 | 0 | 0 | 0 | 0 |
| Confirmed-Open two absent | −8 | +2 | +1 | −8 | −3 |
| Confirmed-Open two present | +3 | +3 | +2 | −15 | −1 |
| One present | +1 | +2 | +2 | −2 | 0 |

The pre-Open absence finalist used half V2 and half the local prior from the final training year. It tied V2 in both May–August validation and the September–November holdout, then went from 14 to 13 hits on the later 28 panels. [Main replay](digit-close-frozen-prior.json) · [Extension](digit-close-frozen-prior-extension.json)

### Historical digit offsets for Close

Six settings adjusted the V2 panel distribution using the modulo-ten distance between digits. The fit compared observed offsets with the frequencies expected from the same training marginals and froze all estimates before October 2025. Before Open, it used the previous Close panel as the reference. After Open, it used the confirmed Open. January–April selected each rule, and the December 8–9 extension reused those settings.

| Selected rule | 7-day change | 30-day change | 90-day change | 180-day change | Later 28-panel change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pre-Open two present | 0 | 0 | +2 | +2 | 0 |
| Confirmed-Open two present | 0 | 0 | 0 | +2 | +1 |
| Confirmed-Open two absent | 0 | −3 | −9 | −5 | −1 |
| Confirmed-Open one present | +2 | +4 | +2 | −1 | 0 |

Both two-present settings avoided losses in validation and holdout. The confirmed-Open setting gained three hits in validation and tied the holdout. On the later replay it went from two to three hits. Pre-Open absence and one-present each lost one over 180 days. [Offset replay](digit-close-offsets.json) · [Later replay](digit-close-offsets-extension.json)

### Historical digit offsets for Open

On 5,129 Open panels, twelve settings used a pooled or market-specific offset from either the previous Open or previous Close panel. The estimates were fixed before October 2025. The full replay uses the original V2 absence and single-digit controls and the pooled V2 present rule. The November 27–December 7 comparison substitutes the two released fits' held-out picks, using the same January–April-selected offset settings.

| Open mode | 7-day change | 30-day change | 90-day change | 180-day change | May–August change | Late 130-panel result vs. released fits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Two absent | +1 | +3 | +2 | +1 | −2 | 59 → 60 |
| Two present | 0 | −4 | −2 | −13 | −9 | 5 → 5 |
| One present | −1 | +1 | +1 | +5 | +5 | 42 → 42 |

The absence variant changed five of the 130 late picks. Its one extra hit there and its May–August decline leave the rule in research. The single-digit variant tied the released fit on the late replay and lost one hit in the seven-day window against the original control. [Open offset results](digit-open-offsets.json)

### Coordinated picks across all three digit modes

This research replay required the absent and present pairs to be disjoint and the one-present digit to be one of the two present digits. Four settings used V2 probabilities to reward individual hits and optionally reward all three predictions succeeding. January–April selected one setting per phase by total individual hits. Both selected the largest joint bonus. The hit counts use the same individual and late-release V2 controls as the Open offset replay and the confirmed-Open V2 pair controls for Close.

| Phase, last 180 days | Two absent | Two present | One present | All three on the same panel |
| --- | ---: | ---: | ---: | ---: |
| Open, 2,115 panels | 1,095 → 1,099 | 120 → 116 | 596 → 594 | 29 → 88 |
| Confirmed-Open Close, 2,115 panels | 1,107 → 1,104 | 142 → 144 | 621 → 631 | 30 → 116 |

The nesting constraint makes a two-present hit satisfy the one-present pick automatically. It concentrates hits on the same panel at the cost of freedom to choose the best independent digit. Against the released Open fits on 130 late panels, all-three hits increased from three to five, while one-present fell from 42 to 40. The coordinated picks did not improve all three individual modes and remain a research result. [Full paired bundle replay](digit-joint-three.json)

### Repairing conflicts between V2 digit picks

Five follow-up rules intervened only when an absent digit also appeared in either present prediction. They retained all compatible picks and compared preserving the absent pair, preserving both present picks, or choosing by expected hits with different costs for replacing a pick. The same chronological comparison selected the rules in January–April. A synthetic check verified that all five rules kept every compatible forecast and resolved each conflict at the original pick sizes.

| Phase, last 180 days | Conflicts / panels | Two-absent change | Two-present change | One-present change | All-three change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open | 586 / 2,115 | −2 | 0 | 0 | +10 |
| Confirmed-Open Close | 557 / 2,115 | 0 | 0 | −3 | +1 |

On the 130 late Open panels, the released fits conflicted 35 times. The selected repair added one absence hit and tied both present modes and the combined score. It lost six absence hits on the separate holdout against the original V2 forecast. The Close repair lost three single-digit hits over 180 days. [Conflict-only results](digit-conflict-repair.json)

The confirmed-Open present rule changed 56 of 2,115 picks over 180 days, with five challenger-only hits and three V2-only hits. It changed zero of 86 picks over seven days. A research collector now freezes this rule separately from the absence study and uses the confirmed-Open V2 present pair as its control. The port matched all 130 late-replay Python forecasts. Its initial December 10 check found no eligible Close windows. [Frozen fit and coverage](../../research/digit_context_v1/close-present-offset-fit.json)

```powershell
node research/digit_context_v1/forward_close_present_offset.cjs register YYYY-MM-DD NEW_BATCH.json
node research/digit_context_v1/forward_close_present_offset.cjs score NEW_BATCH.json
```

The one-day watcher can collect the two-absent and two-present rules together using `--include-present`. Both rules receive the same verified Open and V2 panel probabilities from one capture. Each keeps its own forecast files, matched controls, and settlement counts. The two-absent policy and its existing registry format are unchanged.

The forward scorecard accepts both batch types alongside the existing Open and public-vote registries. It reports each rule's daily and rolling matched counts. If the final chart changes the declared Open, both eligible Close comparisons are excluded from their hit-rate denominators. Tests cover the separate present and absent hit definitions, exclusions, and duplicate or mismatched model records.

```powershell
node research/digit_context_v1/watch_close_absence.cjs 2026-12-10 backtest_reports/2026-12-10 --include-present --publish
```

### First timestamped public-guess digit snapshot

The existing two-record forum archive does not retain digit frequencies. The new research parser reads visible dated posts and counts explicit canonical panel tokens in the main post body. It excludes quoted links, unsupported market tags and posts from outside the target date. Each post contributes at most one vote per digit or pair. Only aggregated counts and page hashes are saved. The page provides a displayed posting timestamp, so edit history and coverage outside the fetched pages remain unknown. [Public forum](https://dpboss.direct/matka-guessing-forum)

The December 10 capture finished at 09:16 IST. Nine of 28 eligible market-sides had a usable post. Three had at least three posts. Every included side was unpublished in both chart checks, and capture finished before each app cutoff. This records a prospective input and supplies no accuracy result yet. [First anonymous capture](../2026-12-10/forum-digit-early.json)

At 09:18 IST, the research registry froze the three V2 picks and corresponding public-vote picks for all nine market-sides. A unique vote leader replaces the V2 choice, and a tie keeps V2. Both sides were registered before each market's Open cutoff, so Close uses the pre-Open control. There were two changed one-digit Open picks, one changed two-present Open pick, and no other changes. All nine outcomes were pending at the first score. [Public-vote comparison registry](../2026-12-10/forum-digit-forward.json)

A second snapshot gave each post one unit of weight divided evenly among the distinct panels it named. The frozen research rule blended 15% of this public panel distribution into V2 before recalculating the three digit scores. It retained V2's pick on ties and when the raw V2 score leader stayed in first place. At 09:20 IST it registered seven Open and one pre-Open Close comparisons. The Open rule changed three single-digit, seven two-present and four two-absent picks. All three picks changed on the one Close panel. All eight market-sides overlap the first registry and the V2 controls matched exactly. Compare both rules against the same paired outcomes. [Weighted snapshot](../2026-12-10/forum-digit-weighted.json) · [Blend registry](../2026-12-10/forum-digit-blend-forward.json)

The December 10 scorecard uses one chart capture for the five frozen policies. It reports the daily records and 7-, 30-, 90-, and 180-day windows per policy and forecast phase. Each window shows how many dates had registered forecasts and how many pairs are still pending. It also records completed Open and Close panels across all available charts. The capture at 09:22 IST contained 28 completed panels for December 9 and zero for December 10. The longer forward windows currently include the same registrations as the seven-day window, so they provide no extra evidence yet. [Forward scorecard](../2026-12-10/digit-forward-scorecard-early.json)

## Fixed chart-frequency benchmark

Each benchmark chooses the highest empirical hit probability from the market's preceding 365 days, with 100 pooled pseudo-observations. It uses the app's fixed market pool and adds the selected market when needed. The whole target date is excluded. An exact uniform-pick reference averages the fraction of legal choices that hit each recorded panel, so the expected count reflects the panel sizes in the cohort.

| Phase and mode, 180 days | Uniform expected hits | V2 hits | Frequency hits |
| --- | ---: | ---: | ---: |
| Open, two absent | 1,074.1 | 1,095 | 1,110 |
| Open, two present | 116.3 | 120 | 111 |
| Open, one present | 578.6 | 596 | 575 |
| Pre-Open Close, two absent | 1,068.5 | 1,057 | 1,030 |
| Pre-Open Close, two present | 117.9 | 127 | 107 |
| Confirmed-Open Close, two absent | 1,068.5 | 1,107 | 1,030 |
| Confirmed-Open Close, two present | 117.9 | 142 | 107 |
| Close, one present in either phase | 582.2 | 621 | 588 |

The broad comparison uses the original V2 Open absence and single-digit controls, and the release fixtures give a separate 130-panel comparison. The Open absence benchmark gained 6, 2, 12 and 15 hits over the four rolling windows, three in May–August and two in the September–November holdout. Against the released absence fit it gained five hits on 130 late panels. The paired interval includes zero. The December 8–9 replay added one hit overall, losing two on December 8 and gaining three on December 9. [Frequency benchmark results](digit-frequency-benchmark.json)

At 10:07 IST on December 10, the fixed Open absence benchmark was registered for all 14 markets against the released V2 rule. Eight pairs differed, and all 14 controls agreed with the earlier V2 registry for that day. The collector reproduced 130 Python replay picks and the first score showed all outcomes pending. [Frozen Open benchmark registry](../2026-12-10/digit-open-frequency-forward.json)

The same-day scorecard now joins the original V2, released V2, and fixed frequency forecasts on market and date. It requires matching prior-chart digests for the app's market pool and an identical released control. All 14 December 10 forecasts qualified at 10:08 IST. The frequency rule differed from original V2 in 12 markets and from released V2 in eight. Three-way scoring uses the same published outcome for every rule and counts the cohort once. [Three-way comparison](../2026-12-10/digit-open-absence-matched-early.json)

## Date-specific V2 digit signal

The 180-day calendar test reassigned each day's full slate of picks to dates in the same month and weekday with an identical market set. It held the observed panels fixed. A total of 1,949 panels across 163 dates could move in each phase. The Open calculation uses released absence and one-digit fixtures on the last 130 panels and the original picks earlier. The Close one-digit pick is the same in both phases.

| Phase and mode | V2 hits / 2,115 | Mean shuffled hits | Central 95% shuffled range |
| --- | ---: | ---: | ---: |
| Open, two absent | 1,096 | 1,185.4 | 1,159–1,212 |
| Open, two present | 120 | 128.3 | 118–138 |
| Open, one present | 599 | 655.0 | 628–681 |
| Pre-Open Close, two absent | 1,057 | 1,064.4 | 1,033–1,096 |
| Pre-Open Close, two present | 127 | 126.0 | 125–127 |
| Confirmed-Open Close, two absent | 1,107 | 995.6 | 962–1,030 |
| Confirmed-Open Close, two present | 142 | 105.3 | 90–121 |
| Close, one present in either phase | 621 | 588.6 | 560–618 |

Both confirmed-Open pair scores exceeded all 4,000 draws under this shuffle, with one-sided p values of 0.00225 after adjusting for the nine phase and mode checks. This measures alignment within the recorded archive under the assumed calendar exchangeability. The shuffle can assign a later forecast to an earlier result, and nearby forecasts can reflect earlier panels within the same group. The shuffled Open scores therefore cannot be used as forecasts or claimed as a new accuracy level. [Calendar test results](digit-calendar-null.json)

A chronological follow-up reused V2's pick from one to four weeks earlier in the same market. A fifth rule reused a choice only when at least three of the four earlier weeks agreed. Missing dates kept the current pick. January–April selected the settings, with no subsequent access to the target result.

| Forecast | 7-day hit change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Open, two absent | −4 | −7 | +16 | +24 |
| Open, two present | −1 | −1 | +2 | +2 |
| Open, one present | −5 | −4 | +2 | +8 |
| Pre-Open Close, two absent | +4 | +2 | +10 | +9 |
| Confirmed-Open Close, two absent | −1 | +12 | −8 | 0 |
| Confirmed-Open Close, two present | +2 | −1 | 0 | −11 |

The pre-Open Close absence consensus passed the four rolling comparisons and had already lost three hits in January–April. The Open absence lag lost in both short windows. The practical earlier-pick rules do not reproduce the advantage of the date shuffle. [Chronological lag results](digit-earlier-week.json)

### Which Open input helps the Close pairs

The input ablation used one rotating weekday per calendar week over the 180-day archive. Ten panels lacked an Open result exactly seven days earlier and were excluded from all four conditions. The former Open panel differed from the confirmed panel on 295 of the 298 matched outcomes. The pre-Open present comparison used the released V2 pool. The other conditions used the same V2 engine and historical charts with a different declaration.

| Close pair input | Two absent / 298 | Two present / 298 |
| --- | ---: | ---: |
| Before Open | 141 | 21 |
| Prior week's Open panel | 153 | 20 |
| Confirmed Open Sutta only | 146 | 17 |
| Confirmed full Open panel | 145 | 20 |

The older Open panel had 50 absence wins and 42 losses relative to the correct full Open. The result does not establish that the older panel forecasts better. The comparison is a limited rotating-weekday sample, and it isolates the Open declaration rather than moving the entire dated V2 forecast vector as in the shuffle. [Matched Open input ablation](digit-close-open-ablation.json)

## Reproduce

Run from the repository root. The direct models use NumPy and scikit-learn. The archived run used NumPy 2.4.5 and scikit-learn 1.8.0.

```powershell
$digitSnapshot = 'backtest_reports/2026-12-08/digit-charts-through-dec07.json.gz'
$digitLedger = Join-Path $env:TEMP 'digit-before-open.jsonl'
$digitKnown = Join-Path $env:TEMP 'digit-close-after-open.jsonl'
$digitSchedule = Join-Path $env:TEMP 'digit-market-schedule.json'
node scripts/replay-digit-picks.cjs $digitSnapshot 2025-10-01 2026-12-07 --v2-only --legacy-present > $digitLedger
node scripts/summarize-digit-windows.cjs $digitSnapshot 2026-12-07 $digitLedger
node -r ./research/dp_panel_v3/ts-loader.cjs -e "console.log(JSON.stringify(require('./src/lib/market-schedule.ts').MARKET_TIMINGS))" > $digitSchedule
python research/digit_context_v1/study.py --schedule $digitSchedule --output digit-context.json $digitLedger
node scripts/replay-digit-picks.cjs $digitSnapshot 2025-10-01 2026-12-07 --close-after-open > $digitKnown
python research/digit_context_v1/known_open.py --before $digitLedger --output digit-known-open.json $digitKnown
node scripts/forward-digit-picks.cjs score backtest_reports/2026-12-08/digit-present-forward.json
```
