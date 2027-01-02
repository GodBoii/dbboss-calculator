# Scheduled panel replay through January 1, 2027

## Production update · January 2, 2027

The scheduled 30+30+30 ticket now uses the January ridge fit for SP 31–60 in the seven markets where it beat the previous order in calendar 2026, pooling Open and Close. The same choices apply on both sides. A tie keeps V2. The historical sections below describe earlier experiments.

| Market | 2026 change if switched | Production second block |
|---|---:|---|
| Main Bazar | +30 | Ridge |
| Rajdhani Day | +15 | Ridge |
| Sridevi | +7 | Ridge |
| Milan Night | +6 | Ridge |
| Kalyan Night | +5 | Ridge |
| Rajdhani Night | +3 | Ridge |
| Sridevi Night | +1 | Ridge |
| Milan Day | 0 | V2 |
| Kalyan | −4 | V2 |
| Time Bazar | −7 | V2 |

The production fit uses the 12 chart sources available to the bot and caps time since last appearance at 841 days. The earlier study used peer counts from 14 sources and uncapped gaps. Quarterly replay fits use only prior quarters. The deployed weights trained through December 31 and stay fixed until explicitly refreshed. The existing SP and DP first blocks still use the same routes, which themselves were selected using historical results.

| Market selection test | Matching SP draws | Prior second-block hits | Routed hits | Net |
|---|---:|---:|---:|---:|
| Full-year winners scored on their selection year | 4,449 | 1,114 | 1,181 | +67 |
| January–June winners applied July 1 through January 1 | 2,247 | 552 | 559 | +7 |
| Re-select each quarter from earlier quarters, July 1 through January 1 | 2,247 | 552 | 555 | +3 |
| Deployed routes and weights, January 1 only | 13 | 4 | 2 | −2 |

The selection-year gain includes hindsight. The June selection gained 167 hits and lost 160 on later dates. Its paired weekly 95% interval ranges from −1.05 to +1.65 percentage points. Applying ridge everywhere gained 13 on those same later dates. Market switching has no demonstrated advantage over universal ridge on this check. January 1 is a small historical check. Future accuracy remains uncertain.

Run after generating the two replay directories below. The parity check compares all 30 positions on all 4,462 scheduled draws. The ticket check compares all 20 January 1 market and side combinations through the frontend worker and formatted WhatsApp blocks. The browser test needs Playwright with Chrome and a running app at TEST_URL. It supplies fixed chart data and uses the real page and worker.

```sh
python research/panel_bands/routes.py scratch/sp-eval scratch/sp-prior
node research/panel_bands/parity.cjs scratch/sp-eval
node scripts/verify-sp-tail.cjs scratch/tickets.json
node scripts/verify-sp-tail-browser.cjs ./scratch/tickets.json
```

The export writes fit.json in the evaluation folder. Review that file against src/lib/sp-tail-fit.json before any manual refresh. None of these commands send messages.

## Earlier study

Keep the deployed routes. The best lead for another test is a second-band SP penalty. It lost four hits during selection and gained six and two on the two later samples. This was one of several candidates examined.

## Exact hits on matching types

| Dates and ranking | SP 1–30 | SP 31–60 | SP 1–60 | DP 1–30 |
|---|---:|---:|---:|---:|
| July 4–September 30, route selection | 367/1117 | 267/1117 | 634/1117 | 152/354 |
| Same dates, second-band penalty | 367 | 263 | 630 | unchanged |
| October 1–December 25, September routes | 265/988 | 255/988 | 520/988 | 130/334 |
| Same dates, second-band penalty | 265 | 261 | 526 | unchanged |
| Same dates, consensus SP and fitted DP | 293 | 230 | 523 | 134 |
| New charts, deployed routes | 31/97 | 29/97 | 60/97 | 21/37 |
| New charts, second-band penalty | 31 | 31 | 62 | unchanged |
| New charts, consensus SP and fitted DP | 23 | 28 | 51 | 11 |

Triples are excluded. Each SP result can hit only one band. Uniform selection covers 25% per SP band, 50% across both and 33.3% for DP. These scores do not simulate delivery, daily stops or financial returns.

## Findings

**Second-band penalty** (bothtail) preserves SP 1–30. Rank unused singles by their original V2 SP position plus 48 places per flag. One flag requires at least two distinct digits shared with the declared Open, available only for Close. The other requires a local count over the previous 30 calendar days more than 0.8 above the mean count across the 120 singles, combining both sides. Break ties in canonical panel order.

On October–December SP this gained 23 hits and lost 17. Open went from 134 to 135 second-band hits out of 494 and Close from 121 to 126 out of 494. Both gains on new charts were Close. The later paired 95% interval was −0.82 to +1.97 percentage points. Penalties of 6 to 90 places gave +1 to +7 later hits and 0 to +2 on the extension in a post hoc sensitivity check. Penalizing every recent appearance instead of above-average counts lost hits. Freeze the 48-place rule for further evaluation on unseen dates.

**Fitted ranking** uses ridge regression on centered local, pooled and side counts over 7–840 days, digit and pair counts and declared Open overlap. Training covered 10,007 SP and 3,345 DP outcomes from September 2024 through July 3, 2026. Fitted DP gained 53 and lost 49 later (−3.77 to +6.17 points), then lost ten net on new charts. Combining fitted and V2 scores tied the later DP baseline and lost four on new charts.

**Consensus** adds standardized fitted score, V2 rank preference and V1 membership. Its later first-band gain of 28 (−0.10 to +5.71 points) came with 25 fewer second-band hits. The combined gain of three reversed to a loss of nine on new charts. Using the fitted model only for the second band also reversed from +11 during selection to −11 later and −12 on new charts.

## Method

