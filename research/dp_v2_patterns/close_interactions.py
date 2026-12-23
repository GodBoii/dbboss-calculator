"""Replay Close occurrence adjustments on matched V2 forecasts, excluding triple Closes."""

import argparse
import csv
import gzip
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from fit_calendar import features, ledger
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, log_loss

FIT = Path("src/lib/combined-close-interactions.json")
EXTENSION = Path("research/dp_preopen/december_extension.json")


def archive(path):
    with path.open(encoding="utf-8-sig") as source:
        rows = list(csv.reader(source))
    assert len(rows) == 27417
    rows.extend(json.loads(EXTENSION.read_text())["rows"])
    pairs = {}
    for day, market, op, cl in rows:
        assert (day, market) not in pairs
        assert all(len(panel) == 3 and panel.isdigit() for panel in (op, cl))
        pairs[day, market] = op, cl
    return dict(sorted(pairs.items()))


def charts(pairs, path):
    groups = defaultdict(list)
    for (day, market), (op, cl) in pairs.items():
        if day >= "2022-09-01":
            groups[market].append([day, op, cl])
    with gzip.open(path, "wt") as file:
        json.dump({"charts": groups}, file)


def fit(pairs, year, calendar=False):
    markets = sorted({m for _, m in pairs})
    start = f"{year - 2}-08-05" if calendar else f"{year - 2}-01-01"
    x, y = [], []
    for (day, m), (op, cl) in pairs.items():
        if not start <= day < f"{year}-01-01" or len(set(cl)) == 1:
            continue
        row = features(day, m, markets)
        if not calendar:
            dp = int(len(set(op)) == 2)
            row.extend([dp, *[(dp - 0.25) * (name == m) for name in markets]])
        x.append(row)
        y.append(len(set(cl)) == 2)
    model = LogisticRegression(C=0.2, solver="newton-cholesky", tol=1e-9).fit(x, y)
    if calendar:
        return {
            (m, w): float(
                model.predict_proba([features(f"2024-01-0{w + 1}", m, markets)])[0, 1]
            )
            for m in markets
            for w in range(7)
        }
    return dict(zip(markets, model.coef_[0][-len(markets) :], strict=True))


def eligible(pairs):
    prior = defaultdict(int)
    targets = {}
    for key, value in pairs.items():
        day, m = key
        if day >= "2025-01-01" and prior[m] >= 180:
            targets[key] = value
        prior[m] += 1
    return targets


def sunday_counts(pairs):
    pool = defaultdict(list)
    for (day, m), (op, cl) in pairs.items():
        if (
            date.fromisoformat(day).weekday() == 6
            and not m.startswith("Supreme")
            and len(set(cl)) > 1
        ):
            pool[day].append((len(set(op)), len(set(cl)) == 2))
    return pool


def evaluate(pairs, old, new, year):
    effects = fit(pairs, year)
    if year == 2026:
        stored = json.loads(FIT.read_text())
        assert stored.keys() == effects.keys()
        for m, v in stored.items():
            assert abs(v - effects[m]) < 1e-7
    # Production gates the original calendar blend to 2026+. Refit an analogous
    # component using earlier dates for the 2025 pre-Open sensitivity check.
    historical = fit(pairs, year, calendar=True) if year == 2025 else None
    pool = sunday_counts(pairs)
    output = [[], []]
    for key in sorted(old):
        day, m = key
        if int(day[:4]) != year:
            continue
        op, cl = pairs[key]
        dt = date.fromisoformat(day)
        kind = len(set(op))
        original = old[key]["production"]
        if new:
            assert new[key]["raw"] == old[key]["raw"]
            assert new[key]["production"][0] == original[0]
        for stage in (1, 2):
            p = original[stage]
            if historical and stage == 1:
                p = (p + historical[m, dt.weekday()]) / 2
            q = p
            if stage == 2 and kind != 1:
                q = expit(logit(p) + 0.5 * effects[m] * ((kind == 2) - 0.25))
            if dt.weekday() == 6 and (stage == 1 or kind != 1):
                obs = [
                    hit
                    for lag in range(7, 366, 7)
                    for ko, hit in pool.get((dt - timedelta(days=lag)).isoformat(), [])
                    if stage == 1 or ko == kind
                ]
                q = (160 * q + sum(obs)) / (160 + len(obs))
            if new:
                assert abs(new[key]["production"][stage] - q) < 1e-10, (
                    key,
                    stage,
                )
            if len(set(cl)) > 1:
                output[stage - 1].append((day, m, len(set(cl)) == 2, p, q))
    for stage, rows in enumerate(output, 1):
        print(year, stage)
        report(rows)


def report(rows):
    days, markets, y, p, q = zip(*rows, strict=True)
    y, p, q = map(np.asarray, (y, p, q))
    print(
        "cases",
        len(y),
        "DP",
        sum(map(int, y)),
        "changed",
        int((abs(p - q) > 1e-12).sum()),
    )
    for prob in (p, q):
        print(
            "Brier, log loss, AP, max",
            np.round(
                [
                    np.mean((y - prob) ** 2),
                    log_loss(y, prob),
                    average_precision_score(y, prob),
                    max(prob),
                ],
                7,
            ),
        )
    gain = (y - p) ** 2 - (y - q) ** 2
    week = np.array([(date.fromisoformat(d).toordinal() - 1) // 7 for d in days])
    week -= week.min()
    n = np.bincount(week)
    idx = np.random.default_rng(42).integers(len(n), size=(10000, len(n)))
    print(
        "weekly 95%",
        np.quantile(
            np.bincount(week, weights=gain)[idx].sum(1) / n[idx].sum(1), [0.025, 0.975]
        ),
    )
    print(
        "markets better",
        sum(int(gain[np.array(markets) == m].sum() > 1e-12) for m in set(markets)),
    )
    for lo, hi in (
        ("01-01", "06-30"),
        ("07-01", "12-31"),
        ("12-01", "12-31"),
        ("12-18", "12-22"),
    ):
        mask = np.array([lo <= d[5:] <= hi for d in days])
        print(lo, hi, mask.sum(), gain[mask].mean())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("history", type=Path)
    parser.add_argument("--charts", type=Path)
    parser.add_argument("--write-fit", action="store_true")
    parser.add_argument("--old", nargs="+")
    parser.add_argument("--new", nargs="+")
    args = parser.parse_args()
    pairs = archive(args.history)
    if args.charts:
        charts(pairs, args.charts)
    if args.write_fit:
        FIT.write_text(json.dumps(fit(pairs, 2026), indent=2) + "\n", encoding="utf-8")
    if args.old:
        targets = eligible(pairs)
        old = ledger(args.old, targets)
        current = {k: v for k, v in targets.items() if k[0] >= "2026-01-01"}
        new = ledger(args.new, current) if args.new else None
        for year in (2025, 2026):
            evaluate(pairs, old, new if year == 2026 else None, year)
