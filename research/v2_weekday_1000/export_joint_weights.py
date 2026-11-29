import json
import sys
from pathlib import Path
from datetime import date

import numpy as np

from learn_joint import START, TRAIN_END, build_inputs, choose_inputs, fit, normalize
from study import load_history, load_replay, coverage_order

history = load_history(Path(sys.argv[1]))
events = load_replay(Path(sys.argv[2]))
results_path, calibration_path, predictions_path = map(Path, sys.argv[3:])
results = json.loads(results_path.read_text())
calibration = {}
predictions = {}
for channel in ("close_pre", "close_known"):
    result = results[channel]
    recipe = result["candidates"][result["selected"]]
    train = [(m, int(d), int(w), int(o), int(c)) for m, h in history.items()
             for d, w, o, c in h if START <= d < TRAIN_END and w < 4]
    target = [(e["market"], date.fromisoformat(e["iso"]).toordinal(), date.fromisoformat(e["iso"]).weekday(),
               e["open"], e["outputs"][channel]["actual"]) for e in events]
    names = list(history)
    def model_inputs(rows):
        hot = np.eye(len(names))[[names.index(row[0]) for row in rows]]
        return choose_inputs(build_inputs(history, rows, channel), hot, recipe["family"])
    weights = fit(model_inputs(train), np.array([row[-1] for row in train]), recipe["ridge"])
    model = normalize(model_inputs(target) @ weights)
    orders = [list(dict.fromkeys(coverage_order(e["outputs"][channel]) + e["outputs"][channel]["full"])) for e in events]
    bonus = 1 - 2 * np.argsort(orders, axis=1) / 219
    blend = recipe["blend"]
    ranking = np.argsort(-((1-blend)*bonus + blend*model), axis=1, kind="stable")[:, :60]
    actual = np.array([row[-1] for row in target])
    dates = np.array([e["iso"] for e in events])
    hit = (ranking == actual[:, None]).any(axis=1)
    periods = (dates < "2026-09-01", (dates >= "2026-09-01") & (dates < "2026-10-01"),
               (dates >= "2026-10-01") & (dates < "2026-11-01"), dates >= "2026-11-01")
    counts = [int(hit[mask].sum()) for mask in periods]
    assert counts == result["selected_hits"], (channel, counts)
    calibration[channel] = {"blend": blend, "weights": weights[:54].tolist() if recipe["family"] == "market_joint" else weights.tolist()}
    if recipe["family"] == "market_joint":
        calibration[channel]["marketWeights"] = dict(zip(names, weights[54:].reshape(len(names), 6).tolist(), strict=True))
    predictions[channel] = [{"date": e["iso"], "market": e["market"], "indices": picks.tolist()} for e, picks in zip(events, ranking, strict=True)]
calibration_path.write_text(json.dumps(calibration, indent=2) + "\n", encoding="utf-8")
predictions_path.write_text(json.dumps(predictions), encoding="utf-8")

