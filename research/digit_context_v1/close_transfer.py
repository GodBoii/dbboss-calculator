"""Freeze a chart-only confirmed-Open Close model on pre-October 2025 outcomes."""

import argparse
import hashlib
import json
from dataclasses import replace
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from forward_precision import weekly_precision
from panel_likelihood import candidate_picks, evaluate, make_context, objective, panel_basis
from study import PAIRS, PERIODS, Event, chart_tables, compare, load_chart, ordinal, paired_summary, pick_arrays, read_ledgers, read_schedule
from transfer import FIT_BEFORE, FIT_FROM, extend_charts, training_events

FORWARD_RULE = "chart-only-ridge-0.02/blend-0.5/margin-0.5"

def confirmed_open_features(events, charts, timing, panels):
    present, basis = panel_basis(panels)
    daily = chart_tables(charts)
    current = np.asarray([daily[row.day][row.market][0] for row in events])
    multiplicity = np.asarray([[panel.count(str(digit)) for digit in range(10)] for panel in panels])
    suttas = np.eye(10)[[sum(map(int, panel)) % 10 for panel in panels]]
    kinds = np.eye(3)[present.sum(axis=1).astype(int) - 1]
    # Use the confirmed Open and own history. Earlier-market publication times are unnecessary.
    context = make_context(events, charts, timing, present, set())[:, :-20]
    return np.column_stack((context, multiplicity[current], suttas[current], kinds[current])), basis


def transfer_probabilities(x, y, test, basis):
    distributions, diagnostics, coefficients = {}, {}, {}
    for ridge in (0.02, 0.08, 0.25):
        fit = minimize(objective, np.zeros(x.shape[1] * basis.shape[1]), jac=True, method="L-BFGS-B",
                       args=(x, basis, 0., y, ridge), options={"maxiter": 150, "ftol": 1e-8})
        if not fit.success:
            raise RuntimeError(f"Ridge {ridge}: {fit.message}")
        key = f"chart-only-ridge-{ridge:g}"
        weights = fit.x.reshape(x.shape[1], basis.shape[1])
        coefficients[key] = weights
        distributions[key] = softmax((test @ weights) @ basis.T, axis=1)
        diagnostics[key] = {"iterations": int(fit.nit), "penalizedLoss": float(fit.fun)}
    return distributions, diagnostics, coefficients


def export_forward(path, header, charts, basis, coefficients, events, panels, reference, distributions, available):
    development = np.asarray([ordinal("2026-01-01") <= row.day < ordinal("2026-05-01") for row in events])
    _, membership = pick_arrays(panels, "absent")
    mass = reference @ membership
    top = np.sort(np.partition(mass, -2, axis=1)[:, -2:], axis=1)
    margin = float(np.median((top[:, 1] - top[:, 0])[development]))
    _, baseline, candidates = confidence_candidates(events, panels, reference, distributions, "absent", available)
    selected = candidates[FORWARD_RULE]
    expected = [{"date": date.fromordinal(row.day).isoformat(), "market": row.market,
                 "baseline": PAIRS[baseline[i]], "challenger": PAIRS[selected[i]],
                 "distribution": reference[i].tolist(),
                 "open": panels[charts[row.market].panels[charts[row.market].days.searchsorted(row.day), 0]]}
                for i, row in enumerate(events) if row.day >= ordinal("2026-11-27")]
    payload = {"rule": FORWARD_RULE, "chartSha256": header["sha256"], "markets": sorted(charts),
               "panelOrderSha256": hashlib.sha256(json.dumps(panels, separators=(",", ":")).encode()).hexdigest(),
               "margin": margin, "panelCoefficients": (coefficients["chart-only-ridge-0.02"] @ basis.T).round(12).tolist()}
    path.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    return expected


def confidence_candidates(events, panels, current, distributions, mode, available):
    labels, baseline, picks = candidate_picks(events, panels, current, distributions, mode, available)
    _, membership = pick_arrays(panels, mode)
    raw = current @ membership
    best_two = np.sort(np.partition(raw, -2, axis=1)[:, -2:], axis=1)
    margin = best_two[:, 1] - best_two[:, 0]
    development = np.asarray([ordinal("2026-01-01") <= row.day < ordinal("2026-05-01") for row in events])
    lower_margin = {fraction: margin <= np.quantile(margin[development], fraction) for fraction in (0.25, 0.5, 0.75)}
    gated = {f"{name}/margin-{fraction:g}": np.where(use, pick, baseline)
             for name, pick in picks.items() for fraction, use in lower_margin.items()}
    return labels, baseline, picks | gated


