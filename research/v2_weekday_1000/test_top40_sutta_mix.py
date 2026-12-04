import unittest

import numpy as np

from study import SUTTA
from top40_sutta_mix import diversify, earlier_sutta_weights


class SuttaMixTest(unittest.TestCase):
    def test_protected_slots_and_budget_survive_diversification(self) -> None:
        scores = -(SUTTA.astype(float) + np.arange(len(SUTTA)) / 1000)[None, :]
        base = np.argsort(-scores, axis=1)[:, :40]
        actual = diversify(base, scores, 10, 0.5)
        np.testing.assert_array_equal(actual[:, :10], base[:, :10])
        self.assertEqual(len(np.unique(actual)), 40)
        self.assertGreater(len(np.unique(SUTTA[actual])), len(np.unique(SUTTA[base])))

    def test_current_date_is_excluded_for_every_market(self) -> None:
        days = np.array([10, 11, 11, 12])
        markets = np.array(["A", "A", "B", "B"])
        original = earlier_sutta_weights(days, markets, np.array([1, 3, 4, 5]), 30)
        mutated = earlier_sutta_weights(days, markets, np.array([1, 7, 8, 9]), 30)
        np.testing.assert_array_equal(original[:3], mutated[:3])
        self.assertFalse(np.array_equal(original[3], mutated[3]))


if __name__ == "__main__":
    unittest.main()
