"""Test whether draw-specific panel-kind mixtures improve Sutta rankings."""

import argparse
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


PANEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-open-panel.py")))
CONTEXT = PANEL["CONTEXT"]
STUDY = PANEL["STUDY"]


def kind_weights(kinds: np.ndarray, previous: int, known: np.ndarray) -> np.ndarray:
    counts = np.bincount(kinds, minlength=3)
    base = (counts + np.array([1, 10, 20])) / (len(kinds) + 31)
    recent = np.bincount(kinds[-30:], minlength=3)
    transition = np.bincount(kinds[1:][kinds[:-1] == previous], minlength=3)
    smoothed = (recent + transition + 50 * base) / (recent.sum() + transition.sum() + 50)
    return (known + 50 * smoothed) / (known.sum() + 50)


def forecasts(local: np.ndarray, pooled: np.ndarray, weekday: int, side: int,
              open_kind: int | None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    kinds = PANEL["KINDS"]
    sums = PANEL["SUMS"]
    local_kind = kinds[local[:, side]] - 1
    pooled_kind = kinds[pooled[:, side]] - 1
    local_digit = sums[local[:, side]]
    pooled_digit = sums[pooled[:, side]]
    # Each kind contains the same number of legal panels for every Sutta.
    # Center its empirical distribution on the pooled distribution for the same kind.
    conditional = np.empty((3, 10))
    for kind in range(3):
        pool_rate = STUDY["frequency"](pooled_digit[pooled_kind == kind])
        mask = local_kind == kind
        counts = np.bincount(local_digit[mask], minlength=10)
        visits = local_digit[mask & (local[:, 0] % 7 == weekday)]
        weekday_counts = np.bincount(visits, minlength=10)
        conditional[kind] = (counts + weekday_counts + 90 * pool_rate) / (counts.sum() + len(visits) + 90)
    observed = np.bincount(local_kind, minlength=3)
    static = (observed + np.array([1, 10, 20])) / (len(local) + 31)
    known = np.zeros(3)
    if open_kind is not None:
        known = np.bincount(local_kind[kinds[local[:, 1]] == open_kind], minlength=3)
    adaptive = kind_weights(local_kind, local_kind[-1], known)
    return static @ conditional, adaptive @ conditional, (adaptive - static) @ conditional


def study(rows: list[dict], panels: dict) -> dict:
    by_market = defaultdict(list)
    for (market, iso), (opened, closed) in panels.items():
        by_market[market].append((date.fromisoformat(iso).toordinal(), opened, closed))
    local_charts = {market: np.array(sorted(draws)) for market, draws in by_market.items()}
    pooled = np.concatenate(list(local_charts.values()))
    results = {}
    for channel, name in enumerate(CONTEXT["CHANNELS"]):
        side = 1 if channel == 0 else 2
        scores = defaultdict(list)
        for row in rows:
            iso, market = row["date"], row["market"]
            day = date.fromisoformat(iso).toordinal()
            chart = local_charts[market]
            local = chart[(chart[:, 0] < day) & (chart[:, 0] >= day - 730)]
            pool = pooled[(pooled[:, 0] < day) & (pooled[:, 0] >= day - 365)]
            open_kind = None
            if channel == 2:
                panel, _ = panels[market, iso]
                if PANEL["SUMS"][panel] != row["actual"][0]:
                    raise ValueError(f"Mismatched known Open panel for {market} {iso}.")
                open_kind = PANEL["KINDS"][panel]
            static, adaptive, correction = forecasts(local, pool, day % 7, side, open_kind)
            baseline = STUDY["ranked_scores"](row["v2"][channel])
            scores["static_mix"].append(static)
            scores["adaptive_mix"].append(adaptive)
            scores["adaptive_rank_blend"].append(STUDY["rank_blend"](baseline, adaptive, 0.5))
            scores["adaptive_residual"].append(baseline + 3 * correction)
        labels = np.array([row["actual"][side - 1] for row in rows])
        results[name] = {model: CONTEXT["compare"](rows, labels, np.stack(logits), channel)
                         for model, logits in scores.items()}
    return {"selection": {name: STUDY["select_candidate"](models) for name, models in results.items()},
            "scores": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    _, panels = PANEL["read_panels"]([args.chart])
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and date.")
    print(json.dumps(study(rows, panels), indent=2))


if __name__ == "__main__":
    main()
