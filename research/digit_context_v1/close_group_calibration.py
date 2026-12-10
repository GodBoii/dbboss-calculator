"""Test digit calibration before Open while preserving V2's panel kind and Sutta mix."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from absence_residuals import trailing
from study import MODES, compare, load_chart, pick_arrays, read_ledgers


def grouped_distribution(prior: np.ndarray, adjustment: np.ndarray, groups: np.ndarray) -> np.ndarray:
    adjusted = prior * np.exp(adjustment)
    for group in np.unique(groups):
        match = groups == group
        old = prior[:, match].sum(axis=1, keepdims=True)
        new = adjusted[:, match].sum(axis=1, keepdims=True)
        scale = np.divide(old, new, out=np.ones_like(old), where=new > 0)
        adjusted[:, match] *= scale
        np.testing.assert_allclose(adjusted[:, match].sum(axis=1, keepdims=True), old, atol=1e-12, rtol=0)
    return adjusted


def pooled_present(events, charts, pool, membership, side=1):
    result = []
    for event in events:
        inputs = []
        for name in sorted(pool | {event.market}):
            chart = charts[name]
            start, end = chart.days.searchsorted([event.day - 365, event.day])
            inputs.append(chart.panels[start:end, side])
        result.append(membership[np.concatenate(inputs)].sum(axis=0).argmax())
    return np.asarray(result)


def candidates(events, charts, pool, panels):
    days = np.asarray([event.day for event in events])
    actual = np.asarray([event.panel for event in events])
    prior = np.stack([event.distribution for event in events])
    _, digits = pick_arrays(panels, "single")
    group = np.asarray([(len(set(panel)) - 1) * 10 + sum(map(int, panel)) % 10 for panel in panels])
    error = digits[actual].astype(float) - prior @ digits
    market = [(row.market,) for row in events]
    global_group = [(0,) for _ in events]
    outputs = {}
    for window in (90, 180, 365):
        pooled_sum, pooled_n = trailing(error, days, days, global_group, window)
        pooled = pooled_sum / (pooled_n + 100)
        market_sum, market_n = trailing(error, days, days, market, window)
        market_error = (market_sum + 100 * pooled) / (market_n + 100)
        for scope, correction in (("pooled", pooled), ("market", market_error)):
            panel_error = correction @ digits.T
            for scale in (1, 3, 6):
                outputs[f"{scope}-{window}d/scale-{scale}"] = grouped_distribution(prior, scale * panel_error, group)
    return prior, actual, outputs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, replay = read_ledgers([args.ledger])
    if header.get("closeAfterOpen"):
        raise ValueError("Use the pre-Open V2 ledger")
    close = [event for event in replay if event.side == 1]
    charts = load_chart(header)
    panels = header["panels"]
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    with threadpool_limits(limits=4):
        prior, actual, adjusted = candidates(close, charts, pool, panels)
        results = {}
        for mode, picks in MODES.items():
            _, membership = pick_arrays(panels, mode)
            raw = (prior @ membership).argmax(axis=1)
            index = {choice: i for i, choice in enumerate(picks)}
            baseline = (pooled_present(close, charts, pool, membership) if mode == "present" else
                        np.asarray([index[(event.baseline[mode],) if mode == "single" else tuple(sorted(event.baseline[mode]))]
                                    for event in close]))
            proposed = {name: (scores @ membership).argmax(axis=1) for name, scores in adjusted.items()}
            comparisons = {name: np.where(selection == raw, baseline, selection) for name, selection in proposed.items()}
            results[mode] = compare(close, membership[actual], baseline, comparisons)["close"]
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(close),
                                      "variantsPerMode": len(adjusted), "results": results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
