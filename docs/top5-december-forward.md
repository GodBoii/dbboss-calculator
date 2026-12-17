# December 16 Top 5 Sutta audit and December 17 forward test

The December 1–15 [training-period comparison](top5-sutta-accuracy.md) favored V1 and V2 by a wide margin over a uniform five-of-ten benchmark. On the next 42 pre-Open outcomes each scored **19/42 (45.2%)**. That includes only seven day markets on December 17. Neither the apparent edge nor the recent decline is established as persistent.

| Period | V1 Open | V1 Close | V1 adjusted Close | V2 Open | V2 Close | V2 adjusted Close |
|---|---:|---:|---:|---:|---:|---:|
| Dec 1–15, used for selection | 133/186 | 124/186 | 122/186 | 123/186 | 123/186 | 121/186 |
| Dec 16, full day | 7/14 | 9/14 | 10/14 | 5/14 | 6/14 | 6/14 |
| Dec 17, day markets | 2/7 | 1/7 | 1/7 | 4/7 | 4/7 | 4/7 |

The pre-Open metric counts each Open and Close once. Adjusted Close uses the released Open panel to predict the same Close again. On December 16 the pre-Open 25-pair grids covered both digits in 5/14 markets for V1 and 2/14 for V2. The uniform benchmark assumes equally likely digits. Observations within a day can be correlated.

## Where the models failed

- On December 16 V2 covered 9/14 day outcomes and 2/14 night outcomes. V1 covered 6/14 and 10/14 respectively. One night is too little evidence for switching models by market.
- The last recovery step removed Sridevi Close 8 from V1 and Milan Night Open 7 from V2. Disabling just this step would have yielded 17/28 and 12/28. On December 17 the V2 step recovered Sridevi Close 8 in both lists, a single outcome. The two-day net for disabling swaps was +1 for V1 and zero for V2.
- Across the 42 pre-Open outcomes, both versions hit 9, only V1 hit 10, only V2 hit 10 and both missed 13. Shared picks occupied 121 of 420 possible digit slots. Under uniform draws that intersection would average 12.1 hits. Blindly preferring agreement had little support.
- A five-place vote by membership count, then summed positions (absent = 6), then lower digit scored 19/42. Replacing the lowest of positions four and five outside both the peer and ridge lists with the first missing peer pick supported by ridge scored 18/42 for each version.

## Market ledger

Each model column gives Open, Close and adjusted Close in order. A plus indicates a hit. Keep leading zeroes.

### December 16

| Market | Panels | Result | V1 | V2 |
|---|---|---|---|---|
| Sridevi | 236 134 | 18 | 94182+ 01372- 01385+ | 94061+ 45706- 12475- |
| Time Bazar | 346 145 | 30 | 85013+ 26934- 26934- | 84601- 69802+ 96820+ |
| Madhur Day | 236 670 | 13 | 57092- 81376+ 81376+ | 75413+ 57612- 57612- |
| Milan Day | 550 145 | 00 | 71629- 34025+ 34025+ | 73184- 86094+ 86094+ |
| Rajdhani Day | 136 670 | 03 | 53728- 67291- 67291- | 51032+ 72561- 75269- |
| Supreme Day | 258 689 | 53 | 43581+ 38276+ 38276+ | 53482+ 73289+ 73825+ |
| Kalyan | 468 789 | 84 | 50319- 38962- 38962- | 65873+ 86425+ 86245+ |
| Sridevi Night | 890 400 | 74 | 80674+ 69548+ 69548+ | 08624- 02931- 09213- |
| Kalyan Night | 780 346 | 53 | 80456+ 57631+ 57631+ | 01432- 15273+ 16723+ |
| Madhur Night | 136 469 | 09 | 76429- 57492+ 57492+ | 53974- 59813+ 58934+ |
| Supreme Night | 145 179 | 07 | 18675- 47296+ 47296+ | 16723- 41230- 41320- |
| Milan Night | 458 337 | 73 | 09248- 74512- 74512- | 06243- 27165- 20196- |
| Rajdhani Night | 233 699 | 84 | 69082+ 75420+ 75420+ | 67204- 81690- 16892- |
| Main Bazar | 189 690 | 85 | 62478+ 51347+ 51347+ | 62174- 31748- 31748- |

### December 17 through 18:25 IST

