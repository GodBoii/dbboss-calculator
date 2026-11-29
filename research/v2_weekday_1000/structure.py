"""Evaluate structured panel likelihoods with matched shortlist sizes and type counts."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp

from study import CHANNELS, DIGITS, KIND, SUTTA, coverage_order, load_history, load_replay, paired_date_interval, rotation_control

DIGIT_COUNTS = np.eye(10)[DIGITS].sum(axis=1)
PAIR_INDEX = np.column_stack([10 * np.minimum(DIGITS[:, a], DIGITS[:, b])
                              + np.maximum(DIGITS[:, a], DIGITS[:, b])
                              for a, b in ((0, 1), (0, 2), (1, 2))])
PAIR_COUNTS = np.eye(100)[PAIR_INDEX].sum(axis=1)
MULTIPLICITY = np.select((KIND == 3, KIND == 2), (6, 3), default=1)
RECIPES = ("digits", "pair_residual", "panel_residual", "transition_residual", "head_consensus")
BLENDS = (0.25, 0.5, 1.0)
PERIODS = ("development", "september", "october", "november")


def normalize(values: np.ndarray) -> np.ndarray:
    return values / values.sum()


def structural_scores(own: np.ndarray, pool: np.ndarray, column: int,
                      known_open: int | None) -> np.ndarray:
    """Compare pair and panel counts to the counts implied by simpler models."""
    local = own[-240:, column]
    pooled = pool[:, column]
    pool_digits = normalize(DIGIT_COUNTS[pooled].sum(axis=0) + 30)
    pool_independent = MULTIPLICITY * np.prod(pool_digits[DIGITS], axis=1)
    digit_probability = normalize(DIGIT_COUNTS[local].sum(axis=0) + 600 * pool_digits)
    independent = normalize(MULTIPLICITY * np.prod(digit_probability[DIGITS], axis=1))

    pair_effect = np.zeros(220)
    for kind in (2, 3):
        candidates = KIND == kind
        observations = pooled[KIND[pooled] == kind]
        observed = PAIR_COUNTS[observations].sum(axis=0)
        expected = (normalize(pool_independent[candidates]) @ PAIR_COUNTS[candidates]) * len(observations)
        # The expected count includes the repeated pair on DP panels.
        log_lift = np.log((observed + 90) / (expected + 90))
        pair_effect[candidates] = PAIR_COUNTS[candidates] @ log_lift / 3
    paired = normalize(independent * np.exp(pair_effect))

    pooled_panels = normalize(np.bincount(pooled, minlength=220) + 2000 * paired)
    empirical = normalize(np.bincount(local, minlength=220) + 500 * pooled_panels)

    # Compare cross-draw digit counts to independent input/output digit counts.
    # When Open is known, learn from same-draw Open->Close across markets.
    # Otherwise learn how a completed local draw relates to its next draw.
    if known_open is None:
        previous = own[-241:-1, column]
        following = local
        cue = own[-1, column]
    else:
        previous, following = pool[:, 2], pooled
        cue = known_open
    input_digits = DIGIT_COUNTS[previous]
    output_digits = DIGIT_COUNTS[following]
    observed = input_digits.T @ output_digits
    expected = np.outer(input_digits.sum(axis=0), output_digits.sum(axis=0)) / len(previous)
    log_lift = np.log((observed + 120) / (expected + 120))
    transition = DIGIT_COUNTS @ log_lift.T @ DIGIT_COUNTS[cue] / 3
    return np.stack((np.log(independent), np.log(paired), np.log(empirical), np.log(paired) + transition))


def rank_evidence(scores: np.ndarray) -> np.ndarray:
    """Put a rank on the same scale within each panel type."""
    evidence = np.zeros_like(scores, dtype=float)
    for kind in (1, 2, 3):
        group = KIND == kind
        order = np.argsort(-scores[..., group], axis=-1, kind="stable")
        evidence[..., group] = 1 - np.argsort(order, axis=-1) / (group.sum() - 1)
    return evidence


def head_features(output: dict) -> np.ndarray:
    top, sp, dp = output["heads"]
    full = output["full"]
    common = rank_evidence(-np.argsort(full))
    specialist = rank_evidence(-np.argsort(list(dict.fromkeys(sp + dp + full))))
    digit_rank = np.argsort([int(digit) for digit in output["suttas"]])
    in_top = np.isin(np.arange(220), top)
    in_specialist = np.isin(np.arange(220), sp + dp)
    return np.stack((common, specialist - common, in_top, in_specialist,
                     in_top & in_specialist, 1 - digit_rank[SUTTA] / 9), axis=-1)


def fit_head_consensus(features: np.ndarray, actual: np.ndarray, development: np.ndarray) -> np.ndarray:
    """Estimate what agreement among V2's lists adds within each panel type."""
    logits = np.zeros(features.shape[:2])
    for kind in (2, 3):
        panels = np.flatnonzero(KIND == kind)
        keep = development & (KIND[actual] == kind)
        inputs = features[keep][:, panels]
        observed = features[keep, actual[keep]].mean(axis=0)

        def loss(weights: np.ndarray) -> tuple[float, np.ndarray]:
            score = inputs @ weights
            log_total = logsumexp(score, axis=1)
            probability = np.exp(score - log_total[:, None])
            fitted = np.einsum("ij,ijk->k", probability, inputs) / len(inputs)
            ridge = 0.03
            return (float(log_total.mean() - observed @ weights + ridge * (weights @ weights) / 2),
                    fitted - observed + ridge * weights)

        result = minimize(loss, np.zeros(features.shape[-1]), method="L-BFGS-B", jac=True)
        if not result.success:
            raise RuntimeError(f"Unable to fit consensus for type {kind}: {result.message}")
        logits[:, panels] = features[:, panels] @ result.x
    return logits


