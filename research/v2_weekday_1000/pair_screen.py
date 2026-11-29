"""Screen 1,000 pair variants and two follow-up layers at fixed panel counts."""

import argparse
import csv
import json
from dataclasses import asdict, dataclass
from datetime import date, timedelta
from itertools import product
from pathlib import Path

import numpy as np
from scipy.stats import rankdata

from pair_features import SIGNALS, TYPE_MASKS, WINDOWS, build_features
from structure import rank_evidence, structural_scores
from study import CHANNELS, KIND, coverage_order, load_history, load_replay

PERIODS = ("Mar–Apr", "May–Jun", "Jul–Aug", "Sep", "Oct", "Nov")
ENDPOINTS = ("filled60", "original", "top10", "sp30", "dp20")
WEIGHTS = (-0.25, 0.12, 0.25, 0.45)
TRANSFORMS = ("percentile", "soft_z")


@dataclass(frozen=True)
class Recipe:
    window: int
    signal: str
    transform: str
    weight: float


@dataclass
class Endpoint:
    baseline: np.ndarray
    scores: np.ndarray
    same_kind: np.ndarray
    budget: np.ndarray
    actual: np.ndarray
    eligible: np.ndarray

    def hits(self, score: np.ndarray) -> np.ndarray:
        rows = np.arange(len(self.actual))
        cutoff = score[rows, self.actual, None]
        tie = np.arange(len(KIND)) < self.actual[:, None]
        ahead = self.same_kind & ((score > cutoff) | ((score == cutoff) & tie))
        return (ahead.sum(axis=1) < self.budget) & self.eligible


def load_events(replay: Path, early: Path) -> list[dict]:
    recent = load_replay(replay)
    earlier = []
    for shard in sorted(early.glob("early-*.jsonl")):
        with shard.open(encoding="utf-8-sig") as stream:
            earlier.extend(json.loads(line) for line in stream if line.strip())
    if not earlier or any(not "2026-03-02" <= event["iso"] <= "2026-07-02" for event in earlier):
        raise ValueError("Early replay must cover March 2 through July 2, 2026")
    events = sorted(earlier + recent, key=lambda event: (event["iso"], event["market"]))
    keys = {(event["iso"], event["market"]) for event in events}
    if len(keys) != len(events):
        raise ValueError("Replay includes duplicate dates and markets")
    return events


def time_masks(days: np.ndarray) -> np.ndarray:
    boundaries = ("2026-05-01", "2026-07-06", "2026-09-01", "2026-10-01", "2026-11-01")
    return np.stack([(days >= lower) & (days < upper)
                     for lower, upper in zip(("", *boundaries), (*boundaries, "9999"), strict=True)])


def endpoints(events: list[dict], channel: str) -> dict[str, Endpoint]:
    outputs = [event["outputs"][channel] for event in events]
    actual = np.array([output["actual"] for output in outputs])
    same_kind = KIND == KIND[actual, None]
    lists: dict[str, list[list[int]]] = {name: [] for name in ENDPOINTS}
    for output in outputs:
        top, sp, dp = output["heads"]
        lists["filled60"].append(coverage_order(output))
        lists["original"].append(list(dict.fromkeys(top + sp + dp)))
        for key, picks in zip(ENDPOINTS[2:], (top, sp, dp), strict=True):
            lists[key].append(picks)
    result = {}
    for name, heads in lists.items():
        sizes = np.array([(KIND[head] == KIND[actual[i]]).sum() for i, head in enumerate(heads)])
        full = [list(dict.fromkeys(head + output["full"])) for head, output in zip(heads, outputs, strict=True)]
        rank = rank_evidence(-np.argsort(full, axis=1)).astype(np.float32)
        base = np.array([panel in head for panel, head in zip(actual, heads, strict=True)])
        eligible = np.ones(len(events), dtype=bool)
        if name in ("sp30", "dp20"):
            eligible = KIND[actual] == (3 if name == "sp30" else 2)
        endpoint = Endpoint(base, rank, same_kind, sizes, actual, eligible)
        if not np.array_equal(endpoint.hits(rank), base):
            raise ValueError(f"{channel} {name} baseline failed shortlist parity")
        result[name] = endpoint
    return result


