"""Check the three leading 2026 recipes on explicit earlier chart windows."""

import argparse
import csv
import gzip
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
UPDATE = runpy.run_path(str(HERE / "study-sutta-top5-close-update.py"))
OPEN = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))
STUDY, LAGS = UPDATE["STUDY"], UPDATE["LAGS"]
START, END = "2025-10-01", "2025-12-31"


def verify(chart: Path, rows: list[dict], start: str = START, end: str = END) -> dict:
    with gzip.open(chart, "rt", encoding="utf-8", newline="") as source:
        outcomes = {
            (row["market"], row["date"]): [sum(map(int, row[side])) % 10 for side in ("open", "close")]
            for row in csv.DictReader(source) if start <= row["date"] <= end
        }
    if not outcomes:
        raise ValueError("No chart outcomes in the requested window.")
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    actual = {(row["market"], row["date"]): row["actual"] for row in rows}
    if actual != outcomes or len(actual) != len(rows):
        raise ValueError(f"Expected all {len(outcomes)} chart events with matching outcomes and no duplicates.")
    result = {name: {"candidate": method, **UPDATE["EARLIER"]["summarize"](rows, before, candidate, labels)}
              for name, method, before, candidate, labels in finalist_picks(rows, STUDY["read_charts"](chart))}
    return {"start": start, "end": end, "markets": sorted({market for market, _ in outcomes}),
            "scores": result}


def finalist_picks(rows: list[dict], charts: dict):
    baseline = [np.stack([STUDY["ranked_scores"](row["v2"][channel]) for row in rows])
                for channel in range(3)]
    native = np.stack([STUDY["ranked_scores"](row["native"][0]) for row in rows])
    open_lags = LAGS["offset_ranks"](charts, rows, 1)
    lag = np.average(list(open_lags.values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"])
    weekday = OPEN["weekday_scores"](charts, rows)
    lag_rank = np.stack([STUDY["rank_blend"](base, score, 1) for base, score in zip(baseline[0], lag)])
    weekday_rank = np.stack([STUDY["rank_blend"](base, score, 1) for base, score in zip(baseline[0], weekday)])
    one = UPDATE["BLEND"]["one_draw_offsets"](rows, charts)
    seven = LAGS["offset_ranks"](charts, rows, 2, lags=(7,))[7]
    offsets = (one + seven) / 2
    scores = [
        ("open", "all_equal", (baseline[0] + native + lag_rank + weekday_rank) / 4),
        ("close_pre", "equal_one_and_seven_draw_offsets", offsets),
        ("close_known", "small_pooled_open_update", np.log(offsets) + 0.10 * UPDATE["open_lift"](charts, rows)),
    ]
    for channel, (name, method, estimates) in enumerate(scores):
        before = np.array([STUDY["top_five"](base) for base in baseline[channel]])
        candidate = np.array([STUDY["top_five"](rank, base)
                              for rank, base in zip(estimates, baseline[channel])])
        labels = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        yield name, method, before, candidate, labels


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    parser.add_argument("--start", type=date.fromisoformat, default=START)
    parser.add_argument("--end", type=date.fromisoformat, default=END)
    args = parser.parse_args()
    if args.start > args.end:
        parser.error("The start date must precede or equal the end date.")
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps(verify(args.chart, rows, args.start.isoformat(), args.end.isoformat()), indent=2))


if __name__ == "__main__":
    main()
