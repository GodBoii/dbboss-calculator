"""Estimate paired parity when reallocating only the tail to ranked DP candidates."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND
from top40_learned_cutoff import ranks
from top40_transition import PERIODS


def swap_doubles(base: list[int], dedicated: list[int], support: list[list[int]], slots: int, weight: float) -> list[int]:
    used = set(base)
    eligible = [panel for panel in dedicated if panel not in used and KIND[panel] == 2]
    compatibility = ranks(dedicated) + weight * sum(map(ranks, support)) / len(support)
    incoming = sorted(eligible, key=lambda panel: (-compatibility[panel], panel))
    # A panel outside the production Top 40 must earn a spot from its SP tail.
    donors = [index for index in range(len(base) - 1, 9, -1) if KIND[base[index]] == 3]
    result = base.copy()
    for index, panel in list(zip(donors, incoming))[:slots]:
        result[index] = panel
    assert len(result) == len(set(result)) == 40
    return result


def evaluate(rows: list[dict], channel: str) -> dict:
    variants = []
    for slots in (2, 4, 6, 8, 10, 12):
        for weight in (0, 0.5, 1.0, 2.0):
            flags = []
            for row in rows:
                source = row[channel]
                lists = source["experts"]
                supports = [lists[name] for name in ("local", "recent", "pooled", "full40")]
                if channel == "known":
                    before = row["close"]["experts"]
                    supports.append(before.get("fitted40", before["full40"]))
                selected = swap_doubles(lists["sp30"], lists["sp15"], supports, slots, weight)
                target = row["actual"][channel == "known"]
                flags.append((row["date"], int(target in selected), source["hits"]["sp30"], source["hits"]["merged60"], source["kind"]))
            blocks = {}
            for name, (start, end) in PERIODS.items():
                pairs = [(hit, current, old, kind) for date, hit, current, old, kind in flags if start <= date < end]
                blocks[name] = {"draws": len(pairs), "hits": sum(hit for hit, *_ in pairs),
                                "current40": sum(current for _, current, *_ in pairs),
                                "old60": sum(old for _, _, old, _ in pairs),
                                "recoveredDpHits": sum(hit > current and kind == 2 for hit, current, _, kind in pairs),
                                "lostSpHits": sum(hit < current and kind == 3 for hit, current, _, kind in pairs)}
            variants.append({"slots": slots, "support_weight": weight, "periods": blocks})
    def delta(candidate: dict, block: str) -> int:
        counts = candidate["periods"][block]
        return counts["hits"] - counts["current40"]
    selected = max((item for item in variants if delta(item, "development") >= 0 and delta(item, "selection") > 0),
                   key=lambda item: (delta(item, "selection"), -item["slots"]), default=None)
    return {"selected": selected, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(json.loads(line) for line in source if line.strip())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    result = {channel: evaluate(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
