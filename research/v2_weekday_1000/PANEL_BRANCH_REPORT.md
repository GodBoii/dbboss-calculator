# V2 panel ranking follow-up against the strongest prior recipes

The new Open DP-20 model gained **six hits out of 109 DP outcomes** in October–November. The same adjustment improved the original deduplicated Open shortlist by six hits, with the same slot counts. Both endpoints gained in all six evaluation blocks from March through November. Pre-Open Close SP-30 performed better with the earlier single adjustment, so the newly trained and adaptive layers were dropped. The published V2 rankings remain the production controls for the next comparison.

| Forecast | V2, Oct–Nov | Earlier recipe | New result | Decision |
| --- | ---: | ---: | ---: | --- |
| Open mixed 60 | 118/368 | 122/368 | 127/368 with learned DP order | Keep 122-hit recipe as the primary challenger pending fresh replay. The 127-hit variant lost four hits across March–September. |
| Open original deduplicated list | 102/368 | 102/368 | **108/368** | Advance the learned DP adjustment for fresh draws. Gains were two in October and four in November. |
| Open DP-20 | 26/109 | 26/109 | **32/109** | Advance the new candidate for fresh draws. Gains were two in October and four in November. |
| Close before Open, SP-30 | 58/273 | **65/273** | 63/273 supervised, 63/273 adaptive | Keep the earlier single previous-Sutta pair adjustment. |
| Close before Open, mixed 60 | 113/368 | **113/368** | 113/368 adaptive, 118/368 with earlier SP order | Keep V2. The alternative that scored 118 lost 19 hits across March–September. |
| Close after Open, mixed 60 | 120/368 | **121/368** | 121/368 | Keep the previous cutoff challenger in research. Neither new branch qualified to replace it. |

## How the new branches work

- **Fit directly around the cutoff.** From 1,709 earlier draws spanning July 2025 through February 2026, the cutoff model learned to score the actual panel over same-type candidates near the last shortlist slot. The other supervised model learned a full-list conditional ranking. Both used V2's common and specialist ranks, head overlap, and Sutta evidence. The larger feature set also used four historical windows of exact-panel, pair, digit, and transition signals. The known-Open model could use shared digits and Sutta with the declared Open panel. There were 72 variants per supervised endpoint across training objective, feature set, regularization, restricted swap widths, and blend strength. Each candidate matched its parent's SP, DP, and triple counts on each draw.
- **Use recent performance to decide when to fall back.** The adaptive branch compared a small set of prior pair recipes with the current parent on earlier completed dates, with a minimum sample size, shrinkage toward pooled results, and a minimum edge before switching. It selected from 27 policies per tested endpoint. The pre-Open mixed policy gained two hits in October and lost two in November. The pre-Open SP-30 policy also lost two hits overall. These policies were dropped.
- **Test a specialist inside the actual shortlist.** Replacing just the DP ordering in the earlier Open mixed 60 preserved its SP picks and gave 74/209 in October and 53/159 in November. The earlier Open recipe scored 71 and 51. Keeping the mixed DP ordering and applying the learned DP adjustment directly gave 124/368. Transferring the earlier Close SP ordering into the mixed 60 gained five later hits but showed a much larger earlier loss. A specialist result alone is insufficient evidence for replacing the order in the mixed shortlist.

The supervised selection required a nonnegative result in all four March–September periods and at least five net gains. October and November were used to check the choices, and any candidate that lost a later month or added zero overall was held back from prospective comparison. This follow-up was motivated by already published October–November research. Its results are retrospective, including the post-selection specialist-transfer tests. Open DP-20 gained 5.50 percentage points on DP outcomes, with a week-bootstrap interval of +2.06 to +9.73 points and a Holm-adjusted sign-flip p-value of 0.208 across seven supervised endpoints. The sample supports testing the candidate on fresh draws before applying it to live calls.

## Reproduce

Use the [prior replay export and frozen chart](PAIR_SCREEN_REPORT.md#reproduce-and-score-new-draws). For the training ledger, export shards 0 through 4 with the command below. Save them as `train-<shard>.jsonl` in their own directory. The supervised and adaptive runs validate ledger coverage and use only earlier outcomes for historical features and daily routing.

```text
node research/v2_weekday_1000/export.cjs <chart.csv.gz> 2025-07-07 2026-02-26 <shard> 5
python research/v2_weekday_1000/panel_branches.py <recent-replay> <early-replay> <training-replay> <chart.csv.gz> <branch-results.json>
python research/v2_weekday_1000/panel_rollback.py <recent-replay> <early-replay> <chart.csv.gz> <rollback-results.json>
```

[Supervised and specialist-transfer results](panel-branch-results.json) · [Adaptive fallback results](panel-rollback-results.json)

The [frozen Open DP coefficients](../../src/lib/combined-open-dp-weights.json) can score both Open DP-20 and the original deduplicated list on new replay ledgers. The scorer uses the archived coefficients so later outcomes do not change the candidate.

```text
python research/v2_weekday_1000/open_dp_forward.py score <updated-chart.csv.gz> <new-replay.jsonl>
```
