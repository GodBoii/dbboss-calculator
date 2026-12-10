"""Compare V2 against a fixed empirical frequency benchmark using dated charts."""

import argparse
import hashlib
import json
from datetime import date
from pathlib import Path

import numpy as np

from close_group_calibration import pooled_present
from open_offsets import fixture_index
from study import MODES, PERIODS, Chart, Event, load_chart, ordinal, paired_summary, pick_arrays, read_ledgers


def frequency_pick(event: Event, charts: dict[str, Chart], pool: set[str], membership: np.ndarray) -> int:
    counts = np.zeros(membership.shape[1])
    total = 0
    own = None
    for market in sorted(pool | {event.market}):
        chart = charts[market]
        start, end = chart.days.searchsorted([event.day - 365, event.day])
        observed = membership[chart.panels[start:end, event.side]]
        counts += observed.sum(axis=0)
        total += len(observed)
        if market == event.market:
            own = observed.sum(axis=0)
    if not total or own is None:
        raise ValueError(f"No observed chart history for {event.market} at {event.day}")
    # For ranking, the common local denominator has no effect.
    return int((own + 100 * counts / total).argmax())


def results_for_period(days, labels, old, new, mask):
    paired = paired_summary(days[mask], old[mask], new[mask])
    return {**paired, "uniformExpectedHits": float(labels[mask].mean(axis=1).sum())}


def historical_results(events, panels, charts, pool, late):
    days = np.asarray([row.day for row in events])
    actual = np.asarray([row.panel for row in events])
    rows = np.arange(len(events))
    masks = {width: days >= days.max() - width + 1 for width in (7, 30, 90, 180)}
    results = {}
    for mode, picks in MODES.items():
        _, membership = pick_arrays(panels, mode)
        positions = {pick: i for i, pick in enumerate(picks)}
        convert = lambda value: positions[(value,) if mode == "single" else tuple(sorted(value))]
        if mode == "present" and not late.get("knownClose"):
            base = np.asarray([pooled_present([row], charts, pool, membership, side=row.side)[0] for row in events])
        else:
            base = np.asarray([convert(row.baseline[mode]) for row in events])
        forecast = np.asarray([frequency_pick(row, charts, pool, membership) for row in events])
        labels = membership[actual]
        old, new = labels[rows, base], labels[rows, forecast]
        result = {"rolling": {width: results_for_period(days, labels, old, new, mask) for width, mask in masks.items()},
                  "periods": {name: results_for_period(days, labels, old, new,
                                                      (days >= ordinal(start)) & (days < ordinal(end)))
                              for name, (start, end) in PERIODS.items()}}
        if mode in late:
            newest = days >= ordinal("2026-11-27")
            baseline = base.copy()
            for i in rows[newest]:
                fixture = late[mode][events[i].market, events[i].day]
                if baseline[i] != convert(fixture["baseline"]):
                    raise ValueError("Older replay disagrees with the released-model fixture")
                baseline[i] = convert(fixture["expected"])
            result["lateVsReleased"] = results_for_period(days, labels, labels[rows, baseline], labels[rows, forecast], newest)
        results[mode] = result
    return results


def extension_results(path, chart_path, panel_order, pool):
    replay = json.loads(path.read_bytes())
    source = chart_path.read_bytes()
    if hashlib.sha256(source).hexdigest() != replay["chartSha256"]:
        raise ValueError("Daily replay and extension chart hashes differ")
    charts = load_chart({"source": str(chart_path), "sha256": replay["chartSha256"], "panels": panel_order})
    index = {panel: i for i, panel in enumerate(panel_order)}
    results = {}
    for day, values in replay["daily"].items():
        results[day] = {}
        for phase, data in values["phases"].items():
            mode_results = {}
            for mode, picks in MODES.items():
                _, members = pick_arrays(panel_order, mode)
                lookup = {pick: i for i, pick in enumerate(picks)}
                old = new = 0
                for row in data["rows"]:
                    event = Event(row["market"], ordinal(day), int(phase != "open"), index[row["panel"]], {}, np.empty(0))
                    candidate = frequency_pick(event, charts, pool, members)
                    pick = row["pick"][mode]
                    original = lookup[(pick,) if mode == "single" else tuple(sorted(pick))]
                    hit = bool(members[event.panel, original])
                    if hit != row["hits"][mode]:
                        raise ValueError(f"Saved baseline hit differs for {event.market}/{day}/{mode}")
                    old += int(hit)
                    new += int(members[event.panel, candidate])
                mode_results[mode] = {"panels": len(data["rows"]), "baselineHits": old, "benchmarkHits": new}
            results[day][phase] = mode_results
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--single-fixtures", required=True, type=Path)
    parser.add_argument("--absence-fixtures", required=True, type=Path)
    parser.add_argument("--extension", required=True, type=Path)
    parser.add_argument("--extension-charts", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--open-absence-fixtures", type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers([args.before])
    after_header, after = read_ledgers(args.known)
    close = {(row.market, row.day): row for row in events if row.side == 1}
    if (header["sha256"] != after_header["sha256"] or header["panels"] != after_header["panels"]
            or not after_header.get("closeAfterOpen") or set(close) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != close[row.market, row.day].panel for row in after)):
        raise ValueError("Expected matched V2 Close phase ledgers")
    known = [Event(row.market, row.day, row.side, row.panel,
                   {**row.baseline, "single": close[row.market, row.day].baseline["single"]}, row.distribution)
             for row in after]
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    charts, panels = load_chart(header), header["panels"]
    if args.open_absence_fixtures:
        _, membership = pick_arrays(panels, "absent")
        fixtures = [{"market": row.market, "date": date.fromordinal(row.day).isoformat(),
                     "pair": MODES["absent"][frequency_pick(row, charts, pool, membership)]}
                    for row in events if row.side == 0 and row.day >= ordinal("2026-11-27")]
        args.open_absence_fixtures.write_text(json.dumps(fixtures) + "\n", encoding="utf-8")
    output = {"chartSha256": header["sha256"], "benchmark": "own-market 365 days plus 100 pooled pseudo-observations",
              "open": historical_results([row for row in events if row.side == 0], panels, charts, pool,
                                         {"single": fixture_index(args.single_fixtures), "absent": fixture_index(args.absence_fixtures)}),
              "closeBeforeOpen": historical_results(list(close.values()), panels, charts, pool, {}),
              "closeAfterOpen": historical_results(known, panels, charts, pool, {"knownClose": True}),
              "releasedDaily": extension_results(args.extension, args.extension_charts, panels, pool)}
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
