# Supreme Day and Supreme Night

Both markets are selectable in Analysis V1 and V2. Each market loads its own
history when selected. The shared DP model still takes the twelve original
markets as inputs. Both Supreme markets use the shared defaults and display
as Unrated.

| Market | Open, IST | Close, IST |
| --- | --- | --- |
| Supreme Day | 15:35 | 17:35 |
| Supreme Night | 20:45 | 22:45 |

## Supreme Night chart corrections

The December 2, 2026 audit found a current 28-month chart at the preferred
DPBoss source. The earlier one-day displacement was no longer present from
September 9 onward, apart from a header that starts on Sunday, November 1,
for the Monday, November 2 through Sunday, November 8 draw columns. The scraper
recognizes that exact header and these three original draw values:

| Date | Primary chart value | Corroborated result |
| --- | --- | --- |
| October 31 | `585-83-490` | `559-93-490` |
| November 11 | `689-35-140` | `689-31-146` |
| November 22 | `989-60-334` | `990-80-334` |

[Dreams 10](https://dreams10.in/chart/panel/supreme-night),
[OpenPatti](https://openpatti.com/charts/supreme-night?tab=panel), and the
[alternate DPBoss archive](https://dpbosss.net.in/supreme-night-panel-chart.php)
corroborated the corrected dates and draw values. Other source rows go through
the existing validation. The legacy Python scraper reads raw pages and leaves
Supreme Night disabled because it does not apply these corrections.

## Live results

The Supabase market registry includes both Supreme markets. The monitor requires
the dated result board and DPBoss homepage to agree on the draw before applying
the existing two-observation confirmation rule. The date check prevents a
previous draw still shown on the homepage from being assigned to a new day.
Existing notification preferences continue to control delivery.

## Verification

```powershell
node scripts/verify-supreme-markets.cjs
node scripts/verify-supreme-markets-browser.cjs
node scripts/verify-analysis-versions.cjs
node scripts/verify-market-history-freshness.cjs
node scripts/verify-result-monitor.cjs
```
