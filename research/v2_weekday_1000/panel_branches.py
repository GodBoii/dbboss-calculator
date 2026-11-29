"""Train full-list and cutoff rankers, then test each branch against its parent."""

import argparse
import json
from datetime import date
from itertools import product
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logsumexp

from pair_features import SIGNALS, TYPE_MASKS, WINDOWS, build_features
from pair_screen import Endpoint, endpoints, load_events, month_counts, paired_week, time_masks, transformed, week_labels
from structure import head_features, rank_evidence
from study import CHANNELS, DIGITS, KIND, SUTTA, coverage_order, load_history

LOOKBACKS = (90, 180, 365, 700)
PAIR_SIGNALS = ("positive_pair", "previous_pair_context", "cross_side_pair_context", "local_vs_pool",
                "weekday_pair", "repeated_pair", "distinct_pair", "exact_panel_residual", "independent_digits")
FIT_END = "2026-03-01"
WINDOWS_BOUNDARY = (0, 5, 12)


def load_training(directory: Path, history: dict[str, np.ndarray]) -> list[dict]:
    events = []
    for path in sorted(directory.glob("train-*.jsonl")):
        with path.open(encoding="utf-8-sig") as stream:
            events.extend(json.loads(line) for line in stream if line.strip())
    keys = {(event["market"], event["iso"]) for event in events}
    expected = {(market, date.fromordinal(int(day)).isoformat()) for market, rows in history.items()
                for day, weekday, _, _ in rows if weekday < 4 and
                date(2025, 7, 7).toordinal() <= day <= date(2026, 2, 26).toordinal()}
    if len(events) != len(keys) or keys != expected:
        raise ValueError(f"Training ledger coverage mismatch: {len(expected - keys)} missing, {len(keys - expected)} extra")
    return sorted(events, key=lambda event: (event["iso"], event["market"]))


def features(events: list[dict], history: dict[str, np.ndarray], channel: str) -> tuple[np.ndarray, dict]:
    collected = {window: [] for window in LOOKBACKS}
    indices = [SIGNALS.index(signal) for signal in PAIR_SIGNALS]
    for event in events:
        day = date.fromisoformat(event["iso"])
        target = day.toordinal()
        market = event["market"]
        prior = {name: rows[np.searchsorted(rows[:, 0], target - max(WINDOWS)):np.searchsorted(rows[:, 0], target)]
                 for name, rows in history.items()}
        peers = [rows for name, rows in prior.items() if name not in (market, "Supreme Day")]
        cue = event["open"] if channel == "close_known" else None
        for window in LOOKBACKS:
            raw = build_features(prior[market], peers, 2 if channel == "open" else 3, day.weekday(), cue, target, window)
            collected[window].append(raw[indices])
    pair = {}
    linear = []
    for window, values in collected.items():
        cube = np.asarray(values, dtype=np.float32)
        for i, signal in enumerate(PAIR_SIGNALS):
            pair[window, signal] = cube[:, i]
            linear.append(transformed(cube[:, i], "soft_z"))
    called = np.stack([head_features(event["outputs"][channel]) for event in events]).astype(np.float32)
    # Include distribution shape and whether Open and candidates share digits or Sutta.
    shape = np.stack((DIGITS.sum(axis=1) / 27, np.ptp(DIGITS, axis=1) / 9), axis=1)
    shape = np.broadcast_to(shape, (*called.shape[:2], shape.shape[1]))
    columns = [called, np.stack(linear, axis=-1), shape]
    if channel == "close_known":
        known = np.array([event["open"] for event in events])
        common = (DIGITS[known, None, :, None] == DIGITS[None, :, None, :]).any(axis=-1).mean(axis=-1)
        same_sutta = SUTTA[known, None] == SUTTA
        columns.append(np.stack((common, same_sutta), axis=-1))
    return np.ascontiguousarray(np.concatenate(columns, axis=-1), dtype=np.float32), pair


def apply_band(scores: np.ndarray, adjustment: np.ndarray, quotas: np.ndarray, width: int) -> np.ndarray:
    if not width:
        return scores + adjustment
    adjusted = scores.copy()
    for i, mask in enumerate(TYPE_MASKS):
        rank = np.argsort(np.argsort(-scores[:, mask], axis=1, kind="stable"), axis=1)
        offset = rank - quotas[:, i, None]
        mask_band = (offset >= -width) & (offset < width)
        adjusted[:, mask] += np.where(mask_band, adjustment[:, mask], 0)
        adjusted[:, mask] += (offset < -width) * 2 - (offset >= width) * 2
    return adjusted


