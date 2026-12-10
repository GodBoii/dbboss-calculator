"""Test whether historical pair dependence improves V2's two-digit Close choices."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from absence_residuals import trailing
from close_group_calibration import pooled_present
from study import PAIRS, compare, load_chart, pick_arrays, read_ledgers


def joint_with_odds(left: np.ndarray, right: np.ndarray, odds: np.ndarray) -> np.ndarray:
    """Invert a binary odds ratio subject to the Fréchet bounds for the two marginals."""
    lower, upper = np.maximum(0, left + right - 1), np.minimum(left, right)
    for _ in range(36):
        middle = (lower + upper) / 2
        below = middle * (1 - left - right + middle) < odds * (left - middle) * (right - middle)
        lower, upper = np.where(below, middle, lower), np.where(below, upper, middle)
    return (lower + upper) / 2


def odds_from_cells(both, only_left, only_right, neither):
    return both * neither / (only_left * only_right)


def conditioned_counts(observed, overlap, days, groups, window):
    counts = np.zeros_like(observed)
    samples = np.zeros_like(overlap, dtype=np.float64)
    for matches in (0, 1, 2):
        selected = overlap == matches
        aligned = np.tile(selected, (1, 4))
        indicators = np.column_stack((observed * aligned, selected))
        history, _ = trailing(indicators, days, days, groups, window)
        counts += history[:, :observed.shape[1]] * aligned
        samples += history[:, observed.shape[1]:] * selected
    return counts, np.tile(samples, (1, 4))


def pair_scores(events, panels, known_opens=None):
    _, presence = pick_arrays(panels, "single")
    _, joint = pick_arrays(panels, "present")
    _, absence = pick_arrays(panels, "absent")
    actual = np.asarray([row.panel for row in events])
    prior = np.stack([row.distribution for row in events])
    marginal = prior @ presence
    raw_joint, raw_absence = prior @ joint, prior @ absence
    left, right = np.asarray(PAIRS).T
    a, b = marginal[:, left], marginal[:, right]
    raw_odds = np.clip(odds_from_cells(raw_joint, a - raw_joint, b - raw_joint, raw_absence), 0.01, 100)
    masks = (joint, presence[:, left] & ~presence[:, right], presence[:, right] & ~presence[:, left], absence)
    observed = np.column_stack(masks)[actual].astype(float)
    days = np.asarray([row.day for row in events])
    names = [(row.market,) for row in events]
    pooled_names = [(0,)] * len(events)
    overlap = (presence[known_opens][:, left].astype(np.int8) + presence[known_opens][:, right]) if known_opens is not None else None
    forecasts = {"present": {}, "absent": {}}
    for window in (180, 365, 730):
        counts, n = trailing(observed, days, days, pooled_names, window)
        pooled = (counts + 0.5) / (n + 2)
        local_counts, local_n = trailing(observed, days, days, names, window)
        local = (local_counts + 100 * pooled) / (local_n + 100)
        estimates = {"pooled": pooled, "market": local}
        if overlap is not None:
            for scope, groups, parent, strength in (("pooled", pooled_names, pooled, 120), ("market", names, local, 150)):
                counts, n = conditioned_counts(observed, overlap, days, groups, window)
                estimates[f"{scope}-known-open"] = (counts + strength * parent) / (n + strength)
            estimates = {name: cells for name, cells in estimates.items() if name.endswith("-known-open")}
        for scope, cells in estimates.items():
            historical = np.clip(odds_from_cells(*np.split(cells, 4, axis=1)), 0.01, 100)
            for weight in (0.25, 0.5, 1):
                odds = raw_odds ** (1 - weight) * historical ** weight
                updated = joint_with_odds(a, b, odds)
                key = f"{scope}-{window}d/log-odds-{weight:g}"
                forecasts["present"][key] = updated.argmax(axis=1)
                forecasts["absent"][key] = (1 - a - b + updated).argmax(axis=1)
    return actual, {"present": raw_joint, "absent": raw_absence}, forecasts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--condition-open", action="store_true")
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    header, rows = read_ledgers(args.ledgers)
    after_open = header.get("closeAfterOpen", False)
    if args.condition_open and not after_open:
        parser.error("A confirmed-Open ledger is required when conditioning on Open")
    events = [event for event in rows if event.side == 1]
    charts = load_chart(header)
    opened = []
    for event in events:
        chart = charts[event.market]
        idx = chart.days.searchsorted(event.day)
        if idx >= len(chart.days) or chart.days[idx] != event.day or chart.panels[idx, 1] != event.panel:
            raise ValueError(f"Chart and ledger disagree at {event.market}/{event.day}")
        opened.append(chart.panels[idx, 0])
    panels = header["panels"]
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    index = {pair: i for i, pair in enumerate(PAIRS)}
    with threadpool_limits(limits=4):
        actual, reference, proposed = pair_scores(events, panels, np.asarray(opened) if args.condition_open else None)
        results = {}
        for mode, candidates in proposed.items():
            _, membership = pick_arrays(panels, mode)
            raw = reference[mode].argmax(axis=1)
            baseline = (pooled_present(events, charts, pool, membership) if mode == "present" and not after_open else
                        np.asarray([index[tuple(sorted(event.baseline[mode]))] for event in events]))
            picks = {key: np.where(choice == raw, baseline, choice) for key, choice in candidates.items()}
            results[mode] = compare(events, membership[actual], baseline, picks)["close"]
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(events),
                                      "closeAfterOpen": after_open, "conditionOpen": args.condition_open,
                                      "results": results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
