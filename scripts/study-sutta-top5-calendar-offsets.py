"""Compare exact calendar-day offsets with offsets by completed draw count."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
BLEND = runpy.run_path(str(HERE / "study-sutta-top5-close-combination.py"))
PERIODS = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))["PERIODS"]
STUDY, LAGS = BLEND["STUDY"], BLEND["LAGS"]


def calendar_pairs(chart: np.ndarray, lag: int, side: int) -> np.ndarray:
    dates = chart[:, 0]
    previous = np.searchsorted(dates, dates - lag)
    known = dates[previous] == dates - lag
    anchor = chart[previous[known]]
    target = chart[known]
    return np.column_stack((target[:, 0], (target[:, side] - anchor[:, side]) % 10,
                            (target[:, side] - anchor[:, 3 - side]) % 10))


def calendar_forecasts(charts: dict, rows: list[dict], lag: int, side: int) -> tuple[np.ndarray, np.ndarray]:
    by_market = {market: calendar_pairs(chart, lag, side) for market, chart in charts.items()}
    pooled = np.concatenate(list(by_market.values()))
    result = np.full((len(rows), 10), 0.1)
    available = np.zeros(len(rows), dtype=bool)
    for idx, row in enumerate(rows):
        target = date.fromisoformat(row["date"]).toordinal()
        market = row["market"]
        chart = charts[market]
        anchor = chart[chart[:, 0] == target - lag]
        if len(anchor) != 1:
            continue
        available[idx] = True
        past_pool = pooled[(pooled[:, 0] < target) & (pooled[:, 0] >= target - 730)]
        local = by_market[market]
        local = local[(local[:, 0] < target) & (local[:, 0] >= target - 730 + lag)]
        effects = []
        for column, reference in ((1, side), (2, 3 - side)):
            prior = STUDY["frequency"](past_pool[:, column])
            counts = np.bincount(local[:, column], minlength=10)
            effects.append(np.roll((counts + 500 * prior) / (len(local) + 500), anchor[0, reference]))
        result[idx] = 0.75 * effects[0] + 0.25 * effects[1]
    return result, available


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected a nonempty replay with unique market and date keys.")
    periods = {**PERIODS, "2025_q4": ("2025-10-01", "2025-12-31"), "combined": ("2025-10-01", "2026-12-01")}
    results = {}
    offsets = {1: LAGS["offset_ranks"](charts, rows, 1), 2: LAGS["offset_ranks"](charts, rows, 2, lags=(7,))}
    draw_blends = {
        1: np.average(list(offsets[1].values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"]),
        2: (BLEND["one_draw_offsets"](rows, charts) + offsets[2][7]) / 2,
    }
    calendar = {side: (calendar_forecasts(charts, rows, 7, side), calendar_forecasts(charts, rows, 1, side))
                for side in (1, 2)}
    for channel, name in enumerate(("open", "close_pre", "close_known")):
        side = 1 if channel == 0 else 2
        base = np.stack([STUDY["ranked_scores"](row["v2"][channel]) for row in rows])
        actual = np.array([row["actual"][side - 1] for row in rows])
        by_draw = offsets[side][7]
        (seven, has_seven), (one, has_one) = calendar[side]
        draw_blend = draw_blends[side]
        continued = np.where(has_seven[:, None], seven, by_draw)
        calendar_mix = (np.where(has_one[:, None], one, draw_blend) + continued) / 2
        variants = {"calendar_7_or_draw_7": continued, "calendar_mix": calendar_mix,
                    "draw_reference": draw_blend, "calendar_plus_draw": (calendar_mix + draw_blend) / 2}
        picks = {label: np.array([STUDY["top_five"](score, ref) for score, ref in zip(scores, base)])
                 for label, scores in variants.items()}
        before = np.array([STUDY["top_five"](ref) for ref in base])
        results[name] = {}
        for period, (start, end) in periods.items():
            mask = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, eligible in zip(rows, mask) if eligible]
            if selected:
                results[name][period] = {
                    "one_day_coverage": int(has_one[mask].sum()), "seven_day_coverage": int(has_seven[mask].sum()),
                    "scores": {label: BLEND["EARLIER"]["summarize"](selected, before[mask], forecast[mask], actual[mask])
                               for label, forecast in picks.items()},
                }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
