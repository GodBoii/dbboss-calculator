"""Walk-forward December experts. Only completed earlier dates inform the weights."""
import argparse
import json
from collections import Counter, defaultdict
from math import exp
from pathlib import Path
from typing import Iterable

from sutta_december_shadow import Charts, DIGITS, digit, load_charts, predict, validate_date


def rank(values: Iterable[int], tie: str) -> str:
    counts = Counter(values)
    return "".join(sorted(tie, key=lambda d: -counts[int(d)]))


def experts(charts: Charts, market: str, day: str, phase: str, tie: str) -> dict[str, str]:
    side = int(phase != "open")
    past = {m: [draw for d, draw in sorted(history.items()) if d < day]
            for m, history in charts.items()}
    own = past[market]
    signals = {}
    for name, sample in (("local", own), ("recent", own[-3:]),
                         ("pool", [draw for history in past.values() for draw in history[-3:]])):
        signals[name] = rank((digit(draw[side]) for draw in sample), tie)
        signals[name + "_panel"] = rank((int(d) for draw in sample for d in set(draw[side])), tie)
    for lag in (1, 2, 7):
        for ref in (side, 1 - side):
            offsets = []
            if len(own) >= lag:
                anchor = digit(own[-lag][ref])
                offsets = [(anchor + digit(b[side]) - digit(a[ref])) % 10
                           for history in past.values() for a, b in zip(history, history[lag:])]
            signals[f"lag{lag}_{ref}"] = rank(offsets, tie)
    if phase == "adjusted":
        op = digit(charts[market][day][0])
        signals["jodi"] = rank(((op + digit(b) - digit(a)) % 10
                                for history in past.values() for a, b in history), tie)
    return {name + suffix: order[start:start + 5]
            for name, order in signals.items() for suffix, start in (("", 0), ("_reverse", 5))}


def walk(charts: Charts, rows: list[dict[str, str]]) -> list[dict[str, str]]:
    """Keep a separate competition per timing and per baseline, with date-batched updates."""
    batches = defaultdict(list)
    for row in rows:
        batches[row["phase"], row["date"]].append(row)
    output = []
    performance = defaultdict(Counter)
    for (phase, day), group in sorted(batches.items()):
        updates = defaultdict(Counter)
        for row in sorted(group, key=lambda r: r["market"]):
            result = row.copy()
            for version in ("1", "2"):
                base = row["v" + version]
                # Complement ties follow numeric order, independent of the outcome.
                tie = base + "".join(d for d in DIGITS if d not in base)
                picks = experts(charts, row["market"], day, phase, tie)
                key = phase, version
                weights = {k: exp(0.15 * performance[key][k]) for k in picks}
                total = sum(weights.values())
                vote = {d: sum(weights[k] for k in picks if d in picks[k]) / total for d in tie}
                result["hedge" + version] = "".join(sorted(tie, key=lambda d: -round(vote[d], 12))[:5])
                # Separately test changing only the weakest supported original pick.
                drop = min(reversed(base), key=vote.get)
                add = max(tie[5:], key=vote.get)
                result["guard" + version] = base.replace(drop, add) if vote[add] > vote[drop] + 0.05 else base
                if row["actual"]:
                    for name, digits in picks.items():
                        updates[key][name] += int(row["actual"] in digits) - 0.5
            output.append(result)
        for key, changes in updates.items():
            performance[key].update(changes)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("charts", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    parser.add_argument("--pending", help="Only emit predictions for a completely unopened date")
    args = parser.parse_args()
    charts = load_charts(args.charts)
    rows = [json.loads(line) for path in args.replays for line in path.read_text(encoding="utf-8-sig").splitlines()]
    if args.pending:
        validate_date(args.pending)
        if any(day >= args.pending for history in charts.values() for day in history):
            raise ValueError("Use a snapshot taken before the first draw")
        expected = {(m, d, p) for m, history in charts.items() for d in history for p in ("open", "close")}
        prior = {(r["market"], r["date"], r["phase"]) for r in rows if r["phase"] != "adjusted"
                 and r["date"] < args.pending}
        targets = [(r["market"], r["phase"]) for r in rows if r["date"] == args.pending]
        if expected != prior or not targets or any(r["date"] > args.pending for r in rows):
            raise ValueError("Incomplete or misdated replay history")
        if set(targets) != {(m, p) for m, _ in targets for p in ("open", "close")}:
            raise ValueError("Supply both pre-Open phases for each pending market")
    for row in walk(charts, predict(charts, rows)):
        if not args.pending or row["date"] == args.pending:
            print(json.dumps(row))


if __name__ == "__main__":
    main()
