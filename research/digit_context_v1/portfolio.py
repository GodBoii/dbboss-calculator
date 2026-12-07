"""Test whether V2 can reuse digit experts when their earlier accuracy supports a switch."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from study import (
    FIT_DATES, PERIODS, Event, compare, dataset, forecasts, load_chart, ordinal, read_ledgers, read_schedule,
)


def expert_picks(features: np.ndarray, labels: np.ndarray, baseline: np.ndarray, days: np.ndarray) -> dict:
    learned = forecasts(features, labels, baseline, days)
    return {
        "logit": learned["logistic/0.5"],
        "shallow-tree": learned["boosted-7/0.5"],
        "deep-tree": learned["boosted-15/0.5"],
        "local-frequency": features[:, :, 4].argmax(axis=1),
        "pooled-frequency": features[:, :, 5].argmax(axis=1),
        "weekday-frequency": features[:, :, 6].argmax(axis=1),
    }


def rolling_switch(
    events: list[Event], labels: np.ndarray, baseline: np.ndarray, experts: dict, days: np.ndarray,
) -> dict[str, np.ndarray]:
    count = len(events)
    names = {name: i for i, name in enumerate(sorted({event.market for event in events}))}
    markets = np.array([names[event.market] for event in events])
    sides = np.array([event.side for event in events])
    expert_choice = np.column_stack(list(experts.values()))
    score = labels[np.arange(count)[:, None], expert_choice].astype(np.int8) - labels[np.arange(count), baseline, None]
    splits = np.r_[0, np.flatnonzero(np.diff(days)) + 1, count]
    out = {}
    for half_life in (30, 90):
        pooled = np.zeros((2, len(experts)))
        local = np.zeros((len(names), 2, len(experts)))
        pooled_count = np.zeros(2)
        local_count = np.zeros((len(names), 2))
        combos = {(local_weight, edge): baseline.copy() for local_weight in (0, 0.5) for edge in (0, 0.01)}
        previous = days[0]
        for start, stop in zip(splits[:-1], splits[1:], strict=True):
            current = days[start]
            decay = 2 ** ((previous - current) / half_life)
            pooled *= decay
            local *= decay
            pooled_count *= decay
            local_count *= decay
            scope = slice(start, stop)
            side = sides[scope]
            market = markets[scope]
            prior_pooled = pooled[side] / (pooled_count[side, None] + 35)
            prior_local = local[market, side] / (local_count[market, side, None] + 20)
            for (local_weight, edge), result in combos.items():
                rates = (1 - local_weight) * prior_pooled + local_weight * prior_local
                selected = rates.argmax(axis=1)
                eligible = rates.max(axis=1) > edge
                result[scope] = np.where(eligible, expert_choice[np.arange(start, stop), selected], baseline[scope])
            # Finish every forecast for this date before updating rewards from its outcomes.
            if current >= ordinal(FIT_DATES[0]):
                np.add.at(pooled, side, score[scope])
                np.add.at(local, (market, side), score[scope])
                np.add.at(pooled_count, side, 1)
                np.add.at(local_count, (market, side), 1)
            previous = current
        for (weight, edge), result in combos.items():
            out[f"{half_life}d-local-{weight:g}-edge-{edge:g}"] = result
    return out


def confidence_switch(features: np.ndarray, baseline: np.ndarray, experts: dict, days: np.ndarray) -> dict:
    rows = np.arange(len(days))
    probabilities = features[:, :, 0]
    proposed = np.column_stack(list(experts.values()))
    scores = np.partition(probabilities, -2, axis=1)[:, -2:]
    gaps = scores[:, 1] - scores[:, 0]
    start, end = map(ordinal, PERIODS["selection"])
    development = (days >= start) & (days < end)
    rules = {}
    for name, choice in experts.items():
        votes = (proposed == choice[:, None]).sum(axis=1)
        penalty = probabilities[rows, baseline] - probabilities[rows, choice]
        for fraction in (0.25, 0.50, 0.75):
            low_margin = gaps <= np.quantile(gaps[development], fraction)
            max_drop = np.quantile(gaps[development], fraction)
            for consensus in (1, 3):
                use_expert = low_margin & (penalty <= max_drop) & (votes >= consensus)
                rules[f"{name}-margin-{fraction:g}-votes-{consensus}"] = np.where(use_expert, choice, baseline)
    return rules


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers([args.ledger])
    charts = load_chart(header)
    timing = read_schedule(args.schedule, set(charts))
    days = np.array([event.day for event in events])
    report = {"chartSha256": header["sha256"], "results": {}}
    for mode in ("single", "absent"):
        with threadpool_limits(limits=4):
            features, labels, baseline = dataset(events, header["panels"], charts, timing, mode)
            experts = expert_picks(features, labels, baseline, days)
            candidates = rolling_switch(events, labels, baseline, experts, days)
            gated = confidence_switch(features, baseline, experts, days)
            report["results"][mode] = {"online": compare(events, labels, baseline, candidates),
                                       "confidence": compare(events, labels, baseline, gated)}
        print(f"{mode}: {len(candidates)} online and {len(gated)} confidence switches scored", flush=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
