"""Compare offset pooling by the app's day and night sessions."""

import argparse
import json
import runpy
import subprocess
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
UPDATE = runpy.run_path(str(HERE / "study-sutta-top5-close-update.py"))
OPEN = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))
STUDY, LAGS, EARLIER = UPDATE["STUDY"], UPDATE["LAGS"], UPDATE["EARLIER"]


def components(rows: list[dict], charts: dict, pool: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    open_lags = LAGS["offset_ranks"](charts, rows, 1, pool=pool)
    opened = np.average(list(open_lags.values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"])
    one = UPDATE["BLEND"]["one_draw_offsets"](rows, charts, pool)
    seven = LAGS["offset_ranks"](charts, rows, 2, pool=pool, lags=(7,))[7]
    return opened, (one + seven) / 2, UPDATE["open_lift"](pool, rows)


def separate(rows: list[dict], charts: dict, sessions: list[list[str]]) -> tuple[np.ndarray, ...]:
    outputs = [np.empty((len(rows), 10)) for _ in range(3)]
    seen = set()
    for markets in sessions:
        pool = {name: charts[name] for name in markets if name in charts}
        mask = np.array([row["market"] in pool for row in rows])
        if not mask.any():
            continue
        if seen.intersection(pool):
            raise ValueError("Each market must belong to one session.")
        seen.update(pool)
        slate = [row for row, include in zip(rows, mask) if include]
        for destination, model in zip(outputs, components(slate, charts, pool)):
            destination[mask] = model
    if not {row["market"] for row in rows} <= seen:
        raise ValueError("Session list is missing a replay market.")
    return tuple(outputs)


def study(rows: list[dict], charts: dict, sessions: list[list[str]]) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and draw date.")
    shared = components(rows, charts, charts)
    split = separate(rows, charts, sessions)
    base = [np.stack([STUDY["ranked_scores"](row["v2"][i]) for row in rows]) for i in range(3)]
    native = np.stack([STUDY["ranked_scores"](row["native"][0]) for row in rows])
    weekday = np.stack([STUDY["rank_blend"](v2, scores, 1)
                        for v2, scores in zip(base[0], OPEN["weekday_scores"](charts, rows))])
    score_sets = {}
    for weight in (0, 0.5, 1):
        opened, closed, lift = [(1 - weight) * a + weight * b for a, b in zip(shared, split)]
        lag_rank = np.stack([STUDY["rank_blend"](v2, scores, 1) for v2, scores in zip(base[0], opened)])
        score_sets[str(weight)] = [(base[0] + native + lag_rank + weekday) / 4, closed, np.log(closed) + .10 * lift]
    periods = {"combined": ("2025-07-01", "2026-12-01"),
               "2025_half": ("2025-07-01", "2025-12-31"), **OPEN["PERIODS"]}
    results = {}
    for channel, name in enumerate(("open", "close_pre", "close_known")):
        label = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        baseline = np.array([STUDY["top_five"](score) for score in base[channel]])
        picks = {key: np.array([STUDY["top_five"](score, v2) for score, v2 in zip(values[channel], base[channel])])
                 for key, values in score_sets.items()}
        results[name] = {}
        for period, (start, end) in periods.items():
            mask = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, keep in zip(rows, mask) if keep]
            if selected:
                results[name][period] = {weight: EARLIER["summarize"](selected, baseline[mask], forecast[mask], label[mask])
                                         for weight, forecast in picks.items()}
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
    sessions = json.loads(subprocess.check_output(
        ["node", "-e", "require('./research/dp_panel_v3/ts-loader.cjs'); "
         "const m=require('./src/lib/analysis-markets.ts'); console.log(JSON.stringify([m.DAY_MARKETS,m.NIGHT_MARKETS]));"],
        cwd=HERE.parent, text=True))
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart), sessions), indent=2))


if __name__ == "__main__":
    main()
