"""Transfer existing structured likelihoods to the exact V2 copy budgets."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from structure import structural_scores
from study import KIND
from top40_open import merged_history
from top40_probability_budget import forecast
from top40_specialists import select_tail
from top40_transition import PERIODS, chart_history


def earlier_features(history: dict, market: str, day: int, opened: int | None) -> np.ndarray | None:
    past = {name: rows[(rows[:, 0] >= day - 850) & (rows[:, 0] < day)] for name, rows in history.items()}
    own = past[market]
    others = np.concatenate([rows[-480:] for name, rows in past.items() if name != market])
    if len(own) < 241 or not len(others):
        return None
    return structural_scores(own, others, 2 if opened is None else 3, opened)


def evaluate(events: list[dict], archive: dict, recent: dict, channel: str) -> dict:
    dates = np.array([event["date"] for event in events])
    actual = np.array([event["actual"][channel == "known"] for event in events])
    base = np.array([event[channel]["experts"]["production40"] for event in events])
    top = np.array([event[channel]["experts"]["sp30"][:10] for event in events])
    sp = np.array([event[channel]["specialistCopies"]["sp"] for event in events])
    dp = np.array([event[channel]["specialistCopies"]["dp"] for event in events])
    legacy = np.array([event[channel]["hits"]["merged60"] for event in events], dtype=bool)
    scores = np.log(np.array([event[channel]["probabilities"] for event in events]))
    estimates = [earlier_features(archive if event["date"] < "2026-12-02" else recent, event["market"],
                                  date.fromisoformat(event["date"]).toordinal(), event["actual"][0] if channel == "known" else None)
                 for event in events]
    eligible = np.array([value is not None for value in estimates])
    signals = np.stack([value if value is not None else np.zeros((4, scores.shape[1])) for value in estimates])
    signals = (signals - signals.mean(axis=2, keepdims=True)) / signals.std(axis=2, keepdims=True).clip(0.01)
    variants = []
    for index, name in enumerate(("independent", "pairs", "empirical", "transition")):
        for weight in (0.1, 0.3, 0.6):
            rerank = scores + weight * signals[:, index]
            for protected in (True, False):
                picks = {"top40": (base, forecast(rerank, base, 32 if protected else 10), None),
                         "sp30": (sp, select_tail(rerank, sp, top, 3, 26 if protected else 15), 3),
                         "dp20": (dp, select_tail(rerank, dp, top, 2, 16 if protected else 10), 2)}
                periods = {}
                for period, (start, end) in PERIODS.items():
                    window = (dates >= start) & (dates < end)
                    periods[period] = {"old60": int((legacy & window).sum()), "model_draws": int((window & eligible).sum())}
                    for metric, (old, new, kind) in picks.items():
                        block = window if kind is None else window & (KIND[actual] == kind)
                        ref = (old == actual[:, None]).any(axis=1)
                        hit = np.where(eligible, (new == actual[:, None]).any(axis=1), ref)
                        periods[period][metric] = {"draws": int(block.sum()), "base": int((block & ref).sum()),
                                                   "hits": int((block & hit).sum()), "wins": int((block & hit & ~ref).sum()),
                                                   "losses": int((block & ref & ~hit).sum())}
                variants.append(dict(feature=name, weight=weight, protected=protected, periods=periods))

    def gain(rule, period, metric):
        block = rule["periods"][period][metric]
        return block["hits"] - block["base"]

    selected = {}
    for metric in ("top40", "sp30", "dp20"):
        viable = (rule for rule in variants if gain(rule, "development", metric) >= 0 and gain(rule, "selection", metric) > 0)
        selected[metric] = max(viable, key=lambda r: (gain(r, "selection", metric), gain(r, "development", metric)), default=None)
    return {"selected": selected, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("extension", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    events = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as stream:
            next(stream)
            events.extend(json.loads(line) for line in stream if line.strip())
    assert len(events) == len({(row["date"], row["market"]) for row in events})
    archive, recent = merged_history(), chart_history(args.extension)
    result = {channel: evaluate(events, archive, recent, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
