"""Compare simple Open combinations on the complete earlier and later replays."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


EARLIER = runpy.run_path(str(Path(__file__).with_name("verify-sutta-top5-earlier.py")))
LAGS = EARLIER["LAGS"]
STUDY = EARLIER["STUDY"]
PERIODS = {
    "all": ("2026-01-01", "2026-12-01"),
    "earlier": ("2026-01-01", "2026-03-31"),
    "development": ("2026-04-01", "2026-08-31"),
    "validation": ("2026-09-01", "2026-10-31"),
    "late": ("2026-11-01", "2026-11-26"),
    "extension": ("2026-11-27", "2026-12-01"),
}


def weekday_scores(charts: dict, rows: list[dict]) -> np.ndarray:
    result = []
    for row in rows:
        day = date.fromisoformat(row["date"]).toordinal()
        history = charts[row["market"]]
        prior = history[(history[:, 0] < day) & (history[:, 0] >= day - 730)]
        result.append(STUDY["frequency"](prior[(prior[:, 0] - day) % 7 == 0, 1]))
    return np.stack(result)


def study(charts: dict, rows: list[dict]) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market and draw date.")
    baseline = np.stack([STUDY["ranked_scores"](row["v2"][0]) for row in rows])
    native = np.stack([STUDY["ranked_scores"](row["native"][0]) for row in rows])
    weekday = weekday_scores(charts, rows)
    offsets = LAGS["offset_ranks"](charts, rows, 1)
    lag = np.average(list(offsets.values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"])
    lag_rank = np.stack([STUDY["rank_blend"](base, scores, 1) for base, scores in zip(baseline, lag)])
    weekday_rank = np.stack([STUDY["rank_blend"](base, scores, 1) for base, scores in zip(baseline, weekday)])
    scores = {
        "native": native, "lag_mixture": lag, "weekday_blend": (baseline + weekday) / 2,
        "lag_and_native": (lag_rank + native) / 2,
        "lag_and_weekday": (lag_rank + weekday_rank) / 2,
        "v2_and_native": (baseline + native) / 2,
        "all_equal": (baseline + native + lag_rank + weekday_rank) / 4,
    }
    before = np.array([STUDY["top_five"](score) for score in baseline])
    actual = np.array([row["actual"][0] for row in rows])
    picks = {name: np.array([STUDY["top_five"](score, base) for score, base in zip(model, baseline)])
             for name, model in scores.items()}
    tables = {}
    for period, (start, end) in PERIODS.items():
        use = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, matched in zip(rows, use) if matched]
        if selected:
            tables[period] = {name: EARLIER["summarize"](selected, before[use], model[use], actual[use])
                              for name, model in picks.items()}
    return tables


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps(study(STUDY["read_charts"](args.chart), rows), indent=2))


if __name__ == "__main__":
    main()
