"""Exploratory rolling-year comparison of panel and digit feature combinations."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import log_softmax, softmax
from threadpoolctl import threadpool_limits

from research.dp_joint_v3.direct import base, context, inputs, labels, time_inputs, tree


def project(z, w):
    # Evaluate each digit once, then add both role scores to the panel logit.
    scores = z @ w
    return scores[:, base.REP, 0] + scores[:, base.SINGLE, 1]


def fit(x, z, target):
    size = x.shape[2]
    rep = np.eye(10)[base.REP]
    single = np.eye(10)[base.SINGLE]

    def objective(w):
        logp = log_softmax(x @ w[:size] + project(z, w[size:].reshape(-1, 2)), axis=1)
        loss = -logp[np.arange(len(target)), target].sum() + 50 * (w @ w)
        delta = np.exp(logp)
        delta[np.arange(len(target)), target] -= 1
        back = np.stack([delta @ rep, delta @ single], axis=2)
        grad = np.r_[
            np.einsum("ij,ijk->k", delta, x), np.einsum("ijk,ijl->kl", z, back).ravel()
        ]
        return loss, grad + 100 * w

    result = minimize(
        objective, np.zeros(size + 2 * z.shape[2]), jac=True, method="L-BFGS-B"
    )
    if not result.success:
        raise RuntimeError(result.message)
    return result.x[:size], result.x[size:].reshape(-1, 2)


def compare(frame, x, z, roles, f, year):
    train = (frame.date < year).to_numpy()
    test = frame.date.str.startswith(year).to_numpy()
    y = frame.target.to_numpy()
    valid = train & (y >= 0)
    timing = tree(f[train | test], y[train | test] >= 0, train[train | test])

    def design(mask):
        return np.concatenate([x[mask], roles[mask]], axis=2)

    train_x = design(valid)
    test_x = design(test)
    baseline = base.fit_ranker(train_x, y[valid])
    w, v = fit(train_x, z[valid], y[valid])
    old = test_x @ baseline
    new = test_x @ w + project(z[test], v)
    truth = labels(frame[test])
    results = frame.loc[test, ["date", "market", "side", "panel"]].copy()
    results["p_dp"] = timing
    for name, score in [
        ("previous", old),
        ("hybrid", new),
        ("average", (old + new) / 2),
    ]:
        q = softmax(score, axis=1) @ base.MEMBER
        pred = q * timing[:, None]
        hit = truth[np.arange(len(q)), q.argmax(axis=1)]
        loss = ((pred - truth) ** 2).mean(axis=1)
        results[name + "_digit"] = q.argmax(axis=1)
        results[name + "_probability"] = pred.max(axis=1)
        results[name + "_hit"] = hit
        results[name + "_loss"] = loss
        print(
            year,
            name,
            len(q),
            int(hit.sum()),
            round(loss.mean(), 8),
            "gain CI",
            base.interval(frame[test], hit - results.previous_hit),
            "high",
            int(hit[timing >= 0.30].sum()),
            int((timing >= 0.30).sum()),
            flush=True,
        )
    return results


def main(output: Path | None):
    frame, x = base.features(base.load_rows())
    c, links, roles = context(frame)
    z = inputs(frame, links)
    f, _ = time_inputs(frame, c)
    pooled = pd.concat(
        [compare(frame, x, z, roles, f, year) for year in ("2024", "2025", "2026")]
    )
    for threshold in (0, 0.30, 0.35):
        group = pooled[pooled.p_dp >= threshold]
        change = group.hybrid_hit - group.previous_hit
        print(
            "Pooled",
            threshold,
            len(group),
            group.previous_hit.sum(),
            group.hybrid_hit.sum(),
            "change CI",
            base.interval(group, change),
            "loss change CI",
            base.interval(group, group.hybrid_loss - group.previous_loss),
        )
    if output:
        pooled.to_csv(output, index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, help="Historical predictions and results CSV"
    )
    with threadpool_limits(limits=1):
        main(parser.parse_args().output)
