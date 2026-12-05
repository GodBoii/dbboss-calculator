"""Rank double panels by which digit repeats and which appears once."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import KIND, PANELS, SUTTA
from top40_open import merged_history
from top40_transition import PERIODS, chart_history


DOUBLES = np.flatnonzero(KIND == 2)
PAIR = np.array([(next(int(d) for d in panel if panel.count(d) == 2),
                  next(int(d) for d in panel if panel.count(d) == 1)) for panel in (PANELS[i] for i in DOUBLES)])
CELL = np.full(len(PANELS), -1)
CELL[DOUBLES] = PAIR[:, 0] * 10 + PAIR[:, 1]


def double_counts(panels: np.ndarray) -> np.ndarray:
    cells = CELL[panels]
    return np.bincount(cells[cells >= 0], minlength=100).reshape(10, 10)


def double_scores(history: dict, market: str, day: int, open_panel: int | None, window: int) -> np.ndarray:
    side = 2 if open_panel is None else 3
    prior = {name: rows[(rows[:, 0] >= day - window) & (rows[:, 0] < day)] for name, rows in history.items()}
    peers = np.concatenate([rows[:, side] for name, rows in prior.items() if name != market])
    pooled = double_counts(peers)
    product = np.outer(pooled.sum(axis=1) + 1, pooled.sum(axis=0) + 1)
    np.fill_diagonal(product, 0)
    prior_mass = product[PAIR[:, 0], PAIR[:, 1]]
    prior_mass = prior_mass / prior_mass.sum()
    local = prior[market]
    exact = double_counts(local[:, side])[PAIR[:, 0], PAIR[:, 1]]
    density = exact + 45 * prior_mass
    if open_panel is not None:
        similar = local[SUTTA[local[:, 2]] == SUTTA[open_panel], 3]
        density = double_counts(similar)[PAIR[:, 0], PAIR[:, 1]] + 30 * density / density.sum()
    return np.log(density / density.sum())


def evaluate(rows: list[dict], archive: dict, recent: dict, channel: str) -> dict:
    days = np.array([row["date"] for row in rows])
    actual = np.array([row["actual"][channel == "known"] for row in rows])
    base = np.array([row[channel]["experts"]["sp30"] for row in rows])
    current = (base == actual[:, None]).any(axis=1)
    old = np.array([row[channel]["hits"]["merged60"] for row in rows])
    ranks = np.full((len(rows), len(DOUBLES)), 40)
    dp_index = {value: i for i, value in enumerate(DOUBLES)}
    for i, row in enumerate(rows):
        for rank, panel in enumerate(row[channel]["experts"]["sp15"]):
            if panel in dp_index:
                ranks[i, dp_index[panel]] = rank
    original = (base[:, :, None] == DOUBLES[None, None, :]).any(axis=1)
    variants = []
    for window in (180, 365, 730):
        signal = np.array([double_scores(archive if row["date"] < "2026-12-02" else recent, row["market"],
                           date.fromisoformat(row["date"]).toordinal(), row["actual"][0] if channel == "known" else None, window)
                           for row in rows])
        for weight in (0.25, 0.75):
            order = DOUBLES[np.argsort(-np.where(original, -np.inf, weight * signal - ranks / 40), axis=1, kind="stable")]
            for swaps in (2, 4, 6, 8):
                picks = np.concatenate((base[:, :40 - swaps], order[:, :swaps]), axis=1)
                assert np.all(np.diff(np.sort(picks, axis=1), axis=1) != 0)
                hit = (picks == actual[:, None]).any(axis=1)
                variants.append({"window": window, "weight": weight, "swaps": swaps, "periods": {
                    name: {"draws": int(mask.sum()), "hits": int(hit[mask].sum()), "current40": int(current[mask].sum()),
                           "old60": int(old[mask].sum()), "wins": int((hit[mask] & ~old[mask].astype(bool)).sum()),
                           "losses": int((~hit[mask] & old[mask].astype(bool)).sum())}
                    for name, (start, end) in PERIODS.items() if (mask := (days >= start) & (days < end)).any()}})

    def net(item: dict, period: str) -> int:
        block = item["periods"][period]
        return block["hits"] - block["current40"]
    selected = max((variant for variant in variants if net(variant, "development") >= 0 and net(variant, "selection") > 0),
                   key=lambda variant: (net(variant, "selection"), -variant["swaps"]), default=None)
    return {"selected": selected, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("recent_chart", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for file in args.ledgers:
        with file.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["date"], row["market"]) for row in rows})
    archive, recent = merged_history(), chart_history(args.recent_chart)
    report = {channel: evaluate(rows, archive, recent, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
