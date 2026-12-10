"""Compare V2 Close with digit priors frozen before October 2025."""

import argparse
import hashlib
import json
from datetime import date
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from close_group_calibration import pooled_present
from study import MODES, Chart, Event, compare, load_chart, ordinal, paired_summary, pick_arrays, read_ledgers
from transfer import FIT_BEFORE, FIT_FROM, extend_charts


def historical_probabilities(events, charts, membership, panel_presence, use_open):
    cutoff, start = ordinal(FIT_BEFORE), ordinal(FIT_FROM)
    charts_before = {market: chart.panels[(chart.days >= start) & (chart.days < cutoff)]
                     for market, chart in charts.items()}
    pooled = np.concatenate(list(charts_before.values()))
    period = ("full", "recent-year")
    policies = {f"{scope}/{window}": np.empty((len(events), membership.shape[1]))
                for scope in ("global", "local", "conditional") for window in period}
    dates = {market: chart.days[(chart.days >= start) & (chart.days < cutoff)] for market, chart in charts.items()}
    pooled_dates = np.concatenate(list(dates.values()))
    for (window, lower) in zip(period, (start, cutoff - 365), strict=True):
        history = pooled[pooled_dates >= lower]
        expected = membership[history[:, 1]].mean(axis=0)
        market_rows = {market: records[dates[market] >= lower] for market, records in charts_before.items()}
        local = {market: (membership[records[:, 1]].sum(axis=0) + 120 * expected) / (len(records) + 120)
                 for market, records in market_rows.items()}
        weekday_rows = {weekday: pooled[(pooled_dates >= lower) & (pooled_dates % 7 == weekday)] for weekday in range(7)}
        opened_cache = {}
        for index, event in enumerate(events):
            if use_open:
                chart = charts[event.market]
                open_index = chart.panels[chart.days.searchsorted(event.day), 0]
                group = int(panel_presence[open_index].sum())
            else:
                group = None
            key = (event.day % 7, group)
            if key not in opened_cache:
                dated = weekday_rows[key[0]]
                if group is not None:
                    dated = dated[panel_presence[dated[:, 0]].sum(axis=1) == group]
                opened_cache[key] = (membership[dated[:, 1]].sum(axis=0) + 150 * expected) / (len(dated) + 150)
            policies[f"global/{window}"][index] = expected
            policies[f"local/{window}"][index] = local[event.market]
            policies[f"conditional/{window}"][index] = 0.5 * (local[event.market] + opened_cache[key])
    return policies


