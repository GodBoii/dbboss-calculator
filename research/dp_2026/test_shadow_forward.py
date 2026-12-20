import unittest
from datetime import date, timedelta

from research.dp_2026 import shadow_forward as s


class ShadowTests(unittest.TestCase):
    def setUp(self):
        self.issue = s.timestamp("2026-12-20T09:00:00+05:30")
        self.day = "2026-12-20"
        self.market = "Kalyan"
        self.history = {
            "captured_at": "2026-12-20T08:50:00+05:30",
            "source": "synthetic-source",
            "charts": {self.market: [["2026-12-19", "123", "114"]]},
        }
        self.schedule = {
            "day": self.day,
            "market": self.market,
            "status": "confirmed",
            "open_cutoff": self.day + "T11:00:00+05:30",
            "close_cutoff": self.day + "T12:00:00+05:30",
            "verified_at": "2026-12-20T08:55:00+05:30",
            "source": "synthetic-calendar",
        }
        self.manifest = {
            "history": self.history,
            "slots": [self.schedule],
            "observations": [],
        }

    def observation(self, time, panel="114", side="close"):
        return {
            "day": self.day,
            "market": self.market,
            "side": side,
            "panel": panel,
            "observed_at": time,
            "source": "synthetic-result",
        }

    def batch(self, phase="close_before_open"):
        _, slots, excluded = s.schedule_slots(self.manifest, self.issue)
        chosen = next(x for x in slots if x["phase"] == phase)
        forecast = {
            **chosen,
            "probability_dp": {"expanding_pool": 0.25, "frozen_candidate": 0.3},
            "exact_top20": {
                "expanding_pool": list(s.model.DP[-20:]),
                "frozen_candidate": list(s.model.DP[:20]),
            },
        }
        return s.create_batch(
            self.manifest, self.issue, [forecast], self.issue, excluded
        )

    def test_pre_open_and_close_require_separate_issue_windows(self):
        _, slots, _ = s.schedule_slots(self.manifest, self.issue)
        self.assertEqual({x["phase"] for x in slots}, {"open", "close_before_open"})
        for x in slots:
            self.assertEqual(
                s.timestamp(x["cutoff"]), s.timestamp(self.schedule["open_cutoff"])
            )
        self.manifest["observations"].append(
            self.observation(self.day + "T11:03:00+05:30", side="open")
        )
        at = s.timestamp(self.day + "T11:15:00+05:30")
        self.history["captured_at"] = self.day + "T11:10:00+05:30"
        _, slots, _ = s.schedule_slots(self.manifest, at)
        self.assertEqual([x["phase"] for x in slots], ["close_after_open"])
        self.assertEqual(slots[0]["declared_open"]["panel"], "114")

    def test_registration_refuses_known_target_and_cutoff(self):
        self.history["charts"][self.market].append([self.day, "123", "114"])
        _, slots, rejected = s.schedule_slots(self.manifest, self.issue)
        self.assertFalse(slots)
        self.assertIn("already_completed_in_chart", rejected[0])
        self.history["charts"][self.market].pop()
        at = s.timestamp(self.day + "T10:50:00+05:30")
        self.history["captured_at"] = (at - timedelta(minutes=1)).isoformat()
        _, slots, rejected = s.schedule_slots(self.manifest, at)
        self.assertFalse(slots)
        self.assertIn("guard_passed_or_declared_open_unverified", rejected[0])

    def test_wrong_timestamp_bad_or_stale_history_refused(self):
        self.history["captured_at"] = "2026-12-20T08:50:00"
        with self.assertRaisesRegex(ValueError, "numeric offset"):
            s.schedule_slots(self.manifest, self.issue)
        self.history["captured_at"] = "2026-12-17T08:50:00+05:30"
        with self.assertRaisesRegex(ValueError, "stale"):
            s.schedule_slots(self.manifest, self.issue)

    def test_missing_and_late_are_not_misses(self):
        batch = self.batch()
        phase = "close_before_open"
        t = s.timestamp(self.day + "T12:30:00+05:30")
        a = s.score_batches([batch], [], t)[phase]
        self.assertEqual(a["states"], {"pending_result": 1})
        t += timedelta(days=3)
        b = s.score_batches([batch], [], t)[phase]
        self.assertEqual(b["states"], {"missing_result": 1})
        c = s.score_batches(
            [batch], [self.observation("2026-12-23T12:15:00+05:30")], t
        )[phase]
        self.assertEqual(c["states"], {"late_result": 1})
        self.assertEqual(c["paired_outcomes"], 0)
        self.assertFalse(c["timing"])

    def test_normal_result_scores_with_separate_denominators(self):
        batch = self.batch()
        t = s.timestamp(self.day + "T12:30:00+05:30")
        outcome = self.observation(self.day + "T12:15:00+05:30")
        result = s.score_batches([batch], [outcome], t)["close_before_open"]
        self.assertEqual(result["states"], {"scored": 1})
        self.assertEqual(result["actual_dp"], 1)
        self.assertAlmostEqual(result["timing"]["frozen_candidate"]["brier"], 0.49)
        self.assertEqual(result["patte"]["frozen_candidate"]["hits"], 1)
        self.assertEqual(result["patte"]["expanding_pool"]["hits"], 0)
        self.assertFalse(result["ready_for_paired_week_audit"])
        with self.assertRaisesRegex(ValueError, "Duplicate registration"):
            s.score_batches([batch, batch], [outcome], t)
        batch["forecasts"][0]["probability_dp"]["frozen_candidate"] = 0.1
        with self.assertRaisesRegex(ValueError, "checksum"):
            s.score_batches([batch], [outcome], t)

    def test_early_result_invalidates_scoring(self):
        batch = self.batch()
        early_open = self.observation(self.day + "T08:59:00+05:30", side="open")
        result = s.score_batches([batch], [early_open], self.issue)["close_before_open"]
        self.assertEqual(result["states"], {"open_already_available": 1})

    def test_actual_model_build_keeps_2027_labels_out_of_2026_training(self):
        start = date(2026, 1, 1)
        last = date(2026, 12, 31)
        d = start
        history = {}
        while d <= last:
            i = (d - start).days
            opened = s.model.DP[i % 90] if i % 3 == 0 else "123"
            closed = s.model.DP[(i * 13) % 90] if i % 4 == 0 else "126"
            history[(d.isoformat(), self.market)] = opened, closed
            d += timedelta(days=1)
        slot = {
            "day": "2027-01-01",
            "market": self.market,
            "phase": "close_before_open",
            "declared_open": None,
        }
        query = [slot]
        baseline = s.build_forecasts(history, query)
        history[("2027-01-01", self.market)] = "114", "449"
        # Existing observations for the target date cannot change its feature vector.
        self.assertEqual(s.build_forecasts(history, query), baseline)
        self.assertEqual(len(baseline[0]["exact_top20"]["frozen_candidate"]), 20)


if __name__ == "__main__":
    unittest.main()