def feature_cube(events: list[dict], history: dict[str, np.ndarray], channel: str) -> np.ndarray:
    cube = np.empty((len(WINDOWS), len(SIGNALS), len(events), len(KIND)), dtype=np.float32)
    for i, event in enumerate(events):
        day = date.fromisoformat(event["iso"])
        ordinal = day.toordinal()
        market = event["market"]
        past = {name: rows[np.searchsorted(rows[:, 0], ordinal - max(WINDOWS)):np.searchsorted(rows[:, 0], ordinal)]
                for name, rows in history.items()}
        peers = [rows for name, rows in past.items() if name not in (market, "Supreme Day")]
        known = event["open"] if channel == "close_known" else None
        for w, window in enumerate(WINDOWS):
            cube[w, :, i] = build_features(past[market], peers, 2 if channel == "open" else 3,
                                           day.weekday(), known, ordinal, window)
    if not np.isfinite(cube).all():
        raise ValueError(f"{channel} contains invalid features")
    return cube


def transformed(feature: np.ndarray, mode: str) -> np.ndarray:
    result = np.empty_like(feature)
    for mask in TYPE_MASKS:
        group = feature[:, mask]
        if mode == "percentile":
            result[:, mask] = (rankdata(group, axis=1) - 1) / (mask.sum() - 1) - 0.5
        else:
            centered = group - group.mean(axis=1, keepdims=True)
            result[:, mask] = np.tanh(centered / (2 * np.maximum(1e-6, group.std(axis=1, keepdims=True)))) / 2
    return result


def selection_key(gains: np.ndarray) -> tuple[int, int, int]:
    # Positive net gains, broad agreement, and no material selection-period loss.
    return int(gains.sum()), int(gains.min()), int(gains[-1])


def qualifies(gains: np.ndarray) -> bool:
    return bool(gains.sum() >= 4 and gains.min() >= -2 and (gains > 0).sum() >= 3 and gains[-1] >= 0)


def month_counts(hits: np.ndarray, periods: np.ndarray) -> np.ndarray:
    return (periods & hits).sum(axis=1)


def week_labels(days: np.ndarray) -> np.ndarray:
    parsed = [date.fromisoformat(day) for day in days]
    return np.array([(day - timedelta(days=day.weekday())).isoformat() for day in parsed])


def paired_week(delta: np.ndarray, weeks: np.ndarray) -> dict:
    labels, indices, counts = np.unique(weeks, return_inverse=True, return_counts=True)
    sums = np.bincount(indices, weights=delta)
    rng = np.random.default_rng(2519)
    sample = rng.integers(len(labels), size=(20000, len(labels)))
    intervals = np.quantile(100 * sums[sample].sum(axis=1) / counts[sample].sum(axis=1), [0.025, 0.975])
    signs = rng.choice((-1, 1), size=(30000, len(labels)))
    p = (1 + ((signs @ sums) >= sums.sum()).sum()) / (len(signs) + 1)
    return {"interval_pp": intervals.tolist(), "one_sided_p": float(p),
            "weekly_gains": dict(zip(labels.tolist(), sums.astype(int).tolist(), strict=True))}


