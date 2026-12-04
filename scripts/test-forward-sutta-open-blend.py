"""Verify that live Open results are scored against their own frozen protocol."""

import runpy
import unittest
from pathlib import Path


MODEL = runpy.run_path(str(Path(__file__).with_name("forward-sutta-open-blend.py")))


class OpenBlendTest(unittest.TestCase):
    def test_pending_draw_and_later_outcome_share_the_same_registered_picks(self) -> None:
        row = {"market": "Example", "date": "2026-12-05", "cutoff": "2026-12-05T06:00:00Z",
               "channel": "open", "baseline": [0, 1, 2, 3, 4], "candidate": [5, 6, 7, 8, 9]}
        registry = {"protocol": MODEL["protocol"](), "capturedAt": "2026-12-05T05:00:00Z",
                    "recordedAt": "2026-12-05T05:00:01Z", "forecasts": [row]}
        score = MODEL["score"]
        self.assertEqual(score([registry], {})["open"]["pending"], 1)
        result = score([registry], {"Example": [["2026-12-05", "348", ""]]})["open"]
        self.assertEqual((result["n"], result["wins"], result["losses"]), (1, 1, 0))
        row["channel"] = "close_pre"
        with self.assertRaises(ValueError):
            score([registry], {})


if __name__ == "__main__":
    unittest.main()
