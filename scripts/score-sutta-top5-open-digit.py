"""Compare the production Close routes on one matched set of draws."""

import argparse
import json
import runpy
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]


def evaluate(rows: list[dict]) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(r["date"], r["market"]) for r in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and date.")
    logits = {name: [] for name in ("digit_only", "before_open", "full_panel", "digit_blend_25", "digit_blend_50")}
    for row in rows:
        digit = STUDY["ranked_scores"](row["closeWithOpenDigit"])
        before = STUDY["ranked_scores"](row["v2"][1])
        full = STUDY["ranked_scores"](row["v2"][2])
        for name, scores in zip(logits, (digit, before, full, 0.75 * before + 0.25 * digit,
                                         0.50 * before + 0.50 * digit)):
            logits[name].append(scores)
    actual = np.array([row["actual"][1] for row in rows])
    # The paired baseline for this specific study is the digit-only route.
    matched = [{**row, "v2": [row["v2"][0], row["closeWithOpenDigit"], row["v2"][2]]} for row in rows]
    return {name: CONTEXT["compare"](matched, actual, np.stack(scores), 1) for name, scores in logits.items()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps({"baseline": "digit_only", "scores": evaluate(rows)}, indent=2))


if __name__ == "__main__":
    main()
