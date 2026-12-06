# Sutta Top 5 release replay

V2 uses the experimental Open, pre-Open Close, and full-Open Close blends when the Sutta count is set to five. The Close updates use the 12 shared markets already loaded by Analysis. The same production pool supplies the Open blend. V2 uses its old Close ranking for digit-only input. Other counts, the default count of six, V1, and the panel, SP, DP, and digit models keep their existing rules. Each five-digit Jodi grid continues to come from the displayed Sutta picks.

The frozen chart capture is from December 6, 2026 at 17:45 IST. Both windows end December 6 and include only results that had both panels at capture. December 6 is partial. The scoring script runs Analysis for each dated draw, cuts each forecast's history strictly before that date, and supplies the actual Open panel only to the adjusted Close forecast. Old and new picks are scored against the identical outcome.

| Forecast | Nov 30–Dec 6, 84 draws, old → new | Gain | Nov 7–Dec 6, 292 draws, old → new | Gain |
| --- | ---: | ---: | ---: | ---: |
| Open | 47 → 40 | −8.33 pp | 154 → 146 | −2.74 pp |
| Close before Open | 45 → 43 | −2.38 pp | 150 → 155 | +1.71 pp |
| Close after full Open | 37 → 44 | +8.33 pp | 139 → 151 | +4.11 pp |

The recent replay supports an improvement for Close after Open in both windows and for Close before Open over 30 days. Open scored worse in both windows. These replays measure the release rules on recorded results and cannot establish prospective performance.

```powershell
node scripts/verify-sutta-top5-release.cjs backtest_reports/2026-12-06/sutta-top5-1.0.44-charts.json.gz 2026-12-06
```

The [paired ledger](sutta-top5-1.0.44-replay.jsonl) contains all 292 scored draws. The verifier also compares unchanged panel and digit outputs with the baseline path, checks digit-zero handling, and checks that selecting six retains the existing rankings.
