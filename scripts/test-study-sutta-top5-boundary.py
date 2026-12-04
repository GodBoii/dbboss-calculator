"""Test the one-pick limit and feedback timing of boundary specialists."""

import copy
import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


BOUNDARY = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-boundary.py")))


class BoundaryStudyTest(unittest.TestCase):
    def test_swap_keeps_first_four_and_ten_unique_ranks(self) -> None:
        scores = np.arange(10, 0, -1)
        updated = BOUNDARY["swap_policy"](scores, [0, 1, 2, 3, 4], 9)
        self.assertEqual(BOUNDARY["STUDY"]["top_five"](updated), [0, 1, 2, 3, 9])
        np.testing.assert_array_equal(np.sort(updated), np.sort(scores))
        np.testing.assert_array_equal(scores, np.arange(10, 0, -1))

    def test_same_day_labels_cannot_drive_market_or_pooled_route(self) -> None:
        day = date(2026, 8, 1).toordinal()
        dates = np.arange(day - 230, day + 2)
        digits = [[d, 0.1] for d in range(10)]
        charts = {
            "A": np.column_stack((dates, dates % 10, (dates + 4) % 10)),
            "B": np.column_stack((dates, (dates + 1) % 10, (dates + 3) % 10)),
        }
        rows = [{"market": market, "date": date.fromordinal(past).isoformat(), "actual": [9, 4],
                 "v2": [digits] * 3, "native": [digits[::-1]] * 2}
                for past in range(day - 40, day + 1) for market in charts]
        before = BOUNDARY["online_choices"](rows, 0, charts)
        revised = copy.deepcopy(rows)
        revised[-2]["actual"] = [4, 9]
        after = BOUNDARY["online_choices"](revised, 0, charts)
        for name in ("pooled_guard", "local_guard"):
            np.testing.assert_array_equal(before[name], after[name])
        self.assertTrue(np.any(before["pooled_guard"][-1] != before["pooled_guard"][0]))


if __name__ == "__main__":
    unittest.main()
