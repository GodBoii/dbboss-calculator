import unittest

import numpy as np

from study import KIND, PANELS
from top40_rank_band import band_ids, causal_rates


class RankBandTest(unittest.TestCase):
    def test_kind_and_existing_membership_are_distinct(self) -> None:
        probability = np.ones((1, len(PANELS)))
        picked = np.arange(40)[None, :]
        groups = band_ids(probability, picked, 5)
        self.assertEqual(groups.shape, probability.shape)
        self.assertTrue(set(groups[0, :40]).isdisjoint(groups[0, 40:]))
        self.assertTrue(set(groups[0, KIND == 3]).isdisjoint(groups[0, KIND == 2]))

    def test_same_day_labels_cannot_change_rates(self) -> None:
        days = np.array([10, 11, 11, 12])
        exposures = np.array([[4, 6]] * 4)
        observed = np.array([[1, 0], [1, 0], [0, 1], [1, 0]])
        altered = observed.copy()
        altered[1:] = [0, 1]
        first = causal_rates(days, exposures, observed, 60)
        second = causal_rates(days, exposures, altered, 60)
        np.testing.assert_array_equal(first[:3], second[:3])
        self.assertGreater(first[3, 0], second[3, 0])


if __name__ == "__main__":
    unittest.main()
