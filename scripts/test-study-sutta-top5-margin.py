"""Check that a forecast margin threshold uses earlier dates only."""

import runpy
import unittest
from pathlib import Path

import numpy as np


SELECT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-margin.py")))["above_recent_median"]


class MarginTest(unittest.TestCase):
    def test_same_day_and_old_margins_do_not_move_the_threshold(self) -> None:
        days = np.repeat([1, 101, 102], [80, 60, 2])
        feature = np.array([100.0] * 80 + [1.0] * 60 + [2.0, 0.0])
        first = SELECT(days, feature)
        self.assertFalse(first[:-2].any())
        self.assertEqual(first[-2:].tolist(), [True, False])
        feature[-1] = 1000.0
        self.assertTrue(SELECT(days, feature)[-2])


if __name__ == "__main__":
    unittest.main()
