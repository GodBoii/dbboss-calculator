"""2026-only transfer of Sutta experts and Open-aware digit forecasts."""

import argparse
import gzip
import json
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_joint_v3.direct import base, context, inputs, labels, time_inputs, tree
from research.dp_joint_v3.hybrid import fit, project

START = "2026-04-01"
CHECK = "2026-10-01"
END = "2026-12-17"


def filter_rows(sources):
    rows = {}
    for charts in sources:
        for m, history in charts.items():
            for d, o, c in history:
                if not "2026-01-01" <= d <= END:
                    continue
                date.fromisoformat(d)
                for p in (o, c):
                    if (
                        len(p) != 3
                        or not set(p) <= set(base.DIGITS)
                        or (len(set(p)) == 2 and p not in base.INDEX)
                    ):
                        raise ValueError((m, d, p))
                if rows.setdefault((d, m), (o, c)) != (o, c):
                    raise ValueError(f"Conflicting {m} {d}")
    return [(d, m, *rows[d, m]) for d, m in sorted(rows)]


def load():
    directory = base.ROOT / "backtest_reports"
    with gzip.open(directory / "2026-12-04/panel-top40-dec05-chart.json.gz") as f:
        charts = json.load(f)["charts"]
    latest = json.loads(
        (directory / "2026-12-18-sutta-input.json").read_text(encoding="utf-8-sig")
    )
    return filter_rows([charts, latest["charts"]])


def experts(frame):
    """DP digit counts, panel presence and offsets from a previous Sutta."""
    y = labels(frame)
    presence = np.array([[int(d in p) for d in "0123456789"] for p in frame.panel])
    sums = np.array([sum(map(int, p)) % 10 for p in frame.panel])
    history = defaultdict(list)
    pooled = defaultdict(lambda: np.zeros(10))
    result = np.empty((len(frame), 12, 10))
    for group in frame.groupby("date").indices.values():
        opens = {frame.market.iat[i]: i for i in group if frame.side.iat[i] == "Open"}
        updates = []
        for i in group:
            m, side = frame.market.iat[i], frame.side.iat[i]
            own = history[m, side]
            scores = [
                y[own].sum(axis=0),
                y[own[-7:]].sum(axis=0),
                presence[own[-3:]].sum(axis=0),
                pooled[side, "dp"].copy(),
                pooled[side, "panels"].copy(),
            ]
            updates.extend([((side, "dp"), y[i]), ((side, "panels"), presence[i])])
            for ref in ("Open", "Close"):
                past = history[m, ref]
                for lag in (1, 2, 7):
                    key = (side, ref, lag)
                    anchor = sums[past[-lag]] if len(past) >= lag else None
                    scores.append(
                        np.roll(pooled[key], anchor)
                        if anchor is not None
                        else np.zeros(10)
                    )
                    if anchor is not None:
                        updates.append((key, np.roll(y[i], -anchor)))
            if side == "Close":
                anchor = sums[opens[m]]
                scores.append(np.roll(pooled["jodi"], anchor))
                updates.append(("jodi", np.roll(y[i], -anchor)))
            else:
                scores.append(np.zeros(10))
            result[i] = scores
        for key, value in updates:
            pooled[key] += value
        for i in group:
            history[frame.market.iat[i], frame.side.iat[i]].append(i)
    return result


def votes(frame, signals, prior):
    # Ties receive equal fractional votes. A flat signal has no influence.
    order = np.sort(signals, axis=2)[:, :, 5:6]
    tied = signals == order
    above = signals > order
    support = above + tied * (
        (5 - above.sum(axis=2, keepdims=True)) / tied.sum(axis=2, keepdims=True)
    )
    support = np.concatenate([support, 1 - support], axis=1)
    y = labels(frame)
    picks = prior.argmax(axis=1)
    hedge = np.zeros(len(frame), int)
    guard = picks.copy()
    for side in ("Open", "Close"):
        perf = np.zeros(support.shape[1])
        for day in frame.groupby("date").indices.values():
            idx = day[frame.side.to_numpy()[day] == side]
            score = np.einsum("ijk,j->ik", support[idx], softmax(0.15 * perf))
            winner = (np.round(score, 12) + prior[idx] * 1e-10).argmax(axis=1)
            hedge[idx] = winner
            lead = score.max(axis=1) - score[np.arange(len(idx)), picks[idx]]
            guard[idx] = np.where(lead > 0.05, winner, picks[idx])
            perf += np.einsum("ijk,ik->j", support[idx] - 0.5, y[idx])
    return {"panel": picks, "hedge": hedge, "guard": guard}


