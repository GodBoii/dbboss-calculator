"""Exercise the timing of the after-Open Close likelihood update."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-close-update.py")))


class CloseUpdateTest(unittest.TestCase):
    def test_known_open_can_change_lift_without_reading_target_close(self) -> None:
        day = date(2026, 11, 1).toordinal()
        dates = np.arange(day - 360, day + 2)
        opened = dates % 2
        history = np.column_stack((dates, opened, opened + 5))
        charts = {"Example": history}
        row = {"date": "2026-11-01", "actual": [0, 5]}
        predict = MODEL["open_lift"]
        original = predict(charts, [row])
        history[-2:, 2] = 9
        row["actual"][1] = 9
        np.testing.assert_array_equal(predict(charts, [row]), original)
        row["actual"][0] = 1
        self.assertEqual(int(original[0].argmax()), 5)
        self.assertEqual(int(predict(charts, [row])[0].argmax()), 6)


if __name__ == "__main__":
    unittest.main()
