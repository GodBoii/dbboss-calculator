"""Fit the calendar component before 2026 and audit matched V2 replay ledgers."""

import argparse
import gzip
import json
from datetime import date
from pathlib import Path

import numpy as np
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score

SOURCE = Path("backtest_reports/2026-12-10-digit-extension-charts.json.gz")
FIT = Path("src/lib/combined-panel-type-calendar.json")
PHASES = ("open", "close", "closeKnown")


def features(day, market, markets):
    weekday = date.fromisoformat(day).weekday()
    sunday = weekday == 6
    # Scale market indicators to penalize individual offsets more than the shared slope.
    return [weekday, sunday, *(0.3 * (market == name) for name in markets)]


def train(rows, markets, phase):
    x, y = [], []
    for (day, market), (op, cl) in sorted(rows.items()):
        target = op if phase == "open" else cl
        if day >= "2026-01-01" or len(set(target)) == 1:
            continue
        x.append(features(day, market, markets))
        y.append(len(set(target)) == 2)
    model = LogisticRegression(C=0.2, tol=1e-10).fit(x, y)
    slope, sunday, *offsets = model.coef_[0]
    return {
        "intercept": model.intercept_[0],
        "weekday": slope,
        "sunday": sunday,
        "market": {name: 0.3 * weight for name, weight in zip(markets, offsets)},
    }


def ledger(paths, expected):
    result = {}
    for path in paths:
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            key = row["date"], row["market"]
            assert key not in result and expected[key] == (row["open"], row["close"])
            result[key] = row
    assert result.keys() == expected.keys()
    return result


def audit(phase, weights, expected, old, new):
    data = []
    i = PHASES.index(phase)
    for key, (op, cl) in sorted(expected.items()):
        day, market = key
        weekday = date.fromisoformat(day).weekday()
        base = old[key]["production"][i]
        prediction = base
        if weights:
            score = (
                weights["intercept"]
                + weights["weekday"] * weekday
                + weights["market"][market]
            )
            score += weights["sunday"] * (weekday == 6)
            prediction = (base + expit(score)) / 2
        if new:
            assert new[key]["raw"] == old[key]["raw"]
            assert abs(new[key]["production"][i] - prediction) < 1e-10, (phase, key)
        target = op if phase == "open" else cl
        if len(set(target)) > 1:
            data.append((day, len(set(target)) == 2, base, prediction))
    for label, subset in [
        ("all", data),
        ("Jan-Jun", [r for r in data if r[0] < "2026-07"]),
        ("Jul-Dec", [r for r in data if r[0] >= "2026-07"]),
    ]:
        y, p, q = np.array([r[1:] for r in subset]).T
        print(phase, label, len(y), "DP", int(y.sum()))
        for prob in (p, q):
            loss = -np.mean(y * np.log(prob) + (1 - y) * np.log1p(-prob))
            print(
                f"Brier {np.mean((y - prob) ** 2):.7f} log loss {loss:.7f} AP {average_precision_score(y, prob):.5f} max {prob.max():.5f}"
            )
        weeks = [date.fromisoformat(r[0]).isocalendar().week for r in subset]
        gain = np.bincount(weeks, weights=(y - p) ** 2 - (y - q) ** 2)
        n = np.bincount(weeks)
        indices = np.flatnonzero(n)
        samples = np.random.default_rng(42).choice(indices, (10000, len(indices)))
        print(
            "Brier gain 95% interval",
            np.quantile(
                gain[samples].sum(axis=1) / n[samples].sum(axis=1), [0.025, 0.975]
            ),
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-fit", action="store_true")
    parser.add_argument("--old", nargs="+")
    parser.add_argument("--new", nargs="+")
    args = parser.parse_args()
    if not (args.write_fit or args.old) or (args.new and not args.old):
        parser.error("Use --write-fit or --old with optional --new")
    with gzip.open(SOURCE) as file:
        charts = json.load(file)["charts"]
    rows = {}
    for name, history in charts.items():
        for day, op, cl in history:
            if op and cl:
                previous = rows.setdefault((day, name), (op, cl))
                assert previous == (op, cl)
    if args.write_fit:
        fitted = {phase: train(rows, sorted(charts), phase) for phase in PHASES[:2]}
        FIT.write_text(json.dumps(fitted, indent=2) + "\n", encoding="utf-8")
    if args.old:
        expected = {k: v for k, v in rows.items() if k[0] >= "2026-01-01"}
        old = ledger(args.old, expected)
        new = ledger(args.new, expected) if args.new else None
        for phase in PHASES:
            weights = json.loads(FIT.read_text()).get(phase)
            audit(phase, weights, expected, old, new)
