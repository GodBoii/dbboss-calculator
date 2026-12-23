"""Causal features for history length, calendar seasonality and market rotation."""
import csv
import json
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

import numpy as np


def load_extended(source, paths):
    with open(source, encoding="utf-8-sig") as f:
        records = list(csv.reader(f))
    panels = {(d, m): (a, b) for d, m, a, b in records}
    assert len(records) == len(panels) == 27417
    rows = [json.loads(s) for path in paths for s in Path(path).read_text(encoding="utf-8-sig").splitlines()]
    rows.sort(key=lambda r: (r["day"], r["market"]))
    keys = [(r["day"], r["market"]) for r in rows]
    expected = set()
    prior = defaultdict(list)
    for d, m in sorted(panels):
        if d >= "2020-01-01" and len(prior[m]) >= 180:
            # Every eligible market has 180 records inside 28 months in these archives.
            expected.add((d, m))
        prior[m].append(d)
    assert len(set(keys)) == len(rows) and set(keys) == expected, (len(keys), len(expected), len(expected-set(keys)))
    for r, key in zip(rows, keys):
        assert r["outcomes"] == [len(set(x)) for x in panels[key]]
        assert all(0 < x[0] < 1 for x in r["features"])
    return rows, panels


def rolling_rates(rows, panels, side, components=None):
    """Same estimator across all windows. Same-month uses prior years exclusively."""
    keys = sorted(panels)
    dates = np.array([d for d, _ in keys], dtype="datetime64[D]")
    markets = np.array([m for _, m in keys])
    kind = np.array([len(set(panels[k][side])) for k in keys])
    month = dates.astype("datetime64[M]").astype(int)
    dow = (dates.astype(int)+3) % 7
    obs = np.column_stack([kind == 2, kind != 1]).astype(int)
    # Count from inclusive start through the day before target, pooled and own.
    def counts(lo, hi, groups):
        result = np.zeros_like(obs)
        for g in np.unique(groups):
            ids = np.flatnonzero(groups == g)
            d = dates[ids]
            prefix = np.vstack([np.zeros(2, dtype=int), obs[ids].cumsum(0)])
            result[ids] = prefix[d.searchsorted(hi[ids])] - prefix[d.searchsorted(lo[ids])]
        return result

    def rate(c, center, strength):
        return (c[:, 0]+center*strength)/(c[:, 1]+strength)

    _, mid = np.unique(markets, return_inverse=True)
    mid = mid.ravel()
    positions = {k: i for i, k in enumerate(keys)}
    idx = np.array([positions[r["day"], r["market"]] for r in rows])
    start = dates.astype("datetime64[M]").astype("datetime64[D]")
    first = np.array([dates[mid == m].min() for m in range(mid.max()+1)])[mid]
    forecasts, support = {}, {}
    for years in [1, 2, 3, 4, 5, 6, 0]:
        prior_start = (month-12*years).astype("datetime64[M]").astype("datetime64[D]")
        next_month = (month-12*years+1).astype("datetime64[M]").astype("datetime64[D]")
        for seasonal in [False, True]:
            label = ("sameMonth" if seasonal else "trailing") + (str(years) if years else "All")
            groups = month % 12 if seasonal else np.zeros(len(keys), dtype=int)
            hi = start if seasonal else dates
            lo = prior_start if seasonal else np.minimum(prior_start+(dates-start), next_month-1)
            if years == 0:
                lo = np.full_like(dates, dates.min())
            pool = counts(lo, hi, groups)
            weekday = counts(lo, hi, 7*groups+dow)
            own = counts(lo, hi, 100*groups+mid)
            base = rate(pool, .25, 100)
            day = rate(weekday, base, 120)
            local = rate(own, base, 250)
            if components is not None and years == 2 and not seasonal:
                components.update(pool=base[idx], weekday=day[idx], local=local[idx])
            forecasts[label] = np.clip(day + .5*(local-base), .01, .99)[idx]
            if years:
                support[label] = ((first <= lo+7) & (own[:, 1] >= years*(10 if seasonal else 180)))[idx]
    return forecasts, support


def exhaustion(rows, panels, side):
    histories = defaultdict(list)
    for k in sorted(panels):
        histories[k[1]].append((k[0], panels[k][side]))
    vectors, repeats = {}, {}
    for m, records in histories.items():
        past, kinds, seen = [], [], {}
        recent_hits = []
        for d, panel in records:
            kind = len(set(panel))
            if d >= "2020-01-01" and len(past) >= 180:
                v = []
                for n in (7, 30, 90):
                    window = past[-n:]
                    digits = Counter("".join(window))
                    doubles = [a for a in window if len(set(a)) == 2]
                    repeated = Counter(next(c for c in a if a.count(c) == 2) for a in doubles)
                    v.extend([len(set(doubles))/90, len({a for a in window if len(set(a)) == 3})/120,
                              len(set(window))/n, len(doubles)/n, len(repeated),
                              sum(x*x for x in repeated.values())/(len(doubles)+1)**2,
                              sum(x*x for x in digits.values())/(3*n)**2])
                last = past[-1]
                v.extend([int(kinds[-1] == 2), min(30, next((i for i, k in enumerate(reversed(kinds)) if k == 2), 30)),
                          past[-31:-1].count(last), sum(recent_hits[-30:])/30,
                          len(set(last) & set(past[-2]))])
                vectors[d, m] = v
                # Outcome diagnostic only. Never passed into a model.
                repeats[d, m] = [panel in past[-30:], panel in past[-90:-60]]
            recent_hits.append(len(past)-seen.get(panel, -1000) <= 30)
            seen[panel] = len(past)
            past.append(panel)
            kinds.append(kind)
    keys = [(r["day"], r["market"]) for r in rows]
    return np.array([vectors[k] for k in keys]), np.array([repeats[k] for k in keys])


def rotation(rows, side):
    """Learn lagged relationships from finished days, using zero for missing residuals."""
    days = np.array([date.fromisoformat(r["day"]).toordinal() for r in rows])
    days -= days.min()
    names, market = np.unique([r["market"] for r in rows], return_inverse=True)
    market = market.ravel()
    night = np.array(["Night" in n or n == "Main Bazar" for n in names])
    valid = np.array([r["outcomes"][side] != 1 for r in rows])
    e = np.array([(r["outcomes"][side] == 2)-r["features"][side][0] for r in rows])
    obs = np.zeros((days.max()+1, len(names), 2))
    obs[days, market] = np.column_stack([e*valid, valid])
    prefix = np.concatenate([np.zeros_like(obs[:1]), obs.cumsum(0)])
    parts = []
    own = np.eye(len(names), dtype=bool)[market]
    same = (night[market, None] == night[None, :]) & ~own
    for n in (1, 3, 7, 28, 84):
        w = prefix[days]-prefix[np.maximum(0, days-n)]
        def mean(mask):
            stats = (w*mask[:, :, None]).sum(1)
            return stats[:, 0]/(stats[:, 1]+3)
        local, cohort, other = mean(own), mean(same), mean(~(own | same))
        parts.extend([local-cohort, cohort-other, local*cohort, cohort*other])
    for lag in (1, 7):
        edge = np.zeros((len(names), len(names)))
        z = np.zeros(obs.shape[:2])
        for i in range(lag, len(obs)):
            prev = obs[i-lag, :, 0]
            z[i] = edge @ prev
            edge = .997*edge + np.outer(obs[i, :, 0], prev)
            np.fill_diagonal(edge, 0)
        parts.append(z[days, market])
    return np.column_stack(parts)
