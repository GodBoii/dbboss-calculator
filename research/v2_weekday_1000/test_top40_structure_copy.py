import unittest

import numpy as np

from top40_structure_copy import earlier_features


class StructureCopyTest(unittest.TestCase):
    def test_structure_uses_neither_target_nor_future_chart_rows(self):
        day = 250
        dates = np.arange(1, 260)
        chart = np.column_stack((dates, dates % 7, dates % 220, (dates + 3) % 220))
        source = {"A": chart, "B": chart.copy()}
        revised = {market: rows.copy() for market, rows in source.items()}
        for rows in revised.values():
            rows[rows[:, 0] >= day, 2:] = 0
        for opened in (None, 20):
            np.testing.assert_array_equal(earlier_features(source, "A", day, opened), earlier_features(revised, "A", day, opened))
        self.assertIsNone(earlier_features(source, "A", 2, None))


if __name__ == "__main__":
    unittest.main()
