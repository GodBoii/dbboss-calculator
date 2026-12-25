# V2 regression replay, 25 December 2026

The baseline used application commit `75927e3`. The second run used calculator 1.0.87 and the optimized worker at `ff6ffbd`. The input was frozen before implementation. The two models intentionally retain separate inputs.

## Interpreting the files

- [Daily](daily.csv), [weekly](weekly.csv), [monthly](monthly.csv) and [annual](annual.csv) include both models. Weekly periods start on Monday in IST and contain only 2026 dates. The first week begins on 29 December 2025 and includes January 1–4 only.
- The data contains 14,108 completed market records from the local historical archive and the chart snapshot. The overlapping chart results agreed. Earlier records supply the rolling 28-month history. The website uses all 14 available histories. The scheduled model uses 12 fitted histories and produces tickets for 10 markets.
- January 26, March 4 and August 15 had no recorded outcomes. December 25 includes completed Sridevi, Time Bazar and Madhur Day charts only. December 26–31 had no results yet. Blank periods are unscored. Observed periods can include closed markets or missing draws.
- Each prediction uses earlier dates only. Close also receives its own declared Open. Model output is fingerprinted before any stopping rule. Both runs use the actual V2 analysis engine. The website runs through its forecast worker. The bot replay supplies the same options and history pool as the scheduled loader. A separate simulated October 16 run through that loader matched all 20 ranked tickets.
- The model columns score all available outcomes including those after the simulated stop. Top 5 counts digit matches using the model's Top 5 when present, otherwise its first five ranked digits. Top 10 counts exact panel matches.
- For comparison, both simulations apply the same 30+30+30 ticket and stake rules on the 10 shared markets. The website-only market results contribute to model metrics alone. The simulation uses the current publication timetable, assumes results at the scheduled time, settles in send order and attributes the after-midnight Main Bazar Close to its originating date. Overlapping games start at ₹600. A miss increases the next regular stake to ₹1,200. Any hit resets it to ₹600. Two consecutive misses stop new tickets for the day. Pending tickets still settle.
- Net equals simulated gross payout plus the configured 10% commission less stake. Both models had 173 positive and 183 negative dates. Net differed between models on 13 dates. The comparison checks each model against its own baseline. Randomized display order is excluded from ticket fingerprints.
- This is a historical regression simulation using current fitted models, with no reconstruction of live network delays, availability or message delivery. It cannot establish out-of-sample performance or actual earnings.

## Reproduction

Use Node 24 and install the locked dependencies. From the repository root run the following commands with a new directory for each replay.

```sh
node scripts/replay-2026.cjs scratch/audit26/recheck
node scripts/report-2026.cjs scratch/audit26/recheck
npm run verify:release
```

An optional second directory argument to the report command checks the input digest, ordered JSONL ledger and every CSV against a previous run. Each ledger row contains one model and one date. The archive [research-shards.zip](research-shards.zip) contains 24 unrelated offline research outputs with original paths and byte contents preserved. It is not needed to run the replay.

## Verified comparison

The two complete ledgers and all CSVs matched byte for byte. One copy of the shared reports is tracked here.

| Replay | Forecasts | Shared draws | Tickets played | Hits | Stake | Gross | Commission | Net before | Net after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Bot | 5,856 | 5,856 | 2,007 | 988 | ₹1,540,200 | ₹1,572,750 | ₹154,020 | ₹186,570 | ₹186,570 |
| Website | 8,560 | 5,856 | 1,998 | 985 | ₹1,533,600 | ₹1,570,500 | ₹153,360 | ₹190,260 | ₹190,260 |

Input SHA-256 `72b88c63c0511cf24f3bf9fa2f020a1192dc998905c014ab64cce8fc834b1c54`

Ledger SHA-256 `95f629e70ff868e5792648f1240eaab85a6a0fbfc544ca4c6e8a74c3dc83852a`