def parent_scores(events: list[dict], channel: str, name: str, case: Endpoint,
                  pair: dict, previous: dict) -> tuple[np.ndarray, np.ndarray, str]:
    quotas = []
    for event in events:
        output = event["outputs"][channel]
        top, sp, dp = output["heads"]
        if name == "filled60":
            head = coverage_order(output)
        elif name == "original":
            head = list(dict.fromkeys(top + sp + dp))
        else:
            head = sp if name == "sp30" else dp
        quotas.append(np.bincount(KIND[head] - 1, minlength=3))
    quotas = np.array(quotas)
    if (channel, name) in (("open", "filled60"), ("close_pre", "sp30")):
        stage = previous["channels"][channel][name]["selected"][0]
        effect = transformed(pair[stage["window"], stage["signal"]], stage["transform"])
        return case.scores + stage["weight"] * effect, quotas, stage["signal"]
    if (channel, name) == ("close_known", "filled60"):
        rule = previous["channels"][channel][name]["cutoff_challenge"]["selected"]
        effect = transformed(pair[rule["window"], rule["signal"]], rule["transform"])
        scores = apply_band(case.scores, rule["weight"] * effect, quotas, rule["width"])
        return rank_evidence(scores).astype(np.float32), quotas, "previous cutoff challenger"
    return case.scores.copy(), quotas, "V2"


def fit_group(inputs: np.ndarray, actual: np.ndarray, positions: np.ndarray,
              budget: np.ndarray, method: str, ridge: float) -> np.ndarray:
    if method == "cutoff":
        near = np.abs(positions[np.arange(len(actual)), actual] - budget) <= 20
        grid = inputs[near]
        chosen = actual[near]
        band = np.abs(positions[near] - budget[near, None]) <= 9
        band[np.arange(len(chosen)), chosen] = False
        pairs = np.ascontiguousarray((grid[np.arange(len(grid)), chosen, None] - grid)[band], dtype=np.float64)

        def loss(weights: np.ndarray) -> tuple[float, np.ndarray]:
            prediction = pairs @ weights
            return (float(np.logaddexp(0, -prediction).mean() + ridge * (weights @ weights) / 2),
                    -pairs.T @ expit(-prediction) / len(pairs) + ridge * weights)
    else:
        matrix = np.ascontiguousarray(inputs.reshape(-1, inputs.shape[-1]), dtype=np.float64)
        observed = inputs[np.arange(len(inputs)), actual].mean(axis=0)

        def loss(weights: np.ndarray) -> tuple[float, np.ndarray]:
            score = (matrix @ weights).reshape(inputs.shape[:2])
            normalizer = logsumexp(score, axis=1)
            expected = np.exp(score - normalizer[:, None]).ravel() @ matrix / len(inputs)
            return (float(normalizer.mean() - observed @ weights + ridge * (weights @ weights) / 2),
                    expected - observed + ridge * weights)

    result = minimize(loss, np.zeros(inputs.shape[-1]), method="L-BFGS-B", jac=True)
    if not result.success:
        raise ValueError(f"{method} training failed: {result.message}")
    return result.x


def fit_weights(explanatory: np.ndarray, case: Endpoint, parent: np.ndarray, quotas: np.ndarray,
                fit: np.ndarray, method: str, ridge: float) -> np.ndarray:
    coefficients = np.zeros((len(TYPE_MASKS), explanatory.shape[-1]))
    for i, mask in enumerate(TYPE_MASKS):
        keep = case.eligible & fit & (KIND[case.actual] == i + 1) & (quotas[:, i] > 0)
        if keep.sum() < 25:
            continue
        positions = np.argsort(np.argsort(-parent[keep][:, mask], axis=1, kind="stable"), axis=1)
        actual_index = np.searchsorted(np.flatnonzero(mask), case.actual[keep])
        inputs = explanatory[keep][:, mask]
        coefficients[i] = fit_group(inputs, actual_index, positions, quotas[keep, i], method, ridge)
    return coefficients


def train(explanatory: np.ndarray, case: Endpoint, parent: np.ndarray, quotas: np.ndarray,
          fit: np.ndarray, method: str, ridge: float) -> np.ndarray:
    weights = fit_weights(explanatory, case, parent, quotas, fit, method, ridge)
    prediction = np.zeros(parent.shape)
    for i, mask in enumerate(TYPE_MASKS):
        prediction[:, mask] = explanatory[:, mask] @ weights[i]
    return prediction


def evaluate(case: Endpoint, base: np.ndarray, quotas: np.ndarray, matrix: np.ndarray, fit: np.ndarray,
             masks: np.ndarray, dates: np.ndarray, parent_name: str) -> dict:
    parent = case.hits(base)
    parent_period = month_counts(parent, masks)
    variants = []
    candidates = []
    for method, ridge, family in product(("full", "cutoff"), (0.025, 0.15), ("all", "disagreement")):
        inputs = matrix if family == "all" else matrix[:, :, :6]
        model = train(inputs, case, base, quotas, fit, method, ridge)
        evidence = transformed(model, "percentile")
        for width, weight in product(WINDOWS_BOUNDARY, (0.15, 0.35, 0.65)):
            hits = case.hits(apply_band(base, weight * evidence, quotas, width))
            gains = month_counts(hits, masks) - parent_period
            row = {"model": method, "ridge": ridge, "features": family, "band": width,
                   "weight": weight, "gains_over_parent": gains.tolist()}
            variants.append(row)
            selection = gains[:4]
            if selection.min() >= 0 and (selection > 0).sum() >= 2 and selection.sum() >= 5:
                candidates.append(((int(selection.sum()), int(selection[2:].sum())), row, hits))
    winner = max(candidates, key=lambda candidate: candidate[0], default=None)
    chosen = parent if winner is None else winner[2]
    held = case.eligible & masks[4:].any(axis=0)
    weeks = week_labels(dates[held])
    delta = chosen[held].astype(int) - parent[held].astype(int)
    totals = month_counts(chosen, masks)
    later_gain = totals[4:] - parent_period[4:]
    return {"parent": parent_name, "draws": month_counts(case.eligible, masks).tolist(),
            "v2": month_counts(case.baseline, masks).tolist(), "parent_hits": parent_period.tolist(), "new_hits": totals.tolist(),
            "advance_for_new_draws": bool(later_gain.min() >= 0 and later_gain.sum() > 0),
            "winner": None if winner is None else winner[1],
            "selection_qualifiers": len(candidates), "variants": variants,
            "evaluation": paired_week(delta, weeks)}


