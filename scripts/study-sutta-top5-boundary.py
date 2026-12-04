"""Replay online one-pick swaps with a conservative default to V2."""

import argparse
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]


def swap_policy(base: np.ndarray, selected: list[int], candidate: int) -> np.ndarray:
    """Promote the proposed digit across the Top 5 boundary by one swap."""
    changed = base.copy()
    if candidate not in selected:
        fifth = selected[-1]
        changed[fifth], changed[candidate] = changed[candidate], changed[fifth]
    return changed


def online_choices(rows: list[dict], channel: int, charts: dict) -> dict[str, np.ndarray]:
    pooled = np.concatenate(list(charts.values()))
    transitions = STUDY["pooled_transitions"](charts)
    side = 1 if channel == 0 else 2
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        groups[row["date"]].append(i)
    # Each tuple stores the two discordant outcomes. Hits both lists share cancel out.
    pooled_gains = defaultdict(lambda: np.zeros(2))
    local_gains = defaultdict(lambda: np.zeros(2))
    policies = {name: np.zeros((len(rows), 10)) for name in
                ("native_swap", "weekday_swap", "offset_swap", "pooled_guard", "local_guard")}
    direct = ("native_swap", "weekday_swap", "offset_swap")
    for iso, indexes in sorted(groups.items()):
        updated = []
        day = date.fromisoformat(iso).toordinal()
        past_pool = pooled[(pooled[:, 0] < day) & (pooled[:, 0] >= day - 365)]
        past_transitions = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
        for i in indexes:
            row = rows[i]
            market = row["market"]
            history = charts[market]
            local = history[(history[:, 0] < day) & (history[:, 0] >= day - 730)]
            base = STUDY["ranked_scores"](row["v2"][channel])
            chosen = STUDY["top_five"](base)
            experts = STUDY["experts"](local, past_pool, past_transitions, day, side, None)
            native = STUDY["ranked_scores"](row["native"][side - 1])
            agreement = len(set(chosen) & set(STUDY["top_five"](native)))
            context = agreement >= 3
            specialists = (native, experts["weekday"], experts["pooled_previous_delta"])
            for name, scores in zip(direct, specialists):
                outside = [digit for digit in np.lexsort((-base, -scores)) if digit not in chosen]
                proposal = int(outside[0])
                policies[name][i] = swap_policy(base, chosen, proposal)
                actual = row["actual"][side - 1]
                gain = np.array([proposal == actual, chosen[-1] == actual], dtype=float)
                updated.append((context, market, name, gain))
            for policy, historical in (
                ("pooled_guard", {name: pooled_gains[context, name] for name in direct}),
                ("local_guard", {name: local_gains[market, context, name] + 0.1 * pooled_gains[context, name]
                                 for name in direct}),
            ):
                confidence = {name: (wins - losses) / np.sqrt(wins + losses + 25)
                              for name, (wins, losses) in historical.items()}
                preferred = max(direct, key=confidence.__getitem__)
                policies[policy][i] = policies[preferred][i] if confidence[preferred] > 1.0 else base
        for context, market, name, gain in updated:
            pooled_gains[context, name] += gain
            local_gains[market, context, name] += gain
    return policies


def study(rows: list[dict], charts: dict) -> dict:
    results = {}
    for channel, name in enumerate(CONTEXT["CHANNELS"]):
        forecasts = online_choices(rows, channel, charts)
        labels = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        results[name] = {policy: CONTEXT["compare"](rows, labels, estimates, channel)
                         for policy, estimates in forecasts.items()}
    return {"selection": {ch: STUDY["select_candidate"](models) for ch, models in results.items()},
            "scores": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per date and market.")
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
