"""Test SP 31–60 with the scheduled first 30 kept in their original order."""

import itertools
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np

PANELS = ["".join(p) for p in itertools.combinations("1234567890", 3)]
INDEX = {p: i for i, p in enumerate(PANELS)}
DIGITS = np.array([[str(d) in p for d in range(10)] for p in PANELS], dtype=float)
SUM = np.array([sum(map(int, p)) % 10 for p in PANELS])


def ordinal(d):
    return date.fromisoformat(d).toordinal()


def features(history, rows, *, production=False):
    markets = sorted({m for _, m, _, _ in history})
    start = min(ordinal(d) for d, _, _, _ in history)
    t = np.array([ordinal(r["date"]) - start for r in rows])
    m = np.array([markets.index(r["market"]) for r in rows])
    side = np.array([int(r["side"] == "close") for r in rows])
    daily = np.zeros((max(t) + 1, len(markets), 2, 120), dtype=np.int16)
    seen = {}
    for d, market, o, c in history:
        key = ordinal(d) - start, markets.index(market)
        assert key not in seen
        seen[key] = (o, c)
        for s, p in enumerate((o, c)):
            if p in INDEX and key[0] <= max(t):
                daily[key + (s, INDEX[p])] = 1
    known = []
    for r, i, j, s in zip(rows, t, m, side):
        pair = seen[i, j]
        assert pair[s] == r["actual"]
        known.append(pair[0] if s else "")
    # Each snapshot at t includes days strictly before t.
    counts = np.zeros_like(daily)
    counts[1:] = daily[:-1].cumsum(0, dtype=np.int16)
    aggregate = counts.sum(2)
    pooled = aggregate[
        :,
        [
            i
            for i, mkt in enumerate(markets)
            if not production or not mkt.startswith("Supreme")
        ],
    ].sum(1)
    out = {}
    for w in (7, 30, 90, 365, 840):
        lo = np.maximum(t - w, 0)
        out[f"market{w}"] = aggregate[t, m] - aggregate[lo, m]
        out[f"side{w}"] = counts[t, m, side] - counts[lo, m, side]
        out[f"peer{w}"] = pooled[t] - pooled[lo] - out[f"market{w}"]
    weekday = np.zeros_like(daily)
    for d in range(7, len(daily)):
        weekday[d] = weekday[d - 7] + daily[d - 7]
    out["weekday"] = weekday[t, m, side] - weekday[np.maximum(t - 756, 0), m, side]
    last = np.maximum.accumulate(
        np.where(daily.any(2), np.arange(len(daily))[:, None, None], -1), axis=0
    )
    out["gap"] = np.log1p(t[:, None] - last[t - 1, m])
    if production:
        out["gap"] = np.minimum(out["gap"], np.log1p(841))
    overlap = DIGITS @ DIGITS.T
    family = np.array([sorted(int(d) % 5 for d in p) for p in PANELS])
    same_family = (family[:, None] == family[None, :]).all(2)
    for w in (7, 90, 840):
        local = out[f"market{w}"]
        out[f"digits{w}"] = local @ overlap
        out[f"pairs{w}"] = local @ (overlap == 2)
        out[f"family{w}"] = local @ same_family
    opened = np.array([[str(d) in p for d in range(10)] for p in known], dtype=float)
    shared = opened @ DIGITS.T
    out["openOverlap"] = shared >= 2
    out["oneShared"] = shared == 1
    out["opposite"] = (np.roll(opened, 5, axis=1) @ DIGITS.T) >= 2
    out["sameSum"] = (
        SUM == np.array([sum(map(int, p)) % 10 if p else -1 for p in known])[:, None]
    )
    local = out["market30"]
    out["repeat"] = local > local.mean(axis=1, keepdims=True) + 0.8
    return out


def indices(picks):
    return np.array([[INDEX[p] for p in line] for line in picks])


def prepare(rows, first):
    assert first.shape == (len(rows), 30)
    assert (np.diff(np.sort(first), axis=1) > 0).all()
    v2 = indices([r["b"] for r in rows])
    assert (np.sort(v2, axis=1) == np.arange(120)).all()
    locked = np.zeros_like(v2, dtype=bool)
    np.put_along_axis(locked, first, True, axis=1)
    remaining = v2[~np.take_along_axis(locked, v2, axis=1)].reshape(-1, 90)
    return remaining, v2.argsort(axis=1), locked


def tail_features(rows, signals, locked):
    extra = dict(signals)
    v1 = np.zeros(locked.shape)
    np.put_along_axis(
        v1, indices([r["a"] for r in rows]), np.arange(30, 0, -1)[None, :], axis=1
    )
    extra["v1"] = v1
    extra["digitCoverage"] = locked @ DIGITS @ DIGITS.T
    extra["sumCoverage"] = locked.astype(int) @ (SUM[:, None] == SUM)
    return extra


def take(values, remaining):
    return np.take_along_axis(values, remaining, axis=1)


