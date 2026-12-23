"""Export frozen monthly rankings and a local membership oracle for TypeScript tests."""
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from exact_features import INDEX, NAMES, build, load
from exact_score import families, fit_scores, ranking
from exact_swaps import limited


def export(history, shards, oracle):
    panels, replay, _ = load(history, shards)
    model = {}
    expected = defaultdict(dict)
    for stage in ("open", "close", "after"):
        keys, labels, blocked, f = build(panels, replay, stage)
        months = np.array([d[:7] for d,m in keys])
        family = "history" if stage == "open" else "rotation"
        weights = {}
        score = fit_scores(families(f)[family], labels, blocked, months, coefficients=weights)
        model[stage] = {m:w for m,w in weights.items() if m >= "2025"}
        assert len(model[stage]) == 24
        rank = ranking(score, blocked, f["rank"])
        chosen = limited(f["rank"], rank, 1 if stage == "open" else 2)
        for (d,m), mask in zip(keys, chosen):
            if d >= "2025":
                expected[d+"|"+m][stage] = sorted(np.array(NAMES)[mask].tolist())
    Path(oracle).write_text(json.dumps(expected), encoding="utf-8")
    # Only supplement the part of the 1,095-day Open window outside the 28-month loader.
    archive = defaultdict(list)
    for (day, market), (op, _) in sorted(panels.items()):
        if day >= "2022-01-01" and op in INDEX:
            archive[market].append(day.replace("-", "")+op)
    model["olderOpen"] = {m:"".join(rows) for m,rows in archive.items()}
    path = Path("src/lib/additional-dp-fit.json")
    path.write_text(json.dumps(model, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        export(sys.argv[1], sys.argv[3:], sys.argv[2])
