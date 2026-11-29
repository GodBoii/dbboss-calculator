"""Score the two frozen pair challengers on newly completed weekday draws."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from pair_features import SIGNALS, WINDOWS, build_features
from pair_screen import endpoints, transformed
from study import load_history

FIRST_NEW_DATE = "2026-11-30"
CHALLENGERS = (("open", "filled60"), ("close_pre", "sp30"))


def score(events: list[dict], history: dict[str, np.ndarray], frozen: dict) -> dict:
    results = {}
    for channel, endpoint in CHALLENGERS:
        case = endpoints(events, channel)[endpoint]
        stages = frozen["channels"][channel][endpoint]["selected"]
        score_grid = case.scores.copy()
        windows = sorted({stage["window"] for stage in stages})
        needed = {}
        for window in windows:
            raw = []
            for event in events:
                day = date.fromisoformat(event["iso"])
                ordinal, market = day.toordinal(), event["market"]
                past = {name: rows[np.searchsorted(rows[:, 0], ordinal - max(WINDOWS)):np.searchsorted(rows[:, 0], ordinal)]
                        for name, rows in history.items()}
                peers = [rows for name, rows in past.items() if name not in (market, "Supreme Day")]
                if not len(past[market]):
                    raise ValueError(f"Missing earlier history on {day} for {market}")
                raw.append(build_features(past[market], peers, 2 if channel == "open" else 3,
                                          day.weekday(), None, ordinal, window))
            needed[window] = np.asarray(raw, dtype=np.float32)
        for stage in stages:
            feature = needed[stage["window"]][:, SIGNALS.index(stage["signal"])]
            score_grid += stage["weight"] * transformed(feature, stage["transform"])
        hit = case.hits(score_grid)
        by_date = {}
        for day in sorted({event["iso"] for event in events}):
            keep = case.eligible & np.array([event["iso"] == day for event in events])
            by_date[day] = {"draws": int(keep.sum()), "v2_hits": int(case.baseline[keep].sum()),
                            "challenger_hits": int(hit[keep].sum())}
        results[f"{channel}/{endpoint}"] = {
            "draws": int(case.eligible.sum()), "v2_hits": int(case.baseline.sum()),
            "challenger_hits": int(hit.sum()), "by_date": by_date,
        }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("replay", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for path in args.replay:
        with path.open(encoding="utf-8-sig") as stream:
            events.extend(json.loads(line) for line in stream if line.strip())
    keys = {(event["iso"], event["market"]) for event in events}
    if not events or len(keys) != len(events):
        parser.error("provide a nonempty replay with one row per market and date")
    if any(day < FIRST_NEW_DATE or date.fromisoformat(day).weekday() >= 4 for day, _ in keys):
        parser.error(f"replay dates must be Monday–Thursday on or after {FIRST_NEW_DATE}")
    frozen_path = Path(__file__).with_name("pair-screen-results.json")
    frozen = json.loads(frozen_path.read_text(encoding="utf-8"))
    print(json.dumps(score(events, load_history(args.source), frozen), indent=2))


if __name__ == "__main__":
    main()
