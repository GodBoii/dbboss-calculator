"""Walk-forward ranking of legal DP panels with the production main ten fixed."""
import json
import sys
from datetime import date

import numpy as np
from threadpoolctl import threadpool_limits

from exact_features import build, load


def fit_scores(features, labels, blocked, months, training=None, coefficients=None):
    # Linear ridge on within-draw contrasts, one positive among eligible panels.
    # Each completed month contributes its sufficient statistics exactly once.
    x = np.stack(features, axis=-1).astype(float)
    valid = ~blocked
    x -= (x*valid[:, :, None]).sum(1, keepdims=True)/valid.sum(1)[:, None, None]
    x *= valid[:, :, None]
    eligible = valid[np.arange(len(labels)), labels]
    if training is not None:
        eligible &= training
    gram = np.zeros((len(features), len(features)))
    cross = np.zeros(len(features))
    scores = np.zeros_like(blocked, dtype=float)
    for m in np.unique(months):
        idx = np.flatnonzero(months == m)
        if m >= "2024-01":
            # Penalize coefficients in proportion to prior feature energy.
            beta = np.linalg.solve(gram + np.diag(np.maximum(gram.diagonal(), 1.)), cross)
            if coefficients is not None:
                coefficients[str(m)] = beta.tolist()
            scores[idx] = x[idx] @ beta
        train = idx[eligible[idx]]
        block = x[train].reshape(-1, len(features))
        gram += block.T @ block
        cross += x[train, labels[train]].sum(0)
    return scores


def ranking(scores, blocked, base):
    order = np.lexsort((base, -scores, blocked), axis=1)
    assert not np.take_along_axis(blocked, order[:, :20], axis=1).any()
    return np.argsort(order, axis=1)


def families(f):
    parts = {
        "patterns": ("seen", "swap", "opposite"),
        "digits": ("double", "single", "digit", "sum"),
        "rotation": ("peer", "contrast"),
        "history": ("own", "pool", "week"),
    }
    groups = {k:[v for key,v in f.items() if key.startswith(prefixes)]
              for k,prefixes in parts.items()}
    groups["rotation"].extend(f[f"{group}{n}"] for group in ("same", "cross") for n in (1, 7, 30, 90))
    return groups


def candidates(f, y, blocked, months):
    base = f["rank"]
    original = ranking(-base, blocked, base)
    assert np.array_equal(original < 20, f["member"] > 0)
    yield "production", original
    for n in (7, 15, 30, 60, 90):
        yield f"avoid{n}", ranking(-base-90*f[f"seen{n}"], blocked, base)
    for n in (7, 30, 90):
        yield f"digits{n}", ranking(-base-4*(f[f"double{n}"]+f[f"single{n}"]), blocked, base)
    for n in (365, 730, 1095):
        yield f"frequency{n}", ranking(f[f"pool{n}"], blocked, base)
    groups = families(f)
    # No target outcome enters the model except through earlier months' fits.
    prod = [f[k] for k in ("rank", "member", "reciprocal", "full")]
    all_inputs = sum(groups.values(), []) + [v for k,v in f.items() if k.startswith("open")]
    groups["all"] = all_inputs
    for group, features in groups.items():
        score = fit_scores(features, y, blocked, months)
        rank = ranking(score, blocked, base)
        yield group, rank
        yield group+"Blend", ranking(-original-rank, blocked, base)
        yield group+"Conservative", ranking(-3*original-rank, blocked, base)
    yield "stack", ranking(fit_scores(prod+all_inputs, y, blocked, months), blocked, base)


def interval(days, delta):
    weeks = np.array([(date.fromisoformat(d).toordinal()-1)//7 for d in days])
    group = weeks-weeks.min()
    counts = np.bincount(group)
    sums = np.bincount(group, weights=delta)
    n = len(counts)
    rng = np.random.default_rng(823)
    starts = rng.integers(n, size=(20000, (n+3)//4))
    idx = (starts[:, :, None]+np.arange(4)).reshape(len(starts), -1)[:, :n] % n
    sample = sums[idx].sum(1)/counts[idx].sum(1)
    return np.quantile(sample, [.025/3, 1-.025/3]).tolist()


def evaluate(keys, y, blocked, features, complete):
    days, markets = np.array(keys).T
    months = np.array([d[:7] for d in days])
    index = np.arange(len(y))
    main = blocked[index, y]
    scores = {}
    overlap = {}
    for k, rank in candidates(features, y, blocked, months):
        scores[k] = rank[index, y]
        overlap[k] = ((rank < 20) & (features["rank"] < 20)).sum(1)
    select = (days >= "2024") & (days < "2025")
    names = [k for k in scores if k != "production"]
    pick = max(names, key=lambda k: tuple(int((scores[k][select] < n).sum()) for n in (20, 10)))
    result = {"selected": pick, "passed": True}
    for label, start, end in [
        ("selection","2024","2025"), ("audit","2025","2026"), ("replication","2026","2027"),
        ("both","2025","2027"), ("recent","2026-09","2027"), ("december","2026-12","2027")]:
        mask = (days >= start) & (days < end)
        prod = scores["production"][mask] < 20
        eligible_count = (~blocked[mask]).sum(1)
        metrics = {}
        for k, rank in scores.items():
            r = rank[mask]
            hit = r < 20
            metrics[k] = dict(hits=int(hit.sum()), top10=int((r < 10).sum()),
                              wins=int((hit & ~prod).sum()), losses=int((prod & ~hit).sum()),
                              retained=float(overlap[k][mask].mean()))
        diff = (scores[pick][mask] < 20).astype(int)-prod
        stats = dict(dp=int(mask.sum()), complete=sum(start <= d < end for d,m in complete),
                     main=int(main[mask].sum()), chance=float(np.sum(20*(~main[mask])/eligible_count)),
                     scores=metrics, net=int(diff.sum()),
                     byMarket={m:int(diff[markets[mask] == m].sum()) for m in np.unique(markets[mask])})
        if label in ("audit", "replication", "both"):
            stats["interval"] = interval(days[mask], diff)
            if label != "both":
                result["passed"] &= stats["net"] > 0 and stats["interval"][0] > 0
        result[label] = stats
    return result


if __name__ == "__main__":
    panels, replay, complete = load(sys.argv[1], sys.argv[2:])
    with threadpool_limits(limits=1):
        result = {stage:evaluate(*build(panels, replay, stage), complete)
                  for stage in ("open", "close", "after")}
    print(json.dumps(result, indent=2, allow_nan=False))