def cutoff_challenge(case: Endpoint, ranked: list[dict], effects: dict, periods: np.ndarray,
                     weeks: np.ndarray) -> dict:
    """Try small, reversible changes near the existing SP and DP boundaries."""
    sizes = case.same_kind.sum(axis=1) - 1
    base_position = np.rint((1 - case.scores) * sizes[:, None])
    baseline = month_counts(case.baseline, periods)
    selected = None
    for width in (2, 4, 8):
        offset = base_position - case.budget[:, None]
        band = (offset >= -width) & (offset < width)
        for row in ranked[:50]:
            effect = effects[row["window"], row["signal"], row["transform"]]
            patched = np.where(band, case.scores + row["weight"] * effect, case.scores)
            # Separate the in-band candidates from both untouched groups.
            patched = patched + (offset < -width) * 2 - (offset >= width) * 2
            hits = case.hits(patched)
            gain = month_counts(hits, periods[:4]) - baseline[:4]
            if qualifies(gain) and (selected is None or selection_key(gain) > selected[0]):
                selected = (selection_key(gain), width, row, hits)
    held = periods[4:].any(axis=0)
    chosen = case.baseline if selected is None else selected[-1]
    delta = chosen[held].astype(int) - case.baseline[held].astype(int)
    recipe = None
    if selected is not None:
        _, width, row, _ = selected
        recipe = {"width": width, **{key: row[key] for key in ("window", "signal", "transform", "weight")}}
    return {"selected": recipe, "hits": month_counts(chosen, periods).tolist(),
            "evaluation": paired_week(delta, weeks[held])}


def evaluate_channel(events: list[dict], history: dict[str, np.ndarray], channel: str,
                     periods: np.ndarray, weeks: np.ndarray) -> tuple[dict, list[dict]]:
    cases = endpoints(events, channel)
    cube = feature_cube(events, history, channel)
    counts = {name: month_counts(case.baseline, periods) for name, case in cases.items()}
    catalogue: list[dict] = []
    effects = {}
    selection = periods[:4]
    selection_rows = selection.any(axis=0)
    evaluation = periods[4:].any(axis=0)

    for wi, fi, transform in product(range(len(WINDOWS)), range(len(SIGNALS)), TRANSFORMS):
        window, signal = WINDOWS[wi], SIGNALS[fi]
        effect = transformed(cube[wi, fi], transform)
        effects[window, signal, transform] = effect
        for weight in WEIGHTS:
            definition = Recipe(window, signal, transform, weight)
            for name, case in cases.items():
                hits = case.hits(case.scores + weight * effect)
                gain = month_counts(hits, periods) - counts[name]
                catalogue.append({"channel": channel, "endpoint": name, **asdict(definition),
                                  **dict(zip(PERIODS, gain.tolist(), strict=True))})
    del cube

    report = {}
    for name, case in cases.items():
        ranked = [row for row in catalogue if row["endpoint"] == name]
        ranked.sort(key=lambda row: selection_key(np.array([row[period] for period in PERIODS[:4]])), reverse=True)
        eligible = [row for row in ranked if qualifies(np.array([row[period] for period in PERIODS[:4]]))]
        score = case.scores.copy()
        stages = []
        chosen_signals = set()
        current = counts[name].copy()
        for stage in range(3):
            # Round one uses the full screen. Follow-ups only consider small additions
            # from the screened bank and never tune against October or November.
            if stage == 0:
                candidates = [(row, row["weight"]) for row in eligible[:1]]
            else:
                candidates = [(row, weight) for row in ranked[:50] if row["signal"] not in chosen_signals
                              for weight in (0.06, 0.12)]
            best = None
            for row, weight in candidates:
                effect = effects[row["window"], row["signal"], row["transform"]]
                # Hits are calculated on the complete grid for parity. The key uses
                # only the four dates blocks before the evaluation window.
                hits = case.hits(score + weight * effect)
                gain = month_counts(hits, selection) - current[:4]
                if qualifies(gain) and (best is None or selection_key(gain) > best[0]):
                    best = (selection_key(gain), row, weight, effect, hits)
            if best is None:
                break
            _, row, weight, effect, hits = best
            score += weight * effect
            chosen_signals.add(row["signal"])
            totals = month_counts(hits, periods)
            stages.append({"window": row["window"], "signal": row["signal"], "transform": row["transform"],
                           "weight": weight, "incremental_gains": (totals - current).tolist(),
                           "hits": totals.tolist()})
            current = totals

        chosen = case.hits(score)
        picked = case.eligible & evaluation
        delta = chosen.astype(int) - case.baseline.astype(int)
        by_market = {}
        for market in sorted({event["market"] for event in events}):
            keep = picked & np.array([event["market"] == market for event in events])
            by_market[market] = [int(keep.sum()), int(case.baseline[keep].sum()), int(chosen[keep].sum())]
        family_counts = {signal: sum(row["signal"] == signal for row in eligible) for signal in SIGNALS}
        report[name] = {
            "draws": month_counts(case.eligible, periods).tolist(), "baseline": counts[name].tolist(),
            "selected": stages, "final_hits": month_counts(chosen, periods).tolist(),
            "qualifiers": family_counts,
            "changed_hits": [int((delta[picked] > 0).sum()), int((delta[picked] < 0).sum())],
            "evaluation": paired_week(delta[picked], weeks[picked]), "markets": by_market,
            "selection_draws": int((selection_rows & case.eligible).sum()),
        }
        if name == "filled60":
            report[name]["cutoff_challenge"] = cutoff_challenge(case, ranked, effects, periods, weeks)
    return report, catalogue