def type_order(output: dict, kind: int) -> list[int]:
    top, sp, dp = output["heads"]
    return [panel for panel in dict.fromkeys(top + (sp if kind == 3 else dp) + output["full"])
            if KIND[panel] == kind]


def compare(events: list[dict], history: dict[str, np.ndarray], channel: str) -> dict:
    days = np.array([event["iso"] for event in events])
    months = days.astype("U7")
    masks = (days < "2026-09-01", months == "2026-09", months == "2026-10", days >= "2026-11-01")
    actual = np.array([event["outputs"][channel]["actual"] for event in events])
    rows = np.arange(len(events))
    panel_kind = KIND[actual]
    learned = []
    base_orders = {"original": [], "filled60": [], "top10": [], "sp30": [], "dp20": []}
    for event in events:
        ordinal = date.fromisoformat(event["iso"]).toordinal()
        market = event["market"]
        prior = {name: values[np.searchsorted(values[:, 0], ordinal - 850):np.searchsorted(values[:, 0], ordinal)]
                 for name, values in history.items()}
        own = prior[market]
        assert len(own) >= 241, (market, ordinal, len(own))
        pool = np.concatenate([values[-480:] for name, values in prior.items()
                               if name not in (market, "Supreme Day")])
        cue = event["open"] if channel == "close_known" else None
        learned.append(structural_scores(own, pool, 2 if channel == "open" else 3, cue))

        output = event["outputs"][channel]
        top, sp, dp = output["heads"]
        base_orders["original"].append(list(dict.fromkeys(top + sp + dp)))
        base_orders["filled60"].append(coverage_order(output))
        base_orders["top10"].append(top)
        base_orders["sp30"].append(sp)
        base_orders["dp20"].append(dp)

    likelihood = np.array(learned)
    calls = np.stack([head_features(event["outputs"][channel]) for event in events])
    consensus = fit_head_consensus(calls, actual, masks[0])
    candidates = rank_evidence(np.concatenate((likelihood, consensus[:, None]), axis=1))
    panel_type_masks = np.asarray([KIND == kind for kind in (1, 2, 3)])
    outcome_type = panel_kind - 1
    results = {}
    for endpoint, heads in base_orders.items():
        if endpoint == "sp30":
            eligible = panel_kind == 3
        elif endpoint == "dp20":
            eligible = panel_kind == 2
        else:
            eligible = np.ones(len(events), dtype=bool)
        periods = tuple(mask & eligible for mask in masks)
        base = np.array([winner in head for winner, head in zip(actual, heads, strict=True)])
        quotas = np.array([np.bincount(KIND[head] - 1, minlength=3) for head in heads])
        budgets = quotas[rows, outcome_type]
        ranks = np.array([np.argsort(list(dict.fromkeys(head + event["outputs"][channel]["full"])))
                          for head, event in zip(heads, events, strict=True)])
        base_score = rank_evidence(-ranks)
        same_kind = panel_type_masks[outcome_type]

        def covered(scores: np.ndarray) -> np.ndarray:
            order = np.argsort(np.where(same_kind, -scores, np.inf), axis=1, kind="stable")
            return np.argsort(order, axis=1)[rows, actual] < budgets

        assert np.array_equal(covered(base_score), base)
        base_counts = [int(base[period].sum()) for period in periods]
        variants = []
        for recipe, evidence in zip(RECIPES, candidates.transpose(1, 0, 2), strict=True):
            for blend in BLENDS:
                hits = covered((1 - blend) * base_score + blend * evidence)
                changes = [int(hits[period].sum()) - count for period, count in zip(periods, base_counts, strict=True)]
                variants.append((recipe, blend, changes, hits))
        finalists = [variant for variant in variants if variant[2][0] >= 0 and variant[2][1] > 0]
        winner = max(finalists, key=lambda variant: (variant[2][1], variant[2][0]), default=None)
        chosen = base if winner is None else winner[3]
        held = periods[2] | periods[3]
        delta = chosen[held].astype(int) - base[held].astype(int)
        random_matched = budgets / panel_type_masks.sum(axis=1)[outcome_type]
        results[endpoint] = {
            "draws": [int(period.sum()) for period in periods],
            "baseline": base_counts,
            "selected": None if winner is None else list(winner[:2]),
            "hits": [int(chosen[period].sum()) for period in periods],
            "held_interval_pp": paired_date_interval(delta, days[held]),
            "held_p": rotation_control(delta, days[held]),
            "random_matched_expected_hits": [round(float(random_matched[period].sum()), 2) for period in periods],
            "model_uniform_digit_expected_hits": [round(float((quotas[period] @ [0.001, 0.003, 0.006]).sum()), 2)
                                                  for period in periods] if endpoint in ("original", "filled60", "top10") else None,
            "variants": [{"recipe": name, "weight": blend, "gains": gains} for name, blend, gains, _ in variants],
        }

    # This changes the type mix deliberately. Compare against the neutral 60-SP
    # strategy's expected coverage before attributing gains to panel ranking.
    for_sp = np.where(KIND == 3, -likelihood[:, 2], np.inf)
    order = np.argsort(for_sp, axis=1, kind="stable")[:, :60]
    hits = np.any(order == actual[:, None], axis=1)
    results["sp60_diagnostic"] = {
        "hits": [int(hits[mask].sum()) for mask in masks],
        "random_sp60_expected_hits": [round(float((panel_kind[mask] == 3).sum()) / 2, 2) for mask in masks],
        "model_uniform_digit_expected_hits": [round(float(mask.sum()) * 0.36, 2) for mask in masks],
    }
    production_orders = [(type_order(event["outputs"][channel], 3), type_order(event["outputs"][channel], 2))
                         for event in events]
    results["production_rank_mix_diagnostic"] = {}
    for sp_count in (40, 45, 50, 55, 60):
        dp_count = 60 - sp_count
        picked = (sp[:sp_count] + dp[:dp_count] for sp, dp in production_orders)
        hits = np.array([panel in shortlist for panel, shortlist in zip(actual, picked, strict=True)])
        results["production_rank_mix_diagnostic"][str(sp_count)] = {
            "dp_picks": dp_count,
            "hits": [int(hits[mask].sum()) for mask in masks],
            "random_matched_expected_hits": [round(float(((panel_kind[mask] == 3) * sp_count / 120
                                                           + (panel_kind[mask] == 2) * dp_count / 90).sum()), 2)
                                             for mask in masks],
        }
    return results


