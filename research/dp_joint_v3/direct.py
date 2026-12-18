"""Direct DP-digit probabilities, evaluated with chronological model selection."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_joint_v2.experiment import TIMES, base, context, tree


def labels(frame):
    index = frame.target.to_numpy()
    return base.MEMBER[index] * (index >= 0)[:, None]


def previous_counts(a, groups, window=None):
    """Sum previous rows for a key that occurs at most once per date."""
    out = np.zeros_like(a, dtype=float)
    for pos in groups:
        cumulative = np.vstack([np.zeros(a.shape[1]), np.cumsum(a[pos], axis=0)])
        values = cumulative[:-1].copy()
        if window and len(pos) > window:
            values[window:] -= cumulative[: -window - 1]
        out[pos] = values
    return out


def inputs(frame, links):
    y = labels(frame)
    slot = frame.market + "/" + frame.side
    if (
        frame.duplicated(["market", "side", "date"]).any()
        or not frame.date.is_monotonic_increasing
    ):
        raise ValueError("Expected unique chronological sessions")
    slots = list(frame.groupby(slot).indices.values())
    wd = list(frame.groupby([slot, "weekday"]).indices.values())
    digits = np.array(
        [[int(d in p) for d in "0123456789"] for p in frame.panel], dtype=float
    )
    sums = np.eye(10)[[sum(map(int, p)) % 10 for p in frame.panel]]
    known = frame.side.eq("Close").to_numpy()
    opens = frame[~known].set_index(["date", "market"]).index
    loc = opens.get_indexer(pd.MultiIndex.from_frame(frame[["date", "market"]]))
    if (loc < 0).any():
        raise ValueError("Close requires declared Open")
    oi = np.flatnonzero(~known)[loc]
    same = digits[oi] * known[:, None]
    repeats = (
        np.eye(10)[base.REP[frame.target.to_numpy()]] * (y.sum(axis=1) > 0)[:, None]
    )
    fields = [same, sums[oi] * known[:, None], repeats[oi] * known[:, None]]
    for group, n in [(slots, 1), (slots, 7), (slots, 60), (slots, None), (wd, None)]:
        for data in (digits, y, sums, repeats):
            fields.append(np.log1p(previous_counts(data, group, n)))
    # Pool by date before updating global statistics.
    day, dates = pd.factorize(frame.date)
    for data in (digits, y, repeats):
        totals = np.zeros((len(dates), 10))
        np.add.at(totals, day, data)
        for n in (1, 7, 90, None):
            fields.append(
                np.log1p(previous_counts(totals, [np.arange(len(dates))], n)[day])
            )
    ids = np.array(
        [
            2 * list(TIMES).index(m) + int(s == "Close")
            for m, s in zip(frame.market, frame.side)
        ]
    )
    for data in (digits, y, repeats, sums):
        daily = np.zeros((len(dates), links.shape[1], 10))
        daily[day, ids] = data
        fields.append(np.einsum("ij,ijk->ik", abs(links), daily[day]))
    z = np.stack(fields, axis=2)
    z -= z.mean(axis=1, keepdims=True)
    return z


def time_inputs(frame, cluster):
    slot = frame.market + "/" + frame.side
    session = frame.side + "/" + frame.weekday.astype(str)
    core = pd.get_dummies(
        frame.assign(slot=slot, session=session)[
            ["slot", "session", "open_dp", "last", "short", "long"]
        ],
        dtype=float,
    ).to_numpy()
    # Separate market-weekday effects with shrinkage toward the pooled estimate.
    extra = pd.get_dummies(slot + "/" + session, dtype=float).to_numpy()
    return np.column_stack([core, cluster]), np.column_stack(
        [core, cluster, extra * 0.35]
    )


def direct(z, time, y, train):
    """One shared binary classifier for all ten joint events, including non-DP draws."""

    def matrix(mask):
        return np.column_stack(
            [np.repeat(time[mask], 10, axis=0), z[mask].reshape(-1, z.shape[-1])]
        )

    model = LogisticRegression(C=0.04, max_iter=400, solver="newton-cholesky")
    model.fit(matrix(train), y[train].ravel())
    return model.predict_proba(matrix(~train))[:, 1].reshape(-1, 10)


def predictions(frame, x, roles, z, times, train):
    y = labels(frame)
    actual = frame.target.to_numpy()
    dp = actual >= 0
    core, wide = times
    p = tree(core, dp, train)
    logistic = (
        LogisticRegression(C=0.5, solver="newton-cholesky")
        .fit(wide[train], dp[train])
        .predict_proba(wide[~train])[:, 1]
    )
    fit = train & dp

    def design(mask):
        return np.concatenate([x[mask], roles[mask]], axis=2)

    weights = base.fit_ranker(design(fit), actual[fit])
    panel = softmax(design(~train) @ weights, axis=1) @ base.MEMBER
    raw = direct(z, core, y, train)
    # Two distinct digits occur in every DP. Their marginal probabilities sum to 2P(DP).
    relative = 2 * raw / raw.sum(axis=1, keepdims=True)
    mix = (p + logistic) / 2
    return {
        "previous": p[:, None] * panel,
        "direct": raw,
        "timing_blend": mix[:, None] * panel,
        "digit_direct": p[:, None] * relative,
        "combined": mix[:, None] * (panel + relative) / 2,
        "direct_blend": mix[:, None] * relative,
    }


def evaluate(frame, y, models):
    loss = {}
    for name, q in models.items():
        if (
            not np.isfinite(q).all()
            or q.min() < 0
            or q.max() > 1
            or q.sum(axis=1).max() > 2
        ):
            raise ValueError("Invalid probability")
        p = q.sum(axis=1) / 2
        pick = q.argmax(axis=1)
        hit = y[np.arange(len(y)), pick]
        loss[name] = ((q - y) ** 2).mean(axis=1)
        print(
            name,
            "joint Brier",
            round(loss[name].mean(), 8),
            "timing",
            round(np.mean((p - y.sum(axis=1) / 2) ** 2), 7),
            "hits",
            int(hit.sum()),
            "change CI",
            base.interval(frame, loss[name] - loss["previous"]),
        )
    return min(loss, key=lambda name: loss[name].mean())


def main(output: Path | None):
    frame, x = base.features(base.load_rows())
    c, links, roles = context(frame)
    z = inputs(frame, links)
    times = time_inputs(frame, c)
    validation = (frame.date < "2026").to_numpy()
    train = (frame.date[validation] < "2025").to_numpy()
    models = predictions(
        frame[validation],
        x[validation],
        roles[validation],
        z[validation],
        tuple(f[validation] for f in times),
        train,
    )
    valid = frame[validation][~train]
    print("2025", len(valid))
    selected = evaluate(valid, labels(valid), models)
    print("Locked choice", selected, flush=True)
    models = predictions(frame, x, roles, z, times, validation)
    test = frame[~validation].reset_index(drop=True)
    y = labels(test)
    print("2026", len(test))
    evaluate(test, y, models)
    result = test[["date", "market", "side", "panel"]].copy()
    for name in dict.fromkeys(["previous", selected]):
        q = models[name]
        p = q.sum(axis=1) / 2
        pick = q.argmax(axis=1)
        hit = y[np.arange(len(y)), pick]
        result[name + "_digit"] = pick
        result[name + "_hit"] = hit
        result[name + "_p_dp"] = p
        result[name + "_p_joint"] = q.max(axis=1)
        result[name + "_loss"] = ((q - y) ** 2).mean(axis=1)
        for cutoff in (0, 0.30, 0.35):
            mask = p >= cutoff
            print(
                name,
                cutoff,
                mask.sum(),
                int(y[mask].sum() / 2),
                int(hit[mask].sum()),
                round(q.max(axis=1)[mask].sum(), 1),
            )
    print(
        "digit gain CI",
        base.interval(test, result[selected + "_hit"] - result.previous_hit),
    )
    print(
        result.groupby(pd.to_datetime(test.date).dt.quarter)
        .agg(
            {
                "previous_hit": "sum",
                selected + "_hit": "sum",
                "previous_loss": "mean",
                selected + "_loss": "mean",
            }
        )
        .to_string()
    )
    if output:
        result.to_csv(output, index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    with threadpool_limits(limits=1):
        main(parser.parse_args().output)
