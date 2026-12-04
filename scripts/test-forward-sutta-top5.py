"""Verify prospective scoring only counts registered, eligible outcomes."""

import copy
import runpy
import unittest
from pathlib import Path


FORWARD = runpy.run_path(str(Path(__file__).with_name("forward-sutta-top5.py")))


class SuttaForwardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.registry = {
            "protocol": FORWARD["protocol"](),
            "capturedAt": "2026-12-04T10:00:00.000Z",
            "recordedAt": "2026-12-04T10:00:01Z",
            "forecasts": [{
                "market": "Example", "date": "2026-12-04", "channel": "close_known",
                "cutoff": "2026-12-04T10:10:00.000Z", "openPanel": "147",
                "baseline": [0, 1, 2, 3, 4], "candidate": [5, 6, 7, 8, 9],
            }],
        }

    def test_matched_result_and_missing_result(self) -> None:
        reports = FORWARD["score"]([self.registry], {"Example": [["2026-12-04", "147", "348"]]})
        endpoint = reports["channels"]["close_known"]
        self.assertEqual((endpoint["n"], endpoint["wins"], endpoint["losses"]), (1, 1, 0))
        reports = FORWARD["score"]([self.registry], {"Example": [["2026-12-04", "147", ""]]})
        self.assertEqual(reports["channels"]["close_known"]["pending"], 1)

    def test_corrected_open_keeps_known_forecast_out_of_the_denominator(self) -> None:
        reports = FORWARD["score"]([self.registry], {"Example": [["2026-12-04", "159", "348"]]})
        self.assertEqual(reports["channels"]["close_known"]["n"], 0)
        self.assertEqual(len(reports["exclusions"]), 1)

    def test_rejects_late_duplicate_and_mixed_protocol_rows(self) -> None:
        with self.assertRaises(ValueError):
            FORWARD["score"]([self.registry, self.registry], {})
        other = copy.deepcopy(self.registry)
        other["protocol"]["algorithmSha256"] = "other version"
        with self.assertRaises(ValueError):
            FORWARD["score"]([self.registry, other], {})
        self.registry["recordedAt"] = self.registry["forecasts"][0]["cutoff"]
        with self.assertRaises(ValueError):
            FORWARD["score"]([self.registry], {})

    def test_close_blend_registry_scores_only_its_frozen_channel(self) -> None:
        self.registry["protocol"] = FORWARD["protocol"](True)
        row = self.registry["forecasts"][0]
        with self.assertRaisesRegex(ValueError, "Unexpected channel"):
            FORWARD["score"]([self.registry], {})
        row["channel"] = "close_pre"
        row["openPanel"] = None
        report = FORWARD["score"]([self.registry], {"Example": [["2026-12-04", "147", "348"]]})
        self.assertEqual(list(report["channels"]), ["close_pre"])
        self.assertEqual(report["channels"]["close_pre"]["wins"], 1)


if __name__ == "__main__":
    unittest.main()
