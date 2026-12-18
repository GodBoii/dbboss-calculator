import unittest

import numpy as np

from research.dp_2026.patte import GROUPS, REVERSE, R, S, base, build, history, scores


class PatteTests(unittest.TestCase):
    def test_groups_and_roles(self):
        self.assertEqual(len(set(GROUPS)), 32)
        np.testing.assert_array_equal(REVERSE[REVERSE], np.arange(90))
        np.testing.assert_array_equal(R[REVERSE], S)

    def test_no_same_date_updates(self):
        def run(close):
            frame, _, _ = build(
                [
                    ("2026-01-01", "Sridevi", "123", close),
                    ("2026-01-01", "Time Bazar", "123", "345"),
                    ("2026-01-02", "Sridevi", "123", "456"),
                ],
                30,
            )
            return history(frame)

        a, b = run("100"), run("234")
        for left, right in zip(a, b):
            np.testing.assert_array_equal(left[:2], right[:2])
            self.assertFalse(np.array_equal(left[2], right[2]))
        i = base.INDEX["100"]
        self.assertAlmostEqual(a[3][2, i, 0], np.log(2))
        self.assertEqual(a[2][2, REVERSE[i], 6], 1)
        self.assertAlmostEqual(a[2][2, i, 0], np.log1p(2 ** (-1 / 7)))

    def test_non_dp_miss_and_cutoffs(self):
        q = np.tile(np.arange(90, 0, -1, dtype=float), (6, 1))
        q /= q.sum(axis=1, keepdims=True)
        data = scores(np.array([-1, 0, 4, 9, 17, 29]), np.full(6, 0.25), q)
        self.assertEqual(data.digit.iloc[0], 0)
        for n, count in [(1, 1), (5, 2), (10, 3), (18, 4), (30, 5)]:
            self.assertEqual(data[f"top{n}"].sum(), count)
        self.assertEqual(data.timing.iloc[0], 0.25**2)
