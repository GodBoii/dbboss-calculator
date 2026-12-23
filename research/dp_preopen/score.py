"""Monthly walk-forward DP comparisons. See PROTOCOL.md for decision criteria."""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logit, softmax
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import average_precision_score
from threadpoolctl import threadpool_limits


def ridge(y, base, x, penalty, train, test):
    """Logistic adjustment to a fixed log-odds offset."""
    design = np.column_stack([np.ones(len(y)), x])
    a, b, target = design[train], logit(base[train]), y[train]
    weights = np.r_[50., np.broadcast_to(penalty, x.shape[1])]

    def objective(beta):
        z = b + a @ beta
        loss = np.sum(np.logaddexp(0, z) - target * z) + .5 * weights @ (beta ** 2)
        return loss, a.T @ (expit(z) - target) + weights * beta

    fit = minimize(objective, np.zeros(len(weights)), jac=True, method="L-BFGS-B")
    if not fit.success:
        raise RuntimeError(fit.message)
    return expit(logit(base[test]) + design[test] @ fit.x)


def logloss(y, p):
    return -np.where(y, np.log(p), np.log1p(-p))


def forecasts(month, weekday, market, features, y):
    prod = features[:, 0, 0]
    fixed = np.full(len(y), .25)
    calendar = np.column_stack([weekday[:, None] == np.arange(7),
                                market[:, None] == np.unique(market)])
    values = features.reshape(len(y), -1).copy()
    values[:, [0, 1, 8, 9]] = logit(values[:, [0, 1, 8, 9]])
    outputs = {"production": prod, "fixed": fixed}
    history = {}
    for m in np.unique(month[month >= "2026-01"]):
        train, test = month < m, month == m
        past = values[train]
        z = np.clip((values - past.mean(0)) / np.maximum(past.std(0), 1e-6), -4, 4)
        models = {"production": prod[test]}
        models["calendar"] = ridge(y, fixed, calendar, [30]*7 + [150]*(calendar.shape[1]-7), train, test)
        for name, size in [("intercept", 0), ("slope", 1), ("shape", 8), ("joint", 16)]:
            models[name] = ridge(y, prod, z[:, :size], 2500, train, test)
        tree = HistGradientBoostingRegressor(max_iter=20, learning_rate=.025, max_leaf_nodes=4,
                                             min_samples_leaf=150, l2_regularization=300,
                                             early_stopping=False, random_state=82)
        tree.fit(z[train], y[train] - prod[train])
        models["trees"] = np.clip(prod[test] + tree.predict(z[test]), .01, .99)
        # Fix the mixture for the entire month before admitting its labels.
        weights = softmax([-.5 * history.get(k, 0.) for k in models])
        blend = weights @ np.array(list(models.values()))
        for k, p in models.items():
            history[k] = history.get(k, 0.) + logloss(y[test], p).sum()
            if k != "production":
                outputs.setdefault(k, np.full(len(y), np.nan))[test] = p
        outputs.setdefault("blend", np.full(len(y), np.nan))[test] = blend
    return outputs


def daily_hits(days, y, p):
    hits = slots = 0
    for day in np.unique(days):
        a, b = p[days == day], y[days == day]
        if len(a) < 5:
            continue
        cutoff = np.partition(a, -5)[-5]
        hits += b[a > cutoff].sum() + (5 - (a > cutoff).sum()) * b[a == cutoff].mean()
        slots += 5
    return float(hits), slots


def metrics(days, y, p):
    assert np.all((p > 0) & (p < 1))
    hits, slots = daily_hits(days, y, p)
    return dict(brier=float(np.mean((p-y)**2)), logloss=float(logloss(y, p).mean()),
                ap=float(average_precision_score(y, p)), top5=hits, slots=slots,
                calls=int((p > .5).sum()), correct=int(y[p > .5].sum()),
                mean=float(p.mean()), maximum=float(p.max()))


