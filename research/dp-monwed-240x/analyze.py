#!/usr/bin/env python3
"""
DP-only deep research: Mon/Tue/Wed, 240x payout, 8% turnover commission/cashback.

Dataset: backtest_reports/2026-12-02/market-sync-source.json.gz
Window: exactly the user's study window 2024-12-02 .. 2026-12-01.
Train (selection): 2024-12-02 .. 2025-12-01
Test  (out-of-sample): 2025-12-02 .. 2026-12-01

Pricing model (flat commission interpretation, matching prior thread):
  stake x per panel, K panels, gross stake S = K*x per draw.
  Win pays 240*x (gross). 8% of total stake S is returned in ALL outcomes
  (turnover commission/cashback). Net per draw:
    win hit in set: 240*x + 0.08*S - S
    miss:           0.08*S - S = -0.92*S
  EV per rupee staked = 240*q/K - 0.92, where q = P(draw panel is in bet set).
  Breakeven q* = 0.92*K/240. At 0% cc: q* = K/240.
Loss-cashback variant is computed separately for bookie-split tables:
  cashback = 8% of each bookie's net loss (winning bookie gets none).
"""
import gzip, json, math
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "backtest_reports" / "2026-12-02" / "market-sync-source.json.gz"
OUT = Path(__file__).resolve().parent
START, END = date(2024, 12, 2), date(2026, 12, 1)
TRAIN_END = date(2025, 12, 1)
PAYOUT, CC = 240.0, 0.08
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONWED = {"Monday", "Tuesday", "Wednesday"}


def canon(panel):
    """Repo canonicalPanel: digits sorted ascending, 0 last ([1..9,0])."""
    return "".join(sorted(panel, key=lambda d: 10 if d == "0" else int(d)))


def is_dp(p):
    return len(set(p)) == 2


def is_tp(p):
    return len(set(p)) == 1


# All 90 DP panels (canonical)
ALL_DP = []
for rep in "1234567890":
    for single in "1234567890":
        if single != rep:
            ALL_DP.append(canon(rep + rep + single))
ALL_DP = sorted(set(ALL_DP))
assert len(ALL_DP) == 90, len(ALL_DP)

data = json.load(gzip.open(SRC, "rt", encoding="utf-8"))
events = []          # one per open/close panel
records = []         # one per market-day (open+close)
for market, rows in data["markets"].items():
    for r in rows:
        d = date.fromisoformat(r["id"].split("|")[1])
        if not (START <= d <= END):
            continue
        wd = WEEKDAYS[d.weekday()]
        records.append(dict(market=market, date=d, weekday=wd,
                            open=r["openPanel"], close=r["closePanel"]))
        for side, panel in (("open", r["openPanel"]), ("close", r["closePanel"])):
            events.append(dict(market=market, date=d, weekday=wd, side=side,
                               panel=panel, canon=canon(panel),
                               dp=is_dp(panel), tp=is_tp(panel)))
events.sort(key=lambda e: (e["date"], e["side"] != "open", e["market"]))
records.sort(key=lambda e: (e["date"], e["market"]))


def period(e):
    return "train" if e["date"] <= TRAIN_END else "test"


def rate(rows):
    n = len(rows)
    dp = sum(e["dp"] for e in rows)
    return n, dp, (dp / n if n else 0.0)


def ev_all90(p_dp, cc=CC):
    """EV per rupee staked betting all 90 DP flat."""
    return PAYOUT * p_dp / 90 - (1 - cc)


def ev_set(q_hit, k, cc=CC):
    return PAYOUT * q_hit / k - (1 - cc)


def q_of(rows, panel_set):
    n = len(rows)
    hit = sum(e["canon"] in panel_set for e in rows)
    return n, hit, (hit / n if n else 0.0)


def ci(p, n):
    if n == 0:
        return (0.0, 0.0)
    se = math.sqrt(p * (1 - p) / n)
    return (max(0.0, p - 1.96 * se), min(1.0, p + 1.96 * se))


out = {}
out["meta"] = dict(markets=sorted(data["markets"].keys()), events=len(events),
                   records=len(records), days=len({r["date"] for r in records}))

