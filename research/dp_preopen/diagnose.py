"""Post-hoc calendar diagnostics. Never used for candidate selection."""
import json
import sys
from datetime import date

import numpy as np
from threadpoolctl import threadpool_limits

from score import forecasts, gains, load, ridge


def within_date(days, y, p):
    # Center both outcome and prediction within date. Daily means are for scoring only.
    _, groups = np.unique(days, return_inverse=True)
    groups = groups.ravel()
    residual = p - y
    means = np.bincount(groups, weights=residual) / np.bincount(groups)
    return float(np.mean((residual - means[groups]) ** 2))


def compare(rows, side):
    data = [r for r in rows if r["outcomes"][side] != 1]
    days = np.array([r["day"] for r in data])
    months = np.array([d[:7] for d in days])
    markets = np.array([r["market"] for r in data])
    x = np.array([r["features"] for r in data])[:, [side, 1-side]]
    y = np.array([int(r["outcomes"][side] == 2) for r in data])
    dow = np.array([date.fromisoformat(d).weekday() for d in days])
    prod = x[:, 0, 0]
    models = forecasts(months, dow, markets, x, y)
    # Two ablations to separate calendar effects from market identity.
    models["weekday"] = np.full(len(days), np.nan)
    models["sunday"] = np.full(len(days), np.nan)
    for m in np.unique(months[months >= "2026-05"]):
        train, test = months < m, months == m
        models["weekday"][test] = ridge(y, models["fixed"], dow[:, None] == np.arange(7),
                                         30, train, test)
        models["sunday"][test] = ridge(y, prod, (dow == 6)[:, None], 30, train, test)
    results = {}
    for name, first, last in [("selection", "2026-05", "2026-07"),
                              ("audit", "2026-08", "2026-11"), ("december", "2026-12", "2026-12")]:
        mask = (months >= first) & (months <= last)
        d, target, base = days[mask], y[mask], prod[mask]
        sunday = dow[mask] == 6
        results[name] = dict(sundays=int(sunday.sum()), dp=int(target[sunday].sum()),
                             sundayForecast=float(base[sunday].mean()),
                             flatDates=sum(int(np.ptp(base[d == day]) == 0) for day in np.unique(d)),
                             dates=len(np.unique(d)), comparisons={})
        for k in ["calendar", "weekday", "sunday", "slope", "shape", "joint", "trees", "blend"]:
            p = models[k][mask]
            delta = (base - target)**2 - (p - target)**2
            results[name]["comparisons"][k] = dict(
                gain=float(delta.mean()), sunday=float(delta[sunday].mean()),
                other=float(delta[~sunday].mean()),
                within=within_date(d, target, base) - within_date(d, target, p),
                interval=gains(d, markets[mask], target, base, p)["interval"])
    # Pool the three windows only as a sensitivity check after inspecting each.
    later = months >= "2026-05"
    results["pooledSundayCheck"] = {}
    for k, mask in [("all", later), ("sundaysOnly", later & (dow == 6))]:
        d, m, target, base = days[mask], markets[mask], y[mask], prod[mask]
        p = models["sunday"][mask]
        delta = (base-target)**2 - (p-target)**2
        omit = [float(delta[m != market].mean()) for market in np.unique(m)]
        results["pooledSundayCheck"][k] = dict(
            paired=gains(d, m, target, base, p), minimumWithoutOneMarket=min(omit),
            maximumWithoutOneMarket=max(omit), mean=float(p.mean()), production=float(base.mean()),
            actual=float(target.mean()), n=len(target))
    return results


if __name__ == "__main__":
    rows = load(sys.argv[1:])
    with threadpool_limits(limits=1):
        print(json.dumps({s: compare(rows, i) for i, s in enumerate(["Open", "Close"])},
                         allow_nan=False, indent=2))