def adjust_endpoints(channels: dict) -> None:
    decisions = [result["evaluation"] for entries in channels.values() for result in entries.values()]
    decisions.extend(entries["filled60"]["cutoff_challenge"]["evaluation"] for entries in channels.values())
    ordered = sorted(decisions, key=lambda row: row["one_sided_p"])
    previous = 0.0
    for i, result in enumerate(ordered):
        previous = max(previous, min(1.0, result["one_sided_p"] * (len(ordered) - i)))
        result["holm_p"] = previous


def legacy_pair_control(events: list[dict], history: dict[str, np.ndarray], periods: np.ndarray) -> dict:
    """Recheck the exact pre-Open 25% pair recipe from the first audit."""
    endpoint = endpoints(events, "close_pre")["filled60"]
    paired = []
    for event in events:
        ordinal = date.fromisoformat(event["iso"]).toordinal()
        market = event["market"]
        prior = {name: records[np.searchsorted(records[:, 0], ordinal - 850):np.searchsorted(records[:, 0], ordinal)]
                 for name, records in history.items()}
        peers = np.concatenate([records[-480:] for name, records in prior.items()
                                if name not in (market, "Supreme Day")])
        paired.append(structural_scores(prior[market], peers, 3, None)[1])
    scores = 0.75 * rank_evidence(endpoint.scores) + 0.25 * rank_evidence(np.asarray(paired))
    return {"baseline": month_counts(endpoint.baseline, periods).tolist(),
            "hits": month_counts(endpoint.hits(scores), periods).tolist()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("early", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events = load_events(args.replay, args.early)
    history = load_history(args.source)
    expected = {(name, date.fromordinal(int(ordinal)).isoformat()) for name, records in history.items()
                for ordinal, weekday, _, _ in records if weekday < 4 and
                date(2026, 3, 2).toordinal() <= ordinal <= date(2026, 7, 2).toordinal()}
    actual = {(event["market"], event["iso"]) for event in events if event["iso"] < "2026-07-06"}
    if actual != expected:
        raise ValueError(f"Early replay coverage mismatch: {len(expected - actual)} missing, {len(actual - expected)} extra")
    days = np.array([event["iso"] for event in events])
    periods = time_masks(days)
    weeks = week_labels(days)
    channels, catalogue = {}, []
    for channel in CHANNELS:
        channels[channel], rows = evaluate_channel(events, history, channel, periods, weeks)
        if len(rows) != 1000 * len(ENDPOINTS):
            raise ValueError(f"{channel} did not evaluate 1,000 variants per endpoint")
        catalogue.extend(rows)
        print(channel, {name: row["final_hits"] for name, row in channels[channel].items()}, flush=True)
    adjust_endpoints(channels)
    args.output.mkdir(parents=True, exist_ok=True)
    with (args.output / "pair-variants.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(catalogue[0]))
        writer.writeheader()
        writer.writerows(catalogue)
    result = {"periods": PERIODS, "draws": periods.sum(axis=1).tolist(), "channels": channels,
              "legacy_pre_open_pair": legacy_pair_control(events, history, periods)}
    (args.output / "pair-screen-results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
