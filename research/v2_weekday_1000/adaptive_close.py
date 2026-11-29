"""Test causal combinations of fitted, structural and recurrence Close rankers."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from context_replay import CHANNELS, DIGIT_COUNTS, KIND, MULTIPLICITY, PANEL_COUNT
from structure import type_order
from study import load_history, load_replay, paired_date_interval, rotation_control


def ranks(scores: np.ndarray) -> np.ndarray:
    return np.argsort(np.argsort(-scores, axis=-1, kind="stable"), axis=-1)


def experts(events: list[dict], history: dict[str, np.ndarray], channel: str,
            fitted: dict) -> tuple[list[str], np.ndarray]:
    names = ["fitted", "v2_sp", "pool_exact", "local_exact", "local_recent", "digit_likelihood",
             "local_conditional", "repeat_avoid"]
    outcomes = []
    for event in events:
        market, iso = event["market"], event["iso"]
        day = date.fromisoformat(iso).toordinal()
        past = {name: rows[max(0, np.searchsorted(rows[:, 0], day) - 450):np.searchsorted(rows[:, 0], day)]
                for name, rows in history.items()}
        output = event["outputs"][channel]
        fit = fitted[iso, market]
        fit_order = list(dict.fromkeys(fit + output["full"]))
        sp_order = list(dict.fromkeys(type_order(output, 3) + output["full"]))
        local = past[market]
        local_panels = local[:, 3]
        pooled = np.concatenate([rows for name, rows in past.items() if name != market])
        pooled_panels = pooled[:, 3]
        count = lambda panels: np.bincount(panels, minlength=PANEL_COUNT)
        prior = (count(pooled_panels) + 2) / (len(pooled_panels) + 2 * PANEL_COUNT)
        local_exact = count(local_panels) + 400 * prior
        local_recent = count(local_panels[-60:]) + 250 * prior
        digit_rate = (DIGIT_COUNTS[local_panels].sum(axis=0)
                      + DIGIT_COUNTS[pooled_panels].sum(axis=0) / max(1, len(past) - 1) + 50)
        digit_rate /= digit_rate.sum()
        digits = np.log(MULTIPLICITY) + DIGIT_COUNTS @ np.log(digit_rate)
        if channel == "close_known":
            cue = event["open"]
            same_kind = KIND[pooled[:, 2]] == KIND[cue]
            overlap = (DIGIT_COUNTS[pooled[:, 2]] * DIGIT_COUNTS[cue]).sum(axis=1)
            context = pooled_panels[same_kind & (overlap >= 2)]
        else:
            prior_matches = KIND[local_panels[:-1]] == KIND[local_panels[-1]]
            context = local_panels[1:][prior_matches]
        conditional = count(context) + 300 * prior
        avoided = local_exact - (count(local_panels[-8:]) > 0) * np.std(local_exact)
        outcomes.append(np.stack((-np.argsort(fit_order), -np.argsort(sp_order), prior, local_exact, local_recent,
                                  digits, conditional, avoided)))
    return names, np.array(outcomes)


def evaluate(events: list[dict], history: dict, channel: str, fitted_reference: list[dict]) -> dict:
    fitted = {(row["date"], row["market"]): row["indices"] for row in fitted_reference}
    actual = np.array([event["outputs"][channel]["actual"] for event in events])
    days = np.array([event["iso"] for event in events])
    markets = np.array([event["market"] for event in events])
    names, scores = experts(events, history, channel, fitted)
    sp_ranks = ranks(np.where(KIND == 3, scores, -np.inf))
    sp_votes = np.maximum(0, 1 - sp_ranks / 120)
    realized_sp = (sp_ranks[np.arange(len(events)), :, actual] < 60) & (KIND[actual, None] == 3)
    original = np.array([actual[i] in fitted[day, market] for i, (day, market) in enumerate(zip(days, markets, strict=True))])
    assert np.array_equal(original, realized_sp[:, 0])
    months = days.astype("U7")
    periods = (days < "2026-09-01", months == "2026-09", months == "2026-10", months == "2026-11")
    base = [int(original[mask].sum()) for mask in periods]
    candidates = []
    for lookback in (15, 30, 60):
        unique = np.unique(days)
        trained = {day: (days < day) & (days >= unique[max(0, i - lookback)])
                   for i, day in enumerate(unique)}
        for emphasis in (3, 10, 25):
            for local_weight in (0, 0.5, 1.0):
                for fitted_weight in (0, 0.5, 0.8):
                    predicted = []
                    for i, (day, market) in enumerate(zip(days, markets, strict=True)):
                        eligible = trained[day] & (KIND[actual] == 3)
                        local = eligible & (markets == market)
                        pooled_rate = (realized_sp[eligible].sum(axis=0) + 10) / (eligible.sum() + 20)
                        local_rate = (realized_sp[local].sum(axis=0) + 25 * pooled_rate) / (local.sum() + 25)
                        vote = np.exp(emphasis * ((1 - local_weight) * pooled_rate + local_weight * local_rate))
                        vote /= vote.sum()
                        score = (1 - fitted_weight) * (vote @ sp_votes[i]) + fitted_weight * sp_votes[i, 0]
                        selected = np.argsort(-score, kind="stable")[:60]
                        predicted.append(actual[i] in selected)
                    hits = np.array(predicted)
                    gain = [int(hits[mask].sum()) - count for mask, count in zip(periods, base, strict=True)]
                    candidates.append((lookback, emphasis, local_weight, fitted_weight, gain, hits))
    eligible = [item for item in candidates if item[4][0] >= 0 and item[4][1] > 0]
    winner = max(eligible, default=None, key=lambda item: (item[4][1], item[4][0]))
    chosen = original if winner is None else winner[-1]
    held = periods[2] | periods[3]
    delta = chosen[held].astype(int) - original[held].astype(int)
    return {"experts": names, "baseline": base, "selected": None if winner is None else list(winner[:4]),
            "hits": [int(chosen[mask].sum()) for mask in periods],
            "held_interval_pp": paired_date_interval(delta, days[held]), "held_p": rotation_control(delta, days[held]),
            "expert_held_hits": realized_sp[held].sum(axis=0).tolist(),
            "variants": [list(candidate[:5]) for candidate in candidates]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("replay", "history", "fitted_reference", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    replay = load_replay(args.replay)
    histories = load_history(args.history)
    reference = json.loads(args.fitted_reference.read_text(encoding="utf-8-sig"))
    results = {channel: evaluate(replay, histories, channel, reference[channel]) for channel in CHANNELS}
    for channel, result in results.items():
        print(channel, result["baseline"], result["hits"], result["held_p"], flush=True)
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
