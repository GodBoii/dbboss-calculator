"""Generate the production fit and compare fixed versus expanding market selection."""

import json
import sys
from pathlib import Path

import numpy as np
from tail import INDEX, PANELS, design, features, fit_quarters, indices, uncertainty

folder, prior_folder = map(Path, sys.argv[1:])
history = [l.split(",") for l in (folder / "history.csv").read_text().splitlines()]


def read(path):
    return [
        r
        for line in (path / "scores.jsonl").read_text().splitlines()
        if (r := json.loads(line))["scheduled"]
    ]


rows = read(folder)
signals = features(history, rows, production=True)
weights = fit_quarters(read(prior_folder), rows, history, signals, production=True)
remaining, x = design(rows, indices([r["first"] for r in rows]), signals)
pred = np.einsum("ijk,ik->ij", x, weights)
ridge = np.take_along_axis(
    remaining, (-pred).argsort(axis=1, kind="stable")[:, :30], axis=1
)
y = np.array([INDEX[r["actual"]] for r in rows])
base = (remaining[:, :30] == y[:, None]).any(1).astype(int)
delta = (ridge == y[:, None]).any(1).astype(int) - base
market = np.array([r["market"] for r in rows])
dates = np.array([r["date"] for r in rows])
quarters = np.array([d[:4] + "Q" + str((int(d[5:7]) - 1) // 3 + 1) for d in dates])


def route(mask):
    return [
        m for m in sorted(set(market.tolist())) if delta[mask & (market == m)].sum() > 0
    ]


selection = dates < "2027-01-01"
later = dates >= "2026-07-01"
chosen = route(selection)
for m in sorted(set(market)):
    i = market == m
    print(
        m,
        i.sum(),
        base[i].sum(),
        *[int(delta[i & (quarters == q)].sum()) for q in np.unique(quarters)],
        delta[i & selection].sum(),
    )
rolling = np.zeros(len(rows), dtype=bool)
fits = {}
for q in np.unique(quarters):
    i = quarters == q
    rolling[i] = np.isin(market[i], route(quarters < q))
    fits[q] = weights[i][0].tolist()
fixed = np.isin(market, route(~later))
live = np.isin(market, chosen)
print(chosen, route(~later))
for mask in [selection, later, ~selection]:
    print(mask.sum(), base[mask].sum())
    hits = {"baseline": base}
    for label, flag in [
        ("full", live),
        ("half", fixed),
        ("rolling", rolling),
        ("all", np.ones_like(live)),
    ]:
        hits[label] = base + delta * flag
        print(
            label,
            delta[flag & mask].sum(),
            ((delta > 0) & flag & mask).sum(),
            ((delta < 0) & flag & mask).sum(),
        )
    if mask.sum() > 100:
        uncertainty(hits, dates, mask, ["full", "half", "rolling", "all"])
(folder / "fit.json").write_text(
    json.dumps({"markets": chosen, "weights": fits["2027Q1"]}, indent=2) + "\n"
)
(folder / "audit.jsonl").write_text(
    "".join(
        json.dumps(
            {
                "date": r["date"],
                "market": r["market"],
                "side": r["side"],
                "ridge": [PANELS[j] for j in order],
            }
        )
        + "\n"
        for r, order in zip(rows, ridge)
    )
)
(folder / "quarters.json").write_text(json.dumps(fits))
