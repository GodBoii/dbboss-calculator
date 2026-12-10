"""Learn when the before-Open and confirmed-Open Close picks disagree usefully."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from absence_residuals import trailing
from close_group_calibration import pooled_present
from study import MODES, compare, load_chart, pick_arrays, read_ledgers


def switching_rules(events, labels, baseline, alternate, confidence, open_kind):
    size = len(events)
    rows = np.arange(size)
    days = np.asarray([row.day for row in events])
    changed = baseline != alternate
    delta = labels[rows, alternate].astype(np.int8) - labels[rows, baseline].astype(np.int8)
    observed = np.column_stack((delta, changed)).astype(np.float64)
    context = [(int(kind), bool(edge)) for kind, edge in zip(open_kind, confidence, strict=True)]
    local_groups = [(row.market, *group) for row, group in zip(events, context, strict=True)]
    candidates = {}
    for window in (90, 180, 365):
        totals, _ = trailing(observed, days, days, [(0,)] * size, window)
        pooled = totals[:, 0] / (totals[:, 1] + 80)
        context_totals, _ = trailing(observed, days, days, context, window)
        contextual = (context_totals[:, 0] + 80 * pooled) / (context_totals[:, 1] + 80)
        local_totals, _ = trailing(observed, days, days, local_groups, window)
        local = (local_totals[:, 0] + 60 * contextual) / (local_totals[:, 1] + 60)
        for scope, edge in (("pool", pooled), ("context", contextual), ("market-context", local)):
            for threshold in (0, 0.02):
                candidates[f"{scope}-{window}d/edge-{threshold:g}"] = np.where(edge > threshold, alternate, baseline)
    return candidates


def compare_phases(after, before, charts, panels, pool):
    rows = np.arange(len(after))
    aligned = [before[row.market, row.day] for row in after]
    p_pre = np.stack([row.distribution for row in aligned])
    p_post = np.stack([row.distribution for row in after])
    opened = []
    for event in after:
        chart = charts[event.market]
        index = chart.days.searchsorted(event.day)
        if index >= len(chart.days) or chart.days[index] != event.day or chart.panels[index, 1] != event.panel:
            raise ValueError(f"Chart differs from ledger for {event.market}/{event.day}")
        opened.append(len(set(panels[chart.panels[index, 0]])))
    result = {}
    for mode, choices in MODES.items():
        _, membership = pick_arrays(panels, mode)
        labels = membership[[row.panel for row in after]]
        pre, post = p_pre @ membership, p_post @ membership
        lookup = {pair: index for index, pair in enumerate(choices)}
        if mode == "single":
            baseline = np.asarray([lookup[(row.baseline[mode],)] for row in aligned])
            alternate = post.argmax(axis=1)
            reference = pre
        else:
            baseline = np.asarray([lookup[tuple(sorted(row.baseline[mode]))] for row in after])
            alternate = (pooled_present(after, charts, pool, membership) if mode == "present" else
                         np.asarray([lookup[tuple(sorted(row.baseline[mode]))] for row in aligned]))
            reference = post
        confidence = reference[rows, alternate] >= reference[rows, baseline]
        policies = switching_rules(after, labels, baseline, alternate, confidence, opened)
        result[mode] = {"disagreements": int((baseline != alternate).sum()), "rules": len(policies),
                        **compare(after, labels, baseline, policies)["close"]}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, after = read_ledgers(args.known)
    before_header, rows = read_ledgers([args.before])
    before = {(row.market, row.day): row for row in rows if row.side == 1}
    if (not header.get("closeAfterOpen") or header["sha256"] != before_header["sha256"]
            or header["panels"] != before_header["panels"] or set(before) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != before[row.market, row.day].panel for row in after)):
        raise ValueError("The two V2 ledgers must contain the same Close outcomes")
    charts = load_chart(header)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    with threadpool_limits(limits=4):
        result = compare_phases(after, before, charts, header["panels"], pool)
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(after),
                                      "results": result}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
