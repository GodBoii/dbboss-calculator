"""Walk-forward panel ranking screen against the current V2 runtime."""

import csv
import gzip
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")
from matplotlib import pyplot as plt

PANELS = ["".join((a, b, c)) for i, a in enumerate("1234567890")
          for j, b in enumerate("1234567890") if j >= i
          for c in "1234567890"[j:]]
INDEX = {panel: i for i, panel in enumerate(PANELS)}
DIGITS = np.array([[int(digit) for digit in panel] for panel in PANELS])
SUTTA = DIGITS.sum(axis=1) % 10
KIND = np.array([len(set(panel)) for panel in PANELS])
BITS = np.array([[int(str(d) in panel) for d in range(10)] for panel in PANELS])
PAIR_BITS = np.array([BITS[:, a] * BITS[:, b] for a in range(10) for b in range(a + 1, 10)]).T
SUM = DIGITS.sum(axis=1)
SPAN = DIGITS.max(axis=1) - DIGITS.min(axis=1)
MAX_DIGIT = DIGITS.max(axis=1)
CHANNELS = ("open", "close_pre", "close_known")
FEATURES = (
    "local_panel", "pool_panel", "same_weekday_panel", "other_side_panel", "combined_local_panel",
    "local_sutta", "pool_sutta", "same_weekday_sutta", "local_digits", "pool_digits",
    "local_digit_pairs", "pool_digit_pairs", "local_kind", "local_sum", "local_span",
    "local_max_digit", "panel_log_gap", "sutta_log_gap", "previous_overlap", "previous_cut_overlap",
    "sutta_transition", "relation_overlap", "relation_sutta_delta", "relation_kind", "recent_minus_long",
)
WINDOWS = (30, 60, 120, 240, 480)
WEIGHTS = (0.15, 0.35, 0.65, 1.0)
ENDPOINTS = ("merged", "top10", "sp30", "dp20")


def load_history(path: Path) -> dict[str, np.ndarray]:
    history: dict[str, list[tuple[int, int, int, int]]] = defaultdict(list)
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for row in csv.DictReader(stream):
            day = date.fromisoformat(row["date"])
            history[row["market"]].append((day.toordinal(), day.weekday(), INDEX[row["open"]], INDEX[row["close"]]))
    return {name: np.array(sorted(draws), dtype=np.int32) for name, draws in history.items()}


def load_replay(path: Path) -> list[dict]:
    events = []
    for source in sorted(path.glob("v2-1000-*.jsonl")):
        with source.open(encoding="utf-8-sig") as stream:
            events.extend(json.loads(line) for line in stream if line.strip())
    assert len(events) == len({(row["market"], row["iso"]) for row in events}) == 1028
    return sorted(events, key=lambda row: (row["iso"], row["market"]))


def counts(values: np.ndarray, size: int) -> np.ndarray:
    return np.bincount(values, minlength=size).astype(float)


def groups(draws: np.ndarray, groups_for_panel: np.ndarray) -> np.ndarray:
    size = int(groups_for_panel.max()) + 1
    return counts(groups_for_panel[draws], size)[groups_for_panel]


def gap(draws: np.ndarray, groups_for_panel: np.ndarray) -> np.ndarray:
    seen = np.full(int(groups_for_panel.max()) + 1, -1)
    np.maximum.at(seen, groups_for_panel[draws], np.arange(len(draws)))
    return np.log1p(len(draws) - seen[groups_for_panel] - 1)