def confidence_screen(events, panels, current, distributions, mode, available):
    labels, baseline, rules = confidence_candidates(events, panels, current, distributions, mode, available)
    gated = {name: pick for name, pick in rules.items() if "/margin-" in name}
    return compare(events, labels, baseline, gated)["close"]


def weekly_maximum(differences: np.ndarray, days: np.ndarray) -> dict:
    """Compare the largest paired gain against sign flips shared by all rules in each week."""
    _, weeks = np.unique((days - 1) // 7, return_inverse=True)
    count = int(weeks.max()) + 1
    totals = np.zeros((count, differences.shape[1]), dtype=np.int32)
    np.add.at(totals, weeks, differences)
    observed = totals.sum(axis=0)
    rng = np.random.default_rng(20261210)
    signs = 2 * rng.integers(0, 2, (20000, count), dtype=np.int32) - 1
    simulations = signs @ totals
    maximum = simulations.max(axis=1)
    p_adjusted = (1 + (maximum[:, None] >= observed).sum(axis=0)) / (len(signs) + 1)
    p_one_sided = (1 + (simulations >= observed).sum(axis=0)) / (len(signs) + 1)
    return {"weeks": count, "gain": observed.tolist(), "pAdjusted": p_adjusted.tolist(),
            "pUnadjusted": p_one_sided.tolist()}


def search_audit(evaluations, panels, distributions, available):
    days = np.asarray([event.day for event in evaluations[0][1]])
    differences, names = [], []
    for mode, events, reference in evaluations:
        labels, base, rules = confidence_candidates(events, panels, reference, distributions, mode, available)
        rows = np.arange(len(events))
        old = labels[rows, base].astype(np.int8)
        for name, pick in rules.items():
            differences.append(labels[rows, pick].astype(np.int8) - old)
            names.append(f"{mode}/{name}")
    differences = np.column_stack(differences)
    development = (days >= ordinal("2026-01-01")) & (days < ordinal("2026-05-01"))
    period_masks = {"validation": (days >= ordinal("2026-05-01")) & (days < ordinal("2026-09-01")),
                    "holdout": (days >= ordinal("2026-09-01")) & (days < ordinal("2026-11-27")),
                    "rolling180": days >= days.max() - 179}
    selected = {mode: max((index for index, name in enumerate(names) if name.startswith(mode + "/")),
                          key=lambda index: differences[development, index].sum())
                for mode, _, _ in evaluations}
    output = {}
    for period, mask in period_masks.items():
        scores = weekly_maximum(differences[mask], days[mask])
        rows = [{"rule": name, "gain": gain, "pAdjusted": adjusted, "pUnadjusted": raw}
                for name, gain, adjusted, raw in zip(names, scores["gain"], scores["pAdjusted"],
                                                      scores["pUnadjusted"], strict=True)]
        output[period] = {"panels": int(mask.sum()), "weeks": scores["weeks"],
                          "diagnosticBest": max(rows, key=lambda row: row["gain"]),
                          "developmentSelected": {mode: rows[index] for mode, index in selected.items()}}
    return {"rules": len(names), "simulations": 20000, "periods": output}


def forward_coverage(events, panels, reference, distributions, available, include_precision=False):
    labels, baseline, candidates = confidence_candidates(events, panels, reference, distributions, "absent", available)
    proposed = candidates[FORWARD_RULE]
    changed = proposed != baseline
    rows = np.arange(len(events))
    old, new = labels[rows, baseline], labels[rows, proposed]
    days = np.asarray([event.day for event in events])
    market = np.asarray([event.market for event in events])

    def summarize(mask):
        switched = mask & changed
        paired = paired_summary(days[mask], old[mask], new[mask])
        return {**paired, "changedPicks": int(switched.sum()), "changedBaselineHits": int(old[switched].sum()),
                "changedChallengerHits": int(new[switched].sum()),
                "changedCoverage": float(switched.sum() / mask.sum())}

    rolling = {length: days >= days.max() - length + 1 for length in (7, 30, 90, 180)}
    periods = {name: (days >= ordinal(start)) & (days < ordinal(end)) for name, (start, end) in PERIODS.items()}
    report = {"rule": FORWARD_RULE, "rolling": {length: summarize(mask) for length, mask in rolling.items()},
              "periods": {name: summarize(mask) for name, mask in periods.items()},
              "market180": {name: summarize(rolling[180] & (market == name)) for name in sorted(set(market))}}
    if include_precision:
        mask = rolling[180]
        report["forwardPrecision180"] = weekly_precision(days[mask], new[mask].astype(np.int8) - old[mask])
    return report


def preselection_check(evaluations, panels, distributions, available, frozen):
    """Evaluate fixed 2026 selections on the earlier period excluded from fitting and selection."""
    results = {}
    for mode, events, reference in evaluations:
        days = np.asarray([row.day for row in events])
        labels, baseline, rules = confidence_candidates(events, panels, reference, distributions, mode, available)
        rows = np.arange(len(events))
        names = {"transfer": frozen["results"][mode]["candidate"],
                 "confidenceGate": frozen["confidenceGates"][mode]["candidate"]}
        if mode == "absent":
            names["forwardRule"] = FORWARD_RULE
        intervals = {"all": (FIT_BEFORE, "2026-01-01"), "october": (FIT_BEFORE, "2025-11-01"),
                     "november": ("2025-11-01", "2025-12-01"), "december": ("2025-12-01", "2026-01-01")}
        old = labels[rows, baseline]
        results[mode] = {}
        for label, name in names.items():
            pick = rules[name]
            new = labels[rows, pick]
            blocks = {}
            for key, (start, end) in intervals.items():
                mask = (days >= ordinal(start)) & (days < ordinal(end))
                if not mask.any():
                    raise ValueError(f"No outcomes for {key} in the preselection check")
                blocks[key] = {**paired_summary(days[mask], old[mask], new[mask]),
                               "changedPicks": int((mask & (pick != baseline)).sum())}
            results[mode][label] = {"candidate": name, "blocks": blocks}
    return results


def select_on_disagreement(
    features: np.ndarray, days: np.ndarray, baseline: np.ndarray, alternative: np.ndarray, delta: np.ndarray,
) -> tuple[np.ndarray, int]:
    selected = baseline.copy()
    cutoff = ordinal("2026-05-01")
    changes = baseline != alternative
    training = changes & (days >= ordinal("2026-01-01")) & (days < cutoff)
    testing = changes & (days >= cutoff)
    fit_count = int(training.sum())
    if not fit_count or not testing.any():
        return selected, fit_count
    scale = StandardScaler().fit(features[training])
    # The fixed penalty shrinks the expected net hit difference toward the training average.
    model = Ridge(alpha=100).fit(scale.transform(features[training]), delta[training])
    take = model.predict(scale.transform(features[testing])) > 0
    selected[np.flatnonzero(testing)[take]] = alternative[testing][take]
    return selected, fit_count


def disagreement_replay(evaluations, panels, distributions, available, context, frozen):
    results = {}
    for mode, events, reference in evaluations:
        source_rule = frozen["results"][mode]["candidate"]
        labels, baseline, picks = candidate_picks(events, panels, reference, distributions, mode, available)
        alternative = picks[source_rule]
        model_id = source_rule.split("/", 1)[0]
        days = np.asarray([event.day for event in events])
        row = np.arange(len(events))
        _, membership = pick_arrays(panels, mode)
        raw, learned = reference @ membership, distributions[model_id] @ membership
        margin = lambda mass: np.diff(np.sort(np.partition(mass, -2, axis=1)[:, -2:], axis=1), axis=1).ravel()
        predictors = np.column_stack((context, raw[row, baseline], raw[row, alternative], margin(raw),
                                      learned[row, baseline], learned[row, alternative], margin(learned)))
        delta = labels[row, alternative].astype(np.int8) - labels[row, baseline].astype(np.int8)
        selected, fit_count = select_on_disagreement(predictors, days, baseline, alternative, delta)
        result = compare(events, labels, baseline, {"frozen-paired-ridge": selected})["close"]
        results[mode] = {"sourceRule": source_rule, "fitDisagreements": fit_count,
                         "evaluationSwitches": int((selected != baseline).sum()), **result}
    return results


def score_frozen(events, panels, reference, distributions, mode, available, selection):
    labels, base, candidates = candidate_picks(events, panels, reference, distributions, mode, available)
    rows = np.arange(len(events))
    old = labels[rows, base]
    new = labels[rows, candidates[selection]]
    return {"candidate": selection, "panels": len(events), "baselineHits": int(old.sum()),
            "challengerHits": int(new.sum()), "wins": int((new & ~old).sum()),
            "losses": int((old & ~new).sum())}


def stability_blocks(
    events: list[Event], panels: list[str], reference: np.ndarray, distributions: dict[str, np.ndarray],
    mode: str, available: np.ndarray, selection: str,
) -> dict:
    labels, baseline, candidates = candidate_picks(events, panels, reference, distributions, mode, available)
    indices = np.arange(len(events))
    old, new = labels[indices, baseline], labels[indices, candidates[selection]]
    days = np.asarray([event.day for event in events])
    markets = np.asarray([event.market for event in events])
    week = days - (days - 1) % 7
    delta = new.astype(np.int8) - old

    def summarize(blocks, mask, label):
        total = int(delta[mask].sum())
        details = {}
        for block in np.unique(blocks[mask]):
            include = mask & (blocks == block)
            gain = int(delta[include].sum())
            details[label(block)] = {"panels": int(include.sum()), "baselineHits": int(old[include].sum()),
                                     "challengerHits": int(new[include].sum()), "delta": gain,
                                     "netWithoutBlock": total - gain}
        assert sum(row["delta"] for row in details.values()) == total
        return details

    result = {}
    for length in (7, 30, 90, 180):
        mask = days >= days.max() - length + 1
        result[length] = {"net": int(delta[mask].sum()),
                          "weeks": summarize(week, mask, lambda value: date.fromordinal(int(value)).isoformat()),
                          "markets": summarize(markets, mask, str)}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--frozen-selection", type=Path, help="Score earlier-selected raw challengers on a new period")
    parser.add_argument("--stability", action="store_true", help="Report the effect of removing individual weeks or markets")
    parser.add_argument("--search-audit", type=Path, help="Write weekly multiple-comparison diagnostics")
    parser.add_argument("--forward-fit", type=Path)
    parser.add_argument("--forward-fixtures", type=Path)
    parser.add_argument("--forward-coverage", type=Path)
    parser.add_argument("--forward-precision", action="store_true")
    parser.add_argument("--preselection-check", type=Path, help="Read prior 2026 selections and check them on Oct–Dec 2025")
    parser.add_argument("--disagreement-study", type=Path, help="Learn when to use previously selected transfer rules")
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    if args.search_audit and args.frozen_selection:
        parser.error("The search audit requires the full development and evaluation windows")
    if args.forward_precision and not args.forward_coverage:
        parser.error("The precision analysis requires --forward-coverage")
    if sum(map(bool, (args.preselection_check, args.disagreement_study, args.frozen_selection))) > 1:
        parser.error("Choose one frozen-rule analysis")
    if bool(args.forward_fit) != bool(args.forward_fixtures) or ((args.forward_fit or args.forward_coverage) and args.frozen_selection):
        parser.error("Export requires both paths and the development ledger")
    header, after = read_ledgers(args.known)
    before_header, before = read_ledgers([args.before])
    pre = {(row.market, row.day): row for row in before if row.side == 1}
    if (not header.get("closeAfterOpen") or header["sha256"] != before_header["sha256"]
            or header["panels"] != before_header["panels"]
            or set(pre) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != pre[row.market, row.day].panel for row in after)):
        raise ValueError("Expected matched Close outcomes from the same chart")
    panels = header["panels"]
    charts, audit = extend_charts(args.archive, load_chart(header), panels)
    timing = read_schedule(args.schedule, set(charts))
    train = [row for row in training_events(charts, len(panels), "single") if row.side == 1]
    if max(row.day for row in train) >= min(row.day for row in after):
        raise ValueError("Training and replay dates overlap")
    # Feature extraction preserves explicit training and replay membership.
    features, basis = confirmed_open_features(train + after, charts, timing, panels)
    current = np.stack([row.distribution for row in after])
    previous = np.stack([pre[row.market, row.day].distribution for row in after])
    target = np.asarray([row.panel for row in train])
    available = np.ones(len(after), dtype=bool)
    single = [replace(row, baseline={**row.baseline, "single": pre[row.market, row.day].baseline["single"]})
              for row in after]
    evaluations = (("absent", after, current), ("present", after, current), ("single", single, previous))
    with threadpool_limits(limits=4):
        distributions, diagnostics, coefficients = transfer_probabilities(features[:len(train)], target, features[len(train):], basis)
        if args.preselection_check:
            earlier = json.loads(args.preselection_check.read_text(encoding="utf-8"))
            if (earlier["chartSha256"] != header["sha256"] or earlier["archive"] != audit
                    or earlier["trainingPanels"] != len(train) or earlier["fits"] != diagnostics):
                raise ValueError("Preselection check did not reproduce the original fit and chart")
            output = {"chartSha256": header["sha256"], "selectionSource": args.preselection_check.name,
                      "fitBefore": FIT_BEFORE, "evaluation": [FIT_BEFORE, "2025-12-31"],
                      "results": preselection_check(evaluations, panels, distributions, available, earlier)}
            args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
            return
        if args.disagreement_study:
            frozen = json.loads(args.disagreement_study.read_text(encoding="utf-8"))
            if (frozen["chartSha256"] != header["sha256"] or frozen["archive"] != audit
                    or frozen["trainingPanels"] != len(train) or frozen["fits"] != diagnostics):
                raise ValueError("Disagreement study did not reproduce the original transfer fit")
            result = disagreement_replay(evaluations, panels, distributions, available, features[len(train):], frozen)
            output = {"chartSha256": header["sha256"], "transferSource": args.disagreement_study.name,
                      "gateTrainedBefore": "2026-05-01", "ridgePenalty": 100, "results": result}
            args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
            return
        if args.forward_coverage:
            coverage = forward_coverage(after, panels, current, distributions, available, args.forward_precision)
            args.forward_coverage.write_text(json.dumps({"chartSha256": header["sha256"], **coverage}, indent=2) + "\n",
                                             encoding="utf-8")
        if args.forward_fit:
            fixtures = export_forward(args.forward_fit, header, charts, basis, coefficients, after, panels, current,
                                      distributions, available)
            args.forward_fixtures.write_text(json.dumps(fixtures, separators=(",", ":")) + "\n", encoding="utf-8")
        if args.frozen_selection:
            frozen = json.loads(args.frozen_selection.read_text(encoding="utf-8"))
            if (before_header["start"] <= "2026-12-07" or frozen["archive"] != audit
                    or frozen["trainingPanels"] != len(train) or frozen["fits"] != diagnostics):
                raise ValueError("Extension must follow the previous replay and reproduce its training fit")
            results = {mode: score_frozen(events, panels, reference, distributions, mode, available,
                                         frozen["results"][mode]["candidate"])
                       for mode, events, reference in evaluations}
            gated = None
        else:
            results = {mode: evaluate(events, panels, reference, distributions, mode, available)["close"]
                       for mode, events, reference in evaluations}
            gated = {mode: confidence_screen(events, panels, reference, distributions, mode, available)
                     for mode, events, reference in evaluations}
        stability = {mode: stability_blocks(events, panels, reference, distributions, mode, available,
                                            results[mode]["candidate"])
                     for mode, events, reference in evaluations} if args.stability else None
        if args.search_audit:
            audit_results = search_audit(evaluations, panels, distributions, available)
            args.search_audit.write_text(json.dumps({"chartSha256": header["sha256"], **audit_results}, indent=2) + "\n",
                                         encoding="utf-8")
    output = {"chartSha256": header["sha256"], "trainingPanels": len(train), "testedPanels": len(after),
              "fitFrom": FIT_FROM, "fitBefore": FIT_BEFORE, "archive": audit, "fits": diagnostics, "results": results,
              "confidenceGates": gated}
    if args.frozen_selection:
        output["extension"] = {"start": before_header["start"], "end": before_header["end"],
                               "selectedFrom": str(args.frozen_selection)}
    if stability is not None:
        output["stability"] = stability
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
