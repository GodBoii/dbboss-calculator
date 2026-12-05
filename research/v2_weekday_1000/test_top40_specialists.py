import unittest

import numpy as np

from study import KIND, PANELS
from top40_specialists import select_tail


class SpecialistCopyTest(unittest.TestCase):
    def test_preserves_the_prefix_and_never_repeats_the_top_ten(self) -> None:
        top = np.arange(10)[None, :]
        scores = np.arange(len(PANELS), dtype=float)[None, :]
        for kind, count in ((3, 30), (2, 20)):
            eligible = np.flatnonzero((KIND == kind) & (np.arange(len(PANELS)) >= 10))
            base = eligible[:count][None, :]
            selected = select_tail(scores, base, top, kind, 10)
            np.testing.assert_array_equal(selected[:, :10], base[:, :10])
            self.assertEqual(len(np.unique(selected)), count)
            self.assertTrue(np.all(KIND[selected] == kind))
            self.assertFalse(np.isin(selected, top).any())


if __name__ == "__main__":
    unittest.main()