def standard(x):
    return (x - x.mean(1, keepdims=True)) / np.maximum(0.01, x.std(1, keepdims=True))


def design(rows, first, signals):
    remaining, rank, locked = prepare(rows, first)
    inputs = tail_features(rows, signals, locked)
    inputs["rank"] = rank
    x = np.stack(
        [standard(take(v, remaining).astype(float)) for v in inputs.values()], axis=-1
    )
    return remaining, x


def fit_quarters(prior, rows, history, signals, *, production=False):
    # Train on a fixed V2 prefix to avoid learning the outcome-selected routes.
    assert all(r["date"].startswith("2025-") and r["scheduled"] for r in prior)
    assert len(prior) == len({(r["date"], r["market"], r["side"]) for r in prior})
    assert all(r["date"] >= "2026-01-01" for r in rows)

    def training_data(sample, features_by_name):
        remaining, x = design(
            sample, indices([r["b"][:30] for r in sample]), features_by_name
        )
        y = remaining == np.array([INDEX[r["actual"]] for r in sample])[:, None]
        return x, y

    old, labels = training_data(prior, features(history, prior, production=production))

    def stats(x, y):
        # Only draws that missed the first block can distinguish tail ranks.
        flat = x[y.any(axis=1)].reshape(-1, x.shape[-1])
        return flat.T @ flat, 90 * x[y].sum(0), len(flat)

    gram, target, n = stats(old, labels)
    del old, labels
    x, y = training_data(rows, signals)
    days = [date.fromisoformat(r["date"]) for r in rows]
    quarters = np.array([d.year * 4 + (d.month - 1) // 3 for d in days])
    scheduled = np.array([r["scheduled"] for r in rows])
    weights = np.empty((len(rows), x.shape[-1]))
    for q in np.unique(quarters):
        mask = quarters == q
        weights[mask] = np.linalg.solve(gram + np.eye(len(target)) * n * 0.25, target)
        a, b, c = stats(x[mask & scheduled], y[mask & scheduled])
        gram += a
        target += b
        n += c
    return weights


def evaluate(rows, first, signals, weights=None, audit=None):
    remaining, rank, locked = prepare(rows, first)
    actual = np.array([INDEX[r["actual"]] for r in rows])
    first_hit = locked[np.arange(len(rows)), actual]
    baseline = take(rank, remaining)
    hits = {}

    def score(name, cost):
        order = (
            np.lexsort((remaining, cost), axis=1)
            if name == "previous"
            else np.argsort(cost, axis=1, kind="stable")
        )
        tail = take(remaining, order[:, :30])
        ticket = np.column_stack([first, tail])
        assert np.array_equal(ticket[:, :30], first)
        assert (np.diff(np.sort(ticket, axis=1), axis=1) > 0).all()
        if audit is not None and name in (
            "baseline",
            "ridge",
            "previous",
            "favor-family840",
        ):
            audit[name] = np.asarray(PANELS)[tail].tolist()
        hit = (tail == actual[:, None]).any(1)
        assert not (hit & first_hit).any()
        hits[name] = hit.astype(int)

    score("baseline", baseline)
    flags = signals["repeat"].astype(int) + signals["openOverlap"]
    # Match the earlier experiment's canonical tie break, including floating point ties.
    score("previous", take(rank / 120 + 0.4 * flags, remaining))
    for name, values in tail_features(rows, signals, locked).items():
        x = standard(take(values, remaining).astype(float))
        for sign, label in [(1, "avoid"), (-1, "favor")]:
            score(label + "-" + name, baseline + sign * 12 * x)
    if weights is not None:
        _, x = design(rows, first, signals)
        prediction = np.einsum("ijk,ik->ij", x, weights)
        score("ridge", -prediction)
        score("blend", baseline - 12 * standard(prediction))
    return first_hit, hits


def select(hits, months, mask):
    # Discount the best single month so one spike cannot carry selection.
    def quality(key):
        delta = hits[key] - hits["baseline"]
        gains = [delta[mask & (months == mo)].sum() for mo in np.unique(months[mask])]
        return sum(gains) - max(gains), sum(gains)

    return max(hits, key=quality)


def report(hits, mask, keys):
    base = hits["baseline"][mask]
    print("n", mask.sum(), "base", base.sum())
    for key in keys:
        delta = hits[key][mask] - base
        print(
            key,
            int(delta.sum()),
            "gained",
            int(sum(delta > 0)),
            "lost",
            int(sum(delta < 0)),
        )


def uncertainty(hits, dates, mask, keys):
    # Resample complete calendar weeks together, keeping all markets paired.
    weeks = np.array([(ordinal(d) - 1) // 7 for d in dates[mask]])
    _, groups = np.unique(weeks, return_inverse=True)
    sizes = np.bincount(groups)
    draws = np.random.default_rng(17).integers(len(sizes), size=(10000, len(sizes)))
    for key in keys:
        delta = (hits[key] - hits["baseline"])[mask]
        changes = np.bincount(groups, weights=delta)
        rates = 100 * changes[draws].sum(1) / sizes[draws].sum(1)
        print(key, "95% pp", np.percentile(rates, [2.5, 97.5]).round(2))


def main(folder, prior_folder=None):
    history = [
        line.split(",") for line in (folder / "history.csv").read_text().splitlines()
    ]
    rows = [
        json.loads(line) for line in (folder / "scores.jsonl").read_text().splitlines()
    ]
    assert len(rows) == len({(r["date"], r["market"], r["side"]) for r in rows})
    assert all(r["kind"] == "SP" for r in rows)
    dates = np.array([r["date"] for r in rows])
    months = np.array([r["date"][:7] for r in rows])
    scheduled = np.array([r["scheduled"] for r in rows])
    market = np.array([r["market"] for r in rows])
    sides = np.array([r["side"] for r in rows])
    signals = features(history, rows)
    first = indices([r["first"] for r in rows])
    weights = None
    if prior_folder:
        prior = [
            json.loads(line)
            for line in (prior_folder / "scores.jsonl").read_text().splitlines()
        ]
        weights = fit_quarters(prior, rows, history, signals)
    audit = {}
    first_hit, hits = evaluate(rows, first, signals, weights, audit)
    with (folder / "tail-audit.jsonl").open("w") as output:
        for i, r in enumerate(rows):
            entry = {
                k: r[k]
                for k in ("date", "market", "side", "first", "actual", "scheduled")
            }
            entry.update({key: lists[i] for key, lists in audit.items()})
            output.write(json.dumps(entry) + "\n")
    assert np.array_equal(
        hits["baseline"],
        [bool(r["mixedSecond"] if r["first"] == r["a"] else r["second"]) for r in rows],
    )
    checks = ["favor-family840", "previous"]
    if (dates < "2026-01-01").all():
        assert scheduled.all()
        print("2025 first", first_hit.sum())
        report(hits, scheduled, checks)
        uncertainty(hits, dates, scheduled, checks)
        for group in [sides, market]:
            for value in np.unique(group):
                report(hits, group == value, checks)
                print(value)
        return
    assert (dates >= "2026-01-01").all()
    if weights is not None:
        checks.extend(["ridge", "blend"])
    train = scheduled & (dates < "2026-07-01")
    patterns = {k: v for k, v in hits.items() if k not in ("ridge", "blend")}
    winner = select(patterns, months, train)
    print("frozen", winner, "strategies", len(hits))
    rolling = np.zeros(len(rows), dtype=int)
    for mo in np.unique(months[~train & scheduled]):
        key = select(patterns, months, scheduled & (months < mo))
        rolling[months == mo] = hits[key][months == mo]
        print("rolling", mo, key)
    hits["rolling"] = rolling
    ext = {(d, m) for d, m, *_ in history if d > "2026-12-25"}
    ext.update(
        tuple(l.split(",")[:2])
        for l in Path(__file__).with_name("extension.csv").read_text().splitlines()
    )
    extra = np.array([(r["date"], r["market"]) in ext for r in rows])
    later = scheduled & ~train
    for title, mask in [
        ("train", train),
        ("scheduled", later),
        ("Q3", later & (months < "2026-10")),
        ("Q4", later & (months >= "2026-10") & ~extra),
        ("extra", scheduled & extra),
        ("transfer", ~scheduled & ~(dates < "2026-07-01")),
    ]:
        print(title, "first", first_hit[mask].sum())
        report(
            hits, mask, [winner, *checks] + ([] if title == "train" else ["rolling"])
        )
    uncertainty(hits, dates, later, [winner, *checks, "rolling"])
    for label, mask in [("scheduled full", scheduled), ("transfer full", ~scheduled)]:
        print(label, "first", first_hit[mask].sum())
        report(hits, mask, checks)
        uncertainty(hits, dates, mask, checks)
    for mask in (scheduled, later):
        without_main = mask & (market != "Main Bazar")
        print("Without Main Bazar")
        report(hits, without_main, checks)
        uncertainty(hits, dates, without_main, checks)
    print("group n baseline", winner, *checks, "rolling")
    for group in [sides, market, months]:
        for value in np.unique(group[later]):
            mask = later & (group == value)
            print(
                value,
                int(mask.sum()),
                *[
                    int(hits[k][mask].sum())
                    for k in ("baseline", winner, *checks, "rolling")
                ],
            )
    # V2-only rerun removes the scheduled routes' hindsight advantage.
    _, pure = evaluate(rows, indices([r["b"][:30] for r in rows]), signals, weights)
    print("V2 prefix, full then later")
    report(pure, scheduled, checks)
    report(pure, later, [winner, *checks])
    for k in hits:
        if k == "rolling":
            continue
        print(
            "trial",
            k,
            *[
                int((hits[k] - hits["baseline"])[mask].sum())
                for mask in (train, later, ~scheduled & ~(dates < "2026-07-01"))
            ],
        )


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