def offset_lift(source: np.ndarray, target: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    actual = np.asarray([(source * np.roll(target, -shift, axis=1)).sum() for shift in range(10)])
    source_total, target_total = source.sum(axis=0), target.sum(axis=0)
    expected = np.asarray([source_total @ np.roll(target_total, -shift) for shift in range(10)]) / max(len(source), 1)
    return actual, expected


def fit_offsets(
    charts: dict[str, Chart], presence: np.ndarray, known: bool, *, side: int = 1, reference_side: int | None = None,
) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    cutoff, start = ordinal(FIT_BEFORE), ordinal(FIT_FROM)
    last = {}
    sources, targets = [], []
    reference_side = side if reference_side is None else reference_side
    for market, chart in charts.items():
        in_training = (chart.days >= start) & (chart.days < cutoff)
        if known:
            source, target = chart.panels[in_training].T
        else:
            source = chart.panels[:-1, reference_side][in_training[1:]]
            target = chart.panels[1:, side][in_training[1:]]
        sources.append(presence[source])
        targets.append(presence[target])
        last[market] = offset_lift(sources[-1], targets[-1])
    actual, expected = offset_lift(np.concatenate(sources), np.concatenate(targets))
    pooled = (actual + 30) / (expected + 30)
    local = {market: (a + 60 * pooled) / (b + 60) for market, (a, b) in last.items()}
    return pooled, local


def offset_candidates(
    events: list[Event], charts: dict[str, Chart], panels: list[str], known: bool,
) -> dict[str, np.ndarray]:
    _, presence = pick_arrays(panels, "single")
    presence = presence.astype(float)
    presence /= presence.sum(axis=1, keepdims=True)
    pooled, local = fit_offsets(charts, presence, known)
    candidates = {f"offset-{scope}/tilt-{strength:g}": [] for scope in ("pool", "local") for strength in (0.5, 1, 2)}
    for row in events:
        chart = charts[row.market]
        index = int(chart.days.searchsorted(row.day))
        if index == 0 or index == len(chart.days) or chart.days[index] != row.day or chart.panels[index, 1] != row.panel:
            raise ValueError(f"Missing matched Close chart row for {row.market}/{row.day}")
        reference = presence[chart.panels[index, 0] if known else chart.panels[index - 1, 1]]
        rotated = np.stack([np.roll(reference, shift) for shift in range(10)])
        for scope, lift in (("pool", pooled), ("local", local[row.market])):
            adjustment = presence @ (np.log(lift) @ rotated)
            for strength in (0.5, 1, 2):
                weighted = row.distribution * np.exp(strength * adjustment)
                candidates[f"offset-{scope}/tilt-{strength:g}"].append(weighted / weighted.sum())
    return {key: np.stack(values) for key, values in candidates.items()}


def export_confirmed_present(events, charts, panels, report, header, archive_sha):
    rule = "offset-pool/tilt-0.5"
    if report["confirmedOpen"]["present"]["candidate"] != rule:
        raise ValueError("The replay did not reproduce the selected confirmed-Open setting")
    _, present = pick_arrays(panels, "single")
    fractions = present / present.sum(axis=1, keepdims=True)
    lift, _ = fit_offsets(charts, fractions, True)
    _, membership = pick_arrays(panels, "present")
    pairs = MODES["present"]
    pair_index = {pair: i for i, pair in enumerate(pairs)}
    prior = np.stack([row.distribution for row in events])
    estimate = offset_candidates(events, charts, panels, True)[rule]
    raw = (prior @ membership).argmax(axis=1)
    choice = (estimate @ membership).argmax(axis=1)
    baseline = np.asarray([pair_index[tuple(sorted(row.baseline["present"]))] for row in events])
    proposed = np.where(choice == raw, baseline, choice)
    days = np.asarray([row.day for row in events])
    labels = membership[[row.panel for row in events]]
    index = np.arange(len(events))
    old, new = labels[index, baseline], labels[index, proposed]
    coverage = {}
    for width in (7, 30, 90, 180):
        window = days >= days.max() - width + 1
        coverage[width] = {**paired_summary(days[window], old[window], new[window]),
                           "changedPicks": int((window & (baseline != proposed)).sum())}
    panel_sha = hashlib.sha256(json.dumps(panels, separators=(",", ":")).encode()).hexdigest()
    model = {"rule": rule, "trainedBefore": FIT_BEFORE, "calibrationChartSha256": header["sha256"],
             "archiveSha256": archive_sha, "panelOrderSha256": panel_sha, "lift": lift.tolist(),
             "strength": 0.5, "coverage": coverage}
    # Retain only the late replay fixtures for independent port verification.
    fixtures = []
    for i, row in enumerate(events):
        if row.day < ordinal("2026-11-27"):
            continue
        chart = charts[row.market]
        opened = chart.panels[chart.days.searchsorted(row.day), 0]
        fixtures.append({"date": date.fromordinal(row.day).isoformat(), "market": row.market,
                         "open": panels[opened], "baseline": pairs[baseline[i]], "challenger": pairs[proposed[i]],
                         "distribution": row.distribution.tolist()})
    return model, fixtures


def score_phase(events, before, charts, panels, pool, known, frozen=None, offsets=False):
    results = {}
    _, presence = pick_arrays(panels, "single")
    offset_models = offset_candidates(events, charts, panels, known) if offsets else None
    for mode, pairs in MODES.items():
        _, membership = pick_arrays(panels, mode)
        raw = np.stack([before[row.market, row.day].distribution if mode == "single" else row.distribution
                        for row in events]) @ membership
        index = {pair: i for i, pair in enumerate(pairs)}
        if mode == "present" and not known:
            baseline = pooled_present(events, charts, pool, membership)
        elif mode == "single":
            baseline = np.asarray([index[(before[row.market, row.day].baseline[mode],)] for row in events])
        else:
            baseline = np.asarray([index[tuple(sorted(row.baseline[mode]))] for row in events])
        candidates = {}
        leader = raw.argmax(axis=1)
        if offset_models is not None:
            # V2's displayed single-digit Close control is before Open in both scenarios.
            models = offset_models
            if known and mode == "single":
                models = offset_candidates([before[row.market, row.day] for row in events], charts, panels, True)
            for name, scores in models.items():
                choice = (scores @ membership).argmax(axis=1)
                candidates[name] = np.where(choice == leader, baseline, choice)
        else:
            for name, estimate in historical_probabilities(events, charts, membership, presence, known).items():
                for blend in (0.25, 0.5, 1):
                    choice = ((1 - blend) * raw + blend * estimate).argmax(axis=1)
                    candidates[f"{name}/weight-{blend:g}"] = np.where(choice == leader, baseline, choice)
        labels = membership[[event.panel for event in events]]
        if frozen is None:
            results[mode] = compare(events, labels, baseline, candidates)["close"]
        else:
            name = frozen[mode]["candidate"]
            rows = np.arange(len(events))
            old, new = labels[rows, baseline], labels[rows, candidates[name]]
            results[mode] = {"candidate": name, "panels": len(events), "baselineHits": int(old.sum()),
                             "challengerHits": int(new.sum()), "wins": int((new & ~old).sum()),
                             "losses": int((old & ~new).sum())}
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--frozen-selection", type=Path)
    parser.add_argument("--offsets", action="store_true")
    parser.add_argument("--export-offset-fit", type=Path)
    parser.add_argument("--export-offset-fixtures", type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    if bool(args.export_offset_fit) != bool(args.export_offset_fixtures) or (
            args.export_offset_fit and (not args.offsets or args.frozen_selection)):
        parser.error("Export requires both output paths and the full --offsets replay")
    header, after = read_ledgers(args.known)
    before_header, prior = read_ledgers([args.before])
    before = {(row.market, row.day): row for row in prior if row.side == 1}
    if (not header.get("closeAfterOpen") or header["sha256"] != before_header["sha256"]
            or header["panels"] != before_header["panels"] or set(before) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != before[row.market, row.day].panel for row in after)
            or min(row.day for row in after) < ordinal(FIT_BEFORE)):
        raise ValueError("The ledgers must contain the same Close outcomes after the training cutoff")
    panels = header["panels"]
    charts, audit = extend_charts(args.archive, load_chart(header), panels)
    frozen = None
    if args.frozen_selection:
        frozen = json.loads(args.frozen_selection.read_text(encoding="utf-8"))
        if frozen["archive"] != audit or min(row.day for row in after) <= ordinal("2026-12-07"):
            raise ValueError("Use a later replay with the same frozen history")
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    with threadpool_limits(limits=4):
        results = {"beforeOpen": score_phase(list(before.values()), before, charts, panels, pool, False,
                                             frozen["beforeOpen"] if frozen else None, args.offsets),
                   "confirmedOpen": score_phase(after, before, charts, panels, pool, True,
                                                 frozen["confirmedOpen"] if frozen else None, args.offsets)}
        if args.export_offset_fit:
            model, fixtures = export_confirmed_present(after, charts, panels, results, header, audit["sha256"])
            for output, value in ((args.export_offset_fit, model), (args.export_offset_fixtures, fixtures)):
                output.write_text(json.dumps(value, separators=(",", ":")) + "\n", encoding="utf-8")
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(after), "fitBefore": FIT_BEFORE,
                                      "archive": audit, "variantsPerMode": 6 if args.offsets else 18,
                                      **results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
