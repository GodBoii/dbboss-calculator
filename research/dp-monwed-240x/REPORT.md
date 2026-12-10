# DP only — Mon/Tue/Wed deep research at 240×, 8% cc

Dataset: `backtest_reports/2026-12-02/market-sync-source.json.gz`, window exactly
**2024-12-02 .. 2026-12-01** (724 active days, 13 markets, 16,028 panels).
Selection (train): first year. **Out-of-sample (test): second year.** No lookahead in rankings.
Reproduce: `python research/dp-monwed-240x/analyze.py` → `summary.json` (all numbers below).

## Pricing model (read this first — two meanings of "8%")

- Stake `x` per panel, `K` panels, stake/draw `S = K·x`. A hit pays **`240·x` gross**
  (the winning panel only). Miss pays 0.
- **Main model — turnover cc/cashback:** 8% of total stake `S` is returned in *every*
  outcome. Net/draw: hit `= 240x + 0.08S − S`, miss `= −0.92S`.
  EV per ₹ staked `= 240·q/K − 0.92`, where `q` = P(drawn panel is in the bet set).
  Breakeven `q* = 0.92K/240` (8% cc) or `K/240` (0% cc).
- **Loss-cashback variant:** 8% only on each *losing bookie's* net loss. This only
  changes bookie-split math (see last section); EV @0% columns let you read either desk.

Breakeven hit-rate `q*` by set size:

| K panels | q* @8% cc | q* @0% cc | 1 hit pays for N draws (@8%) |
|---:|---:|---:|---|
| 90 | 34.50% | 37.50% | 2 draws (N=2 → profit) |
| 72 | 27.60% | 30.00% | 3 draws |
| 45 | 17.25% | 18.75% | 5 draws |
| 30 | 11.50% | 12.50% | 8 draws |

Hits needed `h` in an `N`-draw block (flat stake, 8% cc): profit iff `h > N·0.92K/240`.
K90: N2→1, N3→2, N6→3, N10→4. K72: N2→1, N3→1, N6→2, N10→3.
K45: N5→1, N6→2, N10→2. K30: N8→1, N9→2, N17→2.

Budget tiers used below (per panel): **Low x=₹10, Normal x=₹50, Mid x=₹100.**
Per-draw stake: K90 = ₹900/4,500/9,000 · K72 = ₹720/3,600/7,200 · K45 = ₹450/2,250/4,500 · K30 = ₹300/1,500/3,000.

## 1. Your study replicates exactly; weekday rates (test year)

- 3,988 DPs / 16,028 panels = **24.88%**; days with >7 DPs: **190/724** ✓.
- >7-DP days by weekday: Mon 49/104 (47.12%), Tue 47/105 (44.76%), Wed 37/103 (35.92%),
  Thu 27.88%, Fri 22.55%, Sat 4.85%, Sun 0.00% ✓.
- Per-panel DP rate: Mon **29.47%** (test 29.03%), Tue **27.65%** (test 27.30%),
  Wed **25.49%** (test 27.50%), Mon–Wed pooled 27.55% (test 27.94%).
  Blind K90 on generic Mon–Wed therefore loses **−17.5% EV @8%** (needs 34.50%).
  The old "25.28% vs 27% random" leak is real on all days — Mon/Wed concentration
  narrows it but does **not** by itself cross breakeven. Selection (below) is mandatory.

## 2. What does NOT work out-of-sample (generic Mon–Wed)

- **Frequency Top-K (global or market-specific), fixed-train and walk-forward:**
  Top30 capture on test DPs = **33.0%** (random = 33.3%); Top45 = 50.8% (random 50%).
  EV @8%: Top10 −14.9%, Top15 −14.7%, Top20 −16.7%, Top30 −18.3%, Top45 −16.3%.
  Simple frequency has **no edge**. (v3 logit in `research/dp_panel_v3/REPORT.md`
  claimed 38.4% Top30 capture over its own 90-day window — still below the
  **45.9% capture** a 6:1 tiered game needs on Mon–Wed test p=27.94%, see §5.)
- **Digit exclusion on generic Mon–Wed:** best train-chosen drops still lose
  −15% to −21% EV. Dropping digit `1` (prior thread) is not special here:
  containing-`1` drop → test EV −14.9% on generic Mon–Wed.
- **Previous-draw-is-DP:** Mon–Wed test 30.0% after DP vs 27.2% after non-DP — weak.
- **Close after Open DP (all markets pooled):** Mon–Wed test **32.06%** vs 24.41%
  after Open SP. Real lift, still < 34.50% breakeven for K90 generic — only helps
  when combined with market selection (§4).

## 3. Flagship slot: Supreme Day Open, Mon+Tue (train-selected, test-held)

