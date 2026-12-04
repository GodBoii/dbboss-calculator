"""Score fixed Sutta experts and causal mixtures on paired V2 replay rows."""

import argparse
import csv
import gzip
import json
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


def read_charts(path: Path) -> dict[str, np.ndarray]:
    charts = defaultdict(dict)
    with gzip.open(path, "rt", encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source):
            day = date.fromisoformat(row["date"]).toordinal()
            panels = row["open"], row["close"]
            digits = tuple(sum(map(int, panel)) % 10 for panel in panels)
            if charts[row["market"]].setdefault(day, digits) != digits:
                raise ValueError(f"Conflicting outcomes on {row['date']} in {row['market']}")
    return {
        market: np.array([(day, *digits) for day, digits in sorted(rows.items())])
        for market, rows in charts.items()
    }


def frequency(values: np.ndarray) -> np.ndarray:
    return (np.bincount(values, minlength=10) + 5) / (len(values) + 50)


def ranked_scores(picks: list[list[float]]) -> np.ndarray:
    scores = np.empty(10)
    digits = [int(digit) for digit, _ in picks]
    if sorted(digits) != list(range(10)):
        raise ValueError(f"Invalid digit ranking: {digits}")
    scores[digits] = np.linspace(0.145, 0.055, 10)
    return scores


def experts(
    local: np.ndarray, pooled: np.ndarray, transitions: np.ndarray,
    day: int, side: int, known_open: int | None,
) -> dict[str, np.ndarray]:
    last_open, last_close = local[-1, 1:]
    recent = np.bincount(local[-30:, side], minlength=10)
    weekday = local[(local[:, 0] - day) % 7 == 0, side]
    transition = local[1:, side][local[:-1, side] == local[-1, side]]
    repeat = np.full(10, 0.1)
    repeat[last_open] += 0.02 if side == 1 else -0.01
    if side == 2:
        repeat[last_close] -= 0.02
    own_delta = np.roll(frequency(transitions[:, (side - 1) * 2]), local[-1, side])
    other_delta = np.roll(frequency(transitions[:, (side - 1) * 2 + 1]), local[-1, 3 - side])
    result = {
        "local_frequency": frequency(local[:, side]),
        "pooled_frequency": frequency(pooled[:, side]),
        "weekday": frequency(weekday),
        "hot30": frequency(local[-30:, side]),
        "cold30": (recent.max() + 1 - recent) / (10 * (recent.max() + 1) - sum(recent)),
        "transition": frequency(transition),
        "repeat": repeat / sum(repeat),
        "pooled_previous_delta": 0.75 * own_delta + 0.25 * other_delta,
    }
    if known_open is not None:
        result["known_open"] = frequency(local[local[:, 1] == known_open, 2])
        result["pooled_delta"] = np.roll(frequency((pooled[:, 2] - pooled[:, 1]) % 10), known_open)
    return result


def hit(scores: np.ndarray, actual: int, tie_break: np.ndarray | None = None) -> int:
    return int(actual in top_five(scores, tie_break))


def top_five(scores: np.ndarray, tie_break: np.ndarray | None = None) -> list[int]:
    ordering = np.argsort(-scores, kind="stable") if tie_break is None else np.lexsort((-tie_break, -scores))
    return ordering[:5].tolist()


def rank_blend(base: np.ndarray, specialist: np.ndarray, weight: float) -> np.ndarray:
    order = np.lexsort((-base, -specialist))
    ranks = np.empty(10)
    ranks[order] = np.linspace(0.145, 0.055, 10)
    return (1 - weight) * base + weight * ranks


def interval(weekly: dict[int, tuple[int, int]]) -> list[float] | None:
    blocks = np.array(list(weekly.values()))
    if len(blocks) < 2:
        return None
    samples = np.random.default_rng(42).integers(len(blocks), size=(8000, len(blocks)))
    gains, totals = blocks[samples].sum(axis=1).T
    return np.round(np.percentile(100 * gains / totals, [2.5, 97.5]), 2).tolist()


def select_candidate(models: dict) -> str:
    def gain(name: str, block: str) -> int:
        result = models[name].get(block)
        return result["hits"] - result["v2_hits"] if result else 0

    eligible = sorted(name for name in models
                      if gain(name, "development") >= 0 and gain(name, "validation") > 0)
    return max(eligible, key=lambda name: (gain(name, "validation"), gain(name, "development")),
               default="v2")


def pooled_transitions(charts: dict[str, np.ndarray]) -> np.ndarray:
    return np.concatenate([
        np.column_stack((
            chart[1:, 0], (chart[1:, 1] - chart[:-1, 1]) % 10,
            (chart[1:, 1] - chart[:-1, 2]) % 10, (chart[1:, 2] - chart[:-1, 2]) % 10,
            (chart[1:, 2] - chart[:-1, 1]) % 10,
        ))
        for chart in charts.values()
    ])


