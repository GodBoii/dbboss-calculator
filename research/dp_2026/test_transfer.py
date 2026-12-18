import unittest

import numpy as np

from research.dp_2026.transfer import base, experts, filter_rows, votes


class TransferTests(unittest.TestCase):
    def test_year_filter_before_history(self):
        rows = filter_rows(
            [
                {
                    "Sridevi": [
                        ("2025-12-31", "112", "122"),
                        ("2026-01-01", "345", "456"),
                        ("2026-12-18", "110", "440"),
                    ]
                }
            ]
        )
        frame, x = base.features(rows)
        self.assertEqual(len(frame), 2)
        self.assertFalse(experts(frame).any())
        np.testing.assert_allclose(x[0, :, 0], np.log(5))

    def test_archive_conflicts(self):
        data = {"Sridevi": [("2026-01-01", "112", "123")]}
        self.assertEqual(len(filter_rows([data, data])), 1)
        with self.assertRaises(ValueError):
            filter_rows([data, {"Sridevi": [("2026-01-01", "112", "113")]}])

    def test_same_day_and_future_isolation(self):
        def run(panel):
            frame, _ = base.features(
                [
                    ("2026-04-01", "Sridevi", "100", panel),
                    ("2026-04-01", "Madhur Day", "122", "123"),
                    ("2026-04-02", "Sridevi", "233", "456"),
                ]
            )
            signals = experts(frame)
            prior = np.random.default_rng(5).random((len(frame), 10))
            return signals, votes(frame, signals, prior)

        x, p = run("112")
        y, q = run("123")
        np.testing.assert_array_equal(x[:4], y[:4])
        self.assertFalse(np.array_equal(x[5], y[5]))
        for key in p:
            np.testing.assert_array_equal(p[key][:4], q[key][:4])

    def test_flat_signals_retain_original_digit(self):
        frame, _ = base.features([("2026-01-01", "Sridevi", "100", "200")])
        for pick in votes(frame, experts(frame), np.eye(10)[[9, 0]]).values():
            np.testing.assert_array_equal(pick, [9, 0])
