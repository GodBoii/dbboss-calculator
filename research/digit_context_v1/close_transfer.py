"""Freeze a chart-only confirmed-Open Close model on pre-October 2025 outcomes."""

import argparse
import json
from dataclasses import replace
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax
from threadpoolctl import threadpool_limits

from panel_likelihood import candidate_picks, evaluate, make_context, objective, panel_basis
from study import Event, chart_tables, compare, load_chart, ordinal, pick_arrays, read_ledgers, read_schedule
from transfer import FIT_BEFORE, FIT_FROM, extend_charts, training_events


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
    distributions, diagnostics = {}, {}
    for ridge in (0.02, 0.08, 0.25):
        fit = minimize(objective, np.zeros(x.shape[1] * basis.shape[1]), jac=True, method="L-BFGS-B",
                       args=(x, basis, 0., y, ridge), options={"maxiter": 150, "ftol": 1e-8})
        if not fit.success:
            raise RuntimeError(f"Ridge {ridge}: {fit.message}")
        key = f"chart-only-ridge-{ridge:g}"
        weights = fit.x.reshape(x.shape[1], basis.shape[1])
        distributions[key] = softmax((test @ weights) @ basis.T, axis=1)
        diagnostics[key] = {"iterations": int(fit.nit), "penalizedLoss": float(fit.fun)}
    return distributions, diagnostics


def confidence_screen(events, panels, current, distributions, mode, available):
    labels, baseline, picks = candidate_picks(events, panels, current, distributions, mode, available)
    _, membership = pick_arrays(panels, mode)
    raw = current @ membership
    best_two = np.sort(np.partition(raw, -2, axis=1)[:, -2:], axis=1)
    margin = best_two[:, 1] - best_two[:, 0]
    development = np.asarray([ordinal("2026-01-01") <= row.day < ordinal("2026-05-01") for row in events])
    lower_margin = {fraction: margin <= np.quantile(margin[development], fraction) for fraction in (0.25, 0.5, 0.75)}
    gated = {f"{name}/margin-{fraction:g}": np.where(use, pick, baseline)
             for name, pick in picks.items() for fraction, use in lower_margin.items()}
    return compare(events, labels, baseline, gated)["close"]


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
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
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
        distributions, diagnostics = transfer_probabilities(features[:len(train)], target, features[len(train):], basis)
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
