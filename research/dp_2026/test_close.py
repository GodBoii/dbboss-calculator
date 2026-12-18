import unittest

import numpy as np

from research.dp_2026.close import GROUPS, build, combine


class CloseTests(unittest.TestCase):
    def design(
        self, opening="123", closing="223", earlier="112", later="445", delay=30
    ):
        rows = [
            ("2026-01-01", "Sridevi", "234", earlier),
            ("2026-01-01", "Time Bazar", opening, closing),
            ("2026-01-01", "Madhur Day", "456", later),
        ]
        frame, t, r = build(rows, delay)
        self.assertEqual(frame.side.tolist(), ["Close"] * 3)
        return {k: (combine(t, k, 1)[1], combine(r, k, 2)[1]) for k in GROUPS}

    def test_close_and_later_cannot_leak(self):
        a = self.design()
        b = self.design(closing="789", later="678")
        for k in GROUPS:
            for x, y in zip(a[k], b[k]):
                np.testing.assert_array_equal(x, y)

    def test_same_sutta_different_panel(self):
        a = self.design()
        b = self.design(opening="150")
        for k in GROUPS:
            for x, y in zip(a[k], b[k]):
                self.assertEqual(np.array_equal(x, y), "P" not in k)

    def test_prior_market_cutoff(self):
        for delay in (30, 100):
            a = self.design(delay=delay)
            b = self.design(earlier="345", delay=delay)
            for k in GROUPS:
                for x, y in zip(a[k], b[k]):
                    self.assertEqual(np.array_equal(x, y), delay == 100 or "E" not in k)

    def test_exclude_prior_year(self):
        with self.assertRaises(ValueError):
            build([("2025-12-31", "Sridevi", "112", "345")], 30)
