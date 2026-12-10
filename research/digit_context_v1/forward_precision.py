"""Estimate the precision of a fixed prospective rule using complete replay weeks."""

from datetime import date

import numpy as np


def weekly_precision(days: np.ndarray, delta: np.ndarray) -> dict:
    """Resample paired weeks under a zero mean, keeping the panel count of each week."""
    start = int(days.min())
    end = int(days.max())
    monday = days - (days - 1) % 7
    weeks = np.unique(monday[(monday >= start) & (monday + 6 <= end)])
    if len(weeks) < 8:
        raise ValueError("At least eight complete historical calendar weeks are required")
    counts = np.asarray([(monday == week).sum() for week in weeks])
    gains = np.asarray([delta[monday == week].sum() for week in weeks])
    average = gains.sum() / counts.sum()
    residuals = gains - counts * average
    assert np.isclose(residuals.sum(), 0)
    targets = (0.01, 0.02, 0.03, 0.05)
    result = {}
    rng = np.random.default_rng(20261210)
    for width in (1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 80):
        samples = rng.integers(len(weeks), size=(20000, width))
        total_panels = counts[samples].sum(axis=1)
        uncertainty = residuals[samples].sum(axis=1) / total_panels
        low, high = np.quantile(uncertainty, [0.025, 0.975])
        result[width] = {"meanPanels": float(total_panels.mean()), "null95": [float(low), float(high)],
                         "detectionAtAssumedLift": {str(lift): float(np.mean(uncertainty + lift > high)) for lift in targets}}
    rows = [{"week": date.fromordinal(int(week)).isoformat(), "panels": int(count), "hitGain": int(gain)}
            for week, count, gain in zip(weeks, counts, gains, strict=True)]
    return {"historicalWeeks": rows, "historicalMeanGain": float(average), "replicatesPerHorizon": 20000,
            "assumption": "Sample complete historical calendar weeks independently, subtract their pooled gain, and add each assumed future lift.",
            "horizons": result}
