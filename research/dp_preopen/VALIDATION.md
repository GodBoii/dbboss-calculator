# Additional 20 DP panels — independent checks

**Keep the production lists.** All four alternatives lost exact hits against the shipping code on the eight held-out markets. In the five later days on app markets, both frozen Close improvements came from one draw. We cannot establish a reliable improvement for any stage.

The [plan](VALIDATION_PLAN.md) was committed at a14278a before retrieving the extension or scoring the transfer. The [prior study](EXACT_REPORT.md) used historical results through December 17, 2026. Each hit here means that the exact DP was in the additional 20. Keep the main ten unchanged. A target already in the main ten still counts as a miss for the additional list. Denominators are DPs for that stage. The same Close is evaluated twice with different information, so never add the Close counts.

## Held-out markets

The archive provided 4,265 eligible draws in 2025 through September 24, 2026 across Kalyan Morning, Madhur Morning, Madhuri, Madhuri Night, Milan Morning, Mumbai Day, Mumbai Night and Tara Mumbai Day. No outcomes from these markets entered monthly coefficient fits. Earlier draws from each target market may enter its own features. Each market was evaluated separately with the original pool, withholding same-day outcomes from every chart. Only the after-Open stage additionally receives the same market's declared Open.

These eight markets were outside development of the exact ranking rules. They share the original dates and source. They are outside the selectable app markets, so the shipping code uses its available defaults. In particular, market-gated Open ranking and Close fusion can differ from supported markets. This measures transfer of the rules, not an estimate of future app accuracy. All results are retrospective.

| Method | Open / 886 | Early Close / 984 | After Open / 984 |
|---|---:|---:|---:|
| Production 1.0.82 | **206** | **228** | **247** |
| Frozen swaps | 200 | 225 | 234 |
| Protect first ten additional picks | 199 | 219 | 236 |
| Require second model agreement | 202 | 221 | 236 |
| Weighted rank average | 204 | 222 | 237 |

Frozen swaps replace up to one Open panel using history and up to two Close panels using rotation. The protected method limits removals to the bottom ten additional picks. Agreement requires the other model to rank an entrant in its top 30 and a removal outside it. Weighted ranks double the primary model's weight and add the secondary model and repeat-pattern model once each.

| Frozen vs production | New hits | Lost hits | Net | Adjusted interval for rate difference |
|---|---:|---:|---:|---:|
| Open | 6 | 12 | −6 | −2.34 to +0.88 pp |
| Early Close | 22 | 25 | −3 | −2.65 to +1.98 pp |
| After Open | 16 | 29 | −13 | −3.61 to +0.80 pp |

Frozen net changes in 2025 and 2026 respectively were −4 and −2 for Open, −1 and −2 for early Close, and −3 and −10 for after Open. Each comparison uses 50,000 paired circular four-week block resamples with the planned conservative Bonferroni adjustment across 24 comparisons. The point estimates disfavor replacement, but the intervals include zero.

## Later app-market dates

The app's [independent chart mapping](../../src/lib/panel-history-supplement.ts) returned ten markets agreeing on all 670 earlier overlapping draws. Madhur Night disagreed once in 64 comparisons and was excluded. Rajdhani Day, Supreme Day and Supreme Night were unmapped. The [snapshot](december_extension.json) contains 40 complete market-days, with 10, 7, 3, 10 and 10 observations on December 18–22 respectively. A separate primary chart check matched 39 of 40. Main Bazar on December 21 was missing from the primary chart and had no DP on either side. Keep the accepted snapshot as planned.

| Model | Open / 10 | Early Close / 14 | After Open / 14 |
|---|---:|---:|---:|
| Production | 4 | 3 | 4 |
| Frozen swaps | 4 | 4 | 5 |
| Protected | 4 | 4 | 5 |
| Agreement | 5 | 3 | 4 |
| Weighted | 4 | 3 | 3 |

December 18–20 had already appeared in other occurrence research. Production and frozen swaps both scored 3/5, 1/5 and 1/5 there. The agreement rule added one Open hit on December 20. On December 21–22, production scored 1/5, 2/9 and 3/9. Frozen swaps scored 1/5, 3/9 and 4/9. Both Close gains were Time Bazar on December 22 (Open 160, Close 559). This is one changed outcome, not two independent confirmations. No estimates were recorded live before these results.

## Verification

The original 2025–26 production counts reproduced at 599, 473 and 458 and the frozen rules at 607, 486 and 486. Reversing shard order reproduced every aggregate. The [results](validation_results.json) include original-date comparisons, per-market transfer differences and all changed extension hits. Tests cover label isolation, chronology, fixed main panels and constrained replacements.

Use the environment in [REPORT.md](REPORT.md) and run from the repository root. For multi-process replays, append an index and shard count and pass all corresponding paths to Python. Use the saved snapshot for reproducibility. The optional extension.cjs script takes a chart history CSV and a new output path for a fresh source audit.

```powershell
$dir = 'research/dp_preopen'
$historyFile = Join-Path $env:TEMP 'dp-history.csv'
$base = Join-Path $env:TEMP 'dp-exact.jsonl'
$transfer = Join-Path $env:TEMP 'dp-transfer.jsonl'
$later = Join-Path $env:TEMP 'dp-later.jsonl'
$env:DP_EXTENSION = "$dir/december_extension.json"
node "$dir/replay.cjs" --history | Set-Content -Encoding utf8 $historyFile
node "$dir/replay.cjs" --exact | Set-Content -Encoding utf8 $base
node "$dir/replay.cjs" --transfer | Set-Content -Encoding utf8 $transfer
node "$dir/replay.cjs" --extension | Set-Content -Encoding utf8 $later
python "$dir/validate_exact.py" --history $historyFile --extension $env:DP_EXTENSION --later $later --original $base --transfer $transfer
python -m unittest discover -s $dir
```
