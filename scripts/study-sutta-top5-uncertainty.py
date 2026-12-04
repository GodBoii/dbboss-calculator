"""Check whether the finalist lifts persist across calendar blocks."""

import argparse
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
FINALISTS = runpy.run_path(str(HERE / "verify-sutta-top5-finalists-2025.py"))


def clustered_interval(groups: dict, confidence: float) -> list[float] | None:
    values = np.array(list(groups.values()))
    if len(values) < 2:
        return None
    rng = np.random.default_rng(1709)
    resampled = values[rng.integers(len(values), size=(20_000, len(values)))].sum(axis=1)
    tail = (1 - confidence) / 2
    return np.round(np.quantile(100 * resampled[:, 0] / resampled[:, 1], [tail, 1 - tail]), 2).tolist()


def sensitivity(rows: list[dict], v2: np.ndarray, candidate: np.ndarray, actual: np.ndarray) -> dict:
    before = (v2 == actual[:, None]).any(axis=1).astype(int)
    after = (candidate == actual[:, None]).any(axis=1).astype(int)
    paired = after - before
    weeks = defaultdict(lambda: [0, 0])
    months = defaultdict(lambda: [0, 0])
    quarters = defaultdict(lambda: [0, 0])
    for row, change in zip(rows, paired):
        day = date.fromisoformat(row["date"])
        for block, key in ((weeks, (day.toordinal() - 1) // 7), (months, row["date"][:7]),
                           (quarters, f"{day.year}-Q{(day.month - 1) // 3 + 1}")):
            block[key][0] += int(change)
            block[key][1] += 1
    total = int(paired.sum())
    count = len(paired)
    return {
        "n": count, "baseline_hits": int(before.sum()), "candidate_hits": int(after.sum()),
        "net_gain": total, "gain_pp": round(100 * total / count, 2),
        "weekly_95_pp": clustered_interval(weeks, 0.95),
        "monthly_95_pp": clustered_interval(months, 0.95),
        "weekly_family_95_pp": clustered_interval(weeks, 1 - 0.05 / 3),
        "monthly_family_95_pp": clustered_interval(months, 1 - 0.05 / 3),
        "quarters": {key: {"n": draws, "gain": gain,
                           "gain_pp_without_quarter": round(100 * (total - gain) / (count - draws), 2)
                           if count > draws else None}
                     for key, (gain, draws) in quarters.items()},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date.")
    charts = FINALISTS["STUDY"]["read_charts"](args.chart)
    report = {channel: {"method": method, **sensitivity(rows, v2, picks, labels)}
              for channel, method, v2, picks, labels in FINALISTS["finalist_picks"](rows, charts)}
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