def audit_fitted(events: list[dict], reference: dict) -> dict:
    """Measure the mix shift in the linked study's independently fitted lists."""
    results = {}
    for channel in ("close_pre", "close_known"):
        predictions = {(row["market"], row["date"]): row["indices"] for row in reference[channel]}
        event_keys = {(event["market"], event["iso"]) for event in events}
        if len(predictions) != len(reference[channel]) or set(predictions) != event_keys:
            raise ValueError(f"Fitted {channel} replay must contain one list per event")
        if any(len(set(panels)) != 60 or len(panels) != 60 or min(panels) < 0 or max(panels) >= 220
               for panels in predictions.values()):
            raise ValueError(f"Fitted {channel} replay contains an invalid shortlist")
        held = [event for event in events if event["iso"] >= "2026-10-01"]
        actual = np.array([event["outputs"][channel]["actual"] for event in held])
        baseline = [coverage_order(event["outputs"][channel]) for event in held]
        fitted = [predictions[event["market"], event["iso"]] for event in held]
        fitted_quotas = [np.bincount(KIND[panels] - 1, minlength=3) for panels in fitted]
        if any(quotas.tolist() != [0, 0, 60] for quotas in fitted_quotas):
            raise ValueError(f"Fitted {channel} replay requires a type-matched comparison other than SP-60")
        v2_sp60 = [type_order(event["outputs"][channel], 3)[:60] for event in held]
        models = {}
        outcomes = {}
        for label, shortlists in (("filled60", baseline), ("v2_sp60", v2_sp60), ("fitted60", fitted)):
            quotas = np.array([np.bincount(KIND[picks] - 1, minlength=3) for picks in shortlists])
            hits = np.array([panel in picks for panel, picks in zip(actual, shortlists, strict=True)])
            outcomes[label] = hits
            matched = quotas[np.arange(len(held)), KIND[actual] - 1] / np.bincount(KIND)[KIND[actual]]
            models[label] = {
                "hits_by_type_triple_dp_sp": [int(hits[KIND[actual] == k].sum()) for k in (1, 2, 3)],
                "mean_picks_by_type_triple_dp_sp": quotas.mean(axis=0).round(2).tolist(),
                "random_matched_expected_hits": round(float(matched.sum()), 2),
            }
        delta = outcomes["fitted60"].astype(int) - outcomes["v2_sp60"].astype(int)
        days = np.array([event["iso"] for event in held])
        results[channel] = {
            "draws": len(held), "actual_by_type_triple_dp_sp": np.bincount(KIND[actual] - 1, minlength=3).tolist(),
            "fitted_vs_v2_sp60_interval_pp": paired_date_interval(delta, days),
            "fitted_vs_v2_sp60_p": rotation_control(delta, days),
            **models,
        }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_directory", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--fitted-reference", type=Path)
    args = parser.parse_args()
    events = load_replay(args.replay_directory)
    history = load_history(args.source)
    result = {"periods": PERIODS, "channels": {channel: compare(events, history, channel) for channel in CHANNELS}}
    if args.fitted_reference:
        result["fitted_close_audit"] = audit_fitted(events, json.loads(args.fitted_reference.read_text(encoding="utf-8-sig")))
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
