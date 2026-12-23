"""Exploratory small changes to the original 20, plus original-archive sensitivity."""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from exact_features import build, load
from exact_score import candidates, interval


def limited(base, challenger, cap):
    """Retain at least 20-cap original panels. Only replace where lists differ."""
    keep = base < 20
    wanted = challenger < 20
    add = wanted & ~keep
    remove = keep & ~wanted
    best = np.argsort(np.argsort(np.where(add, challenger, 100), axis=1), axis=1)
    worst = np.argsort(np.argsort(np.where(remove, -challenger, 100), axis=1), axis=1)
    return (keep & ~(remove & (worst < cap))) | (add & (best < cap))


def compare(panels, replay, stage, short=False, search=None):
    keys, labels, blocked, f = build(panels, replay, stage)
    days, markets = np.array(keys).T
    months = np.array([d[:7] for d in days])
    idx = np.arange(len(days))
    base = f["rank"]
    original = base[idx, labels] < 20
    hits = {"production": original}
    for k, rank in candidates(f, labels, blocked, months):
        if search is not None and k != "production":
            search[stage, k] = blocks(days, (rank[idx, labels] < 20).astype(int)-original)
        if k not in ("avoid15", "avoid30", "digits30", "patterns", "digits", "rotation",
                     "history", "all", "stack", "rotationBlend"):
            continue
        hits[k] = rank[idx, labels] < 20
        if k == "rotationBlend":
            continue
        for cap in (1, 2):
            mask = limited(base, rank, cap)
            assert np.all(mask.sum(1) == 20) and not np.any(mask & blocked)
            assert np.all((mask & (base < 20)).sum(1) >= 20-cap)
            hits[f"{k}_{cap}"] = mask[idx, labels]
            if search is not None:
                search[stage, f"{k}_{cap}"] = blocks(days, mask[idx, labels].astype(int)-original)
    windows = {"2024":("2024","2025"), "2025":("2025","2026"),
               "both":("2025","2027"),
               "2026":("2026","2027"), "janAug":("2026","2026-09"),
               "recent":("2026-09","2027"), "december":("2026-12","2027")}
    result = {}
    for name, (start, end) in windows.items():
        if short and name not in ("recent","december"):
            continue
        mask = (days >= start) & (days < end)
        scores = {}
        for k, hit in hits.items():
            delta = hit[mask].astype(int)-original[mask]
            scores[k] = dict(hits=int(hit[mask].sum()), wins=int((delta > 0).sum()),
                             losses=int((delta < 0).sum()))
            if name in ("2026", "both"):
                scores[k]["interval"] = interval(days[mask], delta)
                scores[k]["months"] = {m:int(delta[months[mask] == m].sum()) for m in np.unique(months[mask])}
                scores[k]["markets"] = {m:int(delta[markets[mask] == m].sum()) for m in np.unique(markets[mask])}
        result[name] = scores
    return result


def blocks(days, delta):
    # Synchronized four-week blocks across markets, stages and candidate lists.
    first = date(2024, 12, 30).toordinal()
    use = days >= "2025"
    group = [(date.fromisoformat(d).toordinal()-first)//28 for d in days[use]]
    return np.bincount(group, weights=delta[use], minlength=26)


def sensitivity(search):
    """Exploratory max statistic under a joint symmetric block-difference null."""
    totals = np.column_stack(list(search.values()))
    scaled = totals / np.maximum(1, np.linalg.norm(totals, axis=0))
    observed = scaled.sum(0)
    rng = np.random.default_rng(827)
    signs = rng.choice([-1., 1.], size=(50000, len(totals)))
    maximum = np.max(signs @ scaled, axis=1)
    tests = {}
    for key in [("open", "history_1"), ("close", "rotation_2"), ("after", "rotation_2")]:
        stat = observed[list(search).index(key)]
        tests[key[0]] = dict(method=key[1], statistic=float(stat),
                             adjusted=float((1+(maximum >= stat-1e-12).sum())/(1+len(signs))))
    return dict(comparisons=len(search), blocks=len(totals), tests=tests)


if __name__ == "__main__":
    split = sys.argv.index("--recent")
    panels, replay, _ = load(sys.argv[1], sys.argv[2:split])
    original = [json.loads(line) for path in sys.argv[split+1:]
                for line in Path(path).read_text(encoding="utf-8-sig").splitlines()]
    recent = {(r["day"], r["market"]): r for r in original}
    assert len(original) == len(recent) and set(recent) == {k for k in replay if k[0] >= "2026-09-01"}
    for key in recent:
        assert set(recent[key]) == set(replay[key])
    # Only substitute the production predictions. Preserve prior data for research features.
    result = {}
    search = {}
    with threadpool_limits(limits=1):
        for stage, expected in zip(("open","close","after"), (83,70,75)):
            result[stage] = compare(panels, replay, stage, search=search)
            alternate = compare(panels, replay | recent, stage, True)
            assert alternate["recent"]["production"]["hits"] == expected
            result[stage]["originalArchive"] = alternate
        result["searchSensitivity"] = sensitivity(search)
    print(json.dumps(result, indent=2, allow_nan=False))
