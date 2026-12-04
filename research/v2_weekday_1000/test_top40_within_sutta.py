import unittest

import numpy as np

from study import KIND, SUTTA
from top40_within_sutta import panel_rates, replace_within_groups


class WithinSuttaTest(unittest.TestCase):
    def test_every_slot_keeps_its_sutta_and_panel_kind(self) -> None:
        base = np.arange(40)[None, :]
        scores = np.arange(len(SUTTA), dtype=float)[None, :]
        groups = SUTTA * 3 + KIND - 1
        candidate = replace_within_groups(base, scores, groups, 24)
        np.testing.assert_array_equal(candidate[:, :24], base[:, :24])
        np.testing.assert_array_equal(groups[candidate], groups[base])
        self.assertEqual(len(np.unique(candidate)), 40)
        self.assertFalse(np.array_equal(candidate, base))

    def test_target_and_future_results_never_enter_historical_rates(self) -> None:
        days = np.arange(100, 300)
        market = np.column_stack((days, days % 7, days % 220, (days + 3) % 220))
        history = {"A": market, "B": market.copy()}
        day = 285
        actual_open = 65
        expected = panel_rates(history, "A", day, "known", actual_open)
        for rows in history.values():
            rows[rows[:, 0] >= day, 2:] = 0
        np.testing.assert_array_equal(panel_rates(history, "A", day, "known", actual_open), expected)


if __name__ == "__main__":
    unittest.main()