def transfer_specialist(events: list[dict], channel: str, cases: dict, pair: dict, prior: dict,
                        results: dict, matrix: np.ndarray, fit: np.ndarray,
                        masks: np.ndarray, dates: np.ndarray, endpoint: str) -> dict:
    """Check whether better specialist ranks also cover more in the mixed list."""
    combined = cases[endpoint]
    specialist_name, kind = ("dp20", 2) if channel == "open" else ("sp30", 3)
    specialist = cases[specialist_name]
    combined_base, combined_quotas, _ = parent_scores(events, channel, endpoint, combined, pair, prior)
    expert_base, expert_quotas, _ = parent_scores(events, channel, specialist_name, specialist, pair, prior)
    base_hits = combined.hits(combined_base)
    baseline = month_counts(base_hits, masks)
    group = KIND == kind
    transfers = [("specialist_parent", expert_base)]
    winner = results[specialist_name]["winner"]
    if winner:
        inputs = matrix if winner["features"] == "all" else matrix[:, :, :6]
        scores = train(inputs, specialist, expert_base, expert_quotas, fit, winner["model"], winner["ridge"])
        bump = winner["weight"] * transformed(scores, "percentile")
        transfers.append(("learned_specialist", apply_band(expert_base, bump, expert_quotas, winner["band"])))
        transfers.append(("learned_adjustment_on_mixed_order",
                          apply_band(combined_base, bump, combined_quotas, winner["band"])))
    figures = {}
    held = masks[4:].any(axis=0)
    for name, score in transfers:
        combined_scores = combined_base.copy()
        combined_scores[:, group] = score[:, group]
        hits = combined.hits(combined_scores)
        totals = month_counts(hits, masks)
        figures[name] = {"hits": totals.tolist(), "gains_over_parent": (totals - baseline).tolist(),
                         "evaluation": paired_week(hits[held].astype(int) - base_hits[held].astype(int),
                                                   week_labels(dates[held]))}
    return {"parent_hits": baseline.tolist(), "transfers": figures}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("recent", "early", "training", "source", "output"):
        parser.add_argument(argument, type=Path)
    parser.add_argument("--channel", choices=CHANNELS)
    args = parser.parse_args()
    history = load_history(args.source)
    earlier = load_training(args.training, history)
    events = earlier + load_events(args.recent, args.early)
    days = np.array([event["iso"] for event in events])
    fit = days < FIT_END
    masks = time_masks(days) & ~fit
    prior_path = Path(__file__).with_name("pair-screen-results.json")
    prior = json.loads(prior_path.read_text(encoding="utf-8"))
    channels, transfers = {}, {}
    for channel in (args.channel,) if args.channel else CHANNELS:
        matrix, pair = features(events, history, channel)
        cases = endpoints(events, channel)
        names = ("filled60", "sp30", "dp20") if channel == "close_pre" else ("filled60", "dp20")
        results = {}
        for name in names:
            case = cases[name]
            base, quotas, description = parent_scores(events, channel, name, case, pair, prior)
            results[name] = evaluate(case, base, quotas, matrix, fit, masks, days, description)
            print(channel, name, results[name]["parent_hits"], results[name]["new_hits"], flush=True)
        channels[channel] = results
        if channel in ("open", "close_pre"):
            transfers[channel] = {endpoint: transfer_specialist(events, channel, cases, pair, prior, results,
                                                                  matrix, fit, masks, days, endpoint)
                                  for endpoint in ("filled60", "original")}
        del matrix, pair
    ordered = sorted((record["evaluation"] for results in channels.values() for record in results.values()),
                     key=lambda result: result["one_sided_p"])
    adjusted = np.maximum.accumulate([min(1, result["one_sided_p"] * (len(ordered) - i))
                                     for i, result in enumerate(ordered)])
    for result, p in zip(ordered, adjusted, strict=True):
        result["holm_p"] = float(p)
    data = {"training_draws": len(earlier), "channels": channels, "transfers": transfers}
    args.output.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
