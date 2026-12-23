"""Prior-only candidate features for the additional 20. One row per eligible DP date."""
import csv
import json
from bisect import bisect_left
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


def panel(a, b):
    return "".join(sorted(f"{a}{a}{b}", key="1234567890".index))


PAIRS = [(a, b) for a in range(10) for b in range(10) if a != b]
NAMES = [panel(a, b) for a, b in PAIRS]
INDEX = {p: i for i, p in enumerate(NAMES)}
DOUBLE, SINGLE = np.array(PAIRS).T
SUM = (2*DOUBLE + SINGLE) % 10
REVERSE = np.array([INDEX[panel(b, a)] for a, b in PAIRS])


def load(history, shards):
    with open(history, encoding="utf-8-sig") as source:
        records = list(csv.reader(source))
    panels = {(d, m): (a, b) for d, m, a, b in records}
    assert len(panels) == len(records) == 27417
    rows = [json.loads(line) for path in shards for line in Path(path).read_text(encoding="utf-8-sig").splitlines()]
    replay = {(r["day"], r["market"]): r for r in rows}
    assert len(replay) == len(rows)
    dates = defaultdict(list)
    expected = {}
    for day, market in sorted(panels):
        prior = dates[market]
        if day >= "2023-01-01" and len(prior) >= 180:
            a, b = panels[day, market]
            expected[day, market] = (a in INDEX, b in INDEX)
        prior.append(day)
    assert len(expected) == 16349
    assert set(replay) == {k for k, v in expected.items() if any(v)}
    for key, r in replay.items():
        a, b = expected[key]
        assert [s in r for s in ("open", "close", "after")] == [a, b, b]
    return panels, replay, sorted(expected)


def night(market):
    return "Night" in market or market == "Main Bazar"


def histories(panels, side):
    by_market = defaultdict(list)
    ordinal = {}
    for d, m in sorted(panels):
        ordinal[d] = date.fromisoformat(d).toordinal()
        p = panels[d, m][side]
        other = panels[d, m][1-side]
        by_market[m].append((ordinal[d], INDEX.get(p, 90), INDEX.get(other, 90), *map(int, p)))
    origin = min(ordinal.values())
    bank = {}
    pool = np.zeros((2, max(ordinal.values())-origin+2, 90), dtype=np.int32)
    for m, values in by_market.items():
        a = np.array(values)
        day, code = a[:, 0]-origin, a[:, 1]
        valid = code < 90
        pool[int(night(m)), day[valid]+1, code[valid]] += 1
        digits = np.eye(10, dtype=np.int32)[a[:, 3:]].sum(1)
        bank[m] = day, code, a[:, 2], digits
    return bank, pool.cumsum(1), {d: n-origin for d, n in ordinal.items()}


def counts(ids):
    return np.bincount(ids, minlength=91)[:90]


def roles(freq):
    return (np.bincount(DOUBLE, freq, minlength=10)[DOUBLE],
            np.bincount(SINGLE, freq, minlength=10)[SINGLE])


def history_features(bank, pool, day, market):
    dates, codes, other, digits = bank[market]
    i = bisect_left(dates, day)
    codes = codes[:i]
    features = {}
    for n in (7, 15, 30, 60, 90):
        recent = counts(codes[-n:])
        features[f"seen{n}"] = (recent > 0).astype(float)
        if n in (7, 30, 90):
            features[f"swap{n}"] = recent[REVERSE]
            features[f"double{n}"], features[f"single{n}"] = roles(recent)
            activity = digits[max(0, i-n):i].sum(0)
            features[f"digitD{n}"] = activity[DOUBLE]
            features[f"digitS{n}"] = activity[SINGLE]
            features[f"sum{n}"] = np.bincount(SUM, recent, minlength=10)[SUM]
            features[f"opposite{n}"] = counts(other[max(0, i-n):i])
    group = int(night(market))
    for n in (1, 7, 30, 90, 365, 730, 1095):
        start = max(0, day-n)
        j = bisect_left(dates, start)
        own = counts(codes[j:])
        same, cross = (pool[:, day]-pool[:, start])[[group, 1-group]]
        peers = same-own
        assert np.all(peers >= 0)
        features[f"same{n}"] = peers
        features[f"cross{n}"] = cross
        if n in (7, 30):
            features[f"peerD{n}"], features[f"peerS{n}"] = roles(peers+cross)
            features[f"contrast{n}"] = (peers-cross)*np.sign(own)
        if n >= 365:
            features[f"own{n}"] = own
            features[f"pool{n}"] = peers+cross+own
            features[f"week{n}"] = counts(codes[j:][(day-dates[j:i]) % 7 == 0])
    return features


def build(panels, replay, stage):
    side = int(stage != "open")
    bank, pool, ordinal = histories(panels, side)
    features, blocked, labels, keys = defaultdict(list), [], [], []
    for key in sorted(replay):
        if stage not in replay[key]:
            continue
        d, m = key
        row = replay[key][stage]
        order = row["picks"] + row["full"]
        ranking = list(dict.fromkeys(order))
        assert len(set(row["top"] + row["picks"])) == 30 and len(row["picks"]) == 20
        assert len(ranking) == 90 and set(ranking) == set(NAMES)
        f = history_features(bank, pool, ordinal[d], m)
        f["rank"] = np.argsort([INDEX[p] for p in ranking])
        f["full"] = np.argsort([INDEX[p] for p in row["full"]])
        f["member"] = (f["rank"] < 20).astype(float)
        f["reciprocal"] = 1/(10+f["rank"])
        if stage == "after":
            a = np.bincount(list(map(int, panels[key][0])), minlength=10)
            f["openD"], f["openS"] = a[DOUBLE], a[SINGLE]
            f["openSum"] = (SUM == np.arange(10) @ a % 10).astype(float)
        for k, v in f.items():
            features[k].append(v)
        blocked.append(np.isin(NAMES, row["top"]))
        labels.append(INDEX[panels[key][side]])
        keys.append(key)
    return keys, np.array(labels), np.array(blocked), {k: np.array(v) for k,v in features.items()}
