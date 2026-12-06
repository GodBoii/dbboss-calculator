"""Check that only established non-operating days can be skipped for capture."""

import runpy
import unittest
from datetime import date, timedelta
from pathlib import Path


COMPLETE = runpy.run_path(str(Path(__file__).with_name("register-sutta-top5-cohorts.py")))["completed_schedule"]


class CaptureCalendarTest(unittest.TestCase):
    def test_sunday_closure_does_not_exclude_a_complete_saturday_market(self) -> None:
        sunday = date(2026, 12, 6)
        history = [[day.isoformat(), "147", "348"] for offset in range(1, 85)
                   if (day := sunday - timedelta(days=offset)).weekday() != 6]
        self.assertTrue(COMPLETE(history, sunday.isoformat()))
        self.assertFalse(COMPLETE(history[1:], sunday.isoformat()))
        self.assertFalse(COMPLETE(history + [[sunday.isoformat(), "147", ""]], sunday.isoformat()))
        self.assertFalse(COMPLETE(history[:20], sunday.isoformat()))
        self.assertFalse(COMPLETE(history + [["2026-11-29", "147", "348"]], sunday.isoformat()))
        self.assertTrue(COMPLETE(history + [[sunday.isoformat(), "147", "348"]], sunday.isoformat()))


if __name__ == "__main__":
    unittest.main()
