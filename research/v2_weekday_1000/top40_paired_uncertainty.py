"""Estimate later-block uncertainty for the two frozen prospective challengers."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import KIND, PANELS, SUTTA
from top40_learned_cutoff import inputs, shortlist
from top40_open import merged_history
from top40_transition import chart_history
from top40_within_sutta import panel_rates, replace_within_groups


def paired_summary(dates: list[str], baseline: np.ndarray, candidate: np.ndarray) -> dict:
    assert len(dates) == len(baseline) == len(candidate) and dates
    delta = candidate.astype(int) - baseline.astype(int)
    weeks = np.array([(date.fromisoformat(day).toordinal() - 1) // 7 for day in dates])
    groups, membership = np.unique(weeks, return_inverse=True)
    counts = np.bincount(membership)
    changes = np.bincount(membership, delta)
    indices = np.random.default_rng(20261205).integers(len(groups), size=(10000, len(groups)))
    estimates = 100 * changes[indices].sum(axis=1) / counts[indices].sum(axis=1)
    without = (delta.sum() - changes) / (len(dates) - counts) if len(groups) > 1 else None
    return {"n": len(dates), "weeks": len(groups), "baseline": int(baseline.sum()), "hits": int(candidate.sum()),
            "wins": int((delta > 0).sum()), "losses": int((delta < 0).sum()),
            "interval_pp": np.quantile(estimates, [0.025, 0.975]).tolist() if len(groups) >= 4 else None,
            "leave_one_week_out_pp": [float(100 * without.min()), float(100 * without.max())] if without is not None else None}


def open_picks(events: list[dict], history: dict, extension: dict, recipe: dict) -> np.ndarray:
    base = np.array([row["open"]["experts"]["sp30"] for row in events])
    scores = np.full((len(events), len(PANELS)), -np.inf)
    assert (recipe["feature"], recipe["group"]) == ("weekday", "sutta_kind")
    for i, event in enumerate(events):
        experts = event["open"]["experts"]
        order = list(dict.fromkeys(experts["sp30"] + experts["full40"] + experts["proportional40"]
                                   + experts["localBlend"] + experts["recentBlend"]))
        day = event["date"]
        rates = panel_rates(history if day < "2026-12-02" else extension, event["market"],
                            date.fromisoformat(day).toordinal(), "open", 0)[2]
        scores[i, order] = -np.arange(len(order)) / 40 + recipe["weight"] * rates[order]
    return replace_within_groups(base, scores, SUTTA * 3 + KIND - 1, recipe["protected"])


def known_picks(events: list[dict], recipe: dict) -> np.ndarray:
    feature_rows, eligible_rows, base_rows, _ = zip(*(inputs(row, "known") for row in events), strict=True)
    base = np.array(base_rows)
    eligible = np.array(eligible_rows)
    row_index = np.arange(len(base))[:, None]
    keep = recipe["keep"]
    eligible[row_index, base[:, :keep]] = False
    anchor = np.zeros(eligible.shape)
    anchor[row_index, base] = np.arange(40, 0, -1) / 40
    return shortlist(anchor + recipe["strength"] * (np.array(feature_rows) @ np.array(recipe["weights"])), eligible, base, keep)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("reports", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(row for line in source if line.strip() and (row := json.loads(line))["date"] >= "2026-11-01")
    events.sort(key=lambda row: (row["date"], row["market"]))
    assert len(events) == len({(row["date"], row["market"]) for row in events})
    days = [row["date"] for row in events]
    open_recipe = json.loads((args.reports / "panel-top40-within-sutta-results.json").read_text(encoding="utf-8"))["open"]["selected"]
    close_recipe = json.loads((args.reports / "panel-top40-learned-cutoff-results.json").read_text(encoding="utf-8"))["known"]["selected"]
    chart = chart_history(args.reports / "panel-top40-dec05-chart.json.gz")
    output = {}
    for channel, picks in (("open", open_picks(events, merged_history(), chart, open_recipe)), ("known", known_picks(events, close_recipe))):
        actual = np.array([row["actual"][channel == "known"] for row in events])
        baseline = np.array([row[channel]["hits"]["sp30"] for row in events])
        hits = (picks == actual[:, None]).any(axis=1)
        output[channel] = paired_summary(days, baseline, hits)
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
