# Can we improve the additional 20 DP panels?

**Keep the app unchanged.** None of the three methods chosen in 2024 passed both later years. The most promising exploratory change replaces at most two of the current after-Open Close panels using earlier market activity. It gained 28 exact hits across 1,982 Close DPs. The gain did not clear a 5% threshold after accounting for the search.

## What counts as a hit

The [plan](EXACT_PLAN.md) preceded scoring. The [long archive](LONG_HISTORY.md) has 27,417 complete market-days. The replay covers 16,349 eligible market-days from 2023 through December 17, 2026 in 14 markets. Forecasts use the 1.0.82 V2 code path and its date-dependent policies. Historical fitted constants can include later data. These dates have also been studied before. This is a retrospective reconstruction.

The benchmark is the actual additional DP list emitted by buildCombinedAnalysis. Each challenger keeps the main ten fixed, excludes them, and selects 20 distinct legal DP panels from the remaining universe of up to 90. The additional SP list cannot overlap. Score one hit if the exact panel appears in the additional 20. A DP already in the main ten counts as a miss for this comparison. Skipping non-DP targets in the expensive replay saves computation since every method necessarily misses them. Complete history, including non-DP results, still updates the inputs. The code checks the full market-date and stage membership against the archive.

Both early forecasts withhold every target-date row across all markets. After-Open Close additionally receives only the declared Open of its own market. The two Close rows measure the same outcomes and must never be added together. The previous occurrence experiments output one DP probability per stage and cannot supply an exact-panel ranking benchmark.

## First comparison

Using 2023 for initial estimation, we compared 27 challengers per stage and picked by 2024 exact hits. Each monthly ridge fit uses only earlier months. The method centers each feature across eligible panels within a draw, fits one-hot outcome contrasts, and penalizes coefficients in proportion to previous feature energy. Draws whose actual panel is blocked cannot teach a conditional ordering and are excluded only from fitting. Production order breaks score ties. For ranking beyond the 20, the production list is followed by remaining DPs in the full V2 ranking.

| Stage and 2024 selection | 2024 production → selected | 2025 | 2026 through Dec 17 | 2025–26 net |
|---|---:|---:|---:|---:|
| Open, demote repeats from 15 draws | 258 → 265 | 296 → 294 | 303 → 299 | −6 |
| Early Close, rotation | 221 → 242 | 224 → 245 | 249 → 232 | +4 |
| After Open, equal rank blend with rotation | 234 → 251 | 199 → 231 | 259 → 253 | +26 |

Every selected model lost hits in 2026. Production itself varies over time. Close frequency fusion begins January 2026, and the fitted Open reranker requires a target after February 26, 2026 plus weekday and market eligibility. This makes the latest year particularly important.

### Which signals helped?

Exact panel hits over 2025–26, with identical targets per column. See [all primary scores](exact_results.json).

| Ranking | Open | Early Close | After Open |
|---|---:|---:|---:|
| Production | 599 | 473 | 458 |
| Demote exact repeats within 30 draws | 591 | 472 | 455 |
| Penalize frequent repeated and singleton digits over 30 draws | 584 | 474 | 466 |
| Learned repeat, swapped-digit and opposite-side pattern scores | 523 | 468 | 458 |
| Learned digit-role, appearance and panel-sum scores | 513 | 432 | 435 |
| Learned rotation scores | 524 | 477 | 479 |
| All history, pattern, digit and rotation features together | 542 | 455 | 478 |
| Uniform eligible selection, expected hits | 506.0 | 440.5 | 440.4 |

The simple 30-draw digit penalty added four after-Open hits in each test year, but the learned digit-only model lost 23 in total. An exact repeat being less common does not imply that the production list has too many repeats. Hard suppression can discard useful picks. For Open, replacing the whole ordering was particularly costly.

## Exploratory limited changes

After seeing those results, we tried caps of one and two replacements for nine scoring methods per stage. Take the highest challenger-ranked entrants outside production's 20 and drop the worst challenger-ranked original picks missing from its 20, up to the cap. The following examples were chosen after inspecting the test years. They are hypotheses for forward testing.

