"""Check the prospective after-Open cohort keeps its registered opening panel."""

import runpy
import unittest
from pathlib import Path


MODEL = runpy.run_path(str(Path(__file__).with_name("forward-sutta-close-update.py")))


class ForwardCloseUpdateTest(unittest.TestCase):
    def test_close_score_excludes_an_open_correction(self) -> None:
        row = {"market": "Example", "date": "2026-12-05", "cutoff": "2026-12-05T07:00:00Z",
               "channel": "close_known", "openPanel": "147",
               "baseline": [0, 1, 2, 3, 4], "candidate": [5, 6, 7, 8, 9]}
        registry = {"protocol": MODEL["protocol"](), "capturedAt": "2026-12-05T06:10:00Z",
                    "recordedAt": "2026-12-05T06:10:01Z", "forecasts": [row]}
        score = MODEL["score"]
        matched = score([registry], {"Example": [["2026-12-05", "147", "348"]]})
        self.assertEqual(matched["close_known"]["wins"], 1)
        corrected = score([registry], {"Example": [["2026-12-05", "129", "348"]]})
        self.assertEqual(corrected["close_known"]["n"], 0)
        self.assertEqual(len(corrected["exclusions"]), 1)


if __name__ == "__main__":
    unittest.main()
