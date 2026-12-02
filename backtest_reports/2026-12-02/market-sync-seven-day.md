# Seven-day analysis replay

The window is November 25 through December 1, 2026 IST, inclusive. The updated frontend and v1.0.42 returned identical forecasts on all 75 completed draws with usable charts. The Python comparison uses the standalone AdvancedPredictor from the scraper directory.

| Metric | v1.0.42 V2 | Updated V2 | Python AdvancedPredictor |
| --- | ---: | ---: | ---: |
| Open panel Top 10 | 4/75 (5.3%) | 4/75 (5.3%) | 2/75 (2.7%) |
| Close panel Top 10 before Open | 4/75 (5.3%) | 4/75 (5.3%) | 0/75 (0.0%) |
| Close panel Top 10 after actual Open | 4/75 (5.3%) | 4/75 (5.3%) | Unavailable |
| Open Sutta Top 6 | 45/75 (60.0%) | 45/75 (60.0%) | 35/75 (46.7%) |
| Close Sutta Top 6 before Open | 43/75 (57.3%) | 43/75 (57.3%) | 46/75 (61.3%) |
| Jodi Top 36 before Open | 24/75 (32.0%) | 24/75 (32.0%) | 24/75 (32.0%) |
| Open DP Top 20, actual DPs only | 7/22 (31.8%) | 7/22 (31.8%) | Unavailable |
| Fitted Close 60 before Open | 24/48 (50.0%) | 24/48 (50.0%) | Unavailable |
| Fitted Close 60 after actual Open | 20/48 (41.7%) | 20/48 (41.7%) | Unavailable |

## Coverage and method

All three runs used the same dated chart snapshot, source outcomes, and 28-month cutoff. Each prediction uses prior dates only. The after-Open Close replay reveals only the selected market’s actual Open on the target date. The Python model emits one ranking. The panel comparison uses its first ten panels for each side, and the Sutta comparison takes its first six distinct Suttas. Its Jodi grid combines those six digits on each side. It has no equivalent known-Open, DP-20, or fitted Close-60 endpoint.

The row counts cover 13 scorable markets. Supreme Night was excluded because its history is quarantined. Rajdhani Day and Madhur Night each supplied four completed rows through November 28. Missing outcomes were excluded from every model’s denominator. No alternative unverified result was substituted.

| Market | Completed draws |
| --- | ---: |
| Kalyan | 6 |
| Kalyan Night | 5 |
| Madhur Day | 7 |
| Madhur Night | 4 |
| Main Bazar | 5 |
| Milan Day | 6 |
| Milan Night | 6 |
| Rajdhani Day | 4 |
| Rajdhani Night | 5 |
| Sridevi | 7 |
| Sridevi Night | 7 |
| Supreme Day | 7 |
| Time Bazar | 6 |

Seven completed days provide a paired regression check. Historical chart rows do not include verified intraday publication times. This replay cannot justify adding other markets’ same-day outcomes to V2 or establish future accuracy.

## Reproduction

Decompressed snapshot SHA-256 is `e7f29774393496a50783f4e178213569303c69bf9299204499f12ab6cb198215`. The [frozen chart snapshot](market-sync-source.json.gz) and [per-draw scores and forecast fingerprints](market-sync-seven-day.json) are included.

Run `node scripts/replay-analysis-window.cjs <source> <output> live-calendar` and `python scripts/replay-python-analysis.py <source> <output>`. For the baseline, export commit `36da6c9` and run the JavaScript script with `baseline <baseline-root>` and the repository’s node_modules in NODE_PATH.
