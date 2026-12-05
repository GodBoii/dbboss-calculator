"""Refit the frozen cutoff recipe using April–June 2026 labels only."""

import argparse
import json
from pathlib import Path

import numpy as np

from top40_learned_cutoff import fit, inputs, shortlist
from top40_transition import PERIODS


def evaluate(events: list[dict], channel: str, recipe: dict) -> dict:
    features, candidates, lists, target = zip(*(inputs(row, channel) for row in events), strict=True)
    x, eligible, base, actual = (np.array(values) for values in (features, candidates, lists, target))
    dates = np.array([row["date"] for row in events])
    rows = np.arange(len(events))
    keep = recipe["keep"]
    eligible[rows[:, None], base[:, :keep]] = False
    training = (dates >= "2026-04-01") & (dates < "2026-07-01") & eligible[rows, actual]
    weights = fit(x[training], eligible[training], actual[training], recipe["ridge"])
    anchor = np.zeros(eligible.shape)
    anchor[rows[:, None], base] = np.arange(40, 0, -1) / 40
    production = (base == actual[:, None]).any(axis=1)
    legacy = np.array([row[channel]["hits"]["merged60"] for row in events], dtype=bool)
    assert np.array_equal(production, [row[channel]["hits"]["sp30"] for row in events])
    periods = {}
    for mode, coefficients in (("refit", weights), ("frozen", np.array(recipe["weights"]))):
        ranked = shortlist(anchor + recipe["strength"] * (x @ coefficients), eligible, base, keep)
        hits = (ranked == actual[:, None]).any(axis=1)
        periods[mode] = {}
        for name, (start, end) in PERIODS.items():
            block = (dates >= start) & (dates < end)
            assert block.any()
            periods[mode][name] = {"draws": int(block.sum()), "hits": int(hits[block].sum()),
                                   "current40": int(production[block].sum()), "old60": int(legacy[block].sum()),
                                   "wins_vs60": int((hits & ~legacy & block).sum()),
                                   "losses_vs60": int((~hits & legacy & block).sum())}
    return {"fit_rows": int(training.sum()), "keep": keep, "ridge": recipe["ridge"],
            "strength": recipe["strength"], "refit_weights": weights.tolist(), "periods": periods}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("recipe", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    frozen = json.loads(args.recipe.read_text(encoding="utf-8"))
    events = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            events.extend(json.loads(line) for line in stream if line.strip())
    assert len(events) == len({(row["date"], row["market"]) for row in events})
    report = {channel: evaluate(events, channel, frozen[channel]["selected"]) for channel in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
