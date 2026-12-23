import unittest
from datetime import date, timedelta

import numpy as np

from exact_features import INDEX, NAMES, REVERSE, histories, history_features
from exact_score import fit_scores, ranking
from exact_swaps import blocks, limited, sensitivity


class ExactTests(unittest.TestCase):
    def test_shared_blocks_and_null(self):
        days = np.array(["2024-12-31", "2025-01-01", "2025-01-02", "2026-12-17"])
        delta = blocks(days, np.array([1, 1, -1, 0]))
        self.assertEqual(len(delta), 26)
        self.assertFalse(delta.any())
        check = sensitivity({("open","history_1"):delta, ("close","rotation_2"):delta,
                             ("after","rotation_2"):delta})
        self.assertEqual(check["tests"]["after"]["adjusted"], 1)

    def test_digit_roles_and_peer_isolation(self):
        self.assertEqual(len(set(NAMES)), 90)
        self.assertEqual(NAMES[REVERSE[INDEX["110"]]], "100")
        dates = [str(date(2026, 1, 1)+timedelta(days=i)) for i in range(5)]
        panels = {(day, m): (p, "122") for day in dates for m, p in
                  [("Kalyan", "112"), ("Time Bazar", "113"), ("Main Bazar", "114")]}

        def vector():
            bank, pool, ordinal = histories(panels, 0)
            return history_features(bank, pool, ordinal[dates[3]], "Kalyan")

        before = vector()
        self.assertEqual(before["double7"][INDEX["116"]], 3)
        self.assertEqual(before["single7"][INDEX["233"]], 3)
        self.assertEqual(before["swap7"][INDEX["122"]], 3)
        self.assertEqual(before["same7"][INDEX["112"]], 0)
        self.assertEqual(before["same7"][INDEX["113"]], 3)
        self.assertEqual(before["cross1"][INDEX["114"]], 1)
        for key in panels:
            if key[0] >= dates[3]:
                panels[key] = ("223", "334")
        for k, v in vector().items():
            np.testing.assert_equal(v, before[k])

    def test_monthly_model_hides_all_current_labels(self):
        rng = np.random.default_rng(39)
        x = rng.normal(size=(32, 90))
        y = rng.integers(0, 90, len(x))
        blocked = np.zeros_like(x, dtype=bool)
        months = np.repeat(["2023-12", "2024-01", "2024-02", "2024-03"], 8)
        old = fit_scores([x], y, blocked, months)
        y[16:] = (y[16:]+1) % 90
        new = fit_scores([x], y, blocked, months)
        np.testing.assert_allclose(old[:24], new[:24])
        self.assertFalse(np.allclose(old[24:], new[24:]))

    def test_swap_budget_and_blocked_panels(self):
        base = np.arange(90)[None, :]
        blocked = base >= 85
        rank = ranking(base, blocked, base)
        for cap in (1, 2):
            adjusted = limited(base, rank, cap)
            self.assertEqual(int(adjusted.sum()), 20)
            self.assertFalse((adjusted & blocked).any())
            self.assertEqual(np.flatnonzero(adjusted & (base >= 20)).tolist(), list(range(85-cap, 85)))
            np.testing.assert_equal(limited(base, base, cap), base < 20)


if __name__ == "__main__":
    unittest.main()