Train ranking of all 26 market×side Mon+Tue cells: **Supreme Day Open is #1 in train**
(40.00%, n=105) and repeats in test (**40.38%**, n=104). Wed is excluded on purpose:
Supreme Open Wed = 26.92% train / 21.57% test. Mon+Tue pooled 95% CI (all 2yr):
33.5%–46.8% — above the 34.50% K90 breakeven only at the edge; treat stake accordingly.

| Supreme Open MonTue | Train | Test |
|---|---:|---:|
| DP rate (K90 q) | 40.00% (42/105) | 40.38% (42/104) |
| EV K90 @8% / @0% | +14.7% / +6.7% | **+15.7% / +7.7%** |
| K72-drop7 q → EV @8% / @0% | 35.24% → +25.5% / +17.5% | 32.69% → **+17.0% / +9.0%** |
| K30-global-freq q → EV @8% | 14.29% → +22.3% | 13.46% → +15.7% |

(Drop-`7` = the 18 panels containing 7: 117, 177, 227, 277, 337, 377, 447, 477, 557,
577, 667, 677, 700, 770, 778, 779, 788, 799. Canonical repo order, 0 last.)

### Game 1 — Supreme Open Mon+Tue, K90 flat (RECOMMENDED main game)

2 draws/week. 1 hit in the week already profits (N=2 needs h>0.69).
Test weeks (51 full weeks): **0 hits 18 (35.3%), 1 hit 25 (49.0%), 2 hits 8 (15.7%)**
→ profit weeks **64.7%**. Train weeks: 32/52 = 61.5% profit.

| Tier (x/panel) | Stake/draw | Week gross | 0/2 hits | **1/2 hits** | 2/2 hits |
|---|---:|---:|---:|---:|---:|
| Low ₹10 | ₹900 | ₹1,800 | −₹1,656 | **+₹744** | +₹3,144 |
| Normal ₹50 | ₹4,500 | ₹9,000 | −₹8,280 | **+₹3,720** | +₹15,720 |
| Mid ₹100 | ₹9,000 | ₹18,000 | −₹16,560 | **+₹7,440** | +₹31,440 |

@0% cc, 1-hit week: Low +₹600 / Normal +₹3,000 / Mid +₹6,000; 0-hit week: −₹1,800/−9,000/−18,000.

### Game 1B — Same slots, K72 drop-7 (higher EV%, more empty weeks)

Test weeks: 0 hits 43.1%, 1 hit 47.1%, 2 hits 9.8% → profit weeks 56.9%, EV/week higher
(+17.0% test @8% vs +15.7% K90) because the losing week costs 20% less stake.

| Tier | Stake/draw | Week gross | 0/2 | **1/2** | 2/2 |
|---|---:|---:|---:|---:|---:|
| Low ₹10 | ₹720 | ₹1,440 | −₹1,325 | **+₹1,075** | +₹3,475 |
| Normal ₹50 | ₹3,600 | ₹7,200 | −₹6,624 | **+₹5,376** | +₹17,376 |
| Mid ₹100 | ₹7,200 | ₹14,400 | −₹13,248 | **+₹10,752** | +₹34,752 |

Use K90 if your goal is "most weeks in profit"; K72-drop7 if your goal is max EV%
and you accept more zero weeks. Do **not** port drop-7 to other slots blindly —
on Madhur Day Close|OpenDP it fails badly (capture 24/38).

## 4. Conditional slot: Milan Day Close when Milan Open is DP (Mon–Wed)

Train-selected #1 of 13 markets for Close|OpenDP (Mon–Wed): train 48.94% (23/47),
**test 62.16% (23/37)** → K90 EV @8% **+73.8%** on triggered draws (small n — CI for
rate 46.5%–77.8%). All-days Milan Close|OpenDP (supporting, not the game):
train 43.37% (n=83), test 45.21% (n=73), all-days EV K90 @8% +25.9%.
Warning: train-#2 Time Bazar collapsed in test (42.4% → 20.0%) — conditional
market-picking overfits easily; Milan is the only train-top market that held.
**Timing caveat:** this game exists only if your desk accepts Close DP slips
*after* the Open result is declared. Confirm before staking.

### Game 2 — Milan Day Close|OpenDP Mon–Wed, K90 flat (only on trigger days)

Triggers ≈0.7–0.9 draws/week. Per triggered draw:

| Tier | Stake | DP hit | Miss |
|---|---:|---:|---:|
| Low ₹10 | ₹900 | **+₹1,572** | −₹828 |
| Normal ₹50 | ₹4,500 | **+₹7,860** | −₹4,140 |
| Mid ₹100 | ₹9,000 | **+₹15,720** | −₹8,280 |

(2 triggers in a week with 1 hit = same as Game-1 1/2 row. 0 triggers = ₹0 staked that week.)

## 5. Structures that are arithmetically "net-0" but NOT proven profit

### Tiered Core30 (`6x`) + Backup60 (`1x`) — the Game-2 of the prior thread, corrected

