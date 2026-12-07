"""Test agreement between the independent two-absence and joint-panel models."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from panel_likelihood import fit_panels, make_context, panel_basis
from study import compare, dataset, forecasts, load_chart, pick_arrays, read_ledgers, read_schedule


def pair_agreement(
    reference: np.ndarray, probabilities: np.ndarray, direct: np.ndarray, baseline: np.ndarray,
    available: np.ndarray,
) -> dict[str, np.ndarray]:
    rows = np.arange(len(baseline))
    combined = 0.5 * (reference + probabilities)
    best = combined.argmax(axis=1)
    order = np.argsort(-combined, axis=1, kind="stable")
    raw = reference.argmax(axis=1)
    candidates = {}
    for strength in (2, 4, 8):
        plausible = (order[:, :strength] == direct[:, None]).any(axis=1)
        for min_gain in (0, 0.005):
            gain = combined[rows, direct] - combined[rows, baseline]
            agreement = available & plausible & (gain >= min_gain) & (direct != raw)
            candidates[f"direct/top-{strength}/gain-{min_gain:g}"] = np.where(agreement, direct, baseline)
    for min_gain in (0, 0.005):
        gain = combined[rows, best] - combined[rows, baseline]
        both = available & (best != raw) & (best == direct) & (gain >= min_gain)
        candidates[f"same-pick/gain-{min_gain:g}"] = np.where(both, best, baseline)
    return candidates


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--peer-pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers([args.ledger])
    charts = load_chart(header)
    timing = read_schedule(args.schedule, set(charts))
    pool = set(json.loads(args.peer_pool.read_text(encoding="utf-8-sig")))
    panels = header["panels"]
    presence, basis = panel_basis(panels)
    _, eligible = pick_arrays(panels, "absent")
    days = np.asarray([event.day for event in events])
    prior = np.stack([event.distribution for event in events])
    target_panels = np.asarray([event.panel for event in events])
    context = make_context(events, charts, timing, presence, pool)
    available = np.any(context[:, -10:] != 0, axis=1)
    with threadpool_limits(limits=4):
        distributions, _, _ = fit_panels(context, basis, prior, target_panels, days)
        features, labels, baseline = dataset(events, panels, charts, timing, "absent", pool)
        predicted = forecasts(features, labels, baseline, days)
        selected = np.where(np.asarray([event.side for event in events]) == 0,
                            predicted["boosted-15/0.5"], predicted["boosted-15/1"])
        candidates = pair_agreement(prior @ eligible, distributions["offset-0-ridge-0.02"] @ eligible,
                                    selected, baseline, available)
    results = compare(events, labels, baseline, candidates)
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "eligiblePanels": int(available.sum()),
                                      "results": results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
