"""Calibrate V2 absence by separating errors in digit and co-appearance probabilities."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import FIT_DATES, PAIRS, Event, compare, ordinal, pick_arrays, read_ledgers


WINDOWS = (180, 365, 730)
WEIGHTS = ((0.5, 0.0), (0.5, 0.5), (0.5, 1.0), (1.0, 0.5), (1.0, 1.0), (0.0, 0.5))


def trailing(
    values: np.ndarray, days: np.ndarray, anchors: np.ndarray, groups: list[tuple], lookback: int,
) -> tuple[np.ndarray, np.ndarray]:
    """Return sums from earlier dates in each group. The entire anchor date is excluded."""
    indices = {}
    for i, group in enumerate(groups):
        indices.setdefault(group, []).append(i)
    sums, counts = np.zeros_like(values, dtype=np.float64), np.zeros(len(days), dtype=np.int32)
    for group in indices.values():
        ordered = np.asarray(group)
        history = days[ordered]
        prefix = np.vstack((np.zeros(values.shape[1]), values[ordered].cumsum(axis=0)))
        stop = np.searchsorted(history, anchors[ordered], side="left")
        start = np.searchsorted(history, anchors[ordered] - lookback, side="left")
        sums[ordered] = prefix[stop] - prefix[start]
        counts[ordered] = stop - start
    return sums, counts[:, None]


def candidates(events: list[Event], panels: list[str]) -> tuple[np.ndarray, np.ndarray, dict[str, np.ndarray]]:
    _, presence = pick_arrays(panels, "single")
    _, joint = pick_arrays(panels, "present")
    _, absent = pick_arrays(panels, "absent")
    panel = np.asarray([row.panel for row in events])
    days = np.asarray([row.day for row in events])
    distributions = np.stack([row.distribution for row in events])
    raw = distributions @ absent
    predicted = distributions @ np.column_stack((presence, joint))
    observed = np.column_stack((presence, joint))[panel]
    residual = observed.astype(np.float64) - predicted
    left, right = np.asarray(PAIRS).T
    pair_index = {pair: i for i, pair in enumerate(PAIRS)}
    baseline = np.asarray([pair_index[tuple(sorted(event.baseline["absent"]))] for event in events])
    raw_best = raw.argmax(axis=1)
    groups = {"pool": [(row.side,) for row in events],
              "local": [(row.side, row.market) for row in events],
              "weekday": [(row.side, row.day % 7) for row in events]}
    fold_dates = np.asarray([ordinal(day) for day in FIT_DATES])
    fold = np.searchsorted(fold_dates, days, side="right") - 1
    anchors = fold_dates[np.maximum(fold, 0)]
    anchors = np.minimum(anchors, days)
    results = {}
    for lookback in WINDOWS:
        pooled_sum, pooled_count = trailing(residual, days, anchors, groups["pool"], lookback)
        pooled = pooled_sum / (pooled_count + 120)
        estimates = {"pool": pooled}
        for name, strength in (("local", 180), ("weekday", 220)):
            sums, n = trailing(residual, days, anchors, groups[name], lookback)
            estimates[name] = (sums + strength * pooled) / (n + strength)
        for name, adjustment in estimates.items():
            marginal = adjustment[:, left] + adjustment[:, right]
            pair = adjustment[:, 10:]
            for digit_weight, pair_weight in WEIGHTS:
                corrected = (raw - digit_weight * marginal + pair_weight * pair).argmax(axis=1)
                use_base = (fold < 0) | (corrected == raw_best)
                results[f"{name}-{lookback}d/digit-{digit_weight:g}/pair-{pair_weight:g}"] = np.where(use_base, baseline, corrected)
    return absent[panel], baseline, results


def export_open(
    output: Path, fixture_path: Path, header: dict, events: list[Event], results: dict, predictions: dict,
) -> None:
    selected = results["open"]
    phases = selected["periods"].values()
    if (header.get("closeAfterOpen") or selected["candidate"] != "local-365d/digit-0.5/pair-0"
            or not selected["rollingNonRegression"] or any(p["challengerHits"] < p["baselineHits"] for p in phases)):
        raise ValueError("The Open rule must match the audited calibration and pass every scored period")
    _, membership = pick_arrays(header["panels"], "single")
    cutoff = ordinal(FIT_DATES[-1])
    train = [row for row in events if row.side == 0 and cutoff - 365 <= row.day < cutoff]
    panel = np.asarray([row.panel for row in train])
    forecast = np.stack([row.distribution for row in train]) @ membership
    residual = membership[panel].astype(np.float64) - forecast
    market = np.asarray([row.market for row in train])
    pooled = residual.sum(axis=0) / (len(train) + 120)
    offsets = {}
    for name in sorted(set(market)):
        local = residual[market == name]
        offsets[name] = (0.5 * (local.sum(axis=0) + 180 * pooled) / (len(local) + 180)).round(12).tolist()
    document = {"startsOn": "2026-12-08", "trainedBefore": FIT_DATES[-1], "trainingPanels": len(train),
                "chartSha256": header["sha256"], "candidate": selected["candidate"], "offsets": offsets}
    output.write_text(json.dumps(document, separators=(",", ":")) + "\n", encoding="utf-8")
    _, absence = pick_arrays(header["panels"], "absent")
    picks = predictions[selected["candidate"]]
    fixtures = [{"market": event.market, "date": date.fromordinal(event.day).isoformat(),
                 "scores": (event.distribution @ absence).tolist(), "baseline": event.baseline["absent"],
                 "expected": PAIRS[picks[index]]}
                for index, event in enumerate(events) if event.side == 0 and event.day >= cutoff]
    fixture_path.write_text(json.dumps(fixtures, separators=(",", ":")) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--export-open", type=Path)
    parser.add_argument("--export-fixtures", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers(args.ledgers)
    target, baseline, predictions = candidates(events, header["panels"])
    results = compare(events, target, baseline, predictions)
    output = {"chartSha256": header["sha256"], "closeAfterOpen": header.get("closeAfterOpen", False),
              "fitDates": FIT_DATES, "candidates": len(predictions), "results": results}
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    if args.export_open or args.export_fixtures:
        if not args.export_open or not args.export_fixtures:
            parser.error("Export requires the model and fixture paths")
        export_open(args.export_open, args.export_fixtures, header, events, results, predictions)


if __name__ == "__main__":
    main()
