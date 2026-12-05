"""Require matching model inputs before comparing after-Open live scores."""

import runpy
import unittest
from pathlib import Path


MODEL = runpy.run_path(str(Path(__file__).with_name("score-sutta-top5-preopen-cohorts.py")))


class MatchedAfterOpenTest(unittest.TestCase):
    def test_series_totals_keep_pending_draws_and_reject_mixed_protocols(self) -> None:
        opened = {"n": 1, "pending": 2, "baseline_hits": 0, "candidate_hits": 1, "wins": 1, "losses": 0}
        closed = {"compared": 1, "pending": 1, "v2Hits": 1, "appPoolHits": 0, "researchPoolHits": 1, "unmatched": []}
        first = {"date": "2026-12-05", "chart_captured_at": "capture", "protocols": {"original": "fixed"},
                 "open_blend": {"open": opened}, "paired_close_pools": closed}
        later = {**first, "date": "2026-12-06"}
        totals = MODEL["series_totals"]([first, later])
        self.assertEqual(totals["open"]["pending"], 4)
        self.assertEqual(totals["open"]["candidate_hits"], 2)
        self.assertEqual(totals["close_before_open"]["compared"], 2)
        self.assertEqual(totals["close_after_open"]["n"], 0)
        for changed in (first, {**later, "protocols": {}}, {**later, "chart_captured_at": "different"}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                MODEL["series_totals"]([first, changed])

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
