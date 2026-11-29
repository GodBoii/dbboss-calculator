"""Test date-causal fallbacks to the parent shortlist when recent gains disappear."""

import argparse
import gzip
import csv
import json
from datetime import date
from itertools import product
from pathlib import Path

import numpy as np

from pair_features import SIGNALS, WINDOWS, build_features
from pair_screen import endpoints, load_events, month_counts, paired_week, time_masks, transformed, week_labels
from panel_branches import apply_band, parent_scores
from study import CHANNELS, load_history

PERIODS = ("Mar–Apr", "May–Jun", "Jul–Aug", "Sep")


def signal_key(rule: dict) -> tuple[int, str]:
    return int(rule["window"]), rule["signal"]


def eligible_rules(catalogue: list[dict], channel: str, endpoint: str) -> list[dict]:
    ranked = []
    seen = set()
    for row in catalogue:
        if (row["channel"], row["endpoint"]) != (channel, endpoint):
            continue
        changes = [int(row[period]) for period in PERIODS]
        if min(changes) >= -2 and sum(changes) >= 4 and sum(value > 0 for value in changes) >= 3:
            ranked.append((sum(changes), min(changes), changes[-1], row))
    recipes = []
    for _, _, _, row in sorted(ranked, key=lambda item: item[:3], reverse=True):
        if row["signal"] not in seen:
            seen.add(row["signal"])
            recipes.append({"window": int(row["window"]), "signal": row["signal"],
                            "transform": row["transform"], "weight": float(row["weight"])})
        if len(recipes) == 6:
            break
    return recipes


def features(events: list[dict], history: dict, channel: str, keys: set[tuple[int, str]]) -> dict:
    needs = {window: [signal for key, signal in sorted(keys) if key == window] for window, _ in keys}
    signal_values = {key: [] for key in keys}
    for event in events:
        day = date.fromisoformat(event["iso"])
        target = day.toordinal()
        market = event["market"]
        prior = {name: rows[np.searchsorted(rows[:, 0], target - max(WINDOWS)):np.searchsorted(rows[:, 0], target)]
                 for name, rows in history.items()}
        peers = [rows for name, rows in prior.items() if name not in (market, "Supreme Day")]
        for window, signals in needs.items():
            grid = build_features(prior[market], peers, 2 if channel == "open" else 3, day.weekday(),
                                  event["open"] if channel == "close_known" else None, target, window)
            for signal in signals:
                signal_values[window, signal].append(grid[SIGNALS.index(signal)])
    return {key: np.asarray(values, dtype=np.float32) for key, values in signal_values.items()}


def route(parent: np.ndarray, experts: np.ndarray, eligible: np.ndarray, days: np.ndarray,
          markets: np.ndarray, span: int, local_weight: float, floor: float) -> tuple[np.ndarray, int]:
    """Pay attention to recent paired gains, with strong shrinkage of market estimates."""
    result = parent.copy()
    changes = experts.astype(int) - parent
    distinct = np.unique(days)
    switched = 0
    for i, day in enumerate(distinct):
        earlier = eligible & (days < day) & (days >= distinct[max(0, i - span)])
        if earlier.sum() < 100:
            continue
        pooled = changes[:, earlier].mean(axis=1)
        for market in np.unique(markets[days == day]):
            take = (days == day) & (markets == market) & eligible
            past = earlier & (markets == market)
            local = (changes[:, past].sum(axis=1) + 60 * pooled) / (past.sum() + 60)
            strength = (1 - local_weight) * pooled + local_weight * local
            winner = int(np.argmax(strength))
            if strength[winner] > floor:
                result[take] = experts[winner, take]
                switched += int(take.sum())
    return result, switched


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("recent", "early", "source", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    directory = Path(__file__).parent
    prior = json.loads((directory / "pair-screen-results.json").read_text(encoding="utf-8"))
    with gzip.open(directory / "pair-variants.csv.gz", "rt", encoding="utf-8", newline="") as stream:
        catalogue = list(csv.DictReader(stream))
    events = load_events(args.recent, args.early)
    days = np.array([event["iso"] for event in events])
    markets = np.array([event["market"] for event in events])
    masks = time_masks(days)
    history = load_history(args.source)
    results = {}
    for channel in CHANNELS:
        names = ("filled60", "sp30") if channel == "close_pre" else ("filled60",)
        cases = endpoints(events, channel)
        rules = {name: eligible_rules(catalogue, channel, name) for name in names}
        keys = {signal_key(rule) for group in rules.values() for rule in group}
        # A parent's feature must be available even when its variant is absent from the bank.
        if channel in ("open", "close_pre"):
            parent_name = "filled60" if channel == "open" else "sp30"
            keys.add(signal_key(prior["channels"][channel][parent_name]["selected"][0]))
        else:
            keys.add(signal_key(prior["channels"][channel]["filled60"]["cutoff_challenge"]["selected"]))
        signals = features(events, history, channel, keys)
        results[channel] = {}
        for name in names:
            case = cases[name]
            base, quotas, description = parent_scores(events, channel, name, case, signals, prior)
            parent = case.hits(base)
            expert_hits = [case.baseline]
            for rule in rules[name]:
                effect = transformed(signals[signal_key(rule)], rule["transform"])
                expert_hits.append(case.hits(apply_band(case.scores, rule["weight"] * effect, quotas, width=0)))
            experts = np.asarray(expert_hits)
            parent_total = month_counts(parent, masks)
            candidates = []
            variants = []
            for span, local, floor in product((20, 40, 80), (0, 0.5, 1), (0.0025, 0.0125, 0.025)):
                prediction, switched = route(parent, experts, case.eligible, days, markets, span, local, floor)
                gain = month_counts(prediction, masks) - parent_total
                spec = {"lookback_dates": span, "market_weight": local, "edge_floor": floor,
                        "switches": switched, "gains": gain.tolist()}
                variants.append(spec)
                selection = gain[:4]
                if selection.min() >= 0 and selection.sum() >= 3 and (selection > 0).sum() >= 2:
                    candidates.append(((int(selection.sum()), int(selection[2:].sum())), spec, prediction))
            winner = max(candidates, key=lambda candidate: candidate[0], default=None)
            prediction = parent if winner is None else winner[2]
            held = case.eligible & masks[4:].any(axis=0)
            delta = prediction[held].astype(int) - parent[held].astype(int)
            results[channel][name] = {"parent": description, "parent_hits": parent_total.tolist(),
                                      "hits": month_counts(prediction, masks).tolist(),
                                      "selected": None if winner is None else winner[1],
                                      "experts": rules[name], "variants": variants,
                                      "evaluation": paired_week(delta, week_labels(days[held]))}
            print(channel, name, results[channel][name]["parent_hits"], results[channel][name]["hits"], flush=True)
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