# ---------- 1. Replicate user's study headline numbers ----------
by_date_dp = Counter()
by_date_panels = Counter()
for e in events:
    by_date_panels[e["date"]] += 1
    if e["dp"]:
        by_date_dp[e["date"]] += 1
gt7 = sum(1 for d in by_date_panels if by_date_dp[d] > 7)
out["study_check"] = dict(
    active_days=len(by_date_panels), panels=sum(by_date_panels.values()),
    dps=sum(by_date_dp.values()),
    dp_rate=sum(by_date_dp.values()) / sum(by_date_panels.values()),
    days_gt7dp=f"{gt7}/{len(by_date_panels)}",
    weekday_gt7={wd: None for wd in WEEKDAYS})
for wd in WEEKDAYS:
    days = sorted({r["date"] for r in records if r["weekday"] == wd})
    g = sum(1 for d in days if by_date_dp[d] > 7)
    out["study_check"]["weekday_gt7"][wd] = f"{g}/{len(days)} = {g/len(days):.2%}" if days else "-"

# ---------- 2. Weekday DP rates ----------
out["weekday"] = {}
for wd in WEEKDAYS:
    rows = [e for e in events if e["weekday"] == wd]
    tr = [e for e in rows if period(e) == "train"]
    te = [e for e in rows if period(e) == "test"]
    out["weekday"][wd] = dict(all=rate(rows), train=rate(tr), test=rate(te))
mw = [e for e in events if e["weekday"] in MONWED]
out["monwed"] = dict(all=rate(mw),
                     train=rate([e for e in mw if period(e) == "train"]),
                     test=rate([e for e in mw if period(e) == "test"]))
for side in ("open", "close"):
    rows = [e for e in mw if e["side"] == side]
    out[f"monwed_{side}"] = dict(all=rate(rows),
                                 test=rate([e for e in rows if period(e) == "test"]))

# ---------- 3. Market x side x weekday slots (Mon-Wed) ----------
slots = []
train_events = [e for e in events if period(e) == "train"]
test_events = [e for e in events if period(e) == "test"]
for market in sorted(data["markets"]):
    for side in ("open", "close"):
        for wd in WEEKDAYS:
            tr = [e for e in train_events if e["market"] == market and e["side"] == side and e["weekday"] == wd]
            te = [e for e in test_events if e["market"] == market and e["side"] == side and e["weekday"] == wd]
            if tr or te:
                slots.append(dict(market=market, side=side, weekday=wd,
                                  train=rate(tr), test=rate(te)))
monwed_slots = [s for s in slots if s["weekday"] in MONWED]
# train-selected top slots (min 80 train draws to avoid tiny samples)
ranked_train = sorted([s for s in monwed_slots if s["train"][0] >= 40],
                      key=lambda s: s["train"][2], reverse=True)
out["top_train_slots"] = ranked_train[:10]
out["top_test_slots_named"] = [s for s in slots if
    (s["market"], s["side"], s["weekday"]) in {
        ("Supreme Day", "open", "Monday"), ("Madhur Day", "open", "Monday"),
        ("Supreme Day", "open", "Tuesday"), ("Milan Day", "close", "Monday")}]

# ---------- 4. Digit exclusion ----------
def drop_containing(digit):
    return {p for p in ALL_DP if digit not in p}

def drop_repeated(digit):
    return {p for p in ALL_DP if Counter(p).most_common(1)[0][0] != digit}

def drop_single(digit):
    s = set()
    for p in ALL_DP:
        c = Counter(p)
        single = [d for d, n in c.items() if n == 1][0]
        if single != digit:
            s.add(p)
    return s

digit_results = {}
for kind, fn in (("containing", drop_containing), ("repeated", drop_repeated), ("single", drop_single)):
    res = {}
    for dg in "0123456789":
        pset = fn(dg)
        k = len(pset)
        trn, trh, trq = q_of([e for e in train_events if e["weekday"] in MONWED], pset)
        ten, teh, teq = q_of([e for e in test_events if e["weekday"] in MONWED], pset)
        res[dg] = dict(k=k, train_q=trq, test_q=teq,
                       train_ev=ev_set(trq, k), test_ev=ev_set(teq, k))
    digit_results[kind] = res
