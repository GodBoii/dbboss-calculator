"""Pool Close probability forecasts using earlier Brier scores after Open is known."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.special import softmax
from threadpoolctl import threadpool_limits

from absence_residuals import trailing
from close_neighbors import panel_neighbors
from study import MODES, Event, compare, load_chart, pick_arrays, read_ledgers


def rank_by_reliability(
    rows: list[Event], probabilities: np.ndarray, label: np.ndarray, reference: np.ndarray, base: np.ndarray,
) -> dict[str, np.ndarray]:
    days = np.asarray([row.day for row in rows])
    errors = np.square(probabilities - label[:, None, :]).mean(axis=2)
    # Compare paired probability errors, retaining every candidate digit or pair in each loss.
    difference = errors - errors[:, :1]
    pooled = [("all",) for _ in rows]
    markets = [(row.market,) for row in rows]
    result = {}
    for window in (60, 180, 365):
        pool_sum, pool_n = trailing(difference, days, days, pooled, window)
        own_sum, own_n = trailing(difference, days, days, markets, window)
        pool = pool_sum / (pool_n + 80)
        local = (own_sum + 80 * pool) / (own_n + 80)
        for name, loss in (("pool", pool), ("market", local)):
            # Brier differences are per possible pick and usually much smaller than 0.01.
            weights = softmax(-350 * loss, axis=1)
            model = np.einsum("ij,ijk->ik", weights, probabilities)
            for blend in (0.25, 0.5, 1.0):
                picked = ((1 - blend) * reference + blend * model).argmax(axis=1)
                result[f"{name}-{window}d/blend-{blend:g}"] = np.where(picked == reference.argmax(axis=1), base, picked)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, after = read_ledgers(args.known)
    before_header, before = read_ledgers([args.before])
    previous = {(row.market, row.day): row for row in before if row.side == 1}
    if (header["sha256"] != before_header["sha256"] or not header.get("closeAfterOpen")
            or set(previous) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != previous[row.market, row.day].panel for row in after)):
        raise ValueError("Both phases must contain the same observed Close outcomes and chart")
    charts = load_chart(header)
    panel_order = header["panels"]
    selected = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    pre = np.stack([previous[row.market, row.day].distribution for row in after])
    post = np.stack([row.distribution for row in after])
    outputs = {}
    with threadpool_limits(limits=4):
        neighbors = panel_neighbors(after, charts, selected, panel_order)
        names = ("shared-digits/365d/pool", "shared-with-repeat/730d/market", "same-kind-sutta/730d/pool")
        for mode, picks in MODES.items():
            _, hit = pick_arrays(panel_order, mode)
            label = hit[[row.panel for row in after]]
            pair_offset = {pick: index for index, pick in enumerate(picks)}
            base = np.asarray([pair_offset[(previous[row.market, row.day].baseline[mode],)] if mode == "single"
                               else pair_offset[tuple(sorted(row.baseline[mode]))] for row in after])
            baseline = pre if mode == "single" else post
            alternative = post if mode == "single" else pre
            experts = np.stack([distribution @ hit for distribution in (baseline, alternative, *(neighbors[name] for name in names))], axis=1)
            predictions = rank_by_reliability(after, experts, label, experts[:, 0], base)
            outputs[mode] = compare(after, label, base, predictions)["close"]
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(after),
                                      "comparedRules": len(predictions), "results": outputs}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
