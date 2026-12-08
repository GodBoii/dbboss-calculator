"""Fit one coherent distribution for the V2 single-digit and absent-pair targets."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp, softmax
from threadpoolctl import threadpool_limits

from study import (
    MODES, PAIRS, Chart, Event, chart_tables, compare, earlier_slots, load_chart,
    ordinal, pick_arrays, read_ledgers, read_schedule,
)


FIT_DATES = ("2026-01-01", "2026-05-01", "2026-09-01", "2026-11-27")
CONFIGS = ((0.0, 0.02), (0.5, 0.02), (0.5, 0.08), (1.0, 0.08))


def panel_basis(panels: list[str]) -> tuple[np.ndarray, np.ndarray]:
    present = np.asarray([[str(digit) in panel for digit in range(10)] for panel in panels], dtype=np.float64)
    joint = np.stack([present[:, left] * present[:, right] for left, right in PAIRS], axis=1)
    sutta = np.eye(10)[[sum(map(int, panel)) % 10 for panel in panels]]
    kinds = np.eye(3)[(present.sum(axis=1) - 1).astype(int)]
    repeated = np.asarray([[panel.count(str(digit)) >= 2 for digit in range(10)] for panel in panels])
    features = np.column_stack((present, joint, sutta, kinds, repeated))
    return present, features - features.mean(axis=0)


def context_for(
    event: Event, charts: dict[str, Chart], daily: dict, peers: list[tuple[str, int]],
    markets: list[str], present: np.ndarray,
) -> np.ndarray:
    chart = charts[event.market]
    stop = int(chart.days.searchsorted(event.day))
    if not stop:
        raise ValueError(f"No earlier draws for {event.market} at {event.day}")
    open_panel, close_panel = chart.panels[stop - 1]
    available = [daily[event.day][name][side] for name, side in peers if name in daily[event.day]]
    peer_digits = present[available].mean(axis=0) if available else np.zeros(10)
    latest_peer = present[available[-1]] if available else np.zeros(10)
    local = present[chart.panels[max(0, stop - 180):stop, event.side]].mean(axis=0)
    market = [name == event.market for name in markets]
    weekday = [event.day % 7 == i for i in range(7)]
    return np.concatenate(([1, event.side], market, weekday,
                           present[open_panel], present[close_panel], local, peer_digits, latest_peer))


def make_context(
    events: list[Event], charts: dict[str, Chart], timing: dict[str, tuple[int, int]], present: np.ndarray,
    peer_pool: set[str] | None,
) -> np.ndarray:
    daily = chart_tables(charts)
    markets = sorted(charts)
    slots = {market: [(name, side) for name, side in earlier_slots(market, timing)
                      if peer_pool is None or name in peer_pool] for market in markets}
    audited = set()
    vectors = []
    for event in events:
        original = daily[event.day]
        if original[event.market][event.side] != event.panel:
            raise ValueError(f"Chart and replay disagree for {event.market} at {event.day}")
        peers = slots[event.market]
        values = context_for(event, charts, daily, peers, markets, present)
        if event.market not in audited:
            allowed = set(peers)
            daily[event.day] = {name: [panel if (name, side) in allowed else (int(panel) + 1) % len(present)
                                       for side, panel in enumerate(pair)] for name, pair in original.items()}
            np.testing.assert_array_equal(values, context_for(event, charts, daily, peers, markets, present))
            daily[event.day] = original
            audited.add(event.market)
        vectors.append(values)
    return np.stack(vectors)


def objective(
    flat: np.ndarray, context: np.ndarray, basis: np.ndarray, offset: np.ndarray, target: np.ndarray,
    penalty: float,
) -> tuple[float, np.ndarray]:
    weights = flat.reshape(context.shape[1], basis.shape[1])
    logits = (context @ weights) @ basis.T + offset
    row = np.arange(len(target))
    normalizer = logsumexp(logits, axis=1)
    loss = (normalizer - logits[row, target]).mean() + penalty * flat.dot(flat) / 2
    errors = np.exp(logits - normalizer[:, None])
    errors[row, target] -= 1
    gradient = (context.T @ (errors @ basis)).ravel() / len(target) + penalty * flat
    return float(loss), gradient


def fit_panels(
    context: np.ndarray, basis: np.ndarray, prior: np.ndarray, target: np.ndarray, days: np.ndarray,
) -> tuple[dict[str, np.ndarray], dict[str, list[dict]], dict[str, np.ndarray]]:
    scores = {f"offset-{offset:g}-ridge-{ridge:g}": prior.copy() for offset, ridge in CONFIGS}
    fits = {key: [] for key in scores}
    final_weights = {}
    cuts = [ordinal(iso) for iso in FIT_DATES] + [int(days.max()) + 1]
    log_prior = np.log(np.maximum(prior, 1e-12))
    for iso, start, end in zip(FIT_DATES, cuts[:-1], cuts[1:], strict=True):
        train, test = days < start, (days >= start) & (days < end)
        if not test.any() or train.sum() < 400:
            raise ValueError(f"Not enough dated replay rows at {iso}")
        x, y = context[train], target[train]
        for key, (offset, ridge) in zip(scores, CONFIGS, strict=True):
            result = minimize(objective, np.zeros(context.shape[1] * basis.shape[1]), jac=True, method="L-BFGS-B",
                              args=(x, basis, offset * log_prior[train], y, ridge), options={"maxiter": 100, "ftol": 1e-8})
            if not result.success:
                raise RuntimeError(f"{key} {iso}: {result.message}")
            weights = result.x.reshape(context.shape[1], basis.shape[1])
            final_weights[key] = weights
            logits = (context[test] @ weights) @ basis.T + offset * log_prior[test]
            scores[key][test] = softmax(logits, axis=1)
            fits[key].append({"starts": iso, "trainingPanels": int(train.sum()), "testPanels": int(test.sum()),
                              "loss": float(result.fun), "iterations": int(result.nit)})
        print(f"{iso}: {train.sum()} prior panels, {test.sum()} evaluated", flush=True)
    return scores, fits, final_weights


def candidate_picks(
    events: list[Event], panels: list[str], prior: np.ndarray, distributions: dict[str, np.ndarray], mode: str,
    available: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, dict[str, np.ndarray]]:
    _, eligible = pick_arrays(panels, mode)
    targets = eligible[[event.panel for event in events]]
    raw = prior @ eligible
    picks = {digits: index for index, digits in enumerate(MODES[mode])}
    actual_control = [event.baseline[mode] for event in events]
    baseline = np.asarray([picks[(pick,) if isinstance(pick, int) else tuple(sorted(pick))] for pick in actual_control])
    direct_choice = raw.argmax(axis=1)
    candidates = {}
    for name, distribution in distributions.items():
        calibrated = distribution @ eligible
        for blend in (0.25, 0.5, 1):
            selected = ((1 - blend) * raw + blend * calibrated).argmax(axis=1)
            candidates[f"{name}/blend-{blend:g}"] = np.where((selected == direct_choice) | ~available, baseline, selected)
    return targets, baseline, candidates


def evaluate(
    events: list[Event], panels: list[str], prior: np.ndarray, distributions: dict[str, np.ndarray], mode: str,
    available: np.ndarray,
) -> dict:
    return compare(events, *candidate_picks(events, panels, prior, distributions, mode, available))


def evaluate_absent_consensus(
    events: list[Event], panels: list[str], prior: np.ndarray, distributions: dict[str, np.ndarray],
    available: np.ndarray,
) -> dict:
    _, eligible = pick_arrays(panels, "absent")
    rows = np.arange(len(events))
    reference = prior @ eligible
    raw = reference.argmax(axis=1)
    index = {pair: position for position, pair in enumerate(PAIRS)}
    baseline = np.asarray([index[tuple(sorted(event.baseline["absent"]))] for event in events])
    learned = {name: distribution @ eligible for name, distribution in distributions.items()}
    votes = np.column_stack([scores.argmax(axis=1) for scores in learned.values()])
    candidates = {}
    for name, scores in learned.items():
        blended = 0.5 * (scores + reference)
        picks = blended.argmax(axis=1)
        gain = blended[rows, picks] - blended[rows, baseline]
        support = (votes == picks[:, None]).sum(axis=1)
        for minimum in (0, 0.005, 0.01):
            for agreement in (0, 2):
                switch = available & (picks != raw) & (gain >= minimum) & (support >= agreement)
                candidates[f"{name}/support-{agreement}/gain-{minimum:g}"] = np.where(switch, picks, baseline)
    return compare(events, eligible[[event.panel for event in events]], baseline, candidates)


def export_open_model(
    output: Path, fixture_path: Path, header: dict, events: list[Event], markets: list[str], prior: np.ndarray,
    distributions: dict[str, np.ndarray], weights: dict[str, np.ndarray], results: dict, available: np.ndarray,
) -> None:
    selected = results["single"]["open"]
    key, blend = selected["candidate"].split("/", 1)
    gains = [data["challengerHits"] - data["baselineHits"] for data in selected["periods"].values()]
    if key != "offset-0-ridge-0.02" or blend != "blend-1" or min(gains) < 0 or not selected["rollingNonRegression"]:
        raise ValueError("The audited release expects the zero-offset Open model and non-regression in all scored windows")
    model = {"startsOn": FIT_DATES[-1], "markets": markets, "weights": weights[key].round(12).tolist(),
             "chartSha256": header["sha256"], "candidate": selected["candidate"]}
    _, eligible = pick_arrays(header["panels"], "single")
    marginal = prior @ eligible
    proposed = (distributions[key] @ eligible).argmax(axis=1)
    fixtures = []
    for index, event in enumerate(events):
        if event.side != 0 or event.day < ordinal(FIT_DATES[-1]):
            continue
        base = event.baseline["single"]
        choice = int(proposed[index]) if available[index] and proposed[index] != marginal[index].argmax() else base
        fixtures.append({"market": event.market, "date": date.fromordinal(event.day).isoformat(),
                         "probabilities": marginal[index].tolist(), "baseline": base, "expected": choice})
    output.write_text(json.dumps(model, separators=(",", ":")) + "\n", encoding="utf-8")
    fixture_path.write_text(json.dumps(fixtures, separators=(",", ":")) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--no-peer-results", action="store_true")
    parser.add_argument("--peer-pool", type=Path)
    parser.add_argument("--require-peer", action="store_true")
    parser.add_argument("--test-absence-consensus", action="store_true")
    parser.add_argument("--export-open-model", type=Path)
    parser.add_argument("--export-fixtures", type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers([args.ledger])
    charts = load_chart(header)
    schedule = read_schedule(args.schedule, set(charts))
    panels = header["panels"]
    present, basis = panel_basis(panels)
    prior = np.stack([event.distribution for event in events])
    target = np.asarray([event.panel for event in events])
    days = np.asarray([event.day for event in events])
    pool = set() if args.no_peer_results else None
    if args.peer_pool:
        pool = set(json.loads(args.peer_pool.read_text(encoding="utf-8-sig")))
        if pool - charts.keys():
            raise ValueError("The peer pool contains markets absent from the chart")
    context = make_context(events, charts, schedule, present, pool)
    available = np.any(context[:, -10:] != 0, axis=1) if args.require_peer else np.ones(len(events), dtype=bool)
    with threadpool_limits(limits=4):
        distributions, fits, weights = fit_panels(context, basis, prior, target, days)
        results = {mode: evaluate(events, panels, prior, distributions, mode, available) for mode in ("absent", "single")}
        if args.test_absence_consensus:
            results["absentConsensus"] = evaluate_absent_consensus(events, panels, prior, distributions, available)
    output = {"chartSha256": header["sha256"], "panels": len(events), "usesEarlierPeers": pool != set(),
              "peerPool": None if pool is None else sorted(pool), "requiresPeer": args.require_peer,
              "eligiblePanels": int(available.sum()),
              "fitSchedule": fits, "results": results}
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    if args.export_open_model or args.export_fixtures:
        if not args.export_open_model or not args.export_fixtures or not args.peer_pool or not args.require_peer:
            parser.error("Export requires both output paths, the production peer pool, and --require-peer")
        export_open_model(args.export_open_model, args.export_fixtures, header, events, sorted(charts), prior,
                          distributions, weights, results, available)


if __name__ == "__main__":
    main()
