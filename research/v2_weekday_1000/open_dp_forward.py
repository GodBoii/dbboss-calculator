"""Freeze or score the Open DP cutoff model without refitting on evaluation outcomes."""

import argparse
import json
from pathlib import Path

import numpy as np

from pair_screen import endpoints, transformed
from panel_branches import features, fit_weights, load_training, parent_scores
from study import KIND, load_history

MODEL = Path(__file__).resolve().parents[2] / "src/lib/combined-open-dp-weights.json"
BRANCH_RESULTS = Path(__file__).with_name("panel-branch-results.json")


def freeze(events: list[dict], history: dict, recipe: dict) -> dict:
    matrix, _ = features(events, history, "open")
    case = endpoints(events, "open")["dp20"]
    base, quotas, _ = parent_scores(events, "open", "dp20", case, {}, {})
    assert recipe["features"] == "all" and recipe["band"] == 0
    weights = fit_weights(matrix, case, base, quotas, np.ones(len(events), dtype=bool), recipe["model"], recipe["ridge"])
    return {"training_draws": len(events), "training_through": events[-1]["iso"],
            "recipe": recipe, "dp_coefficients": weights[1].tolist()}


def score(events: list[dict], history: dict, model: dict) -> dict:
    matrix, _ = features(events, history, "open")
    dp = KIND == 2
    evidence = np.zeros(matrix.shape[:2])
    evidence[:, dp] = matrix[:, dp] @ np.asarray(model["dp_coefficients"])
    effect = model["recipe"]["weight"] * transformed(evidence, "percentile")
    cases = endpoints(events, "open")
    days = np.array([event["iso"] for event in events])
    stats = {}
    for name in ("original", "dp20"):
        case = cases[name]
        hits = case.hits(case.scores + effect)
        by_date = {}
        for day in np.unique(days):
            keep = case.eligible & (days == day)
            by_date[day] = {"draws": int(keep.sum()), "v2_hits": int(case.baseline[keep].sum()),
                            "learned_hits": int(hits[keep].sum())}
        stats[name] = {"draws": int(case.eligible.sum()), "v2_hits": int(case.baseline.sum()),
                       "learned_hits": int(hits.sum()), "by_date": by_date}
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("freeze")
    export.add_argument("source", type=Path)
    export.add_argument("train_directory", type=Path)
    export.add_argument("output", type=Path)
    evaluate = commands.add_parser("score")
    evaluate.add_argument("source", type=Path)
    evaluate.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    history = load_history(args.source)
    if args.command == "freeze":
        result = json.loads(BRANCH_RESULTS.read_text(encoding="utf-8"))
        recipe = result["channels"]["open"]["dp20"]["winner"]
        model = freeze(load_training(args.train_directory, history), history, recipe)
        args.output.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
        return
    events = []
    for replay in args.replays:
        with replay.open(encoding="utf-8-sig") as stream:
            events.extend(json.loads(line) for line in stream if line.strip())
    keys = {(event["iso"], event["market"]) for event in events}
    if not events or len(keys) != len(events) or min(day for day, _ in keys) < "2026-11-30":
        parser.error("provide fresh replay rows starting November 30, with one row per date and market")
    print(json.dumps(score(events, history, json.loads(MODEL.read_text(encoding="utf-8"))), indent=2))


if __name__ == "__main__":
    main()
