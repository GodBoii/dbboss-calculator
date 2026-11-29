"""Historical features for panels, computed without access to the target outcome."""

import numpy as np

from structure import DIGIT_COUNTS, MULTIPLICITY, PAIR_COUNTS, PAIR_INDEX
from study import DIGITS, KIND, SUTTA

WINDOWS = (42, 90, 180, 365, 700)
SIGNALS = (
    "pooled_pair", "local_pair", "shrunk_local_pair", "weekday_pair", "opposite_side_pair",
    "recent_pair_drift", "local_vs_pool", "side_difference", "market_agreement",
    "best_pair", "weakest_pair", "positive_pair", "negative_pair", "pair_dispersion",
    "repeated_pair", "distinct_pair", "independent_digits", "pair_plus_digits",
    "exact_panel_residual", "sutta_pair", "previous_digit_transition", "previous_pair_context",
    "cross_side_digit_transition", "cross_side_pair_context", "window_agreement",
)
TYPE_MASKS = tuple(KIND == kind for kind in (1, 2, 3))
PAIR_ACTIVE = np.stack([PAIR_COUNTS[mask].any(axis=0) for mask in TYPE_MASKS])
SUTTA_MASKS = np.arange(10)[:, None] == SUTTA


def independent_panels(digits: np.ndarray) -> np.ndarray:
    probabilities = (digits + 1) / (digits.sum() + 10)
    return MULTIPLICITY * np.prod(probabilities[DIGITS], axis=1)


def sufficient_counts(panels: np.ndarray) -> np.ndarray:
    return np.bincount(panels, minlength=len(KIND))


def pair_lift(counts: np.ndarray, prior: float = 24) -> np.ndarray:
    """Log ratio against independent digits, conditional on the panel type."""
    independent = independent_panels(counts @ DIGIT_COUNTS)
    ratio = np.zeros((3, 100))
    for i, mask in enumerate(TYPE_MASKS):
        observed = counts[mask] @ PAIR_COUNTS[mask]
        weights = independent[mask] / independent[mask].sum()
        expected = (weights @ PAIR_COUNTS[mask]) * counts[mask].sum()
        ratio[i] = np.log((observed + prior) / (expected + prior))
    return ratio


def pair_on_panel(effect: np.ndarray) -> np.ndarray:
    return effect[KIND[:, None] - 1, PAIR_INDEX]


def paired_score(effect: np.ndarray) -> np.ndarray:
    return pair_on_panel(effect).mean(axis=1)


def digit_transition(previous: np.ndarray, following: np.ndarray, cue: int) -> np.ndarray:
    if not len(previous):
        return np.zeros(len(KIND))
    left, right = DIGIT_COUNTS[previous], DIGIT_COUNTS[following]
    expected = np.outer(left.sum(axis=0), right.sum(axis=0)) / len(left)
    lift = np.log((left.T @ right + 45) / (expected + 45))
    return DIGIT_COUNTS @ lift.T @ DIGIT_COUNTS[cue] / 9


def pair_context(previous: np.ndarray, following: np.ndarray, cue: int) -> np.ndarray:
    matching = SUTTA[previous] == SUTTA[cue]
    before = pair_lift(sufficient_counts(following[matching]))
    reference = pair_lift(sufficient_counts(following), prior=24 / 0.1)
    return paired_score(before - reference)


def build_features(own: np.ndarray, peers: list[np.ndarray], column: int, weekday: int,
                   known_open: int | None, ordinal: int, window: int) -> np.ndarray:
    recent = own[own[:, 0] >= ordinal - window]
    pool = [rows[rows[:, 0] >= ordinal - window] for rows in peers]
    peer_counts = np.stack([sufficient_counts(rows[:, column]) for rows in pool])
    pooled = peer_counts.sum(axis=0)
    opposite = sum((sufficient_counts(rows[:, 5 - column]) for rows in pool), start=np.zeros(len(KIND)))
    local = sufficient_counts(recent[:, column])
    pooled_lift = pair_lift(pooled, prior=90)
    local_lift = pair_lift(local)
    shrunk_lift = (3 * local_lift + pooled_lift) / 4
    sibling_lift = pair_lift(opposite, prior=90)
    weekday_counts = sum((sufficient_counts(rows[rows[:, 1] == weekday, column]) for rows in pool),
                         start=np.zeros(len(KIND)))
    short = sum((sufficient_counts(rows[rows[:, 0] >= ordinal - window // 3, column]) for rows in pool),
                start=np.zeros(len(KIND)))
    recent_lift = pair_lift(short, prior=30)
    pair_values = pair_on_panel(pooled_lift)
    pool_effect = pair_values.mean(axis=1)
    local_effect = paired_score(local_lift)
    positive = np.clip(pair_values, 0, None).mean(axis=1)
    negative = np.clip(pair_values, None, 0).mean(axis=1)
    repeated = (PAIR_INDEX // 10 == PAIR_INDEX % 10)
    digit_mass = independent_panels(local @ DIGIT_COUNTS + 300 * (pooled @ DIGIT_COUNTS) / max(1, 3 * pooled.sum()))
    likelihood = np.log(digit_mass)
    # Compare exact-panel frequency against the pair-adjusted digit likelihood.
    expected = digit_mass * np.exp(pool_effect)
    expected = expected / expected.sum() * pooled.sum()
    exact = np.log((pooled + 6) / (expected + 6))
    sutta_pairs = (SUTTA_MASKS * pooled) @ PAIR_COUNTS
    sutta_expected = (SUTTA_MASKS * expected) @ PAIR_COUNTS
    sutta_lift = np.log((sutta_pairs + 24) / (sutta_expected + 24))
    sutta_effect = np.take_along_axis(sutta_lift[SUTTA], PAIR_INDEX, axis=1).mean(axis=1)
    lag = recent[:-1, column]
    following = recent[1:, column]
    lag_cue = own[-1, column]
    if known_open is None:
        paired_left = recent[:-1, 5 - column]
        paired_right = following
        cross_cue = own[-1, 5 - column]
    else:
        combined = np.concatenate(pool)
        paired_left, paired_right = combined[:, 2], combined[:, 3]
        cross_cue = known_open
    return np.stack((
        pool_effect, local_effect, paired_score(shrunk_lift), paired_score(pair_lift(weekday_counts)),
        paired_score(sibling_lift), paired_score(recent_lift - pooled_lift), local_effect - pool_effect,
        paired_score(pooled_lift - sibling_lift), np.sign(pool_effect) * np.sqrt(np.maximum(0, pool_effect * local_effect)),
        pair_values.max(axis=1), pair_values.min(axis=1), positive, negative, pair_values.std(axis=1),
        np.where(KIND == 2, (pair_values * repeated).sum(axis=1), pool_effect),
        np.where(KIND == 2, (pair_values * ~repeated).sum(axis=1) / 2, pool_effect),
        likelihood, likelihood + pool_effect, exact, sutta_effect,
        digit_transition(lag, following, lag_cue), pair_context(lag, following, lag_cue),
        digit_transition(paired_left, paired_right, cross_cue), pair_context(paired_left, paired_right, cross_cue),
        np.sign(pool_effect) * np.sqrt(np.maximum(0, pool_effect * paired_score(recent_lift))),
    ))
