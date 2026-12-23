"""Chronological selective DP screening. Run from the repository root."""

import argparse
import csv
import itertools
import json
from datetime import date, timedelta
from functools import lru_cache
from heapq import heappush, heapreplace
from pathlib import Path

import numpy as np
from close_interactions import archive
from fit_calendar import ledger
from scipy.stats import beta
from selective_features import STAGES, dp, inputs, samples, schedule
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

BOUNDARIES = [
    date.fromisoformat(x)
    for x in ["2023-01-01", "2025-01-01", "2026-01-01", "2026-07-01", "2026-12-23"]
]
PERIODS = ["train", "validate", "confirm", "audit"]
LIMIT = 1500


def split(days):
    return [(days >= a) & (days < b) for a, b in itertools.pairwise(BOUNDARIES)]


def bits(x):
    return int.from_bytes(np.packbits(x, bitorder="little").tobytes(), "little")


def unpack(mask, length):
    return np.unpackbits(
        np.frombuffer(mask.to_bytes((length + 7) // 8, "little"), dtype=np.uint8),
        bitorder="little",
    )[:length].astype(bool)


@lru_cache(maxsize=100000)
def wilson(h, n):
    z = 1.96
    p = h / n
    return (
        p + z * z / (2 * n) - z * (p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5
    ) / (1 + z * z / n)


def rules(x, names, y, parts, timed):
    train, validation, confirmation = map(bits, parts[:3])
    target = bits(y)
    columns = [bits(col) for col in x.T]
    use = [i for i, v in enumerate(columns) if (v & train).bit_count() >= 40]
    families = [name.split("=")[0] for name in names]
    peers = [s.startswith(("earlier ", "latest ")) for s in families]
    best = [[], [], []]
    counts = [0, 0, 0]

    def walk(start, indices, mask, has_peer):
        for loc in range(start, len(use)):
            i = use[loc]
            if any(families[i] == families[j] for j in indices):
                continue
            hit = mask & columns[i]
            n = hit.bit_count()
            if n < 40 or hit == mask:
                continue
            candidate = (*indices, i)
            included = has_peer or peers[i]
            size = len(indices)
            if not timed or included:
                counts[size] += 1
                score = wilson((hit & target).bit_count(), n)
                bucket = best[size]
                item = (score, n, candidate)
                if len(bucket) < LIMIT:
                    heappush(bucket, item)
                elif item > bucket[0]:
                    heapreplace(bucket, item)
            if size < 2:
                walk(loc + 1, candidate, hit, included)

    walk(0, (), train, False)
    finalists = []
    seen = set()
    for bucket in best:
        for _, _, ids in sorted(bucket, reverse=True):
            mask = columns[ids[0]]
            for i in ids[1:]:
                mask &= columns[i]
            prior = mask & (train | validation | confirmation)
            if prior in seen:
                continue
            seen.add(prior)
            windows = [mask & t for t in (train, validation, confirmation)]
            if windows[1].bit_count() < 20 or windows[2].bit_count() < 10:
                continue
            floor = min((target & v).bit_count() / v.bit_count() for v in windows)
            bound = wilson((prior & target).bit_count(), prior.bit_count())
            finalists.append((floor, bound, " & ".join(names[i] for i in ids), mask))
    finalists.sort(reverse=True)
    selected = {}
    if finalists:
        selected["rule"] = (finalists[0][2], unpack(finalists[0][3], len(y)))
    union = 0
    labels = []
    for floor, _, label, mask in finalists[:5]:
        if floor <= 0.5:
            break
        labels.append(label)
        union |= mask
    if labels:
        selected["union"] = (labels, unpack(union, len(y)))
    return selected, {
        "screened": counts,
        "finalists": len(finalists),
        "above_half": sum(int(t[0] > 0.5) for t in finalists),
    }


def threshold(scores, ref, calls):
    ordered = np.sort(scores[ref])[::-1]
    return float(ordered[calls - 1])


def models(x, y, parts):
    train, valid, confirm, _ = parts
    candidates = []
    for model in [
        LogisticRegression(C=0.03, max_iter=500),
        HistGradientBoostingClassifier(
            max_leaf_nodes=7,
            max_iter=80,
            learning_rate=0.05,
            min_samples_leaf=80,
            l2_regularization=8,
            early_stopping=False,
            random_state=42,
        ),
    ]:
        model.fit(x[train], y[train])
        scores = model.predict_proba(x)[:, 1]
        for weekly in (1, 2, 4):
            t = threshold(scores, valid, 52 * weekly)
            mask = scores >= t
            a, b = mask & valid, mask & confirm
            if b.sum() < 10:
                continue
            candidates.append(
                (
                    min(y[a].mean(), y[b].mean()),
                    int(a.sum() + b.sum()),
                    f"{type(model).__name__} >= {t:.9f}",
                    mask,
                )
            )
    return max(candidates, key=lambda item: item[:2])[2:]


def summary(days, y, mask, a, b):
    calls = days[mask]
    n = len(calls)
    if not n:
        return {"calls": 0, "hits": 0}
    h = int(y[mask].sum())
    weeks = np.array(
        [(v.toordinal() - 1) // 7 - (a.toordinal() - 1) // 7 for v in calls]
    )
    w = (b.toordinal() - 2) // 7 - (a.toordinal() - 1) // 7 + 1
    counts = np.bincount(weeks, minlength=w)
    hits = np.bincount(weeks, weights=y[mask], minlength=w)
    draws = np.random.default_rng(42).integers(w, size=(5000, w))
    den = counts[draws].sum(axis=1)
    rates = hits[draws].sum(axis=1) / np.maximum(den, 1)
    return {
        "calls": n,
        "hits": h,
        "precision": h / n,
        "weekly": 7 * n / (b - a).days,
        "active": len(set(weeks)),
        "weeks": w,
        "exact": [
            float(beta.ppf(0.025, h, n - h + 1)) if h else 0,
            float(beta.ppf(0.975, h + 1, n - h)) if h < n else 1,
        ],
        "adjusted_lower": float(beta.ppf(0.05 / 32, h, n - h + 1)) if h else 0,
        "week_lower": float(np.quantile(rates, 0.05 / 32)),
    }


def evaluate(rows, stage, timed):
    days = np.array([r[0] for r in rows])
    y = np.array([dp(r[2][int(stage != "Open")]) for r in rows])
    parts = split(days)
    vec = DictVectorizer(dtype=np.uint8, sparse=False)
    values = list(inputs(rows, stage, timed))
    vec.fit([v for v, t in zip(values, parts[0], strict=True) if t])
    x = vec.transform(values)
    policies, counts = rules(x, vec.get_feature_names_out(), y, parts, timed)
    policies["model"] = models(x, y, parts)
    return counts, {
        key: describe(days, y, label, mask) for key, (label, mask) in policies.items()
    }


def describe(days, y, label, mask):
    out = {"definition": label}
    for i, part in enumerate(split(days)):
        out[PERIODS[i]] = summary(
            days, y, mask & part, BOUNDARIES[i], BOUNDARIES[i + 1]
        )
    out["2026"] = summary(
        days, y, mask & (days >= BOUNDARIES[2]), BOUNDARIES[2], BOUNDARIES[-1]
    )
    return out


def consensus(rows, stage, days, scores):
    # Exploratory agreement test. Freeze the history model before 2026.
    values = list(inputs(rows, stage, False))
    prior = np.array([row[0].year < 2026 for row in rows])
    y = np.array([dp(r[2][int(stage != "Open")]) for r in rows])
    vec = DictVectorizer()
    x = vec.fit_transform([v for v, keep in zip(values, prior, strict=True) if keep])
    model = LogisticRegression(C=0.03, max_iter=500).fit(x, y[prior])
    current = vec.transform(
        [v for v, keep in zip(values, prior, strict=True) if not keep]
    )
    estimates = model.predict_proba(current)[:, 1]
    calls = np.zeros(len(days), dtype=bool)
    for day in sorted(set(days)):
        if day < BOUNDARIES[3]:
            continue
        past = (days >= day - timedelta(days=90)) & (days < day)
        now = days == day
        calls[now] = (scores[now] >= np.quantile(scores[past], 0.9)) & (
            estimates[now] >= np.quantile(estimates[past], 0.9)
        )
    return summary(days, y[~prior], calls, *BOUNDARIES[-2:])


def cards(rows, old_paths, new_paths, output):
    expected = {(d.isoformat(), m): pair for d, m, pair, *_ in rows if d.year >= 2025}
    old = ledger(old_paths, expected)
    new = ledger(new_paths, {k: v for k, v in expected.items() if k[0] >= "2026"})
    result = {}
    calls = []
    for i, stage in enumerate(STAGES):
        keys = sorted(new)
        assert keys == [(d.isoformat(), m) for d, m, *_ in rows if d.year == 2026]
        days = np.array([date.fromisoformat(k[0]) for k in keys])
        y = np.array([dp(expected[k][int(i > 0)]) for k in keys])
        scores = np.array([new[k]["production"][i] for k in keys])
        result[stage] = {"all": describe(days, y, "all", np.ones(len(y), bool))}
        for w in (1, 2, 4):
            t = threshold(scores, split(days)[2], 26 * w)
            result[stage][str(w)] = describe(days, y, t, scores >= t)
        result[stage]["agreement"] = {"audit": consensus(rows, stage, days, scores)}
        if stage == "After":
            display = np.floor(scores * 1000 + 0.5).astype(int)
            result[stage]["display"] = describe(
                days, y, "display >= 33.0%", display >= 330
            )
            for j, key in enumerate(keys):
                legacy = old[key]["production"][2]
                if (
                    legacy >= 0.30
                    or scores[j] >= result[stage]["1"]["definition"]
                    or display[j] >= 330
                ):
                    calls.append(
                        [
                            *key,
                            "DP" if dp(expected[key][0]) else "other",
                            format(legacy, ".9f"),
                            format(scores[j], ".9f"),
                            f"{display[j] / 10:.1f}",
                            int(legacy >= 0.30),
                            int(scores[j] >= result[stage]["1"]["definition"]),
                            int(display[j] >= 330),
                            int(y[j]),
                        ]
                    )
            keys = sorted(old)
            days = np.array([date.fromisoformat(k[0]) for k in keys])
            y = np.array([dp(expected[k][1]) for k in keys])
            scores = np.array([old[k]["production"][2] for k in keys])
            result[stage]["legacy"] = describe(days, y, 0.30, scores >= 0.30)
    with output.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(
            [
                "date",
                "market",
                "open_kind",
                "old_probability",
                "current_probability",
                "display_percent",
                "old_30",
                "current_tail",
                "display_33",
                "close_dp",
            ]
        )
        writer.writerows(calls)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("history", type=Path)
    parser.add_argument("--old", nargs="+", required=True)
    parser.add_argument("--new", nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    rows = list(samples(archive(args.history), schedule()))
    results = {"cards": cards(rows, args.old, args.new, args.out.with_suffix(".csv"))}
    for stage in STAGES:
        for timed in (False, True):
            key = stage + (" peers" if timed else "")
            counts, results[key] = evaluate(rows, stage, timed)
            print(key, counts, flush=True)
            results[key]["search"] = counts
    args.out.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
