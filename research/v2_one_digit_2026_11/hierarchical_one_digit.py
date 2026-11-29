"""Test persistent digit bias with hierarchical shrinkage and fixed selection criteria."""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np

from long_history_one_digit import PERIODS, paired
from one_digit_study import date_number, read_inputs, standardize, values, weekday

WINDOWS = (60, 180, 365, 730, 1460, 2920)
STRENGTHS = (0, 30, 150, 600)
WEIGHTS = (.15, .4, .7, 1.)


def prefix(rows: np.ndarray) -> np.ndarray:
    return np.concatenate([np.zeros((1, *rows.shape[1:])), rows.cumsum(axis=0)])


def build_rates(events: list, history: dict) -> tuple[np.ndarray, np.ndarray]:
    earliest = min(rows[0][0] for rows in history.values())
    latest = max(rows[-1][0] for rows in history.values())
    pooled = np.zeros((latest - earliest + 1, 2, 10))
    totals = np.zeros(len(pooled))
    charts = {}
    for market, draws in history.items():
        day, op, cl = zip(*draws, strict=True)
        dates = np.array(day)
        observations = np.stack([[values(panel) for panel in series] for series in (op, cl)], axis=1)
        assert np.all(np.diff(dates) > 0)
        chart = {None: (dates, prefix(observations))}
        for dow in range(4):
            selected = weekday(dates) == dow
            chart[dow] = (dates[selected], prefix(observations[selected]))
        charts[market] = chart
        pooled[dates - earliest] += observations
        totals[dates - earliest] += 1
    pool_prefix, pool_total = prefix(pooled), prefix(totals)
    own = np.empty((len(events), 2, len(WINDOWS), 10))
    population = np.empty((len(events), len(WINDOWS), 10))
    for index, (iso, market, side_name, _, _) in enumerate(events):
        target = date_number(iso)
        side = int(side_name == "close")
        relative = target - earliest
        for j, window in enumerate(WINDOWS):
            past = max(0, relative - window)
            pool = (pool_prefix[relative, side] - pool_prefix[past, side] + 30 * .27) / (pool_total[relative] - pool_total[past] + 30)
            population[index, j] = pool
            for k, dow in enumerate((None, weekday(target))):
                dates, counts = charts[market][dow]
                left, right = np.searchsorted(dates, [target - window, target])
                assert right == 0 or dates[right - 1] < target
                row = counts[right, side] - counts[left, side]
                own[index, k, j] = (row + pool) / (right - left + 1)
    return own, population


def run(events: list, history: dict, output: Path) -> None:
    iso = np.array([event[0] for event in events])
    side = np.array([event[2] == "open" for event in events])
    actual = np.stack([values(event[3]) for event in events])
    probabilities = np.array([event[4] for event in events])
    local, pooled = build_rates(events, history)
    base_z = standardize(probabilities)
    indices = np.arange(len(events))
    baseline = actual[indices, probabilities.argmax(axis=1)]
    first = iso < "2025-10-01"
    second = (iso >= "2025-10-01") & (iso < "2026-01-01")
    all_checks = ~(first | second)
    experiments = [("V2", baseline)]
    predictions = set()
    for axis, window, strength, weight in itertools.product(range(2), range(len(WINDOWS)), STRENGTHS, WEIGHTS):
        # The effective window is shorter for same-weekday features.
        shrink = strength / (WINDOWS[window] / (2 if axis == 0 else 7) + strength)
        score = (1 - shrink) * local[:, axis, window] + shrink * pooled[:, window]
        chosen = ((1 - weight) * base_z + weight * standardize(score)).argmax(axis=1)
        predictions.add(chosen.astype(np.uint8).tobytes())
        name = f"{'weekday' if axis else 'all days'} / {WINDOWS[window]} days / pool strength {strength} / blend {weight:g}"
        experiments.append((name, actual[indices, chosen]))

    def choose(mask: np.ndarray) -> tuple[str, np.ndarray]:
        def key(entry: tuple[str, np.ndarray]) -> tuple:
            d = entry[1] - baseline
            gains = [d[p & mask].sum() for p in (first, second)]
            return min(gains), sum(gains)
        return max(experiments, key=key)

    single_name, single = choose(np.ones(len(events), dtype=bool))
    open_name, opened = choose(side)
    close_name, closed = choose(~side)
    results = {"settings": len(experiments) - 1, "distinct_forecasts": len(predictions),
               "chosen": single_name, "open_rule": open_name, "close_rule": close_name}
    for name, hits in (("pooled finalist", single), ("side finalists", np.where(side, opened, closed))):
        metrics = {period: paired(hits, baseline, (iso >= start) & (iso < end), iso) for period, start, end in PERIODS}
        metrics["all checks"] = paired(hits, baseline, all_checks, iso)
        metrics["open checks"] = paired(hits, baseline, all_checks & side, iso)
        metrics["close checks"] = paired(hits, baseline, all_checks & ~side, iso)
        metrics["november"] = paired(hits, baseline, iso >= "2026-11-01", iso)
        results[name] = metrics
    output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(results, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("marginals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events, history, _ = read_inputs(args.source, args.marginals)
    run(events, history, args.output)


if __name__ == "__main__":
    main()
