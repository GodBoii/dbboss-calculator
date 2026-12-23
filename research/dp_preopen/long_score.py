"""Matched long-history replay. Run with history CSV followed by long JSONL shards."""
import json
import sys

import numpy as np
from sklearn.metrics import average_precision_score
from threadpoolctl import threadpool_limits

from cadence import context
from long_features import exhaustion, load_extended, rolling_rates, rotation
from peer_check import block_check
from score import logloss, ridge


def scaled(x, train):
    past = x[train]
    return np.clip((x-past.mean(0))/np.maximum(past.std(0), 1e-6), -4, 4)


def peer_fit(peers, sunday, y, p, train, test):
    return np.mean([ridge(y, p, np.column_stack([sunday, scaled(a, train)]),
                          [30]+[2500]*4, train, test) for a in peers], axis=0)


def walk(days, y, p, peers, features):
    month = days.astype("datetime64[M]").astype(int)
    sunday = ((days.astype(int)+3) % 7 == 6)[:, None]
    output = {"production": p}
    for m in np.unique(month[days >= np.datetime64("2022-01-01")]):
        train, test = month < m, month == m
        for years in [0, 1, 2, 3, 4, 5, 6]:
            mask = train if not years else train & (month >= m-12*years)
            name = f"fit{years}" if years else "experimental"
            q = peer_fit(peers, sunday, y, p, mask, test)
            output.setdefault(name, np.full(len(p), np.nan))[test] = q
        for k, a in features.items():
            z = scaled(a, train)
            penalty = 3500 if a.shape[1] <= 30 else 7500
            q = ridge(y, p, np.column_stack([sunday, z]), [30]+[penalty]*z.shape[1], train, test)
            output.setdefault(k, np.full(len(p), np.nan))[test] = q
    output["hybrid"] = (output["experimental"] + output["combined"])/2
    return output


def metrics(days, y, p):
    assert len(y) and np.all((p > 0) & (p < 1))
    _, idx = np.unique(days, return_inverse=True)
    idx = idx.ravel()
    hits, slots = 0., 0
    # Rows sorted by date. Split ties equally at the daily fifth position.
    cuts = np.r_[0, np.flatnonzero(np.diff(idx))+1, len(y)]
    for start, end in zip(cuts[:-1], cuts[1:]):
        if end-start < 5:
            continue
        a, b = p[start:end], y[start:end]
        cutoff = np.partition(a, -5)[-5]
        hits += b[a > cutoff].sum() + (5-(a > cutoff).sum())*b[a == cutoff].mean()
        slots += 5
    return dict(brier=float(np.mean((p-y)**2)), logloss=float(logloss(y, p).mean()),
                ap=float(average_precision_score(y, p)), top5=float(hits), slots=slots,
                calls=int((p > .5).sum()), correct=int(y[p > .5].sum()))


def evaluate(rows, panels, side, peer_inputs):
    labels = np.array([r["outcomes"][side] for r in rows])
    valid = labels != 1
    y = (labels[valid] == 2).astype(int)
    days = np.array([r["day"] for r in rows], dtype="datetime64[D]")[valid]
    market = np.array([r["market"] for r in rows])[valid]
    p = np.array([r["features"][side][0] for r in rows])[valid]
    rates, support = rolling_rates(rows, panels, side)
    exhaust, repeats = exhaustion(rows, panels, side)
    rot = rotation(rows, side)
    season = np.column_stack([rates["sameMonth"+k]-rates["trailing"+k] for k in ("1","3","6","All")])
    features = {"exhaustion": exhaust, "rotation": rot, "season": season,
                "combined": np.column_stack([exhaust, rot, season])}
    models = walk(days, y, p, [a[valid] for a in peer_inputs], {k:v[valid] for k,v in features.items()})
    models.update({k:v[valid] for k,v in rates.items()})
    year = days.astype("datetime64[Y]").astype(int)+1970
    december = days.astype("datetime64[M]").astype(int) % 12 == 11
    controls = ["production", "experimental"]

    def summarize(mask):
        selected = {k: metrics(days[mask], y[mask], q[mask]) for k, q in models.items()}
        return dict(n=int(mask.sum()), dp=int(y[mask].sum()), markets=np.unique(market[mask]).tolist(),
                    scores=selected)

    selection = summarize((year >= 2022) & (year <= 2024))
    pick = min([k for k in models if k not in controls], key=lambda k: selection["scores"][k]["brier"])
    result = dict(selection=selection, pick=pick, passed=True)
    for label in (2025, 2026):
        mask = year == label
        trial = summarize(mask)
        trial["paired"] = {}
        for ref in controls:
            a, b = trial["scores"][pick], trial["scores"][ref]
            bounds = block_check(days[mask].astype(str), y[mask], models[ref][mask], models[pick][mask])
            trial["paired"][ref] = dict(gain=b["brier"]-a["brier"], interval=bounds)
            result["passed"] &= (bounds[0] > 0 and a["brier"] < b["brier"] and a["logloss"] < b["logloss"]
                                 and a["ap"] >= b["ap"] and a["top5"] >= b["top5"])
        result[str(label)] = trial

    latest = year >= 2025
    strict = np.logical_and.reduce([s[valid] for s in support.values()])
    result["coverage"] = {k:int((latest & s[valid]).sum()) for k,s in support.items()}
    for label, mask in {"matched": latest, "sixYears": latest & strict,
                        "originalWindow": days >= np.datetime64("2026-05-01"),
                        "fullFitSix": (year == 2026) & strict,
                        "decembers": (year >= 2022) & december,
                        "december2026": (year == 2026) & december,
                        "decemberSixYears": (year >= 2022) & december & strict}.items():
        result[label] = summarize(mask)
    result["decemberByYear"] = {str(i): {k:float(np.mean((q[(year == i) & december]-y[(year == i) & december])**2))
                                        for k,q in models.items()} for i in range(2022, 2027)}
    result["yearly"] = {str(i): {k:float(np.mean((q[year == i]-y[year == i])**2))
                                 for k,q in models.items()} for i in range(2022, 2027)}
    result["recurrence"] = {}
    for kind in [0, 1]:
        mask = latest & (y == kind)
        near, distant = repeats[valid][mask].T
        result["recurrence"][("SP", "DP")[kind]] = dict(n=int(mask.sum()), recent=int(near.sum()),
                                                        distant=int(distant.sum()))
    return result


if __name__ == "__main__":
    rows, panels = load_extended(sys.argv[1], sys.argv[2:])
    peers = [a[:, [2, 3, 6, 7]] for a in context(rows, range(7)).values()]
    with threadpool_limits(limits=1):
        results = {s: evaluate(rows, panels, i, peers) for i,s in enumerate(["Open","Close"])}
    print(json.dumps(dict(n=len(rows), results=results), indent=2, allow_nan=False))