def walk(frame, x):
    cluster, links, roles = context(frame)
    z = inputs(frame, links)
    core, wide = time_inputs(frame, cluster)
    actual = frame.target.to_numpy()
    dp = actual >= 0
    timing = {}
    digits = {}
    for month in range(4, 13):
        prefix = f"2026-{month:02d}"
        train = (frame.date < prefix).to_numpy()
        test = frame.date.str.startswith(prefix).to_numpy()
        use = train | test
        a = tree(core[use], dp[use], train[use])
        b = (
            LogisticRegression(C=0.2, max_iter=500)
            .fit(wide[train], dp[train])
            .predict_proba(wide[test])[:, 1]
        )
        timing[prefix] = np.column_stack([a, b, (a + b) / 2])
        valid = train & dp
        train_x = np.concatenate([x[valid], roles[valid]], axis=2)
        test_x = np.concatenate([x[test], roles[test]], axis=2)
        w, v = fit(train_x, z[valid], actual[valid])
        panel = softmax(test_x @ w + project(z[test], v), axis=1) @ base.MEMBER
        # Remove declared Open features for a matched no-Open control.
        cols = [*range(8), 11, 12, 13, 14, 15, 16, 17]
        null = base.fit_ranker(train_x[:, :, cols], actual[valid])
        aware = base.fit_ranker(train_x, actual[valid])
        digits[prefix] = (
            panel,
            softmax(test_x[:, :, cols] @ null, axis=1) @ base.MEMBER,
            softmax(test_x @ aware, axis=1) @ base.MEMBER,
        )
    return np.vstack(list(timing.values())), [
        np.vstack(q) for q in zip(*digits.values())
    ]


def evaluate(frame, prob, choices, output=None):
    y = labels(frame)
    dp = y.sum(axis=1) / 2
    timing = ["tree", "logistic", "mean"]
    hits = {k: y[np.arange(len(y)), v] for k, v in choices.items()}
    selected = choices["panel"].copy()
    forecast = prob[:, 0].copy()
    check = (frame.date >= CHECK).to_numpy()
    for side in ("Open", "Close"):
        mask = frame.side.eq(side).to_numpy()
        validation = mask & ~check
        print(
            side,
            "validation",
            validation.sum(),
            {k: int(h[validation].sum()) for k, h in hits.items()},
        )
        best = max(hits, key=lambda k: hits[k][validation].sum())
        loss = ((prob[validation] - dp[validation, None]) ** 2).mean(axis=0)
        j = loss.argmin()
        print("choice", best, timing[j], loss, flush=True)
        selected[mask] = choices[best][mask]
        forecast[mask] = prob[mask, j]
    hits["selected"] = y[np.arange(len(y)), selected]
    print("Oct-Dec", check.sum(), int(dp[check].sum()))
    for k, h in hits.items():
        print(
            k,
            int(h[check].sum()),
            int(h[check & frame.side.eq("Open").to_numpy()].sum()),
            base.interval(frame[check], (h - hits["panel"])[check]),
        )
    report = frame[["date", "market", "side", "panel"]].copy()
    report["digit"] = selected
    report["p_dp"] = forecast
    report["hit"] = hits["selected"]
    report["baseline_hit"] = hits["panel"]
    report["baseline_digit"] = choices["panel"]
    report["baseline_p_dp"] = prob[:, 0]
    print(report[check].groupby(report.date.str[:7])[["hit", "baseline_hit"]].sum())
    for name, p, h in [
        ("baseline", prob[:, 0], hits["panel"]),
        ("selected", forecast, hits["selected"]),
    ]:
        print(
            name, "Brier", np.mean((p[check] - dp[check]) ** 2), "max", p[check].max()
        )
        for cutoff in (0.30, 0.35):
            mask = check & (p >= cutoff)
            print(cutoff, mask.sum(), int(dp[mask].sum()), int(h[mask].sum()))
    print(
        "timing change",
        base.interval(
            frame[check], ((forecast - dp) ** 2 - (prob[:, 0] - dp) ** 2)[check]
        ),
    )
    if output:
        report[check].to_csv(output, index=False)


def main(output: Path | None):
    frame, x = base.features(load())
    print(frame.date.min(), frame.date.max(), len(frame), frame.market.nunique())
    signals = experts(frame)
    prob, (prior, blind, aware) = walk(frame, x)
    mask = frame.date >= START
    scored = frame[mask].reset_index(drop=True)
    choices = votes(scored, signals[mask.to_numpy()], prior)
    choices["blind"] = blind.argmax(axis=1)
    choices["aware"] = aware.argmax(axis=1)
    evaluate(scored, prob, choices, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    with threadpool_limits(limits=1):
        main(parser.parse_args().output)
