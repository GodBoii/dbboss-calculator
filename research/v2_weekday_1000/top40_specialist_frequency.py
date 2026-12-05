"""Test guarded specialist swaps using earlier exact-panel frequencies."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import KIND, PANELS, SUTTA
from top40_open import merged_history
from top40_specialists import select_tail
from top40_transition import PERIODS, chart_history


def frequency(history: dict, market: str, day: int, channel: str, opened: int | None, window: int) -> np.ndarray:
    column = 2 if channel == "open" else 3
    peers = []
    for rows in history.values():
        peers.append(rows[(rows[:, 0] < day) & (rows[:, 0] >= day - window), column])
    pooled = np.bincount(np.concatenate(peers), minlength=len(PANELS)) + 1
    own = history[market]
    own = own[(own[:, 0] < day) & (own[:, 0] >= day - window)]
    base = np.bincount(own[:, column], minlength=len(PANELS)) + 80 * pooled / pooled.sum()
    context = (own[:, 1] == date.fromordinal(day).weekday()) if opened is None else (SUTTA[own[:, 2]] == SUTTA[opened])
    exact = np.bincount(own[context, column], minlength=len(PANELS)) + 40 * base / base.sum()
    return np.log(np.stack((base / base.sum(), exact / exact.sum())))


def score(events: list[dict], channel: str, history: dict, extension: dict) -> dict:
    dates = np.array([row["date"] for row in events])
    target = np.array([row["actual"][channel == "known"] for row in events])
    top = np.array([row[channel]["experts"]["sp30"][:10] for row in events])
    probabilities = np.log(np.array([row[channel]["probabilities"] for row in events]))
    windows = (180, 365, 730)
    signals = {window: np.stack([frequency(history if row["date"] < "2026-12-02" else extension, row["market"],
                                          date.fromisoformat(row["date"]).toordinal(), channel,
                                          row["actual"][0] if channel == "known" else None, window)
                                for row in events]) for window in windows}
    output = {}
    for name, kind in (("sp", 3), ("dp", 2)):
        base = np.array([row[channel]["specialistCopies"][name] for row in events])
        original = (base == target[:, None]).any(axis=1)
        rows = np.arange(len(base))[:, None]
        bonus = np.zeros(probabilities.shape)
        bonus[rows, base] = 0.75 * np.linspace(1, 0.2, base.shape[1])
        variants = []
        for window, values in signals.items():
            for i, label in enumerate(("local", "conditional")):
                for weight in (0.25, 0.75):
                    for swaps in (4, 8):
                        picks = select_tail(probabilities + weight * values[:, i] + bonus, base, top, kind, base.shape[1] - swaps)
                        wins = (picks == target[:, None]).any(axis=1)
                        metrics = {}
                        for block, (start, end) in PERIODS.items():
                            mask = (dates >= start) & (dates < end) & (KIND[target] == kind)
                            metrics[block] = {"n": int(mask.sum()), "base": int((mask & original).sum()), "hits": int((mask & wins).sum()),
                                              "wins": int((mask & wins & ~original).sum()), "losses": int((mask & original & ~wins).sum())}
                        variants.append(dict(window=window, feature=label, weight=weight, swaps=swaps, periods=metrics))

        def gain(recipe: dict, period: str) -> int:
            counts = recipe["periods"][period]
            return counts["wins"] - counts["losses"]

        eligible = (recipe for recipe in variants if gain(recipe, "development") >= 0 and gain(recipe, "selection") > 0)
        output[name] = {"selected": max(eligible, key=lambda recipe: (gain(recipe, "selection"), gain(recipe, "development")), default=None),
                        "variants": variants}
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("extension", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(json.loads(line) for line in source if line.strip())
    assert len(events) == len({(row["date"], row["market"]) for row in events})
    source, extension = merged_history(), chart_history(args.extension)
    report = {channel: score(events, channel, source, extension) for channel in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
