"""Verify cross-market offsets use previous dates and detect a planted link."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


STUDY = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-cross-market.py")))


class CrossMarketStudyTest(unittest.TestCase):
    def test_constant_marginals_do_not_create_an_offset_effect(self) -> None:
        observed = np.full(100, 5)
        np.testing.assert_array_equal(STUDY["offset_effect"](observed, observed), np.zeros(10))

    def test_latest_source_is_previous_date_and_target_label_is_excluded(self) -> None:
        day = date(2026, 8, 1).toordinal()
        rng = np.random.default_rng(93)
        dates = np.arange(day - 250, day + 2)
        source = rng.integers(0, 10, len(dates))
        target = (np.roll(source, 1) + 3) % 10
        charts = {
            "Forecast": np.column_stack((dates, target, target)),
            "Reference": np.column_stack((dates, source, source)),
        }
        rows = [{"market": "Forecast", "date": date.fromordinal(day).isoformat()}]
        evaluate = STUDY["cross_market_scores"]
        expected, strongest = evaluate(charts, rows)
        self.assertEqual(int(expected[0, 0].argmax()), int(target[-2]))
        self.assertEqual(int(strongest[0, 0].argmax()), int(target[-2]))
        for chart in charts.values():
            chart[-2:, 1:] = 4
        unchanged, unchanged_strongest = evaluate(charts, rows)
        np.testing.assert_array_equal(expected, unchanged)
        np.testing.assert_array_equal(strongest, unchanged_strongest)

        # A replay can extend beyond the source chart without fabricating a prior result.
        rows[0]["date"] = date.fromordinal(day + 3).isoformat()
        no_signal, no_source = evaluate(charts, rows)
        np.testing.assert_array_equal(no_signal, np.zeros((1, 2, 10)))
        np.testing.assert_array_equal(no_source, np.zeros((1, 2, 10)))


if __name__ == "__main__":
    unittest.main()