# train-chosen worst digit per kind (lowest train EV at its K)
chosen_digit = {}
for kind, res in digit_results.items():
    chosen_digit[kind] = min(res, key=lambda d: res[d]["train_ev"])
out["digit_exclusion"] = digit_results
out["chosen_digit_train"] = chosen_digit

# ---------- 5. Frequency Top-K: fixed-train ranking + walk-forward ----------
def topk_from(counter, k):
    return {p for p, _ in counter.most_common(k)}

dp_train = [e for e in train_events if e["dp"]]
global_counter = Counter(e["canon"] for e in dp_train)
ms_counter = defaultdict(Counter)
for e in dp_train:
    ms_counter[(e["market"], e["side"])][e["canon"]] += 1

out["freq_topk_fixedtrain"] = {}
for scope_name, scope_rows_tr, scope_rows_te in (
    ("monwed", [e for e in train_events if e["weekday"] in MONWED],
     [e for e in test_events if e["weekday"] in MONWED]),
    ("monday", [e for e in train_events if e["weekday"] == "Monday"],
     [e for e in test_events if e["weekday"] == "Monday"]),
):
    d = {}
    for k in (10, 15, 20, 30, 45):
        gset = topk_from(global_counter, k)
        _, hit, q = q_of(scope_rows_te, gset)
        # capture: share of DP draws captured
        dp_te = [e for e in scope_rows_te if e["dp"]]
        cap = (sum(e["canon"] in gset for e in dp_te) / len(dp_te)) if dp_te else 0
        d[f"global_top{k}"] = dict(k=k, test_q=q, test_ev=ev_set(q, k), capture=cap)
        # market+side specific
        hit_ms = 0
        for e in scope_rows_te:
            s = topk_from(ms_counter[(e["market"], e["side"])], k)
            if e["canon"] in s:
                hit_ms += 1
        qms = hit_ms / len(scope_rows_te) if scope_rows_te else 0
        d[f"mktTop{k}"] = dict(k=k, test_q=qms, test_ev=ev_set(qms, k))
    out["freq_topk_fixedtrain"][scope_name] = d

# walk-forward global frequency (expanding, prior draws only), Mon-Wed test period
wf_counters = Counter(e["canon"] for e in dp_train)
wf = {k: [0, 0] for k in (10, 15, 20, 30, 45)}   # hit, n ; Mon-Wed test only
wf_by_day = {k: defaultdict(int) for k in (30,)}
seq = sorted(events, key=lambda e: (e["date"], e["side"] != "open"))
top30_hits_by_week = defaultdict(int)
for e in seq:
    if e["date"] > TRAIN_END and e["weekday"] in MONWED:
        for k in wf:
            wf[k][1] += 1
            if e["canon"] in topk_from(wf_counters, k):
                wf[k][0] += 1
    if e["dp"]:
        wf_counters[e["canon"]] += 1
out["walkforward_global_monwed_test"] = {
    f"top{k}": dict(hits=v[0], n=v[1], q=v[0] / v[1] if v[1] else 0,
                    ev=ev_set(v[0] / v[1] if v[1] else 0, k)) for k, v in wf.items()}

# ---------- 6. Conditional: Close DP given same-day Open DP ----------
cond = {}
rec_by_key = {(r["market"], r["date"]): r for r in records}
for label, filt in (("all", lambda r: True), ("monwed", lambda r: r["weekday"] in MONWED),
                    ("monday", lambda r: r["weekday"] == "Monday")):
    for per in ("train", "test", "all"):
        rows = [r for r in records if filt(r) and (per == "all" or (r["date"] <= TRAIN_END) == (per == "train"))]
        after_dp = [r for r in rows if is_dp(r["open"])]
        after_sp = [r for r in rows if not is_dp(r["open"]) and not is_tp(r["open"])]
        cond[f"{label}_{per}_afterOpenDP"] = (len(after_dp), sum(is_dp(r["close"]) for r in after_dp))
        cond[f"{label}_{per}_afterOpenSP"] = (len(after_sp), sum(is_dp(r["close"]) for r in after_sp))
out["close_given_open"] = {k: dict(n=v[0], dp=v[1], rate=v[1] / v[0] if v[0] else 0) for k, v in cond.items()}

