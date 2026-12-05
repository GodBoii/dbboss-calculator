import unittest

import numpy as np

from study import PANELS
from top40_probability_residual import past_residuals


class ResidualTest(unittest.TestCase):
    def test_outcomes_only_change_later_forecasts(self):
        days = np.array([1, 2, 2, 3])
        markets = np.array(["A", "A", "B", "A"])
        probabilities = np.full((4, len(PANELS)), 1 / len(PANELS))
        for local in (False, True):
            first = past_residuals(days, markets, np.array([0, 1, 1, 1]), probabilities, 60, local)
            altered = past_residuals(days, markets, np.array([0, 2, 2, 2]), probabilities, 60, local)
            np.testing.assert_array_equal(first[0], np.zeros(len(PANELS)))
            np.testing.assert_array_equal(first[:3], altered[:3])
            self.assertGreater(first[3, 1], altered[3, 1])


if __name__ == "__main__":
    unittest.main()