| Stage | Method | 2025 | 2026 | Combined hits | DP hit rate | Gains / losses |
|---|---|---:|---:|---:|---:|---:|
| Open | One history swap | 296 → 298 | 303 → 309 | 599 → 607 / 2,277 | 26.31% → 26.66% | 28 / 20 |
| Early Close | Up to two rotation swaps | 224 → 231 | 249 → 255 | 473 → 486 / 1,982 | 23.86% → 24.52% | 57 / 44 |
| After Open | Up to two rotation swaps | 199 → 216 | 259 → 270 | 458 → 486 / 1,982 | 23.11% → 24.52% | 55 / 27 |

Across all 8,537 complete market-days in those years, the corresponding absolute gains were 0.094, 0.152 and 0.328 percentage points. The higher percentages in the table are conditional on a DP actually occurring. None of the methods identifies in advance which draws will be DPs.

* **Open.** The history score uses exact-panel counts in the market, pooled across markets and on the same weekday in that market over 365, 730 and 1,095 days. Ten markets improved, four worsened.
* **Close.** Rotation measures the exact panel's presence in other markets of the same and opposite day/night group over 1, 7, 30 and 90 days. It adds peer digit-role counts and contrasts where the panel also occurred locally. The score excludes target-day peers. The after-Open benefit comes from reranking the already Open-conditioned list. The rotation score itself uses no same-day panel. Early Close improved in nine markets, tied in one and lost in four. After Open improved in 13 and lost three hits in Supreme Night.

The paired 98.33% circular four-week intervals for combined gain in percentage points were [−0.26, +1.01], [−0.47, +1.88] and [+0.46, +2.44] respectively. Those intervals do not correct for choosing variants after the fact. For a sensitivity check, flip the signs of paired hit differences together across markets and methods in 26 four-week blocks. Compare each observed sum normalized by its block vector length to the maximum across 135 comparisons in each of 50,000 trials. Adjusted one-sided p-values were 0.999, 0.994 and 0.061 respectively. This assumes joint sign symmetry and independent blocks. It cannot account for earlier research on the same dates. [Full limited-swap results and sensitivity](exact_swaps.json)

### Original chart check

The long archive fills gaps in the shipping 28-month window. Replaying September 1–December 17, 2026 with the original shorter chart inputs reproduced the original production audit, 83 Open, 70 early Close and 75 after-Open hits. Keeping research features fixed and changing just those production inputs produced the following comparison.

| Stage | Original chart production → limited | Extended chart production → limited | Extended Dec 1–17 only |
|---|---:|---:|---:|
| Open | 83 → 87 | 90 → 93 | 14 → 15 |
| Early Close | 70 → 73 | 71 → 75 | 13 → 14 |
| After Open | 75 → 79 | 72 → 76 | 18 → 20 |

These are overlapping checks. The latest December includes only 46 Open and 44 Close DPs. Keep the after-Open two-swap method fixed for a future comparison. Record the original and proposed panels before Close, with date, market, verified Open, build, input revision and issuance time. Do not change the candidate using those outcomes.

## Reproduce

Use the environment in [the pre-Open report](REPORT.md). The scripts support sharding by passing a zero-based index and count to the replay. Pass all shard paths in place of each ledger below. The intermediate ledgers stay outside the repository.

```powershell
$charts = Join-Path $env:TEMP 'dp-history.csv'
$exact = Join-Path $env:TEMP 'dp-exact.jsonl'
$recent = Join-Path $env:TEMP 'dp-recent.jsonl'
node research/dp_preopen/replay.cjs --history | Set-Content -Encoding utf8 $charts
node research/dp_preopen/replay.cjs --exact | Set-Content -Encoding utf8 $exact
node research/dp_preopen/replay.cjs --exact --recent | Set-Content -Encoding utf8 $recent
python research/dp_preopen/exact_score.py $charts $exact
python research/dp_preopen/exact_swaps.py $charts $exact --recent $recent
python -m unittest discover -s research/dp_preopen
```
