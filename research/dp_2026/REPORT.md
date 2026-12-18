# DP timing and one digit using only 2026

The selected model matched 94 of 1,764 sessions (5.33%) versus 87 (4.93%) for the previous hybrid retrained on the same 2026 rows. A match means the result was a DP and contained the one forecast digit. Among the 430 actual DPs, 94 contained the digit (21.86%). A uniformly random digit would average 20% conditional on DP. No reliable improvement is established.

## What transferred from earlier project work

- The Top Five Sutta chats described [Hedge and Guard](../../scripts/sutta_december_experts.py). Adapted here, each strategy votes for five digits using market history, pooled history, recent panels, shifts from Open and Close Suttas at lags 1, 2 and 7, or the declared Open Sutta. Reverse rankings also vote. Separate Open and Close weights update exponentially after each date based on actual DP digit membership. Guard changes the original digit only with a vote advantage above 0.05. Neither beat the baseline overall.
- The prior digit and DP chats emphasized distinguishing Open from Close after a declared Open. Compare the [panel ranker](../dp_joint_v2/experiment.py) with and without Open features and the [hybrid](../dp_joint_v3/hybrid.py) with additional digit history. The simpler panel ranker using the declared Open won Close selection. The hybrid won Open. Both hybrid and simpler ranker already use declared Open information for Close.
- For timing, test the existing cluster tree, a regularized market-weekday logistic model and their mean. Select independently by side using Brier loss. Both sides chose the mean.

## Chronology

Filter both archive snapshots before constructing any features. No older outcomes or pretrained weights enter the replay. There were 8,378 sessions in 14 markets from January 1 through December 17. January–March initialize history. Each month from April onward, refit on all available prior months. Each date updates history for later dates. Close assumes the declared Open is known. Other markets use the [previous 30-minute scheduled lag](../dp_joint_v2/REPORT.md), which cannot guarantee actual publication time.

April–September selects digit models by total hits and timing by probability error. October–December 17 measures those decisions with monthly refits. The project has already studied these months, so this is a retrospective comparison. The model names below describe the digit component.

| Candidate | Apr–Sep Open | Apr–Sep Close | Oct–Dec Open | Oct–Dec Close |
|---|---:|---:|---:|---:|
| Hybrid baseline | 136 | 120 | 45 | 42 |
| Hedge | 131 | 102 | 36 | 45 |
| Guard | 126 | 105 | 39 | 46 |
| Simpler ranker without declared Open | 110 | 126 | 52 | 37 |
| Simpler ranker with declared Open | 109 | 127 | 53 | 49 |
| Selected separately | 136 | 127 | 45 | 49 |

Using the simpler Open-aware ranker on both sides would give 102 matches in hindsight. Its earlier Open result was 109 versus 136, so it was not the selected model. Open rows do not consume their own result. Fitting shared weights with different Close features can alter Open predictions.

The selected method gained 27 matches and lost 20. October went from 36 to 41, November from 29 to 30, and December through the 17th from 22 to 23. The paired 95% interval for the hit-rate change was −0.34 to +1.17 percentage points (5,000 calendar-week resamples). The timing Brier score fell from 0.183434 to 0.182567, with a change interval of −0.001709 to +0.000100. Both intervals include zero.

At estimated DP probability ≥30%, the baseline matched 27 of 330 and the selected method 25 of 331. At ≥35% they matched 7 of 61 and 8 of 59 respectively. These groups can contain different sessions. No change to live alerts or previous frozen forecasts.

## Reproduce from the project root

Use the [original Python dependencies](../dp_joint_v1/REPORT.md).

```sh
python -B -m unittest research.dp_2026.test_transfer
python -B -m research.dp_2026.transfer --output dp-2026-only.csv
```

The optional CSV contains historical outcomes and forecasts for the final comparison period only.
