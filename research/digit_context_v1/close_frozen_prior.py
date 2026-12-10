"""Compare V2 Close with digit priors frozen before October 2025."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from close_group_calibration import pooled_present
from study import MODES, compare, load_chart, ordinal, pick_arrays, read_ledgers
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


def score_phase(events, before, charts, panels, pool, known, frozen=None):
    results = {}
    _, presence = pick_arrays(panels, "single")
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
        dictionaries = historical_probabilities(events, charts, membership, presence, known)
        candidates = {}
        for name, estimate in dictionaries.items():
            for blend in (0.25, 0.5, 1):
                choice = ((1 - blend) * raw + blend * estimate).argmax(axis=1)
                candidates[f"{name}/weight-{blend:g}"] = np.where(choice == raw.argmax(axis=1), baseline, choice)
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
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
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
                                             frozen["beforeOpen"] if frozen else None),
                   "confirmedOpen": score_phase(after, before, charts, panels, pool, True,
                                                 frozen["confirmedOpen"] if frozen else None)}
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(after), "fitBefore": FIT_BEFORE,
                                      "archive": audit, "variantsPerMode": 18, **results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