def gains(days, markets, y, reference, candidate):
    diff = (reference-y)**2 - (candidate-y)**2
    weeks = np.array([date.fromisoformat(d).isocalendar()[:2] for d in days])
    _, idx = np.unique(weeks, axis=0, return_inverse=True)
    idx = idx.ravel()
    sizes, sums = np.bincount(idx), np.bincount(idx, weights=diff)
    draws = np.random.default_rng(82).integers(len(sums), size=(20000, len(sums)))
    sample = sums[draws].sum(1) / sizes[draws].sum(1)
    months = np.array([d[:7] for d in days])
    return dict(gain=float(diff.mean()), weeks=len(sizes),
                interval=np.quantile(sample, [.0125, .9875]).tolist(),
                months={k: float(diff[months == k].mean()) for k in np.unique(months)},
                markets={k: float(diff[markets == k].mean()) for k in np.unique(markets)})


def evaluate(rows, side):
    eligible = [r for r in rows if r["outcomes"][side] != 1]
    days = np.array([r["day"] for r in eligible])
    month = np.array([d[:7] for d in days])
    market = np.array([r["market"] for r in eligible])
    x = np.array([r["features"] for r in eligible])[:, [side, 1-side]]
    y = np.array([int(r["outcomes"][side] == 2) for r in eligible])
    dow = np.array([date.fromisoformat(d).weekday() for d in days])
    outputs = forecasts(month, dow, market, x, y)
    controls = ["production", "intercept"]
    candidates = [k for k in outputs if k not in controls + ["fixed"]]

    def score(mask):
        return dict(n=int(mask.sum()), dp=int(y[mask].sum()),
                    scores={k: metrics(days[mask], y[mask], p[mask]) for k, p in outputs.items()})

    selection = score((month >= "2026-05") & (month <= "2026-07"))
    s = selection["scores"]
    qualified = [k for k in candidates if all(s[k]["brier"] < s[c]["brier"] and
                 s[k]["ap"] > s[c]["ap"] for c in controls)]
    pick = min(qualified or candidates, key=lambda k: s[k]["brier"])
    mask = (month >= "2026-08") & (month <= "2026-11")
    audit, december = score(mask), score(month == "2026-12")
    a, d = audit["scores"], december["scores"]
    paired = {c: gains(days[mask], market[mask], y[mask], outputs[c][mask], outputs[pick][mask])
              for c in controls}
    passed = bool(qualified) and all(
        paired[c]["interval"][0] > 0 and a[pick]["logloss"] < a[c]["logloss"]
        and a[pick]["ap"] > a[c]["ap"] and a[pick]["top5"] >= a[c]["top5"]
        and d[pick]["logloss"] <= d[c]["logloss"] for c in controls)
    # Independent parity check with the existing timing audit, 1.0.82.
    recent = days >= "2026-09-01"
    parity = metrics(days[recent], y[recent], outputs["production"][recent])
    assert recent.sum() == [1247, 1248][side]
    assert round(parity["brier"], 6) == [.191351, .178805][side]
    return dict(selection=selection, qualified=qualified, pick=pick, audit=audit,
                december=december, paired=paired, passed=passed)


def load(paths):
    rows = [json.loads(line) for path in paths for line in Path(path).read_text(encoding="utf-8-sig").splitlines()]
    assert len(rows) == 6365, "Incomplete or unexpected archive replay"
    assert len(rows) == len({(r["day"], r["market"]) for r in rows})
    assert len({r["market"] for r in rows}) == 14
    for r in rows:
        assert "2025-07-01" <= r["day"] <= "2026-12-17"
        assert len(r["outcomes"]) == 2 and set(r["outcomes"]) <= {1, 2, 3}
        x = np.asarray(r["features"], dtype=float)
        assert x.shape == (2, 8) and np.isfinite(x).all()
        assert np.all((x[:, :2] > 0) & (x[:, :2] < 1))
    return sorted(rows, key=lambda r: (r["day"], r["market"]))


if __name__ == "__main__":
    data = load(sys.argv[1:])
    with threadpool_limits(limits=1):
        results = {name: evaluate(data, i) for i, name in enumerate(["Open", "Close"])}
    print(json.dumps(dict(rows=len(data), results=results), indent=2, allow_nan=False))
