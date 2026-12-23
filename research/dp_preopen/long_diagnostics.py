"""Exploratory decomposition after selection. No second winner selection."""
import json
import sys

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from threadpoolctl import threadpool_limits

from long_features import exhaustion, load_extended, rolling_rates, rotation
from cadence import context
from long_score import metrics, peer_fit, scaled
from peer_check import block_check
from score import ridge


def diagnose(rows, panels, side, peer_inputs):
    outcomes = np.array([r["outcomes"][side] for r in rows])
    valid = outcomes != 1
    y = (outcomes[valid] == 2).astype(int)
    market = np.array([r["market"] for r in rows])[valid]
    days = np.array([r["day"] for r in rows])[valid]
    month = np.array([d[:7] for d in days])
    p = np.array([r["features"][side][0] for r in rows])[valid]
    parts = {}
    rates, support = rolling_rates(rows, panels, side, parts)
    base = rates["trailing2"][valid]
    models = {k:v[valid] for k,v in parts.items()}
    models.update(production=p, twoYears=base, threeYears=rates["trailing3"][valid],
                  average=(p+base)/2)
    peers = [a[valid] for a in peer_inputs]
    sunday = ((days.astype("datetime64[D]").astype(int)+3) % 7 == 6)[:, None]
    x, hits = exhaustion(rows, panels, side)
    x, hits = x[valid], hits[valid]
    r = rotation(rows, side)[valid]
    features = {"saturation": x[:, :21], "run": x[:, 21:], "exhaustion":x,
                "cohort":r[:, :-2], "leadLag":r[:, -2:], "rotation":r,
                "all":np.column_stack([x,r])}
    # A direct avoidance hypothesis reduces mass for recently seen panels of either type.
    dp_available = 1-.5*x[:, 7]
    sp_available = 1-.5*x[:, 8]
    models["avoidRecent"] = base*dp_available/(base*dp_available+(1-base)*sp_available)
    for m in np.unique(month[month >= "2025-01"]):
        train, test = month < m, month == m
        models.setdefault("experimental", np.full(len(p), np.nan))[test] = peer_fit(peers, sunday, y, p, train, test)
        for k, a in features.items():
            q = ridge(y, base, scaled(a, train), 5000, train, test)
            models.setdefault(k, np.full(len(y), np.nan))[test] = q
        # Shallow interactions refit at year start to limit repeated split searches.
        if m.endswith("-01"):
            tree = HistGradientBoostingRegressor(max_iter=30, learning_rate=.025, max_leaf_nodes=4,
                                                 min_samples_leaf=200, l2_regularization=500,
                                                 early_stopping=False, random_state=82)
            tree.fit(features["all"][train], y[train]-base[train])
        models.setdefault("trees", np.full(len(y), np.nan))[test] = np.clip(
            base[test]+tree.predict(features["all"][test]), .01, .99)
    results = {}
    later = days >= "2025"
    for label, mask in [("2025", later & (days < "2026")), ("2026", days >= "2026"),
                        ("both", later), ("fullTwoYears", later & support["trailing2"][valid]),
                        ("originalWindow", days >= "2026-05")]:
        results[label] = {k: metrics(days[mask], y[mask], q[mask]) for k,q in models.items()}
    mask = later
    gains = (p-y)**2 - (base-y)**2
    results["byMarket"] = {m:dict(n=int((mask & (market == m)).sum()),
                                  gain=float(gains[mask & (market == m)].mean()))
                           for m in np.unique(market[mask])}
    results["blockInterval"] = block_check(days[mask], y[mask], p[mask], base[mask])
    results["exploratoryIntervals"] = {}
    for k in ["threeYears", "cohort", "rotation", "run"]:
        results["exploratoryIntervals"][k] = {
            ref: block_check(days[mask], y[mask], models[ref][mask], models[k][mask])
            for ref in ["production", "experimental", "twoYears"]}
    results["recurrence"] = {}
    for k in [0, 1]:
        group = mask & (y == k)
        # Paired binary difference, using zero as the common reference outcome.
        near, far = hits[group].astype(float).T
        results["recurrence"][("SP","DP")[k]] = dict(
            recent=float(near.mean()), distant=float(far.mean()),
            difference=float((near-far).mean()),
            interval=block_check(days[group], np.zeros(len(near)), near, far))
    return results


if __name__ == "__main__":
    data, panels = load_extended(sys.argv[1], sys.argv[2:])
    peers = [a[:, [2, 3, 6, 7]] for a in context(data, range(7)).values()]
    with threadpool_limits(limits=1):
        print(json.dumps({s: diagnose(data, panels, i, peers) for i,s in enumerate(["Open","Close"])},
                         indent=2, allow_nan=False))