Per single draw the algebra is exact: Backup60 hit → **net 0 @0% cc / +8% @8% cc**
(payout 240u vs stake 240u); Core30 hit → **+500% @0%**; SP/TP miss → −92% @8%.
Totals/draw: Low (core ₹60, backup ₹10) ₹2,400 · Normal (₹120/₹20) ₹4,800 · Mid (₹300/₹50) ₹12,000.
**But EV needs Core30 capture >45.9%** of DPs at Mon–Wed test p (formula: EV = p·(1+5c) − 0.92).
Simple-frequency capture is 33% → EV **−18.0%** Mon–Wed test (−15.7% Mondays).
Even v3's claimed 38.4% capture ⇒ ≈ −10% EV. Do not run tiered as a profit game
until a panel picker *demonstrates* >46% capture on these slots live.

### K30/K45 sniper blocks ("1 hit pays for N draws")

Exact 1-hit nets (Normal x=₹50, @8% cc): K30 over 8 draws **+₹960** (@0%: ₹0);
K45 over 5 draws **+₹1,650**; K72 over 3 draws **+₹2,064**; K90 over 2 draws **+₹3,720**.
Empirically: on Supreme MonTue, K30-global test profit-week rate is only
**23.5%** (39/51 weeks zero-hit) despite +15.7% EV — high variance, most weeks bleed −92%.
K30/K45 snipers are lottery-shaped; they are not net-0 week machines.

## 6. Fallback "near net-0" pattern: Monday 6-draw basket (K90)

Train-top-6 Monday slots (Madhur Open, Milan Night Close, Time Bazar Close,
Supreme Open, Milan Open, Milan Close), K90 flat. Train EV +9.6% **regressed to
−4.0% in test** — do not mistake the train half for an edge. Its value is shape:
2/6 hits ≈ net-0 (−3.1%) occurred in 36.0% of test Mondays; profit (3+) 30.0%;
bad (≤1) 34.0%.

| Tier | Stake/draw | Week gross | 0/6 | 1/6 | 2/6 (≈net-0) | 3/6 |
|---|---:|---:|---:|---:|---:|---:|
| Low ₹10 | ₹900 | ₹5,400 | −₹4,968 | −₹2,568 | **−₹168** | +₹2,232 |
| Normal ₹50 | ₹4,500 | ₹27,000 | −₹24,840 | −₹12,840 | **−₹840** | +₹11,160 |
| Mid ₹100 | ₹9,000 | ₹54,000 | −₹49,680 | −₹25,680 | **−₹1,680** | +₹22,320 |

## 7. Bookie splits (B = 1, 2, 5, 10, 15 …)

Under **flat turnover cc**, splitting changes nothing financially — same EV, same
payouts — it only keeps tickets small/invisible and under per-panel caps.
Under **net-loss cashback**, splitting adds cashback on every winning draw:
extra `= 0.08·(S − S/B)` vs 1 bookie (miss weeks: 8% of S back at any B).

K90, Normal x=₹50 (S=₹4,500/draw):

| Bookies B | Panels/bookie | ₹/bookie/draw | Extra cashback on a winning draw |
|---:|---:|---:|---:|
| 1 | 90 | ₹4,500 | ₹0 |
| 2 | 45 | ₹2,250 | +₹180 |
| 5 | 18 | ₹900 | +₹288 |
| 10 | 9 | ₹450 | +₹324 |
| 15 | 6 | ₹300 | +₹336 |

K72 divides cleanly by 2,3,4,6,8,9,12 (36/24/18/12/9/8/6 panels per bookie) — prefer
B=6, 9 or 12 for Game 1B. K90 divides by 1,2,3,5,6,9,10,15. Shuffle panels across
bookies so no desk sees a concentrated/full-house ticket. If your desk is
loss-cashback-only, EV falls by `0.08·q/B` vs the tables above — at B=15 that's
≤0.4pp on Game 1 (negligible); at B=1 it's −3.2pp (Game 1 test EV +15.7% → +12.5%, still +).

## Bottom line

1. **Play Game 1 (Supreme Open Mon+Tue, all-90 DP flat)** for the cleanest
   train→test replication in this window: ~40% DP rate both years, +15.7% EV @8%
   (+7.7% @0%), profit weeks ~62–65%, 1 hit/week already in profit.
2. **Add Game 2 (Milan Close|OpenDP)** only if Close slips are accepted after Open —
   highest EV%, smallest sample, stake it as the satellite, not the core.
3. **Everything generic** (all Mon–Wed draws, frequency Top-K, tiered 6:1, digit
   drops without slot selection) loses −15% to −20% EV at 240×/8% in test.
   The prior thread's per-hit arithmetic for those structures was right;
   their implied overall EV was not.
4. Re-run `analyze.py` on fresher data before scaling stakes — Supreme/Milan
   rates have wide CIs (n≈100/40 per cell); a live 3-month check at Low tier
   (₹900/draw) is the honest next step, not Mid tier first.
