import unittest

import numpy as np
import pandas as pd

from research.dp_2026.market_day import adjustments, initial, select, slices, top18


class MarketTests(unittest.TestCase):
    def sample(self, target):
        return pd.DataFrame(
            {
                "date": ["2026-01-01", "2026-01-01", "2026-01-08"],
                "market": ["A", "B", "A"],
                "weekday": [3, 3, 3],
                "open_dp": [1, 1, 1],
                "target": [target, -1, -1],
            }
        )

    def test_daily_cutoff(self):
        a = self.sample(23)
        b = self.sample(-1)
        p, q = initial(a)
        self.assertEqual(p[1], 0.25)
        self.assertGreater(q[2, 23], q[2, 0])
        np.testing.assert_allclose(q.sum(axis=1), 1)
        before = adjustments(a, q, slices(a))
        after = adjustments(b, q, slices(b))
        for k in before:
            np.testing.assert_array_equal(before[k][:2], after[k][:2])
            self.assertGreater(before[k][2, 23], after[k][2, 23])

    def test_lock(self):
        frame = pd.DataFrame(
            {
                "date": ["2026-03-01", "2026-04-01", "2026-10-01", "2026-12-01"],
                "target": [-1, 0, -1, -1],
            }
        )
        p, choices = select(frame, {"base": np.zeros(4), "other": np.ones(4)}, True)
        self.assertEqual(choices[-3:], ["other"] * 3)
        np.testing.assert_array_equal(p, [0, 0, 1, 1])

    def test_exact_coverage_on_ties(self):
        picks = top18(np.ones((3, 90)))
        np.testing.assert_array_equal(picks, np.tile(np.arange(18), (3, 1)))
