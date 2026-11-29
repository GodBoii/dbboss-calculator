"""Recalibrate V2 appearance probabilities using earlier matched forecasts."""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np

from long_history_one_digit import PERIODS, paired
from one_digit_study import date_number, read_inputs, values, weekday


def evaluate(events: list, destination: Path) -> None:
    iso = np.array([event[0] for event in events])
    dates = np.array([date_number(day) for day in iso])
    names = np.array([event[1] for event in events])
    opened = np.array([event[2] == "open" for event in events])
    observations = np.stack([values(event[3]) for event in events])
    model = np.array([event[4] for event in events])
    assert np.all((model > 0) & (model < 1))
    baseline = observations[np.arange(len(events)), model.argmax(axis=1)]
    residual = observations - model
    calibration_start = date_number("2025-10-01")
    evaluation_start = date_number("2026-01-01")
    tune = (dates >= calibration_start) & (dates < evaluation_start)
    future = dates >= evaluation_start
    plan = list(itertools.product((60, 120, 240), (.25, .5, 1.), (0., .5, 1.), (False, True)))
    scores = np.tile(model, (len(plan), 1, 1))
    for day in np.unique(dates[dates >= calibration_start]):
        past = dates < day
        for i in np.flatnonzero(dates == day):
            same_side = past & (opened == opened[i])
            same_market = same_side & (names == names[i])
            for win_idx, window in enumerate((60, 120, 240)):
                recent = dates >= day - window
                age = day - dates
                decay = np.exp(-age / (window / 2))
                for use_weekday in (False, True):
                    allowed = recent & ((weekday(dates) == weekday(day)) if use_weekday else True)
                    pool = same_side & allowed
                    own = same_market & allowed
                    pool_adjustment = (decay[pool] @ residual[pool]) / (decay[pool].sum() + 50)
                    own_adjustment = (decay[own] @ (residual[own] - pool_adjustment)) / (decay[own].sum() + 80)
                    for index, (span, overall_weight, own_weight, weekly) in enumerate(plan):
                        if span == window and use_weekday == weekly:
                            scores[index, i] += overall_weight * (pool_adjustment + own_weight * own_adjustment)
    picks = scores.argmax(axis=2)
    hits = [baseline, *observations[np.arange(len(events))[None, :], picks]]
    # Rule selection ends before any 2026 score is used.
    selected = max(range(len(hits)), key=lambda i: int((hits[i] - baseline)[tune].sum()))
    finalists = hits[selected]
    november = iso >= "2026-11-01"
    result = {
        "settings": len(plan), "chosen": plan[selected - 1] if selected else "V2",
        "unique_forecasts": len({row[tune | future].astype(np.uint8).tobytes() for row in picks}),
        "selection": paired(finalists, baseline, tune, iso),
        "all checks": paired(finalists, baseline, future, iso),
        "november": paired(finalists, baseline, november, iso),
        "open checks": paired(finalists, baseline, future & opened, iso),
        "close checks": paired(finalists, baseline, future & ~opened, iso),
    }
    for name, start, end in PERIODS[1:]:
        result[name] = paired(finalists, baseline, (iso >= start) & (iso < end), iso)
    destination.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("marginals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events, _, _ = read_inputs(args.source, args.marginals)
    evaluate(events, args.output)


if __name__ == "__main__":
    main()
