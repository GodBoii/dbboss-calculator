"""Replay Sutta digits by marginalizing the existing structural panel model."""

import argparse
import json
import runpy
import sys
from datetime import date
from pathlib import Path

import numpy as np
from scipy.special import softmax


HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "research/v2_weekday_1000"))
from structure import structural_scores
from study import SUTTA, load_history


FINALISTS = runpy.run_path(str(HERE / "verify-sutta-top5-finalists-2025.py"))
STUDY = FINALISTS["STUDY"]
SUMMARIZE = FINALISTS["UPDATE"]["EARLIER"]["summarize"]
MODELS = ("independent", "pairs", "empirical", "transition")


def marginalize(scores: np.ndarray) -> np.ndarray:
    return softmax(scores, axis=-1) @ np.eye(10)[SUTTA]


def predict(history: dict, market: str, day: int, channel: int) -> np.ndarray | None:
    past = {name: draws[(draws[:, 0] < day) & (draws[:, 0] >= day - 850)]
            for name, draws in history.items()}
    own = past[market]
    pool = np.concatenate([draws[-480:] for name, draws in past.items() if name != market])
    if len(own) < 241 or not len(pool):
        return None
    column = 2 if channel == 0 else 3
    known_open = None
    if channel == 2:
        target = history[market][history[market][:, 0] == day, 2]
        if len(target) != 1:
            raise ValueError(f"Expected one known Open on {market} {day}.")
        known_open = int(target[0])
    return marginalize(structural_scores(own, pool, column, known_open))


def study(rows: list[dict], history: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["market"], row["date"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market-date.")
    result = {}
    periods = {"combined": ("2025-01-01", "2026-11-26"),
               "2025": ("2025-01-01", "2025-12-31"),
               "2026": ("2026-01-01", "2026-11-26")}
    for channel, endpoint in enumerate(("open", "close_pre", "close_known")):
        base = np.stack([STUDY["ranked_scores"](row["v2"][channel]) for row in rows])
        baseline = np.array([STUDY["top_five"](scores) for scores in base])
        actual = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        resolved = [predict(history, row["market"], date.fromisoformat(row["date"]).toordinal(), channel)
                    for row in rows]
        eligible = np.array([score is not None for score in resolved])
        signals = np.stack([score if score is not None else np.zeros((4, 10)) for score in resolved])
        variants = {}
        for index, name in enumerate(MODELS):
            evidence = signals[:, index]
            variants[name] = np.array([STUDY["top_five"](score, prior) for score, prior in zip(evidence, base)])
            variants[f"{name}_and_v2"] = np.array([
                STUDY["top_five"](STUDY["rank_blend"](prior, score, 0.5), prior)
                for score, prior in zip(evidence, base)])
        if channel == 1:
            update = FINALISTS["UPDATE"]
            digits = {market: draws[:, [0, 2, 3]].copy() for market, draws in history.items()}
            for draws in digits.values():
                draws[:, 1:] = SUTTA[draws[:, 1:]]
            one = update["BLEND"]["one_draw_offsets"](rows, digits)
            seven = update["LAGS"]["offset_ranks"](digits, rows, 2, lags=(7,))[7]
            offsets = (one + seven) / 2
            offset_rank = np.stack([STUDY["rank_blend"](prior, scores, 1)
                                    for prior, scores in zip(base, offsets)])
            independent_rank = np.stack([STUDY["rank_blend"](prior, scores, 1)
                                         for prior, scores in zip(base, signals[:, 0])])
            mixed = np.where(eligible[:, None], 0.75 * offset_rank + 0.25 * independent_rank, offset_rank)
            for name, scores in (("offset_finalist", offsets), ("offset_and_independent", mixed)):
                variants[name] = np.array([STUDY["top_five"](score, prior) for score, prior in zip(scores, base)])
        result[endpoint] = {}
        for period, (start, end) in periods.items():
            mask = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, include in zip(rows, mask) if include]
            if selected:
                result[endpoint][period] = {"model_draws": int((mask & eligible).sum()),
                    "scores": {name: SUMMARIZE(selected, baseline[mask],
                                                picks[mask] if name.startswith("offset_") else
                                                np.where(eligible[mask, None], picks[mask], baseline[mask]),
                                                actual[mask]) for name, picks in variants.items()}}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    print(json.dumps(study(rows, load_history(args.chart)), indent=2))


if __name__ == "__main__":
    main()
