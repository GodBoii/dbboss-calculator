"""Enforce exact coverage and outcome identity in finalist replay windows."""

import gzip
import runpy
import tempfile
import unittest
from pathlib import Path


VERIFY = runpy.run_path(str(Path(__file__).with_name("verify-sutta-top5-finalists-2025.py")))["verify"]


class FinalistReplayTest(unittest.TestCase):
    def test_missing_duplicate_and_mismatched_rows_fail_before_scoring(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            chart = Path(directory) / "chart.csv.gz"
            with gzip.open(chart, "wt", encoding="utf-8") as stream:
                stream.write("date,market,open,close\n2025-01-01,Example,147,348\n")
            correct = {"market": "Example", "date": "2025-01-01", "actual": [2, 5]}
            for replay in ([], [correct, correct], [{**correct, "actual": [2, 6]}]):
                with self.subTest(replay=replay), self.assertRaisesRegex(ValueError, "matching outcomes"):
                    VERIFY(chart, replay, "2025-01-01", "2025-01-01")
            with self.assertRaisesRegex(ValueError, "No chart outcomes"):
                VERIFY(chart, [], "2025-01-02", "2025-01-02")


if __name__ == "__main__":
    unittest.main()
