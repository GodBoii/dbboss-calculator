"""Test whether recent paired hit rewards can select when to use each finalist."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


FINALISTS = runpy.run_path(str(Path(__file__).with_name("verify-sutta-top5-finalists-2025.py")))
STUDY = FINALISTS["STUDY"]
SUMMARIZE = FINALISTS["UPDATE"]["EARLIER"]["summarize"]


def route(weeks: np.ndarray, reward: np.ndarray, span: int, threshold: float) -> np.ndarray:
    """Freeze every decision for the full week before updating on its outcomes."""
    chosen = np.zeros(len(weeks), dtype=bool)
    for week in np.unique(weeks):
        prior = reward[(weeks < week) & (weeks >= week - span)]
        support = np.count_nonzero(prior)
        chosen[weeks == week] = support >= 20 and prior.sum() > threshold * np.sqrt(support)
    return chosen


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date")
    weeks = np.array([(date.fromisoformat(row["date"]).toordinal() - 1) // 7 for row in rows])
    results = {}
    for name, method, baseline, candidate, labels in FINALISTS["finalist_picks"](rows, charts):
        hit_candidate = np.any(candidate == labels[:, None], axis=1).astype(int)
        hit_v2 = np.any(baseline == labels[:, None], axis=1).astype(int)
        reward = hit_candidate - hit_v2
        routes = {"finalist_always": np.ones(len(rows), dtype=bool)}
        for span, threshold in ((4, 0.0), (8, 0.0), (8, 0.75), (16, 0.75)):
            routes[f"weeks_{span}_threshold_{threshold}"] = route(weeks, reward, span, threshold)
        periods = {"2025_q4": ("2025-10-01", "2025-12-31"), **FINALISTS["OPEN"]["PERIODS"]}
        periods["all"] = ("2025-10-01", "2026-12-01")
        tables = {}
        for period, (start, end) in periods.items():
            mask = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, use in zip(rows, mask) if use]
            if selected:
                tables[period] = {
                    model: {"routed": int(chosen[mask].sum()),
                            **SUMMARIZE(selected, baseline[mask],
                                        np.where(chosen[mask, None], candidate[mask], baseline[mask]), labels[mask])}
                    for model, chosen in routes.items()
                }
        results[name] = {"finalist": method, "periods": tables}
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
