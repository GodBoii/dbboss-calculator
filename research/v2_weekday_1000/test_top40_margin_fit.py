import unittest

import numpy as np

from study import PANELS
from top40_margin_fit import cutoff_features, fit_margin


class MarginFitTest(unittest.TestCase):
    def test_training_upweights_a_consistently_better_cutoff_feature(self) -> None:
        directions = np.array([[1.0, 0], [2, 0], [1, 0]])
        fitted = fit_margin(directions, np.zeros(3), 0.1)
        self.assertGreater(fitted[0], 0)
        self.assertEqual(fitted[1], 0)

    def test_forecast_features_use_only_the_available_side(self) -> None:
        experts = {name: list(range(40)) for name in ("sp30", "sp15", "localBlend", "recentBlend")}
        model = {"experts": experts, "probabilities": [1 / len(PANELS)] * len(PANELS)}
        row = {"open": model, "close": model, "known": model, "actual": [0, 1]}
        original_open, *_ = cutoff_features(row, "open")
        original_known, *_ = cutoff_features(row, "known")
        row["actual"] = [0, 219]
        np.testing.assert_array_equal(original_known, cutoff_features(row, "known")[0])
        row["actual"] = [219, 219]
        np.testing.assert_array_equal(original_open, cutoff_features(row, "open")[0])
        self.assertFalse(np.array_equal(original_known, cutoff_features(row, "known")[0]))


if __name__ == "__main__":
    unittest.main()
