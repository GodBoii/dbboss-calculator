"""Compare the original selected candidates with the finalists on identical draws."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).resolve().parent
FINALISTS = runpy.run_path(str(HERE / "verify-sutta-top5-finalists-2025.py"))
STUDY = FINALISTS["STUDY"]
SUMMARIZE = FINALISTS["UPDATE"]["EARLIER"]["summarize"]


def first_picks(rows: list[dict], charts: dict) -> np.ndarray:
    pool = np.concatenate(list(charts.values()))
    transitions = STUDY["pooled_transitions"](charts)
    picks = np.empty((len(rows), 3, 5), dtype=int)
    for i, row in enumerate(rows):
        day = date.fromisoformat(row["date"]).toordinal()
        local = charts[row["market"]]
        local = local[(local[:, 0] < day) & (local[:, 0] >= day - 730)]
        recent = pool[(pool[:, 0] < day) & (pool[:, 0] >= day - 365)]
        prior = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
        opened = STUDY["experts"](local, recent, prior, day, 1, None)["weekday"]
        closed = STUDY["experts"](local, recent, prior, day, 2, None)["pooled_previous_delta"]
        for endpoint, forecast in enumerate(row["v2"]):
            baseline = STUDY["ranked_scores"](forecast)
            scores = (baseline + opened) / 2 if endpoint == 0 else closed
            picks[i, endpoint] = STUDY["top_five"](scores, baseline)
    return picks


def verify(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date.")
    first = first_picks(rows, charts)
    subsets = {
        "original": np.array(["2026-04-01" <= row["date"] <= "2026-11-26" for row in rows]),
        "expanded": np.ones(len(rows), dtype=bool),
    }
    results = {name: {} for name in subsets}
    for i, (name, _, baseline, current, actual) in enumerate(FINALISTS["finalist_picks"](rows, charts)):
        for subset, mask in subsets.items():
            selected = [row for row, include in zip(rows, mask) if include]
            if selected:
                comparison = SUMMARIZE(selected, first[mask, i], current[mask], actual[mask])
                comparison["first_hits"] = comparison.pop("v2_hits")
                results[subset][name] = {
                    "first_vs_v2": SUMMARIZE(selected, baseline[mask], first[mask, i], actual[mask]),
                    "current_vs_v2": SUMMARIZE(selected, baseline[mask], current[mask], actual[mask]),
                    "current_vs_first": comparison,
                }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for file in args.replays:
        with file.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    print(json.dumps(verify(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
