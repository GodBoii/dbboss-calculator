import unittest

import numpy as np

from research.dp_2026.rolling_dual import (
    DP,
    PHASES,
    POOL,
    monthly_forecasts,
    score_rows,
    select_by_month,
    whole_day_arrays,
)


class RollingDualTests(unittest.TestCase):
    def setUp(self):
        self.rows = [
            ("2026-01-01", "A", "119", "123"),
            ("2026-01-01", "B", "234", "449"),
            ("2026-01-02", "A", "299", "112"),
            ("2026-01-02", "B", "333", "556"),
            ("2026-01-03", "A", "447", "123"),
            ("2026-01-03", "B", "345", "448"),
        ]

    def assert_inputs_equal(self, old, new, idx):
        for block in (4, 5):  # model feature matrices
            for a, b in zip(old[block], new[block]):
                np.testing.assert_array_equal(a[idx], b[idx])
        for block in (6, 7):  # online baselines
            for key, a in old[block].items():
                np.testing.assert_array_equal(a[idx], new[block][key][idx])
        np.testing.assert_array_equal(
            old[8][idx], new[8][idx]
        )  # triple-rate estimation

    def test_valid_universe_and_startup(self):
        self.assertEqual(len(DP), 90)
        self.assertEqual(len(set(DP)), 90)
        for p in DP:
            self.assertEqual(len(set(p)), 2)
            self.assertEqual(p, "".join(sorted(p, key="1234567890".index)))
        for phase in PHASES:
            a = whole_day_arrays(self.rows, phase)
            np.testing.assert_allclose(a[6][POOL][:2], 0.25)
            np.testing.assert_allclose(a[7][POOL][:2], 1 / 90)
            np.testing.assert_allclose(a[7][POOL].sum(axis=1), 1)

    def test_same_day_outcomes_not_visible_except_own_declared_open(self):
        mutated = list(self.rows)
        mutated[2] = ("2026-01-02", "A", "234", "678")
        for phase in PHASES:
            old = whole_day_arrays(self.rows, phase)
            new = whole_day_arrays(mutated, phase)
            idx = [0, 1, 3] if phase == "close_after_open" else [0, 1, 2, 3]
            self.assert_inputs_equal(old, new, idx)
            if phase == "close_after_open":
                self.assertFalse(np.array_equal(old[5][2][2], new[5][2][2]))

    def test_close_outcomes_do_not_affect_close_features_same_day(self):
        mutated = list(self.rows)
        mutated[2] = ("2026-01-02", "A", "299", "678")
        old = whole_day_arrays(self.rows, "close_after_open")
        new = whole_day_arrays(mutated, "close_after_open")
        self.assert_inputs_equal(old, new, [0, 1, 2, 3])
        self.assertNotEqual(old[3][2], new[3][2])

    def test_rejects_older_rows_and_duplicates(self):
        for source in (
            self.rows + [self.rows[0]],
            [("2025-12-31", "A", "119", "123"), *self.rows],
        ):
            with self.assertRaises(ValueError):
                whole_day_arrays(source, "open")

    def test_frozen_december_selection(self):
        month = np.array(["2026-02"] * 80 + ["2026-11"] * 80 + ["2026-12"] * 80)
        _, train, dec = np.split(np.arange(240), 3)
        y = np.ones(240, dtype=bool)
        base_brier = np.full(240, 0.2)
        alt_brier = np.full(240, 0.1)
        base_top = np.zeros(240, dtype=bool)
        alt_top = np.zeros(240, dtype=bool)
        alt_top[train] = True
        timing = {POOL: {"brier": base_brier}, "alt": {"brier": alt_brier}}
        panels = {
            POOL: {"top20": base_top, "log_loss": base_brier},
            "alt": {"top20": alt_top, "log_loss": alt_brier},
        }
        first = select_by_month(month, timing, panels, y)
        base_top[dec] = True
        alt_brier[dec] = 0.9
        self.assertEqual(first["2026-12"], ("alt", "alt"))
        self.assertEqual(select_by_month(month, timing, panels, y), first)

    def test_december_fits_do_not_read_december_labels(self):
        rng = np.random.default_rng(390)
        n = 160
        dates = np.array(["2026-11-01"] * 100 + ["2026-12-01"] * (n - 100))
        panel_features = [rng.normal(size=(n, 90, 1)) for _ in range(2)]
        panel_features.append(np.empty((n, 90, 0)))
        timing_features = [rng.normal(size=(n, 1)) for _ in range(3)]

        def forecast(target):
            occurrence = {POOL: np.full(n, 0.25)}
            panels = {POOL: np.full((n, 90), 1 / 90)}
            monthly_forecasts(
                dates,
                target >= 0,
                target,
                timing_features,
                panel_features,
                occurrence,
                panels,
            )
            return occurrence, panels

        y = rng.integers(-1, 8, size=n)
        original = forecast(y)
        y[100:] = -1
        rewritten = forecast(y)
        for a, b in zip(original, rewritten):
            for key in a:
                np.testing.assert_array_equal(a[key][100:], b[key][100:])

    def test_targets_differ_for_doubles_and_triples(self):
        y = np.array([True, False, False])
        triple = np.array([False, True, False])
        target = np.array([2, -1, -1])
        q = np.tile(np.arange(1, 91)[::-1], (3, 1))
        tim, pnl = score_rows(
            y,
            triple,
            target,
            {POOL: np.full(3, 0.25)},
            {POOL: q / q.sum(axis=1, keepdims=True)},
            np.full(3, 0.01),
        )
        np.testing.assert_array_equal(pnl[POOL]["top20"], [True, False, False])
        self.assertTrue(np.isfinite(tim[POOL]["brier"][1]))
        self.assertTrue(np.isnan(tim[POOL]["conditional_brier"][1]))


if __name__ == "__main__":
    unittest.main()
