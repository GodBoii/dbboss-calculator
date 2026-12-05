"""Require matching model inputs before comparing after-Open live scores."""

import runpy
import unittest
from pathlib import Path


MODEL = runpy.run_path(str(Path(__file__).with_name("score-sutta-top5-preopen-cohorts.py")))


class MatchedAfterOpenTest(unittest.TestCase):
    def test_excludes_wrong_open_or_baseline_and_scores_same_outcome(self) -> None:
        date = "2026-12-06"
        row = {"market": "Example", "date": date, "channel": "close_known",
               "openPanel": "147", "baseline": [0, 1, 2, 3, 4], "candidate": [5, 6, 7, 8, 9],
               "cutoff": f"{date}T07:00:00Z"}
        times = {"capturedAt": f"{date}T06:00:00Z", "recordedAt": f"{date}T06:00:01Z"}
        first = {**times, "protocol": MODEL["FORWARD"]["protocol"](), "forecasts": [row]}
        later = {**times, "protocol": MODEL["AFTER_OPEN"]["protocol"](), "forecasts": [
            {**row, "baseline": [4, 3, 2, 1, 0], "candidate": [0, 1, 2, 3, 4]}]}
        charts = {"Example": [[date, "147", "348"]]}
        score = MODEL["matched_after_open"]
        matched = score([first], [later], charts, date)
        self.assertEqual((matched["matched"], matched["first"]["candidate_hits"], matched["finalist"]["candidate_hits"]),
                         (1, 1, 0))
        later["forecasts"][0]["openPanel"] = "129"
        self.assertEqual(score([first], [later], charts, date)["unmatched"], [("Example", date)])
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            score([first], [later], charts, "2026-12-05")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            score([first, first], [later], charts, date)


if __name__ == "__main__":
    unittest.main()