The original archive ends during December 25. The app chart loader provided 97 additional completed market records through January 1. All 131 overlapping records checked from December 15 agreed. The extension contains only additions. Ten scheduled markets contribute 97 SP and 37 DP outcomes on these eight dates.

V1 and V2 use the fitted 12-market pool and up to 28 months of earlier dates. Close also receives the same market's declared Open. V1 supplies 30 native picks when selected. Unused V2 singles fill the second band. V2 DP starts with the specialist 20 and fills from the ranking without duplicates.

Select V1 only when it wins strictly by market, side and type. Freeze July–September winners for October through the original archive end. For the extension use winners from the full original selection period, verified against all 40 deployed choices. These are historical replays with existing code. Earlier dates have already been studied in this repository.

Intervals resample whole dates with replacement 10,000 times using seed 42 on paired differences. They do not adjust for trying multiple candidates or dependence across days. The extension is too short to establish a lasting improvement.

## Reproduce

From the repository root with Node 24, locked dependencies, Python and NumPy, use a fresh output directory.

```sh
node scripts/compare-bot-panels.cjs scratch/panel-check --bands
python research/panel_bands/compare.py scratch/panel-check
```

The first command saves local history and rankings. The second verifies draw keys, legal sets, native hits and fixed first-band membership, then prints comparisons. Neither command sends predictions.

## Follow-up study of SP ranks 31–60

The quarterly ridge model is the strongest lead for further testing. Keep the current live order. In 4,462 scheduled SP outcomes from January 1, 2026 through January 1, 2027, the model gained 632 hits and lost 579. Its net change of +1.19 percentage points has a paired 95% interval of −0.11 to +2.47 points. The model improved seven markets, with two thirds of the net gain coming from Main Bazar.

| Scheduled draws | SP outcomes | Locked first 30 hits | Existing 31–60 | Ridge 31–60 | Change |
|---|---:|---:|---:|---:|---:|
| January–June | 2,215 | 590 | 566 | 609 | +43 |
| July–September | 1,162 | 360 | 293 | 283 | −10 |
| October to original December 25 cutoff | 988 | 298 | 230 | 255 | +25 |
| Archive extension through January 1 | 97 | 31 | 29 | 24 | −5 |
| All | 4,462 | 1,279 | 1,118 | 1,171 | +53 |
| Open | 2,189 | 622 | 539 | 572 | +33 |
| Close | 2,273 | 657 | 579 | 599 | +20 |

| Market | SP outcomes | Existing 31–60 | Ridge 31–60 | Change |
|---|---:|---:|---:|---:|
| Kalyan | 472 | 129 | 125 | −4 |
| Kalyan Night | 365 | 91 | 96 | +5 |
| Main Bazar | 373 | 81 | 116 | +35 |
| Milan Day | 423 | 110 | 108 | −2 |
| Milan Night | 486 | 119 | 122 | +3 |
| Rajdhani Day | 454 | 96 | 105 | +9 |
| Rajdhani Night | 379 | 100 | 106 | +6 |
| Sridevi | 553 | 139 | 150 | +11 |
| Sridevi Night | 529 | 132 | 133 | +1 |
| Time Bazar | 428 | 121 | 110 | −11 |

Without Main Bazar, the gain falls to 18 in 4,089 draws (−1.00 to +1.86 points) and becomes a loss of nine from July onward. Selecting individual markets using these results would overstate expected gains. On the four additional Madhur and Supreme markets the model gained 36 on 2,047 draws (−0.68 to +4.12 points). Their labels were excluded from fitting, though their prior results can enter features.

### Design and limitations

- The replay locks the exact current scheduled SP prefix, removes it from the V2 order and ranks only the 90 remaining singles. The current routes were selected using part of 2026. This explains the difference from the September routes in the earlier study. Repeating the comparison with a fixed V2 prefix gave +58 on the scheduled sample. Both checks use existing model code and historical data that have been studied previously.
- The screen tested 34 signals in both directions, plus the baseline and earlier penalty. Each signal moved the V2 rank by 12 places per within-draw standard deviation. Signals include counts by market, side and peers, same weekday, gaps, digits, pairs, families grouped by digits modulo five, Open overlap, opposite digits, sum, V1 membership and first-band coverage. Counts stop before the target date. Only Close receives the declared Open.
- The January–June winner after discounting each rule's best month favored digit sums already common in the first band. It gained 31 then lost 36. Monthly reselection lost 19 from July onward. The 840-day family rule gained 16 overall but only two on 4,522 scheduled SP outcomes in 2025. The previous penalty lost two overall.
- Ridge combines the signals with V2 rank. Training starts with 2025 and expands after each quarter, using only completed prior quarters. Each training example excludes the V2 first 30. Only misses contribute to the fit. Features are standardized across the remaining 90 and the regularization coefficient is 0.25 times the number of candidate rows. Historical windows use available records from September 2023 onward. A softer blend with V2 lost five overall.
- The model was designed after inspecting the screen. This comparison is exploratory. Intervals resample calendar weeks together 10,000 times with seed 17 and do not correct for multiple testing. The earlier extension has already been examined. A prospective check should freeze the formula and evaluate new dates before considering live use.

### Replay and audit

Use fresh output directories. The two Python runs write local tail-audit.jsonl files with ordered first picks, comparison lists and outcomes. The second run also prints all candidate changes and paired intervals.

```sh
node scripts/compare-bot-panels.cjs scratch/sp-prior --sp-2025
node scripts/compare-bot-panels.cjs scratch/sp-eval --sp-study
python research/panel_bands/tail.py scratch/sp-prior
python research/panel_bands/tail.py scratch/sp-eval scratch/sp-prior
python -m unittest research.panel_bands.test_tail
```
