"""Test previous-date cross-market Sutta offsets on frozen V2 replay rows."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]


def offset_effect(source: np.ndarray, target: np.ndarray, minimum: int = 60) -> np.ndarray:
    """Center an offset histogram against its expected marginal-frequency counts."""
    if len(source) < minimum:
        return np.zeros(10)
    observed = np.bincount((target - source) % 10, minlength=10) / len(source)
    p_source = np.bincount(source, minlength=10) / len(source)
    p_target = np.bincount(target, minlength=10) / len(target)
    expected = np.array([np.dot(np.roll(p_source, offset), p_target) for offset in range(10)])
    return (observed - expected) * len(source) / (len(source) + 200)


def cross_market_scores(charts: dict, rows: list[dict]) -> tuple[np.ndarray, np.ndarray]:
    """Use source outcomes from calendar date d−1 to estimate target outcomes on d."""
    days = sorted({day for chart in charts.values() for day in chart[:, 0]})
    market_index = {name: i for i, name in enumerate(charts)}
    first = days[0]
    targets = [date.fromisoformat(row["date"]).toordinal() for row in rows]
    last = max(days[-1], max(targets))
    values = np.full((len(charts), 2, last - first + 1), -1, dtype=int)
    for market, chart in charts.items():
        values[market_index[market]][:, chart[:, 0] - first] = chart[:, 1:].T

    scores = np.zeros((len(rows), 2, 10))
    strongest = np.zeros_like(scores)
    for event, (row, ordinal) in enumerate(zip(rows, targets)):
        market = market_index[row["market"]]
        target = ordinal - first
        if target <= 0:
            continue
        start = max(1, target - 365)
        sources = values[:, :, start - 1:target - 1]
        source_now = values[:, :, target - 1]
        for side in range(2):
            labels = values[market, side, start:target]
            matches = []
            for other in range(len(charts)):
                if market == other:
                    continue
                for source_side in range(2):
                    current = source_now[other, source_side]
                    if current < 0:
                        continue
                    prior = sources[other, source_side]
                    eligible = (prior >= 0) & (labels >= 0)
                    effect = offset_effect(prior[eligible], labels[eligible])
                    if effect.any():
                        matches.append(np.roll(effect, current))
            if matches:
                scores[event, side] = np.mean(matches, axis=0)
                strongest[event, side] = max(matches, key=np.linalg.norm)
    return scores, strongest


def compare_channels(rows: list[dict], charts: dict) -> dict:
    pooled, strongest = cross_market_scores(charts, rows)
    transitions = STUDY["pooled_transitions"](charts)
    all_outcomes = np.concatenate(list(charts.values()))
    results = {}
    for channel, name in enumerate(CONTEXT["CHANNELS"]):
        side = 0 if channel == 0 else 1
        baseline = np.stack([STUDY["ranked_scores"](row["v2"][channel]) for row in rows])
        labels = np.array([row["actual"][side] for row in rows])
        rankings = {
            "cross_market_offsets": pooled[:, side],
            "cross_market_offsets_blend_25": np.stack([
                STUDY["rank_blend"](v2, effect, 0.25) for v2, effect in zip(baseline, pooled[:, side])
            ]),
            "cross_market_offsets_blend_50": np.stack([
                STUDY["rank_blend"](v2, effect, 0.50) for v2, effect in zip(baseline, pooled[:, side])
            ]),
            "strongest_source_blend_50": np.stack([
                STUDY["rank_blend"](v2, effect, 0.50) for v2, effect in zip(baseline, strongest[:, side])
            ]),
        }
        frozen = []
        for row, base in zip(rows, baseline):
            day = date.fromisoformat(row["date"]).toordinal()
            chart = charts[row["market"]]
            local = chart[(chart[:, 0] < day) & (chart[:, 0] >= day - 730)]
            past = all_outcomes[(all_outcomes[:, 0] < day) & (all_outcomes[:, 0] >= day - 365)]
            trans = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
            experts = STUDY["experts"](local, past, trans, day, side + 1, None)
            if channel == 0:
                frozen.append(0.5 * base + 0.5 * experts["weekday"])
            elif channel == 1:
                frozen.append(experts["pooled_previous_delta"])
            else:
                frozen.append(STUDY["rank_blend"](base, experts["pooled_previous_delta"], 0.75))
        fixed = np.stack(frozen)
        order = np.stack([STUDY["ranked_scores"]([(digit, 0) for digit in np.lexsort((-base, -pick))])
                          for base, pick in zip(baseline, fixed)])
        rankings["frozen_reference"] = fixed
        rankings["cross_market_plus_frozen_25"] = np.stack([
            STUDY["rank_blend"](base, effect, 0.25) for base, effect in zip(order, pooled[:, side])
        ])
        results[name] = {model: CONTEXT["compare"](rows, labels, estimates, channel)
                         for model, estimates in rankings.items()}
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
        raise ValueError("Expected one replay row per date and market")
    print(json.dumps(compare_channels(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
