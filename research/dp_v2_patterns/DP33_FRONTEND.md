# Close DP pattern in the V2 frontend

The experimental notice appears after a declared DP Open when the displayed Close DP percentage is at least 33.0%. It uses the same rounding as the odds. A matching replay uses the reconstructed after-Open forecast, never the saved before-Open odds. The notice does not change the SP/DP badge, model probabilities, verified calls or panel lists.

## Matched results

The frontend condition matched the prior shipping-model call ledgers on all 6,402 replay inputs, including the same market, date and outcome on all 98 matches. No prediction accuracy changed. The first two years contain only eligible DP Opens. The final period includes all eligible Opens through December 22, with partial market coverage after December 17.

| Period | Inputs | Milan Day hits / matches | Other markets | Total |
| --- | ---: | ---: | ---: | ---: |
| 2024 | 1,031 | 2/9 | No matches | 2/9 (22.2%) |
| 2025 | 1,142 | 13/33 | No matches | 13/33 (39.4%) |
| 2026 through December 22 | 4,229 | 30/55 | 0/1 | 30/56 (53.6%) |
| All periods | 6,402 | 45/97 | 0/1 | 45/98 (45.9%) |

The [older-year study](DP33.md) also simulated refitting the market adjustment for each year. The frontend condition applied to those archived rounded estimates reproduced 70/166. The shipping model enables that adjustment from January 2026, so the actual historical-date replay uses the app column in [the original ledger](dp33_calls.csv). The [2026 cutoff](SELECTIVE.md) was explored on previously inspected data. These results do not establish a reliable 50% success rate.

## Verification

Use the [2024–25 replay](DP33.md#reproduction) and the [2026 replay](CLOSE_INTERACTIONS.md#reproduction) with the 1.0.85 model. Feed their JSONL outputs to the actual frontend decision and display functions. The separate Chrome check runs the built application with local chart fixtures at 390 and 1366 pixels. It covers manual input, a chart-declared Open, a completed replay, replacement by SP, and clearing the manual panel.

```powershell
node research/dp_v2_patterns/verify_dp33_frontend.cjs scratch/dp33-replay.txt new.jsonl
node scripts/verify-dp33-browser.cjs
```

Set TEST_URL for a server other than http://127.0.0.1:3142 and PLAYWRIGHT_MODULE if Playwright is installed outside this project.
