import unittest
from datetime import date, timedelta

import numpy as np

from boundaries import shuffled, cumulative, products
from cadence import context, period


class CalendarTests(unittest.TestCase):
    def test_period_starts(self):
        d = date(2026, 1, 1)
        self.assertEqual(period(d, "month"), [d, date(2025, 12, 1)])
        self.assertEqual(period(d, "fifteenth"), [date(2025, 12, 15), date(2025, 11, 15)])
        self.assertEqual(period(d, "week")[0], date(2025, 12, 29))
        self.assertEqual(period(d, "thursday"), [d, d-timedelta(days=7)])
        self.assertEqual(period(date(2024, 3, 1), "month")[1], date(2024, 2, 1))

    def test_strict_history_and_peers(self):
        rows = [dict(day=str(date(2026, 1, 5)+timedelta(days=d)), market=m,
                     features=[[.25], [.25]], outcomes=[2, 1] if m == "A" else [3, 2])
                for d in range(10) for m in ("A", "B")]
        before = context(rows)
        np.testing.assert_allclose(before["week"][2, :4], [.75/9, 0, -.25/81, .75/81])
        np.testing.assert_allclose(before["week"][14, :4], 0, atol=1e-12)
        np.testing.assert_allclose(before["week"][14, 4], .75*7/15)
        for r in rows[8:]:
            r["outcomes"] = [3, 3]
        after = context(rows)
        for k in before:
            np.testing.assert_allclose(before[k][:10], after[k][:10])
        self.assertFalse(np.allclose(before["week"][10], after["week"][10]))

    def test_permutations(self):
        for monthly in [True, False]:
            orders = shuffled(np.random.default_rng(2), 75, monthly, 5)
            for order in orders:
                days = np.arange(75*7)
                np.testing.assert_array_equal(np.sort(order), days)
                np.testing.assert_array_equal(order % 7, days % 7)
                np.testing.assert_array_equal(order // 91, days // 91)
                if monthly:
                    np.testing.assert_array_equal(np.diff(order.reshape(-1, 7)), 1)

    def test_pair_denominators(self):
        data = np.array([[[[.75, .75, 1, 1]], [[0, -.25, 0, 1]],
                          [[-.25, .75, 1, 1]], [[-.25, -.25, 1, 1]]]])
        mean, counts = products(cumulative(data), np.array([2]), 2)
        np.testing.assert_allclose(counts, [[2, 4]])
        np.testing.assert_allclose(mean, [[-.1875, .0625]])


if __name__ == "__main__":
    unittest.main()
