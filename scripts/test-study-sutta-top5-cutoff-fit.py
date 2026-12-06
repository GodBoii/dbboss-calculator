"""Verify cutoff-aware rival selection and exclude same-week model feedback."""

import runpy
import unittest
from pathlib import Path

import numpy as np
from scipy.optimize import check_grad


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-cutoff-fit.py")))


class CutoffFitTest(unittest.TestCase):
    def test_rivals_are_on_the_opposite_side_of_the_cutoff(self) -> None:
        features = np.tile(np.arange(10)[None, :, None], (2, 1, 1))
        pairs, known = MODEL["training_pairs"](features, np.array([4, 6]), np.tile(np.arange(10), (2, 1)))
        np.testing.assert_array_equal(known, [True, False])
        np.testing.assert_array_equal(pairs[:, :, 0], [[-1, -2, -3], [4, 3, 2]])
        loss = MODEL["objective"]
        anchors = np.zeros((2, 3))
        error = check_grad(lambda w: loss(w, pairs, anchors)[0], lambda w: loss(w, pairs, anchors)[1], np.array([.2]))
        self.assertLess(error, 1e-6)

    def test_replacing_current_labels_cannot_change_same_week_predictions(self) -> None:
        rng = np.random.default_rng(7)
        rows = [{"date": day} for day in ("2026-07-06", "2026-07-13", "2026-07-20") for _ in range(250)]
        features = rng.normal(size=(len(rows), 10, 3))
        order = np.tile(np.arange(10), (len(rows), 1))
        labels = rng.integers(10, size=len(rows))
        forecast = MODEL["forecasts"]
        first = forecast(rows, features, labels, order)
        labels[250:500] = (labels[250:500] + 1) % 10
        updated = forecast(rows, features, labels, order)
        np.testing.assert_array_equal(first[:500], updated[:500])
        self.assertFalse(np.array_equal(first[500:], updated[500:]))


if __name__ == "__main__":
    unittest.main()