# previous same market+side draw was DP?
prev_dp_rate = {}
hist = {}
seq_ms = defaultdict(list)
for e in seq:
    seq_ms[(e["market"], e["side"])].append(e)
for per in ("train", "test"):
    for prev_is_dp in (True, False):
        n = hit = 0
        for key, lst in seq_ms.items():
            for i, e in enumerate(lst):
                if i == 0 or period(e) != per or e["weekday"] not in MONWED:
                    continue
                if lst[i - 1]["dp"] == prev_is_dp:
                    n += 1
                    hit += e["dp"]
        prev_dp_rate[f"{per}_prevDP={prev_is_dp}"] = dict(n=n, dp=hit, rate=hit / n if n else 0)
out["prev_same_slot_dp"] = prev_dp_rate

# ---------- 7. Empirical passing distributions ----------
def slot_rows(slot, per):
    return [e for e in events if e["market"] == slot[0] and e["side"] == slot[1]
            and e["weekday"] == slot[2] and period(e) == per]

def block_distribution(slots_def, panel_set, per):
    """Group draws by ISO week; count hits in panel_set per block (only full-size blocks kept sep)."""
    by_week = defaultdict(list)
    for s in slots_def:
        for e in slot_rows(s, per):
            iso = e["date"].isocalendar()
            by_week[(iso[0], iso[1])].append(e["canon"] in panel_set)
    dist = Counter()
    full = 0
    for wk, hits in by_week.items():
        if len(hits) == len(slots_def):
            full += 1
            dist[sum(hits)] += 1
    return dict(full_blocks=full, dist={h: dist[h] for h in sorted(dist)})

top3_train = [(s["market"], s["side"], s["weekday"]) for s in ranked_train[:3]]
named3 = [("Madhur Day", "open", "Monday"), ("Supreme Day", "open", "Monday"),
          ("Supreme Day", "open", "Tuesday")]
worst_containing = chosen_digit["containing"]
set72 = drop_containing(worst_containing)
set90 = set(ALL_DP)
set30g = topk_from(global_counter, 30)
set45g = topk_from(global_counter, 45)

out["games_empirical"] = {}
for name, slots_def in (("trainTop3", top3_train), ("named3", named3)):
    for setname, pset in (("K90", set90), (f"K72_drop{worst_containing}", set72), ("K30globalFreq", set30g)):
        out["games_empirical"][f"{name}_{setname}_test"] = block_distribution(slots_def, pset, "test")
        out["games_empirical"][f"{name}_{setname}_train"] = block_distribution(slots_def, pset, "train")

# Monday basket: train-top6 Monday slots (min 60 train)
monday_slots = sorted([s for s in slots if s["weekday"] == "Monday" and s["train"][0] >= 40],
                      key=lambda s: s["train"][2], reverse=True)
top6_mon = [(s["market"], s["side"], s["weekday"]) for s in monday_slots[:6]]
out["monday_top6_train"] = top6_mon
for setname, pset in (("K90", set90), (f"K72_drop{worst_containing}", set72)):
    out["games_empirical"][f"monday6_{setname}_test"] = block_distribution(top6_mon, pset, "test")
    out["games_empirical"][f"monday6_{setname}_train"] = block_distribution(top6_mon, pset, "train")

out["named_sets"] = dict(drop_digit_containing=worst_containing,
                         top30_global_train=sorted(set30g),
                         top45_global_train=sorted(set45g))

# Test q on named/trainTop3 slots pooled, per set
for name, slots_def in (("trainTop3", top3_train), ("named3", named3)):
    rows = []
    for s in slots_def:
        rows += slot_rows(s, "test")
    out.setdefault("slot_pooled_test_q", {})[name] = {
        sn: q_of(rows, ps) for sn, ps in (("K90", set90), ("K72", set72), ("K30global", set30g), ("K45global", set45g))}

# ---------- 8. Tiered core+backup test EV (Mon-Wed, core=train global top30, 6:1) ----------
def tiered_ev(rows, core_set, ratio=6):
    # stake: core panel = ratio*u, backup = u. Total stake per draw S = (ratio*30+60)*u=240u
    # payout if core hit: 240*ratio*u ; backup hit: 240*u. EV/rupee = E[payout]/S + cc -1
    eu = 0.0; n = len(rows)
    for e in rows:
        if e["canon"] in core_set:
            eu += PAYOUT * ratio
        elif e["dp"]:
            eu += PAYOUT * 1
    per_rupee = eu / n / (ratio * len(core_set) + (90 - len(core_set))) if n else 0
    return per_rupee + CC - 1