| Market | Panels | Result | V1 | V2 |
|---|---|---|---|---|
| Sridevi | 124 378 | 78 | 10482- 09653- 09653- | 91605- 54820+ 48937+ |
| Time Bazar | 346 677 | 30 | 36591+ 26983- 26983- | 83509+ 69382- 96382- |
| Madhur Day | 345 689 | 23 | 15709- 82591- 82591- | 15237+ 58279- 58217- |
| Milan Day | 189 124 | 87 | 08129+ 35498- 35498- | 70831+ 98760+ 98760+ |
| Rajdhani Day | 339 457 | 56 | 03728- 42619+ 42619+ | 70519+ 29678+ 29760+ |
| Supreme Day | 589 370 | 20 | 54381- 27354- 27354- | 30156- 27836- 27835- |
| Kalyan | 150 147 | 62 | 87019- 36509- 36509- | 85127- 62835+ 62853+ |

## Challenger

The [expanding-window model](../scripts/sutta_december_shadow.py) fits a separate ridge regression for each phase, pooling markets. Each draw contributes ten centered candidate rows and one winning digit. It learns from Sutta frequencies, panel digits, circular differences at lags 1, 2 and 7, and for night markets the completed daytime results. Adjusted Close also uses the declared Open. Historical day-to-night availability is inferred from schedules. Publication timestamps were unavailable. Only prior dates update the coefficients, with a fixed penalty of 500. The fit uses December only. Production baselines retain their normal longer lookback to reproduce the app.

Each shadow variant protects ranks one through three and can replace one other pick if the score difference exceeds 0.02. These scores are uncalibrated. All variants keep five digits. The first day has no training data and ridge breaks ties in digit order.

| Pre-Open | V1 | V1 shadow | V2 | V2 shadow | Ridge alone |
|---|---:|---:|---:|---:|---:|
| Dec 1–15, 372 | 257 | 234 | 246 | 235 | 211 |
| Dec 16, 28 | 16 | 13 | 11 | 10 | 5 |
| Dec 17 daytime, 14 | 3 | 5 | 8 | 9 | 8 |

Ridge went from 114/200 on December 8–15 to 5/28 on December 16. On the 42 recent outcomes V1 shadow recovered four and displaced five, V2 shadow recovered four and displaced four. Adjusted Close scored 10/21 and 9/21 versus 11/21 and 10/21. The candidates were designed after seeing baseline results and these comparisons are exploratory. Repeated selection can inflate historical gains, as discussed by [Cawley and Talbot](https://jmlr.org/papers/v11/cawley10a.html). The chronological evaluation follows [rolling forecasting origins](https://otexts.com/fpp3/tscv.html).

## Forward record and reproduction

The original December 1–15 chart was extended using the deployed scrape endpoint at 18:25 IST on December 17. All 28 December 16 panels matched a second fetch via the local app route. Chart SHA-256 was `6432aaa58263c5513e2ec871887b99a584978f7e3a212fbb8d9875c934c68801`. All 1,116 earlier lists matched the archived frontend ledger. The exact 1.0.76 source at 68d495b and the later ae69ef5 source agreed on every December 16 ranking. The historical lists reconstruct available inputs. Device displays and refresh times were not recorded.

The [night ledger](../backtest_reports/2026-12-17-sutta-night.jsonl) was committed at 18:29 IST in 4529305, before the first scheduled night Open at 19:15. Compare shadow1 with v1 and shadow2 with v2 across all 14 pre-Open outcomes. Treat the other columns as controls. Pending results stay out of the denominator. This small cohort cannot establish superiority. Keep the policies fixed through December and review paired changes by date before any production decision.

Run the following from the repository with the original workstation snapshot. The final command scores the committed lists against live results and accepts an optional second argument for an offline chart file.

```powershell
$chart = "../Sutta-forward-Dec17/charts.json"
node scripts/audit-sutta-december.cjs $chart 2026-12-01 2026-12-17 > "$env:TEMP/sutta-history.jsonl"
node scripts/audit-sutta-december.cjs $chart 2026-12-17 --pending "Sridevi Night" "Madhur Night" "Supreme Night" "Milan Night" "Rajdhani Night" "Kalyan Night" "Main Bazar" > "$env:TEMP/sutta-pending.jsonl"
python scripts/sutta_december_shadow.py $chart "$env:TEMP/sutta-history.jsonl" "$env:TEMP/sutta-pending.jsonl"
python scripts/test_sutta_december_shadow.py
node scripts/score-sutta-december.cjs backtest_reports/2026-12-17-sutta-night.jsonl
```

For a new cohort use a fresh snapshot of sorted, complete panel pairs. Verify the markets are still unopened, use the full month to date for training, and freeze only the target rows with an empty actual before the earliest Open. The pending command alone cannot verify the time of publication. Scoring is on demand.
