import unittest

import numpy as np

from study import KIND
from top40_probability_budget import calibrate, causal_masses, forecast


class ProbabilityBudgetTest(unittest.TestCase):
    def test_calibration_uses_the_requested_type_masses(self) -> None:
        raw = np.full((1, len(KIND)), 1 / len(KIND))
        mass = np.array([[0.02, 0.24, 0.74]])
        output = calibrate(raw, mass, 1, 0.7)
        np.testing.assert_allclose([output[0, KIND == i].sum() for i in (1, 2, 3)], mass[0])
        np.testing.assert_allclose(calibrate(raw, mass, 0, 1), raw)

    def test_same_day_and_future_kind_labels_never_change_today(self) -> None:
        days = np.array([1, 2, 2, 3])
        markets = np.array(["A", "A", "B", "B"])
        first = causal_masses(days, markets, np.array([2, 2, 2, 2]), 120)
        next_fit = causal_masses(days, markets, np.array([2, 3, 3, 3]), 120)
        np.testing.assert_array_equal(first[:3], next_fit[:3])
        self.assertFalse(np.array_equal(first[3], next_fit[3]))

    def test_probability_list_protects_prefix_and_has_exact_budget(self) -> None:
        base = np.arange(40)[None, :]
        ranks = np.arange(len(KIND), dtype=float)[None, :]
        chosen = forecast(ranks, base, 10)
        np.testing.assert_array_equal(chosen[:, :10], base[:, :10])
        self.assertEqual(len(np.unique(chosen)), 40)


if __name__ == "__main__":
    unittest.main()
