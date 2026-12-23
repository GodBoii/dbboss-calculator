import unittest

import numpy as np
from threadpoolctl import threadpool_limits

from diagnose import within_date
from score import forecasts, daily_hits, gains


class ReplayTests(unittest.TestCase):
    def test_future_and_current_labels(self):
        rng = np.random.default_rng(17)
        months = np.repeat(["2025-12", "2026-01", "2026-02", "2026-03"], 400)
        x = rng.uniform(.1, .4, (len(months), 2, 8))
        y = rng.binomial(1, .25, len(months))
        dow = np.arange(len(y)) % 7
        market = np.arange(len(y)) % 11
        with threadpool_limits(limits=1):
            original = forecasts(months, dow, market, x, y)
            y[months >= "2026-02"] ^= 1
            x[months == "2026-03"] = .65
            changed = forecasts(months, dow, market, x, y)
        for k in original:
            before = months <= "2026-02"
            np.testing.assert_allclose(original[k][before], changed[k][before], atol=1e-12, rtol=0)
        self.assertFalse(np.allclose(original["blend"][-400:], changed["blend"][-400:]))

    def test_cutoff_ties_and_small_dates(self):
        days = np.array(["a"]*6 + ["b"]*4)
        y = np.array([1, 0, 1, 0, 1, 0, 1, 1, 1, 1])
        p = np.array([.4, .4, .4, .4, .3, .3, .2, .2, .2, .2])
        self.assertEqual(daily_hits(days, y, p), (2.5, 5))
        self.assertEqual(daily_hits(days[::-1], y[::-1], p[::-1]), (2.5, 5))

    def test_day_only_signal(self):
        days = np.array(["2026-08-02"]*2 + ["2026-08-03"]*2)
        y = np.array([0, 0, 1, 0])
        base, p = np.full(4, .25), np.array([.1, .1, .4, .4])
        self.assertAlmostEqual(within_date(days, y, base), within_date(days, y, p))
        report = gains(days, np.array(["a", "b"]*2), y, base, p)
        self.assertEqual(report["weeks"], 2)
        self.assertGreater(report["interval"][0], 0)


if __name__ == "__main__":
    unittest.main()
