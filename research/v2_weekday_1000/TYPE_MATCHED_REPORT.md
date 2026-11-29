# V2 Open and Close panel ranking with fixed SP and DP counts

This replay tests whether V2 can choose better panels within its existing shortlist. It covers 1,028 Monday–Thursday draws across 13 markets from July 6 through November 26, 2026. Open, Close before Open, and Close after a declared Open panel are scored independently. An exact panel match counts as one hit.

## Results with both coverage and panel type held fixed

| Forecast | Original merged list, October–November | Filled 60, October–November | Best qualifying result at the filled-60 mix |
| --- | ---: | ---: | --- |
| Open | 102/368 | 118/368 | None |
| Close before Open | 105/368 | 113/368 | 116/368 with digit-pair residual |
| Close after full Open | 115/368 | 120/368 | None |

Each alternative gets exactly the original number of SP, DP, and triple slots on that draw. The filled-60 baseline used 40 SP and 20 DP throughout October–November. Its gain over the original merged list measures how much filling the overlaps helped.

The ranking experiment tested five features at three blend weights:

- **Digit likelihood.** Estimate digit probabilities from recent local results with shrinkage toward other markets. A DP contributes its repeated digit twice. The canonical panel score accounts for the six ordered spellings of an SP and the three spellings of a DP.
- **Digit-pair residual.** Measure which pairs occurred more or less than expected from the digit probabilities, separately within SP and DP. This adjusts for common individual digits before rewarding a pair.
- **Exact-panel residual.** Blend local and pooled exact-panel frequencies with the digit-pair estimate to stabilize sparse panels.
- **Transition residual.** Measure which output digits co-occur with input digits after correcting for both sets of marginal frequencies. Close after Open uses the declared Open panel. The other channels use the latest completed panel on their own side.
- **Agreement between V2 lists.** Fit the contribution of the common rank, specialist rank, Top-10 membership, specialist membership, overlap between the lists, and Sutta rank. The fit uses July–August outcomes and estimates SP and DP separately.

Each candidate had to match or beat V2 in July–August and improve in September. The highest September gain among qualifiers was selected, with July–August breaking ties. October–November was held out from that selection. No recipe qualified at the original merged budget. The only qualifying filled-60 recipe used 25% weight on the digit-pair residual for pre-Open Close. It gained one hit in October and two in November. The 95% date-bootstrap interval was −2.67 to +3.99 percentage points. The same feature added one pre-Open Close DP-20 hit (26 → 27 out of 94). One Open Top-10 recipe gained one hit across October–November (30 → 31), with a two-hit loss in November. These results are too small to support changing the live rankings. The replay uses earlier dates only for forecast history and carries over the earlier source audit's score-only outcomes. The historical production rankings and prior studies used overlapping data.

## The fitted Close result at the same panel mix

Both optional fitted Close lists in the linked study picked 60 SP on every October–November draw. During that period, 273 Close outcomes were SP, 94 were DP, and one was a triple. The control below takes 60 SP from the existing V2 order, beginning with SP in its Top 10, followed by the SP list and then the full V2 order, with duplicates removed.

| Forecast | Current 40 SP + 20 DP | Existing V2 order, 60 SP | Fitted order, 60 SP | Fitted gain at the same mix |
| --- | ---: | ---: | ---: | ---: |
| Close before Open | 113/368 | 136/368 | 146/368 | +10 hits, 95% date-bootstrap interval −3.52 to +9.04 pp |
| Close after full Open | 120/368 | 137/368 | 142/368 | +5 hits, 95% date-bootstrap interval −1.17 to +4.00 pp |

A uniform draw of 60 distinct SP candidates out of 120 would have expected 136.5 hits on these realized outcomes. The fitted shortlist added 59 pre-Open SP hits and 41 known-Open SP hits relative to the 40-SP baseline, while giving up its 26 pre-Open and 19 known-Open DP hits. The same-mix comparison leaves the ranking benefit uncertain. The fitted list cannot cover a DP outcome. [Fitted Close study](JOINT_REPORT.md)

## Open mix diagnostic

At the same 60-panel total, using only the existing V2 orders, Open scored 118, 124, 134, 131, and 140 October–November hits at 40, 45, 50, 55, and 60 SP respectively. The remaining slots were DP. The 50-SP mix gained eight hits in each held-out month versus 40-SP. It kept ten DP slots, half the requested DP budget. These comparisons describe the tradeoff when relaxing the DP budget and are exploratory.

## Reproduce

Use the [baseline ledger export](REPORT.md#reproduce) and [frozen chart snapshot](../../backtest_reports/2026-11-29/weekday-panel-source.csv.gz). Run the following from the repository root. The optional reference file comes from the fitted study's weight export and supplies its per-draw shortlists for the same-mix comparison.

```text
python research/v2_weekday_1000/structure.py <replay-directory> backtest_reports/2026-11-29/weekday-panel-source.csv.gz <results.json> --fitted-reference <expected-shortlists.json>
```
