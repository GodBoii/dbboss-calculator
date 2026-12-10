"""Test whether V2 Close digit ranks have recurring out-of-sample biases."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from absence_residuals import trailing
from close_group_calibration import pooled_present
from study import MODES, compare, load_chart, ordinal, pick_arrays, read_ledgers


def rank_policies(events, probabilities, eligible, baseline):
    days = np.asarray([event.day for event in events])
    ranks = np.argsort(-probabilities, axis=1, kind="stable")[:, :5]
    rows = np.arange(len(events))
    rank_probs = probabilities[rows[:, None], ranks]
    errors = eligible[rows[:, None], ranks] - rank_probs
    margin = rank_probs[:, 0] - rank_probs[:, 1]
    train = days < ordinal("2026-01-01")
    if train.sum() < 200:
        raise ValueError("The replay needs at least 200 pre-2026 panels to freeze the margin boundaries")
    cuts = np.quantile(margin[train], [1 / 3, 2 / 3])
    band = np.searchsorted(cuts, margin, side="right")
    candidates = {}
    for window in (180, 365):
        pooled_sum, pooled_n = trailing(errors, days, days, [(0,)] * len(days), window)
        pooled = pooled_sum / (pooled_n + 100)
        band_sum, band_n = trailing(errors, days, days, [(int(value),) for value in band], window)
        by_band = (band_sum + 120 * pooled) / (band_n + 120)
        local_sum, local_n = trailing(errors, days, days, [(row.market, int(value)) for row, value in zip(events, band, strict=True)], window)
        local = (local_sum + 120 * by_band) / (local_n + 120)
        for scope, estimates in (("pool", pooled), ("band", by_band), ("market-band", local)):
            for top in (2, 3, 5):
                corrected = rank_probs[:, :top] + estimates[:, :top]
                top_rank = corrected.argmax(axis=1)
                selected = ranks[rows, top_rank]
                # Keep any live specialist when calibration agrees with the raw leader.
                candidates[f"{scope}-{window}d/top-{top}"] = np.where((top_rank == 0) | train, baseline, selected)
    return candidates, cuts.tolist()


def score_phase(events, pre, panels, charts, pool, known):
    results = {}
    matrices = {"before": np.stack([pre[row.market, row.day].distribution for row in events]),
                "current": np.stack([row.distribution for row in events])}
    for mode, picks in MODES.items():
        _, membership = pick_arrays(panels, mode)
        probabilities = matrices["before" if mode == "single" else "current"] @ membership
        index = {key: i for i, key in enumerate(picks)}
        if mode == "present" and not known:
            baseline = pooled_present(events, charts, pool, membership)
        elif mode == "single":
            baseline = np.asarray([index[(pre[row.market, row.day].baseline[mode],)] for row in events])
        else:
            baseline = np.asarray([index[tuple(sorted(row.baseline[mode]))] for row in events])
        eligible = membership[[event.panel for event in events]]
        candidates, cuts = rank_policies(events, probabilities, eligible, baseline)
        results[mode] = {"rules": len(candidates), "marginCuts": cuts,
                         **compare(events, eligible, baseline, candidates)["close"]}
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, before = read_ledgers([args.before])
    known_header, known = read_ledgers(args.known)
    before_close = [row for row in before if row.side == 1]
    pre = {(row.market, row.day): row for row in before_close}
    if (known_header["sha256"] != header["sha256"] or known_header["panels"] != header["panels"]
            or not known_header.get("closeAfterOpen") or set(pre) != {(row.market, row.day) for row in known}
            or any(row.side != 1 or row.panel != pre[row.market, row.day].panel for row in known)):
        raise ValueError("The replay inputs must contain identical Close outcomes")
    charts = load_chart(header)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    with threadpool_limits(limits=4):
        results = {"beforeOpen": score_phase(before_close, pre, header["panels"], charts, pool, False),
                   "confirmedOpen": score_phase(known, pre, header["panels"], charts, pool, True)}
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(known),
                                      **results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
