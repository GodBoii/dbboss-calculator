"""Forecast residual persistence, balancing and rotation without same-day outcomes."""
import json
import sys
from datetime import date, timedelta

import numpy as np
from scipy.special import softmax
from threadpoolctl import threadpool_limits

from score import gains, load, logloss, metrics, ridge


def period(day, name):
    if name == "rolling":
        return [day-timedelta(days=k) for k in (0, 7, 28)]
    if name in ("week", "thursday") or isinstance(name, int):
        anchor = {"week": 0, "thursday": 3}.get(name, name)
        start = day - timedelta(days=(day.weekday()-anchor) % 7)
        return [start, start-timedelta(days=7)]
    anchor = 1 if name == "month" else 15
    start = day.replace(day=anchor)
    if start > day:
        start = (day.replace(day=1)-timedelta(days=1)).replace(day=anchor)
    previous = (start.replace(day=1)-timedelta(days=1)).replace(day=anchor)
    return [start, previous]


def context(rows, anchors=None):
    first = date.fromisoformat(rows[0]["day"])
    dates = [date.fromisoformat(r["day"]) for r in rows]
    days = np.array([(d-first).days for d in dates])
    _, market = np.unique([r["market"] for r in rows], return_inverse=True)
    market = market.ravel()
    y = np.array([r["outcomes"] for r in rows])
    p = np.array([r["features"] for r in rows])[:, :, 0]
    valid = y != 1
    data = np.zeros((days.max()+2, market.max()+1, 2, 2))
    data[days+1, market, :, 0] = ((y == 2)-p)*valid
    data[days+1, market, :, 1] = valid
    # Prefix at day d contains only outcomes dated strictly before d.
    history = data.cumsum(axis=0)
    pool = history.sum(axis=1)
    features = {}
    periods = ("week", "month", "thursday", "fifteenth", "rolling") if anchors is None else anchors
    for k in periods:
        starts = np.array([[max(0, (a-first).days) for a in period(d, k)] for d in dates]).T
        windows = [(days, starts[1]), (days, starts[2])] if k == "rolling" else [
            (days, starts[0]), (starts[0], starts[1])]
        parts = []
        for end, start in windows:
            own = history[end, market] - history[start, market]
            peers = pool[end] - pool[start] - own
            for stats, prior in [(own, 8), (peers, 80)]:
                parts.append(stats[:, :, 0] / (stats[:, :, 1] + prior))
        features[k] = np.column_stack(parts)
    if anchors is None:
        features["combined"] = np.column_stack([features[k] for k in ("week", "month", "rolling")])
    return features


def predict(month, sunday, x, y, p):
    out = {"production": p}
    costs = np.zeros(5)
    for m in np.unique(month[month >= "2025-11"]):
        train, test = month < m, month == m
        models = {"intercept": ridge(y, p, sunday[:, :0], 0, train, test),
                  "sunday": ridge(y, p, sunday, 30, train, test)}
        for k, a in x.items():
            z = (a-a[train].mean(0)) / np.maximum(a[train].std(0), 1e-6)
            models[k] = ridge(y, p, np.clip(z, -4, 4), 6000 if k == "combined" else 2500, train, test)
        # Discount losses by half each month. No within-month outcome enters the blend.
        group = np.vstack([p[test], models["week"], models["month"], models["rolling"], models["sunday"]])
        models["adaptive"] = softmax(-costs) @ group
        costs = .5 * costs + logloss(y[test], group).sum(1)
        for k, values in models.items():
            out.setdefault(k, np.full(len(p), np.nan))[test] = values
    return out


def run(rows, features, side):
    valid = np.array([r["outcomes"][side] != 1 for r in rows])
    data = [r for r, ok in zip(rows, valid) if ok]
    days = np.array([r["day"] for r in data])
    market = np.array([r["market"] for r in data])
    y = np.array([int(r["outcomes"][side] == 2) for r in data])
    p = np.array([r["features"][side][0] for r in data])
    month = np.array([d[:7] for d in days])
    sunday = np.array([date.fromisoformat(d).weekday() == 6 for d in days])[:, None]
    models = predict(month, sunday, {k: a[valid] for k, a in features.items()}, y, p)

    def score(mask):
        return {k: metrics(days[mask], y[mask], q[mask]) for k, q in models.items()}

    selection = score((month >= "2026-05") & (month <= "2026-07"))
    pick = min([*features, "adaptive"], key=lambda k: selection[k]["brier"])
    mask = (month >= "2026-08") & (month <= "2026-11")
    audit = score(mask)
    december = score(month == "2026-12")
    paired = {k: gains(days[mask], market[mask], y[mask], p[mask], q[mask])
              for k, q in models.items() if k != "production"}
    a, b = audit[pick], audit["production"]
    passed = (selection[pick]["brier"] < selection["production"]["brier"]
              and paired[pick]["interval"][0] > 0 and a["logloss"] < b["logloss"]
              and a["ap"] > b["ap"] and a["top5"] >= b["top5"]
              and december[pick]["logloss"] <= december["production"]["logloss"])
    return dict(pick=pick, passed=passed, selection=selection, audit=audit, december=december, paired=paired)


if __name__ == "__main__":
    rows = load(sys.argv[1:])
    features = context(rows)
    with threadpool_limits(limits=1):
        print(json.dumps({s: run(rows, features, i) for i, s in enumerate(["Open", "Close"])},
                         indent=2, allow_nan=False))