def features(own: np.ndarray, pools: list[np.ndarray], column: int, weekday: int,
             known_open: int | None, window: int) -> np.ndarray:
    local = own[-window:, column]
    other = own[-window:, 5 - column]
    pool = np.concatenate([item[-window:, column] for item in pools])
    weekday_local = own[own[:, 1] == weekday][-max(6, window // 5):, column]
    previous = local[-1]
    relation = known_open if known_open is not None else previous
    prior_open = own[-window:, 2] if known_open is not None else local[:-1]
    prior_close = local if known_open is not None else local[1:]
    transitions = prior_close[SUTTA[prior_open] == SUTTA[relation]]
    overlaps = BITS @ BITS[relation]
    hist_overlaps = (BITS[prior_open] * BITS[prior_close]).sum(axis=1)
    delta = (SUTTA - SUTTA[relation]) % 10
    hist_delta = (SUTTA[prior_close] - SUTTA[prior_open]) % 10
    local_counts = counts(local, 220)
    recent_counts = counts(local[-max(7, window // 4):], 220)
    joint_kind = prior_close[KIND[prior_open] == KIND[relation]]
    return np.vstack((
        local_counts, counts(pool, 220), counts(weekday_local, 220), counts(other, 220),
        local_counts + counts(other, 220), groups(local, SUTTA), groups(pool, SUTTA),
        groups(weekday_local, SUTTA), BITS @ BITS[local].sum(axis=0), BITS @ BITS[pool].sum(axis=0),
        PAIR_BITS @ PAIR_BITS[local].sum(axis=0), PAIR_BITS @ PAIR_BITS[pool].sum(axis=0),
        groups(local, KIND), groups(local, SUM), groups(local, SPAN), groups(local, MAX_DIGIT),
        gap(local, np.arange(220)), gap(local, SUTTA), BITS @ BITS[previous],
        BITS @ np.roll(BITS[previous], 5), groups(transitions, SUTTA),
        counts(hist_overlaps, 4)[overlaps], counts(hist_delta, 10)[delta], groups(joint_kind, KIND),
        recent_counts / max(7, window // 4) - local_counts / len(local),
    ))


def rank_inputs(events: list[dict], channel: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    orders, actual, budgets = [], [], []
    for event in events:
        output = event["outputs"][channel]
        top, sp, dp = output["heads"]
        full = output["full"]
        merged = list(dict.fromkeys(top + sp + dp))
        heads = [merged, top, sp, dp]
        orders.append([list(dict.fromkeys(head + full)) for head in heads])
        actual.append(output["actual"])
        budgets.append([len(merged), 10, 30, 20])
    return np.argsort(orders, axis=-1), np.array(actual), np.array(budgets)


def hit_matrix(scores: np.ndarray, actual: np.ndarray, budget: np.ndarray) -> np.ndarray:
    rows = np.arange(len(actual))
    actual_scores = scores[rows, actual][:, None]
    better = (scores < actual_scores) | ((scores == actual_scores) & (np.arange(220) < actual[:, None]))
    return better.sum(axis=1) < budget


def feature_cube(events: list[dict], history: dict[str, np.ndarray], channel: str) -> np.ndarray:
    cube = np.empty((len(WINDOWS), len(FEATURES), len(events), 220), dtype=np.float32)
    for i, event in enumerate(events):
        market = event["market"]
        day = date.fromisoformat(event["iso"])
        ordinal = day.toordinal()
        past = {name: rows[np.searchsorted(rows[:, 0], ordinal - 850):np.searchsorted(rows[:, 0], ordinal)]
                for name, rows in history.items()}
        pools = [rows for name, rows in past.items() if name != market and name != "Supreme Day"]
        for w, window in enumerate(WINDOWS):
            cube[w, :, i, :] = features(past[market], pools, 2 if channel == "open" else 3,
                                        day.weekday(), event["open"] if channel == "close_known" else None,
                                        window)
    return cube


def paired_date_interval(delta: np.ndarray, dates: np.ndarray) -> list[float]:
    unique = np.unique(dates)
    block = np.array([delta[dates == day].sum() for day in unique])
    size = np.array([(dates == day).sum() for day in unique])
    sample = np.random.default_rng(20261129).integers(len(unique), size=(10000, len(unique)))
    rates = 100 * block[sample].sum(axis=1) / size[sample].sum(axis=1)
    return [float(number) for number in np.quantile(rates, [0.025, 0.975])]


def rotation_control(delta: np.ndarray, dates: np.ndarray) -> float:
    """One-sided paired date sign-flip test, clustering draws on the same date."""
    blocks = np.array([delta[dates == day].sum() for day in np.unique(dates)])
    signs = np.random.default_rng(9026).choice((-1, 1), size=(20000, len(blocks)))
    return float((1 + ((signs @ blocks) >= blocks.sum()).sum()) / (len(signs) + 1))


def coverage_order(output: dict) -> list[int]:
    top, sp, dp = output["heads"]
    # The frozen displayed order is authoritative. Continue each kind with the
    # corresponding candidates from the common V2 panel order.
    additions = []
    for original, count, kind in ((sp, 30, 3), (dp, 20, 2)):
        available = dict.fromkeys(original + [p for p in output["full"] if KIND[p] == kind])
        additions.extend([p for p in available if p not in top][:count])
    return top + additions


def sutta_screen(events: list[dict], channel: str, cube: np.ndarray, actual_panels: np.ndarray,
                 periods: tuple[np.ndarray, ...], day: np.ndarray) -> tuple[dict, np.ndarray, np.ndarray]:
    actual = SUTTA[actual_panels]
    ranking = np.array([event["outputs"][channel]["suttas"] for event in events])
    base_rank = np.argsort(ranking, axis=1)
    base = base_rank[np.arange(len(events)), actual] < 6
    candidates = []
    for wi, window in enumerate(WINDOWS):
        for fi, name in enumerate(FEATURES):
            raw = cube[wi, fi]
            digit_score = np.column_stack([raw[:, SUTTA == digit].mean(axis=1) for digit in range(10)])
            normalized = (digit_score - digit_score.mean(axis=1, keepdims=True)) / np.maximum(
                0.01, digit_score.std(axis=1, keepdims=True))
            for direction in (1, -1):
                scores = base_rank / 9 - 0.35 * direction * normalized
                rank = np.argsort(np.argsort(scores, axis=1, kind="stable"), axis=1)
                hits = rank[np.arange(len(events)), actual] < 6
                gain = [int(hits[mask].sum() - base[mask].sum()) for mask in periods]
                candidates.append((name, window, direction, gain, hits))
    eligible = [c for c in candidates if c[3][0] >= 0 and c[3][1] > 0 and c[3][2] > 0]
    winner = max(eligible, default=None, key=lambda c: (min(c[3][1:3]), sum(c[3][1:3]), c[3][0]))
    chosen = base if winner is None else winner[4]
    held = periods[-1]
    delta = chosen[held].astype(int) - base[held].astype(int)
    return {
        "candidates": len(candidates),
        "selected": None if winner is None else list(winner[:3]),
        "base": [int(base[mask].sum()) for mask in periods],
        "hits": [int(chosen[mask].sum()) for mask in periods],
        "held_ci_pp": paired_date_interval(delta, day[held]),
        "held_p": rotation_control(delta, day[held]),
    }, base, chosen


def screen(events: list[dict], history: dict[str, np.ndarray], channel: str,
           bank: list[dict]) -> tuple[dict, np.ndarray, np.ndarray]:
    day = np.array([event["iso"] for event in events])
    periods = (day < "2026-09-01", (day >= "2026-09-01") & (day < "2026-10-01"),
               (day >= "2026-10-01") & (day < "2026-11-01"), day >= "2026-11-01")
    ranks, actual, budgets = rank_inputs(events, channel)
    baseline = ranks[np.arange(len(events))[:, None], np.arange(4), actual[:, None]] < budgets
    cube = feature_cube(events, history, channel)
    scaled = ranks / 219
    candidate_hits = np.empty((1000, len(events), 4), dtype=bool)
    for i, definition in enumerate(bank):
        raw = cube[definition["window_index"], definition["feature_index"]]
        signal = raw - raw.mean(axis=1, keepdims=True)
        signal /= np.maximum(0.01, raw.std(axis=1, keepdims=True))
        signal *= definition["direction"]
        weight = definition["weight"]
        for ep, rank in enumerate(scaled.transpose(1, 0, 2)):
            score = rank - weight * signal
            if ep >= 2:
                score = np.where(KIND == 5 - ep, score, np.inf)
            candidate_hits[i, :, ep] = hit_matrix(score, actual, budgets[:, ep])
    result: dict = {}
    for ep, endpoint in enumerate(ENDPOINTS):
        eligible = np.ones(len(events), dtype=bool) if ep < 2 else KIND[actual] == 5 - ep
        masks = [period & eligible for period in periods]
        base = baseline[:, ep]
        hits = candidate_hits[:, :, ep]
        gains = np.array([(hits[:, mask].sum(axis=1) - base[mask].sum()) for mask in masks]).T
        admissible = np.where((gains[:, 0] >= 0) & (gains[:, 1] > 0) & (gains[:, 2] > 0))[0]
        selected = max(admissible, default=None, key=lambda i: (min(gains[i, 1:3]), gains[i, 1:3].sum(), gains[i, 0], -i))
        chosen = base if selected is None else hits[selected]
        held = masks[-1]
        delta = chosen[held].astype(int) - base[held].astype(int)
        result[endpoint] = {
            "eligible": [int(mask.sum()) for mask in masks],
            "base": [int(base[mask].sum()) for mask in masks],
            "selected": None if selected is None else int(selected),
            "hits": [int(chosen[mask].sum()) for mask in masks],
            "validation_passes": len(admissible),
            "held_gains": int((delta > 0).sum()),
            "held_losses": int((delta < 0).sum()),
            "held_ci_pp": paired_date_interval(delta, day[held]),
            "held_p": rotation_control(delta, day[held]),
            "best_validation_delta": int(gains[:, 1:3].sum(axis=1).max()),
            "test_deltas": gains[:, -1].tolist() if ep == 0 else None,
            "validation_deltas": gains[:, 1:3].sum(axis=1).tolist() if ep == 0 else None,
        }
    expanded = []
    selectable = np.empty((len(events), 220), dtype=bool)
    slots = np.empty(len(events), dtype=int)
    for i, event in enumerate(events):
        out = event["outputs"][channel]
        shortlist = coverage_order(out)
        assert len(shortlist) == len(set(shortlist)) == 60
        original = set().union(*map(set, out["heads"]))
        assert original <= set(shortlist)
        expanded.append(out["actual"] in shortlist)
        kind = KIND[actual[i]]
        top, sp, dp = out["heads"]
        slots[i] = len(set(top) & set(sp if kind == 3 else dp)) if kind in (2, 3) else 0
        selectable[i] = KIND == kind
        selectable[i, list(original)] = False
    fixed = np.array(expanded)
    result["coverage_60"] = [int(fixed[mask].sum()) for mask in periods]
    result["old_unique"] = [int(budgets[:, 0].min()), float(budgets[:, 0].mean()), int(budgets[:, 0].max())]
    # A second pass only changes the order used to fill duplicate slots. Every
    # original pick and the exact size of 60 are held fixed.
    tail_candidates = []
    for fi, name in enumerate(FEATURES):
        for wi in (1, 3):
            raw = cube[wi, fi]
            for direction in (-1, 1):
                hit = baseline[:, 0] | hit_matrix(np.where(selectable, -direction * raw, np.inf), actual, slots)
                gain = [int(hit[mask].sum() - fixed[mask].sum()) for mask in periods]
                tail_candidates.append((name, WINDOWS[wi], direction, gain, hit))
    eligible_tail = [c for c in tail_candidates if c[3][0] >= 0 and c[3][1] > 0 and c[3][2] > 0]
    chosen = max(eligible_tail, default=None, key=lambda c: (min(c[3][1:3]), sum(c[3][1:3]), c[3][0]))
    kept = fixed if chosen is None else chosen[4]
    delta = kept[periods[-1]].astype(int) - fixed[periods[-1]].astype(int)
    result["coverage_tail"] = {
        "candidates": len(tail_candidates),
        "selected": None if chosen is None else list(chosen[:3]),
        "hits": [int(kept[mask].sum()) for mask in periods],
        "held_p": rotation_control(delta, day[periods[-1]]),
        "held_ci_pp": paired_date_interval(delta, day[periods[-1]]),
    }
    result["sutta6"], sutta_base, sutta_chosen = sutta_screen(events, channel, cube, actual, periods, day)
    return result, sutta_base, sutta_chosen


def plots(events: list[dict], history: dict[str, np.ndarray], results: dict, out: Path) -> None:
    fig, axes = plt.subplots(2, 2, figsize=(12, 8), layout="constrained")
    colors = ("#167b79", "#594b8a", "#c77a2d")
    for channel, color in zip(CHANNELS, colors, strict=True):
        row = results[channel]["merged"]
        axes[0, 0].scatter(row["validation_deltas"], row["test_deltas"], s=14, alpha=0.17, color=color,
                           label=channel.replace("_", " "))
    axes[0, 0].axhline(0, color="#777777", linewidth=1)
    axes[0, 0].axvline(0, color="#777777", linewidth=1)
    axes[0, 0].set(title="1,000 variants per channel", xlabel="Sep–Oct extra hits", ylabel="November extra hits")
    axes[0, 0].legend(frameon=False)
    all_draws = np.concatenate(list(history.values()))
    day_open, day_close = all_draws[:, 2], all_draws[:, 3]
    cross = counts(SUTTA[day_open] * 10 + SUTTA[day_close], 100).reshape(10, 10)
    cross /= cross.sum(axis=1, keepdims=True)
    image = axes[0, 1].imshow(cross * 100, cmap="RdBu_r", vmin=7, vmax=13)
    axes[0, 1].set(title="Historical Open → Close Sutta", xlabel="Close digit", ylabel="Open digit",
                   xticks=range(10), yticks=range(10))
    fig.colorbar(image, ax=axes[0, 1], label="Conditional shares (%)")
    weekday = np.array([date.fromisoformat(e["iso"]).weekday() for e in events])
    for channel, color in zip(CHANNELS, colors, strict=True):
        _, _, budgets = rank_inputs(events, channel)
        axes[1, 0].plot(range(4), [budgets[weekday == d, 0].mean() for d in range(4)], "o-",
                        color=color, label=channel.replace("_", " "))
    axes[1, 0].axhline(60, linestyle="--", color="#888888", linewidth=1)
    axes[1, 0].set(title="Unique panels per original shortlist", ylabel="Mean unique panels",
                   xticks=range(4), xticklabels=["Mon", "Tue", "Wed", "Thu"], ylim=(48, 61))
    axes[1, 0].legend(frameon=False)
    x = np.arange(3)
    denominator = results["open"]["merged"]["eligible"][-1]
    for slot, (label, values) in enumerate((
        ("Original", [results[c]["merged"]["base"][-1] for c in CHANNELS]),
        ("Selected, same count", [results[c]["merged"]["hits"][-1] for c in CHANNELS]),
        ("60 unique", [results[c]["coverage_60"][-1] for c in CHANNELS]),
    )):
        axes[1, 1].bar(x + (slot - 1) * 0.25, 100 * np.array(values) / denominator, 0.24,
                       color=colors[slot], label=label)
    axes[1, 1].set(title=f"November exact-panel coverage ({denominator} draws/channel)",
                   ylabel="Hit rate (%)", xticks=x, xticklabels=["Open", "Close pre", "Close known"])
    axes[1, 1].legend(frameon=False, fontsize=8)
    fig.savefig(out, dpi=160)
    plt.close(fig)


def main() -> None:
    replay_dir, source, out = map(Path, sys.argv[1:])
    events = load_replay(replay_dir)
    history = load_history(source)
    bank = [{"feature": name, "feature_index": fi, "window": window, "window_index": wi,
             "direction": direction, "weight": weight}
            for fi, name in enumerate(FEATURES) for wi, window in enumerate(WINDOWS)
            for direction in (1, -1) for weight in WEIGHTS]
    assert len(bank) == 1000
    results, digit_hits = {}, {}
    for channel in CHANNELS:
        results[channel], base, chosen = screen(events, history, channel, bank)
        digit_hits[channel] = (base, chosen)
        print(channel, {e: (results[channel][e]["selected"], results[channel][e]["base"],
                            results[channel][e]["hits"]) for e in ENDPOINTS}, flush=True)
    tests = sorted((r[endpoint]["held_p"], channel, endpoint)
                   for channel, r in results.items() for endpoint in (*ENDPOINTS, "coverage_tail", "sutta6"))
    running = 0.0
    for i, (p, channel, endpoint) in enumerate(tests):
        running = max(running, min(1.0, p * (len(tests) - i)))
        results[channel][endpoint]["held_holm_p"] = running
    plots(events, history, results, out / "historical-patterns.png")
    november = np.array([event["iso"] >= "2026-11-01" for event in events])
    jodi = [int((a & b & november).sum()) for a, b in zip(digit_hits["open"], digit_hits["close_pre"], strict=True)]
    (out / "results.json").write_text(json.dumps({
        "catalogue": bank, "channels": results, "november_pre_open_jodi36": jodi,
    }, indent=2) + "\n",
                                      encoding="utf-8")


if __name__ == "__main__":
    main()
