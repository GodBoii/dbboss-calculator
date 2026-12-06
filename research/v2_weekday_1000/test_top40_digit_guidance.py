import unittest

import numpy as np

from study import INDEX
from top40_digit_guidance import ABSENT, PAIRS, corrections


class DigitGuidanceTest(unittest.TestCase):
    def test_both_digits_must_be_missing(self) -> None:
        index = next(i for i, pair in enumerate(PAIRS.tolist()) if pair == [1, 2])
        self.assertTrue(ABSENT[INDEX["345"], index])
        self.assertFalse(ABSENT[INDEX["145"], index])
        self.assertFalse(ABSENT[INDEX["245"], index])

    def test_same_day_outcomes_cannot_change_today_in_either_mode(self) -> None:
        days = np.array([1, 2, 2, 3])
        markets = np.array(["A", "A", "B", "A"])
        forecast = np.zeros((4, 1))
        observed = np.ones((4, 1))
        changed = observed.copy()
        changed[1:] = 0
        for local in (False, True):
            first = corrections(days, markets, forecast, observed, 60, local)
            second = corrections(days, markets, forecast, changed, 60, local)
            np.testing.assert_array_equal(first[:3], second[:3])
            self.assertGreater(first[-1, 0], second[-1, 0])


if __name__ == "__main__":
    unittest.main()
