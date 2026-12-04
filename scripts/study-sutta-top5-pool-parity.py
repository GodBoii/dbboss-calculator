"""Measure how the Close blend changes with the app's production market pool."""

import argparse
import json
import runpy
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
BLEND = runpy.run_path(str(HERE / "study-sutta-top5-close-combination.py"))
OPEN = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))
STUDY, LAGS = BLEND["STUDY"], BLEND["LAGS"]


def offset_picks(rows: list[dict], charts: dict, sources: dict) -> np.ndarray:
    one = BLEND["one_draw_offsets"](rows, charts, sources)
    seven = LAGS["offset_ranks"](charts, rows, 2, pool=sources, lags=(7,))[7]
    return np.array([STUDY["top_five"](scores, STUDY["ranked_scores"](row["v2"][1]))
                     for row, scores in zip(rows, (one + seven) / 2)])


def study(rows: list[dict], charts: dict, app_markets: list[str]) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected a nonempty replay with one row per market and date.")
    if len(set(app_markets)) != len(app_markets) or not set(app_markets) <= set(charts):
        raise ValueError("Expected a list of distinct production markets in the chart.")
    before = np.array([[digit for digit, _ in row["v2"][1][:5]] for row in rows])
    actual = np.array([row["actual"][1] for row in rows])
    research = offset_picks(rows, charts, charts)
    app = offset_picks(rows, charts, {name: charts[name] for name in app_markets})
    periods = {"2025_q4": ("2025-10-01", "2025-12-31"), **OPEN["PERIODS"],
               "combined": ("2025-10-01", "2026-12-01")}
    scores = {}
    for period, (start, end) in periods.items():
        mask = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, use in zip(rows, mask) if use]
        if not selected:
            continue
        summarize = BLEND["EARLIER"]["summarize"]
        scores[period] = {
            "research_pool": summarize(selected, before[mask], research[mask], actual[mask]),
            "app_pool": summarize(selected, before[mask], app[mask], actual[mask]),
            "changed_sets": int(np.any(np.sort(research[mask], axis=1) != np.sort(app[mask], axis=1), axis=1).sum()),
        }
    return {"research_markets": sorted(charts), "app_markets": sorted(app_markets), "scores": scores}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("market_list", type=Path, help="JSON list from POOLED_ANALYSIS_MARKETS")
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for file in args.replays:
        with file.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    markets = json.loads(args.market_list.read_text(encoding="utf-8-sig"))
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart), markets), indent=2))


if __name__ == "__main__":
    main()