def evaluate(rows: list[dict], charts: dict[str, np.ndarray], refinement: bool = False) -> dict:
    groups = defaultdict(list)
    pooled = np.concatenate(list(charts.values()))
    transitions = pooled_transitions(charts)
    for row in rows:
        groups[row["date"]].append(row)
    running = defaultdict(lambda: defaultdict(float))
    rank_counts = defaultdict(lambda: np.zeros(10))
    results = defaultdict(lambda: defaultdict(list))
    for iso, events in sorted(groups.items()):
        day = date.fromisoformat(iso).toordinal()
        recent_pool = pooled[(pooled[:, 0] < day) & (pooled[:, 0] >= day - 365)]
        prior_transitions = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
        updates = defaultdict(lambda: defaultdict(list))
        ranks_seen = defaultdict(list)
        for row in sorted(events, key=lambda event: event["market"]):
            market = row["market"]
            local = charts[market]
            local = local[(local[:, 0] < day) & (local[:, 0] >= day - 730)]
            actual_open, actual_close = row["actual"]
            for i, channel in enumerate(("open", "close_pre", "close_known")):
                side, actual = (1, actual_open) if i == 0 else (2, actual_close)
                base = ranked_scores(row["v2"][i])
                models = experts(local, recent_pool, prior_transitions, day, side, actual_open if i == 2 else None)
                models["native"] = ranked_scores(row["native"][side - 1])
                forecasts = {"v2": base, **models}
                for name, scores in models.items():
                    forecasts[f"blend_{name}"] = 0.5 * base + 0.5 * scores
                candidates = {
                    "v2": base,
                    **{name: value for name, value in forecasts.items() if name.startswith("blend_")},
                }
                for scope in ("global", market):
                    prior = running[channel, scope]
                    weights = np.array([prior[name] for name in candidates])
                    weights = np.exp(weights - weights.max())
                    forecasts[f"hedge_{'pooled' if scope == 'global' else 'local'}"] = np.average(
                        list(candidates.values()), axis=0, weights=weights
                    )
                    ranks_seen[channel, scope].append(
                        next(rank for rank, (digit, _) in enumerate(row["v2"][i]) if digit == actual)
                    )
                order = np.argsort(-base, kind="stable")
                calibrated = np.empty(10)
                calibrated[order] = (
                    50 * base[order] + rank_counts[channel, "global"] + rank_counts[channel, market]
                )
                forecasts["rank_calibration"] = calibrated
                if refinement:
                    specialists = ["weekday", "native", "pooled_previous_delta"]
                    if i == 2:
                        forecasts["delta_with_known_open"] = (
                            0.75 * models["pooled_previous_delta"] + 0.25 * models["pooled_delta"]
                        )
                        specialists.append("delta_with_known_open")
                    for specialist in specialists:
                        for weight in (0.25, 0.5, 0.75):
                            forecasts[f"rank_blend_{specialist}_{weight}"] = rank_blend(
                                base, forecasts[specialist], weight)
                base_hit = hit(base, actual)
                for name, scores in forecasts.items():
                    correct = hit(scores, actual, base)
                    results[channel, name][market].append((iso, correct, base_hit))
                    if name in candidates:
                        for scope in ("global", market):
                            updates[channel, scope][name].append(correct - base_hit)
        # Shared expert weights never learn from another market on the same date.
        for key, models in updates.items():
            for name, gains in models.items():
                running[key][name] = 0.98 * running[key][name] + 0.15 * float(np.mean(gains))
        for key, ranks in ranks_seen.items():
            rank_counts[key] = 0.98 * rank_counts[key] + np.bincount(ranks, minlength=10) / len(ranks)

    output = defaultdict(dict)
    for (channel, model), markets in results.items():
        scored = [item for events in markets.values() for item in events]
        tables = {}
        for block, (start, end) in {
            "primary": ("2026-04-01", "2026-11-26"),
            "development": ("2026-04-01", "2026-08-31"),
            "validation": ("2026-09-01", "2026-10-31"),
            "late": ("2026-11-01", "2026-11-26"),
            "extension": ("2026-11-27", "2026-12-31"),
        }.items():
            subset = [(iso, correct, base) for iso, correct, base in scored if start <= iso <= end]
            if not subset:
                continue
            weekly = defaultdict(lambda: (0, 0))
            for iso, correct, base in subset:
                week = (date.fromisoformat(iso).toordinal() - 1) // 7
                gain, count = weekly[week]
                weekly[week] = gain + correct - base, count + 1
            tables[block] = {
                "n": len(subset), "hits": sum(item[1] for item in subset),
                "v2_hits": sum(item[2] for item in subset),
                "wins": sum(correct > base for _, correct, base in subset),
                "losses": sum(correct < base for _, correct, base in subset),
                "paired_week_interval_pp": interval(weekly),
            }
        output[channel][model] = tables
    return dict(output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replay", type=Path, nargs="+")
    parser.add_argument("--refinement", action="store_true",
                        help="Add exploratory rank blends on reused dates")
    args = parser.parse_args()
    rows = []
    for path in args.replay:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    keys = {(row["market"], row["date"]) for row in rows}
    if not rows or len(keys) != len(rows):
        raise ValueError("Expected a nonempty replay with one forecast per market and date")
    scores = evaluate(rows, read_charts(args.chart), args.refinement)
    choices = {channel: select_candidate(models) for channel, models in scores.items()}
    print(json.dumps({"selection": choices, "scores": scores}, indent=2))


if __name__ == "__main__":
    main()