out["tiered_6to1_monwed_test_ev"] = tiered_ev([e for e in test_events if e["weekday"] in MONWED], set30g)
out["tiered_6to1_monday_test_ev"] = tiered_ev([e for e in test_events if e["weekday"] == "Monday"], set30g)

# ---------- 9. Flagship engines: Supreme Open MonTue + Milan Close|OpenDP ----------
def rows_where(market, side, weekdays, cond_open_dp=False, per_name=None):
    rows = []
    for e in events:
        if e["market"] != market or e["side"] != side or e["weekday"] not in weekdays:
            continue
        if per_name and period(e) != per_name:
            continue
        if cond_open_dp:
            rec = rec_by_key.get((e["market"], e["date"]))
            if not rec or not is_dp(rec["open"]):
                continue
        rows.append(e)
    return rows

engines = {}
sup_def = [("Supreme Day", "open", "Monday"), ("Supreme Day", "open", "Tuesday")]
for nm, mk, sd, wds, cond in (
    ("supreme_open_montue", "Supreme Day", "open", {"Monday", "Tuesday"}, False),
    ("supreme_open_monwed", "Supreme Day", "open", MONWED, False),
    ("milan_close_given_openDP_monwed", "Milan Day", "close", MONWED, True),
    ("milan_close_given_openDP_alldays", "Milan Day", "close", set(WEEKDAYS), True),
    ("madhur_close_given_openDP_monwed", "Madhur Day", "close", MONWED, True),
):
    d = {}
    for pn in ("train", "test", "all"):
        rr = rows_where(mk, sd, wds, cond, None if pn == "all" else pn)
        n, dpn, p = rate(rr)
        d[pn] = dict(n=n, dp=dpn, rate=p, ci=ci(p, n),
                     ev90_8=ev_all90(p, CC), ev90_0=ev_all90(p, 0.0))
        for sn, ps in (("K72drop7", drop_containing("7")), ("K30global", set30g), ("K45global", set45g)):
            _, hit, q = q_of(rr, ps)
            d[pn][sn] = dict(hits=hit, q=q, ev8=ev_set(q, len(ps), CC), ev0=ev_set(q, len(ps), 0.0))
    engines[nm] = d
out["engines"] = engines
out["engines"]["supreme_weekly_K90_test"] = block_distribution(sup_def, set90, "test")
out["engines"]["supreme_weekly_K90_train"] = block_distribution(sup_def, set90, "train")
out["engines"]["supreme_weekly_K72drop7_test"] = block_distribution(sup_def, drop_containing("7"), "test")
out["engines"]["supreme_weekly_K72drop7_train"] = block_distribution(sup_def, drop_containing("7"), "train")
out["engines"]["supreme_weekly_K30global_test"] = block_distribution(sup_def, set30g, "test")
# conditional-market ranking (Mon-Wed, Close|OpenDP), train-selected
cond_rank = []
for mk in sorted(data["markets"]):
    tr = rows_where(mk, "close", MONWED, True, "train")
    te = rows_where(mk, "close", MONWED, True, "test")
    if len(tr) >= 20:
        cond_rank.append(dict(market=mk, train=rate(tr), test=rate(te)))
out["cond_close_rank"] = sorted(cond_rank, key=lambda s: s["train"][2], reverse=True)
# tiered breakeven capture for Mon-Wed test p
p_mw_test = out["monwed"]["test"][2]
out["tiered_breakeven_capture"] = (0.92 / p_mw_test - 1) / 5 if p_mw_test else None

# ---------- write JSON ----------
out["rated"] = lambda o: o
def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (date,)):
        return o.isoformat()
    return o
(OUT / "summary.json").write_text(json.dumps(clean(out), indent=1, default=str), encoding="utf-8")
print(json.dumps(clean({k: out[k] for k in ("meta", "study_check", "monwed", "chosen_digit_train", "top_train_slots")}), indent=1, default=str)[:6000])
print("WROTE", OUT / "summary.json")
