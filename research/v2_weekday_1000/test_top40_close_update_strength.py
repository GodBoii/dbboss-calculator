import unittest

import numpy as np

from study import INDEX, PANELS
from top40_close_update_strength import apply_weights, update_features


class UpdateStrengthTest(unittest.TestCase):
    def test_controls_and_probability_change(self):
        before = np.full((2, len(PANELS)), 1 / len(PANELS))
        after = before.copy()
        after[1] *= 0.8
        after[1, INDEX["112"]] += 0.2
        features = update_features(before, after, np.array([INDEX["123"], INDEX["112"]]))
        self.assertEqual(features["shift"][0], 0)
        self.assertGreater(features["shift"][1], 0)
        self.assertGreater(features["double_change"][1], 0)
        np.testing.assert_array_equal(features["open_kind"], [3, 2])
        mixed = apply_weights(before, after, np.array([0, 1]))
        np.testing.assert_array_equal(mixed[0], before[0])
        np.testing.assert_array_equal(mixed[1], after[1])


if __name__ == "__main__":
    unittest.main()
