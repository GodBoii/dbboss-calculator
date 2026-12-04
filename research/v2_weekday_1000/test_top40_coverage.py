import unittest

import numpy as np

from top40_coverage import earlier_vote_rates


class VoteCalibrationTest(unittest.TestCase):
    def test_same_day_and_future_observations_do_not_update_a_forecast(self) -> None:
        days = np.array([2, 3, 3, 4, 7])
        totals = np.array([[10], [10], [10], [10], [10]])
        success = np.array([[1], [0], [1], [0], [0]])
        initial = earlier_vote_rates(days, totals, success, 3)
        altered = success.copy()
        altered[1:] = 7
        updated = earlier_vote_rates(days, totals, altered, 3)
        np.testing.assert_array_equal(initial[:3], updated[:3])
        self.assertEqual(initial[1, 0], 3 / 450)
        self.assertEqual(initial[4, 0], 2 / 450)
        self.assertGreater(updated[3, 0], initial[3, 0])


if __name__ == "__main__":
    unittest.main()
