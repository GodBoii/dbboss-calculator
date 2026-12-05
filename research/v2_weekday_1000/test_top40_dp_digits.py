import unittest

import numpy as np

from study import INDEX
from top40_dp_digits import double_counts, double_scores


class DoubleDigitTest(unittest.TestCase):
    def test_the_repeated_and_single_digit_are_ordered(self) -> None:
        counts = double_counts(np.array([INDEX["112"], INDEX["122"], INDEX["112"], INDEX["123"]]))
        self.assertEqual(counts[1, 2], 2)
        self.assertEqual(counts[2, 1], 1)
        self.assertEqual(counts.sum(), 3)

    def test_target_and_future_rows_do_not_change_the_fit(self) -> None:
        panel = INDEX["112"]
        records = np.array([[100, 0, panel, panel], [101, 1, panel, panel], [102, 2, panel, panel]])
        chart = {"A": records, "B": records.copy()}
        before = double_scores(chart, "A", 101, panel, 90)
        for rows in chart.values():
            rows[rows[:, 0] >= 101, 2:] = INDEX["122"]
        np.testing.assert_array_equal(double_scores(chart, "A", 101, panel, 90), before)


if __name__ == "__main__":
    unittest.main()
