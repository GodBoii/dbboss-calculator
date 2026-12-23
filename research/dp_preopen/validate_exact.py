"""Frozen exact-panel validation. See VALIDATION_PLAN.md for cohorts and rules."""
import argparse
import csv
import json
from collections import Counter
from datetime import date
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from exact_features import INDEX, build, load
from exact_score import families, fit_scores, ranking
from exact_swaps import limited


def read_records(paths, panels, expected):
    rows = [json.loads(s) for path in paths for s in Path(path).read_text(encoding="utf-8-sig").splitlines()]
    replay = {(r["day"], r["market"]): r for r in rows}
    assert len(replay) == len(rows)
    assert set(replay) == {k for k in expected if any(p in INDEX for p in panels[k])}
    for k, r in replay.items():
        a, b = panels[k]
        assert [s in r for s in ("open", "close", "after")] == [a in INDEX, b in INDEX, b in INDEX]
    return replay


def cohorts(args):
    original, replay, complete = load(args.history, args.original)
    markets = {m for _, m in original}
    extra, counts, eligible = {}, Counter(), []
    with open("research/dp_only_v1/chart_rows.csv", encoding="utf-8-sig") as source:
        for row in csv.DictReader(source):
            d, m = row["date"], row["market"]
            if m not in markets:
                assert (d, m) not in extra
                extra[d, m] = row["open"], row["close"]
    for d, m in sorted(extra):
        if d >= "2025" and counts[m] >= 180:
            eligible.append((d, m))
        counts[m] += 1
    assert len(counts) == 8
    external = read_records(args.transfer, extra, eligible)
    extension = json.loads(Path(args.extension).read_text(encoding="utf-8-sig"))
    later = {(d, m):(a, b) for d, m, a, b in extension["rows"]}
    assert len(later) == len(extension["rows"])
    assert all("2026-12-17" < d <= "2026-12-22" and m in markets for d, m in later)
    future = read_records([args.later], later, later)
    groups = [(original | later, replay | future)]
    for m in sorted(counts):
        # Isolate each external market. Never add held-out peers to the training pool.
        groups.append((original | {k:v for k,v in extra.items() if k[1] == m},
                       {k:v for k,v in external.items() if k[1] == m}))
    return groups, [complete, eligible, sorted(later)], extension["audit"]


def guarded(base, rank, cap, second=None):
    keep = base < 20
    add = ~keep & (rank < 20)
    remove = keep & (rank >= 20)
    if second is None:
        remove &= base >= 10
    else:
        add &= second < 30
        remove &= second >= 30
    n = np.minimum(cap, np.minimum(add.sum(1), remove.sum(1)))[:, None]
    add_order = np.argsort(np.argsort(np.where(add, rank, 100), axis=1), axis=1)
    drop_order = np.argsort(np.argsort(np.where(remove, -rank, 100), axis=1), axis=1)
    return (keep & ~(drop_order < n)) | (add_order < n)


def predict(stage, groups):
    batches = [build(panels, replay, stage) for panels, replay in groups]
    keys = sum((b[0] for b in batches), [])
    dates, markets = np.array(keys).T
    y, blocked = (np.concatenate([b[j] for b in batches]) for j in (1, 2))
    f = {k:np.concatenate([b[3][k] for b in batches]) for k in batches[0][3]}
    original = np.arange(len(keys)) < len(batches[0][0])
    train = original & (dates <= "2026-12-17")
    months = np.array([d[:7] for d in dates])
    base = f["rank"]
    inputs = families(f)
    first, second, cap = ("history", "rotation", 1) if stage == "open" else ("rotation", "history", 2)
    a, b, c = [ranking(fit_scores(inputs[k], y, blocked, months, train), blocked, base)
               for k in (first, second, "patterns")]
    masks = dict(production=base < 20, frozen=limited(base, a, cap),
                 protected=guarded(base, a, cap), consensus=guarded(base, a, cap, b),
                 weighted=limited(base, ranking(-(2*a+b+c), blocked, base), cap))
    hits, changes = {}, {}
    for k, mask in masks.items():
        assert np.all(mask.sum(1) == 20) and not (mask & blocked).any()
        changes[k] = (mask & (base >= 20)).sum(1)
        assert np.all(changes[k] <= cap)
        hits[k] = mask[np.arange(len(y)), y].astype(int)
    return dates, markets, train, original, hits, changes


def interval(days, delta):
    week = np.array([(date.fromisoformat(d).toordinal()-1)//7 for d in days])
    group = week-week.min()
    counts, sums = np.bincount(group), np.bincount(group, weights=delta)
    n = len(counts)
    starts = np.random.default_rng(822).integers(n, size=(50000, (n+3)//4))
    idx = (starts[:, :, None]+np.arange(4)).reshape(len(starts), -1)[:, :n] % n
    values = sums[idx].sum(1)/counts[idx].sum(1)
    return np.quantile(values, [.025/24, 1-.025/24]).tolist()


def evaluate(stage, groups, coverage):
    days, market, train, original, hits, changes = predict(stage, groups)
    later = original & ~train
    output = {}
    for label, mask in {
        "historical":train & (days >= "2025"), "transfer":~original,
        "transfer2025":~original & (days < "2026"), "transfer2026":~original & (days >= "2026"),
        "extension":later, "dec18to20":later & (days <= "2026-12-20"),
        "dec21to22":later & (days > "2026-12-20"),
    }.items():
        results = {}
        for name, values in hits.items():
            detail = dict(hits=int(values[mask].sum()), swaps=int(changes[name][mask].sum()))
            for ref in ("production", "frozen"):
                if ref == name or name == "production":
                    continue
                diff = (values-hits[ref])[mask]
                summary = dict(wins=int((diff > 0).sum()), losses=int((diff < 0).sum()), net=int(diff.sum()))
                if label == "transfer":
                    summary["interval"] = interval(days[mask], diff)
                    summary["markets"] = {m:int(diff[market[mask] == m].sum()) for m in np.unique(market[mask])}
                if label == "extension":
                    summary["changedHits"] = [[d, m, int(v)] for d,m,v in zip(days[mask], market[mask], diff) if v]
                detail[ref] = summary
            results[name] = detail
        output[label] = dict(dp=int(mask.sum()), scores=results)
    saved = json.loads(Path(__file__).with_name("exact_swaps.json").read_text())[stage]["both"]
    for k, old in [("production","production"), ("frozen","history_1" if stage == "open" else "rotation_2")]:
        assert output["historical"]["scores"][k]["hits"] == saved[old]["hits"]
    assert output["transfer"]["dp"] <= len(coverage[1])
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("history", "extension", "later"):
        parser.add_argument("--"+name, required=True)
    for name in ("original", "transfer"):
        parser.add_argument("--"+name, required=True, nargs="+")
    groups, coverage, audit = cohorts(parser.parse_args())
    with threadpool_limits(limits=1):
        report = {s:evaluate(s, groups, coverage) for s in ("open","close","after")}
    report["coverage"] = dict(transfer=len(coverage[1]), byMarket=Counter(m for d,m in coverage[1]),
                              byDate=Counter(d for d,m in coverage[2]), audit=audit)
    print(json.dumps(report, indent=2, allow_nan=False))
