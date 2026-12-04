"""Measure whether conditional panel relationships improve the exact 40-pick list."""

import argparse
import gzip
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import BITS, INDEX, KIND, SUTTA
from top40_open import merged_history


PANEL_COUNT = len(INDEX)
OVERLAP = BITS @ BITS.T
DELTA = (SUTTA[None, :] - SUTTA[:, None]) % 10
PAIR_KIND = KIND[None, :] - 1 + 3 * (KIND[:, None] - 1)
PERIODS = {
    "development": ("2026-07-01", "2026-09-01"),
    "selection": ("2026-09-01", "2026-11-01"),
    "audit": ("2026-11-01", "2026-12-02"),
    "extension": ("2026-12-02", "2026-12-05"),
}


def chart_history(path: Path) -> dict[str, np.ndarray]:
    with gzip.open(path, "rt", encoding="utf-8") as source:
        snapshot = json.load(source)
    return {market: np.array(sorted((date.fromisoformat(iso).toordinal(), date.fromisoformat(iso).weekday(),
                                     INDEX[opened], INDEX[closed]) for iso, opened, closed in rows if opened and closed),
                             dtype=np.int32).reshape(-1, 4) for market, rows in snapshot["charts"].items()}


def transition_pairs(rows: np.ndarray, channel: str) -> tuple[np.ndarray, np.ndarray]:
    if channel == "open":
        return rows[:-1, 2], rows[1:, 2]
    return rows[:, 2], rows[:, 3]


def relationship_scores(
    history: dict[str, np.ndarray], market: str, day: int, channel: str, known: int | None,
) -> tuple[np.ndarray, np.ndarray]:
    prior = {name: rows[(rows[:, 0] < day) & (rows[:, 0] >= day - 730)] for name, rows in history.items()}
    local = prior[market]
    assert len(local) >= 180
    reference = int(local[-1, 2]) if channel == "open" else known
    assert reference is not None
    own_in, own_out = transition_pairs(local, channel)
    peers = [transition_pairs(rows, channel) for name, rows in prior.items() if name != market]
    pool_in = np.concatenate([first for first, _ in peers])
    pool_out = np.concatenate([second for _, second in peers])
    # Estimate excess relationship frequency over independent pairings of the same marginal panels.
    pool_first = np.bincount(pool_in, minlength=PANEL_COUNT)
    pool_second = np.bincount(pool_out, minlength=PANEL_COUNT)
    independent = np.outer(pool_first, pool_second).ravel()
    own_first = np.bincount(own_in, minlength=PANEL_COUNT)
    own_second = np.bincount(own_out, minlength=PANEL_COUNT)
    own_independent = np.outer(own_first, own_second).ravel()
    factors = []
    for relation, size in ((OVERLAP, 4), (DELTA, 10), (PAIR_KIND, 9)):
        peer_expected = np.bincount(relation.ravel(), weights=independent, minlength=size)
        peer_expected = (peer_expected + 1) / (peer_expected.sum() + size)
        peer_actual = np.bincount(relation[pool_in, pool_out], minlength=size)
        pooled_lift = (peer_actual + 50 * peer_expected) / (len(pool_in) + 50) / peer_expected
        local_expected = np.bincount(relation.ravel(), weights=own_independent, minlength=size)
        local_expected = (local_expected + 1) / (local_expected.sum() + size)
        local_actual = np.bincount(relation[own_in, own_out], minlength=size)
        backed_off = local_expected * pooled_lift
        backed_off /= backed_off.sum()
        updated = (local_actual + 150 * backed_off) / (len(own_in) + 150) / local_expected
        factors.append((np.log(pooled_lift[relation[reference]]), np.log(updated[relation[reference]])))
    return np.stack([pair[0] for pair in factors]), np.stack([pair[1] for pair in factors])


def score(events: list[dict], channel: str, history: dict, extension: dict) -> dict:
    targets = np.array([row["actual"][channel != "open"] for row in events])
    baseline = np.array([row[channel]["hits"]["sp30"] for row in events])
    rankings = []
    signals = []
    for row in events:
        market, iso = row["market"], row["date"]
        source = history if iso < "2026-12-02" else extension
        day = date.fromisoformat(iso).toordinal()
        actual = source[market][source[market][:, 0] == day]
        assert actual.shape == (1, 4) and list(actual[0, 2:]) == row["actual"], (market, iso)
        known = None if channel == "open" else row["actual"][0]
        signals.append(relationship_scores(source, market, day, channel, known))
        output = row[channel]["experts"]
        order = list(dict.fromkeys(output["sp30"] + output["full40"] + output["proportional40"] + output["localBlend"]
                                   + output["recentBlend"] + list(range(PANEL_COUNT))))
        ranks = np.argsort(order)
        rankings.append(-ranks / 40)
    features = np.array(signals)
    ranks = np.array(rankings)
    dates = np.array([row["date"] for row in events])
    comparisons = []
    for scope, group in enumerate(("pooled", "local_shrunk")):
        for name, columns in (("overlap", [0]), ("sutta_offset", [1]), ("kind", [2]), ("all", [0, 1, 2])):
            signal = features[:, scope, columns].sum(axis=1)
            for weight in (0.15, 0.5, 1.0):
                picks = np.argsort(-(ranks + weight * signal), axis=1, kind="stable")[:, :40]
                hits = (picks == targets[:, None]).any(axis=1)
                periods = {}
                for period, (start, end) in PERIODS.items():
                    mask = (dates >= start) & (dates < end)
                    periods[period] = {"n": int(mask.sum()), "hits": int(hits[mask].sum()),
                                       "base": int(baseline[mask].sum()), "wins": int((hits[mask] > baseline[mask]).sum()),
                                       "losses": int((hits[mask] < baseline[mask]).sum())}
                comparisons.append({"scope": group, "feature": name, "weight": weight, "periods": periods})
    def gain(item: dict, period: str) -> int:
        counts = item["periods"][period]
        return counts["hits"] - counts["base"]
    selected = max((item for item in comparisons if gain(item, "development") >= 0 and gain(item, "selection") > 0),
                   key=lambda item: (gain(item, "selection"), gain(item, "development")), default=None)
    return {"selected": selected, "comparisons": comparisons}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("extension_chart", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            events.extend(json.loads(line) for line in stream if line.strip())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    history, extension = merged_history(), chart_history(args.extension_chart)
    results = {channel: score(events, channel, history, extension) for channel in ("open", "known")}
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
