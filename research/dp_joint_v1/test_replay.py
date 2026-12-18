import unittest

import numpy as np
from replay import INDEX, MEMBER, PANELS, REP, SINGLE, features, hits


class ReplayTests(unittest.TestCase):
    def test_digit_roles(self):
        self.assertEqual(len(INDEX), 90)
        np.testing.assert_array_equal(MEMBER.sum(axis=0), np.full(10, 18))
        for role in (REP, SINGLE):
            np.testing.assert_array_equal(np.bincount(role), np.full(10, 9))
        self.assertEqual((REP[INDEX["700"]], SINGLE[INDEX["700"]]), (0, 7))
        self.assertTrue(all(len(set(p)) == 2 for p in PANELS))

    def test_target_and_other_market_cannot_leak(self):
        def sample(o, c):
            return features(
                [
                    ("2025-01-01", "A", o, c),
                    ("2025-01-01", "B", "113", "222"),
                    ("2025-01-02", "A", "123", "440"),
                ]
            )

        original, x = sample("112", "333")
        changed, y = sample("112", "440")
        np.testing.assert_array_equal(x[:4], y[:4])
        self.assertEqual(original.target.iloc[1], -1)
        self.assertEqual(changed.target.iloc[1], INDEX["440"])
        self.assertFalse(np.array_equal(x[4], y[4]))
        other, z = sample("123", "333")
        np.testing.assert_array_equal(x[[0, 2, 3]], z[[0, 2, 3]])
        self.assertEqual(original.open_dp.tolist()[:2], [0, 1])
        self.assertEqual(other.open_dp.tolist()[:2], [0, 0])
        self.assertFalse(np.array_equal(x[1], z[1]))

    def test_non_dp_never_hits_even_with_full_coverage(self):
        np.testing.assert_array_equal(
            hits(np.ones((3, 90)), np.array([-1, 0, 89]), 90),
            [False, True, True],
        )

    def test_rolling_window_expires_after_day_90(self):
        _, x = features(
            [
                ("2025-01-01", "A", "112", "123"),
                ("2025-04-01", "A", "123", "123"),
                ("2025-04-02", "A", "123", "123"),
            ]
        )
        self.assertGreater(x[2, INDEX["112"], 4], x[4, INDEX["112"], 4])
        self.assertEqual(x[2, INDEX["112"], 0], x[4, INDEX["112"], 0])
