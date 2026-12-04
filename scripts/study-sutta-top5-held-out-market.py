"""Compare Close offsets with and without the target market in the shared pool."""

import argparse
import json
import runpy
from collections import defaultdict
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
POOL = runpy.run_path(str(HERE / "study-sutta-top5-pool-parity.py"))
STUDY = POOL["STUDY"]
SUMMARIZE = POOL["BLEND"]["EARLIER"]["summarize"]


def held_out_picks(rows: list[dict], charts: dict) -> np.ndarray:
    positions = defaultdict(list)
    for index, row in enumerate(rows):
        positions[row["market"]].append(index)
    picks = np.empty((len(rows), 5), dtype=int)
    for market, indices in positions.items():
        sources = {name: history for name, history in charts.items() if name != market}
        if not sources:
            raise ValueError("The held-out comparison requires at least two markets.")
        picks[indices] = POOL["offset_picks"]([rows[index] for index in indices], charts, sources)
    return picks


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["market"], row["date"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market and date.")
    held_out = held_out_picks(rows, charts)
    full_pool = POOL["offset_picks"](rows, charts, charts)
    baseline = np.array([[digit for digit, _ in row["v2"][1][:5]] for row in rows])
    actual = np.array([row["actual"][1] for row in rows])
    periods = {"combined": ("2025-07-01", "2026-12-01"),
               "2025_half": ("2025-07-01", "2025-12-31"), **POOL["OPEN"]["PERIODS"]}
    results = {}
    for name, (start, end) in periods.items():
        use = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, eligible in zip(rows, use) if eligible]
        if not selected:
            continue
        results[name] = {
            "full_pool_vs_v2": SUMMARIZE(selected, baseline[use], full_pool[use], actual[use]),
            "held_out_vs_v2": SUMMARIZE(selected, baseline[use], held_out[use], actual[use]),
            "held_out_vs_full_pool": SUMMARIZE(selected, full_pool[use], held_out[use], actual[use]),
            "different_pick_sets": int(np.any(np.sort(full_pool[use], axis=1) != np.sort(held_out[use], axis=1),
                                             axis=1).sum()),
        }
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
