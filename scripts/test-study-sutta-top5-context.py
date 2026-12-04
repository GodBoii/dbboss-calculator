"""Exercise the causal boundaries and optimizer of the contextual Sutta study."""

import gzip
import runpy
import tempfile
import unittest
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import check_grad


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
TRANSFER = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-transfer.py")))
RNG = np.random.default_rng(32)


class ContextStudyTest(unittest.TestCase):
    def test_conditional_logit_gradient(self) -> None:
        features = RNG.normal(size=(30, 10, 4))
        labels = RNG.integers(10, size=30)
        anchor = RNG.normal(size=(30, 10))
        args = features, labels, anchor, 0.1
        loss = CONTEXT["loss"]
        error = check_grad(lambda w: loss(w, *args)[0], lambda w: loss(w, *args)[1], np.zeros(4))
        self.assertLess(error, 1e-6)

    def test_same_week_labels_do_not_change_predictions(self) -> None:
        rows = [{"date": day} for day in ("2026-07-06", "2026-07-13", "2026-07-20") for _ in range(250)]
        features = RNG.normal(size=(len(rows), 10, 4))
        labels = RNG.integers(10, size=len(rows))
        predict = CONTEXT["predict_epochs"]
        first = predict(rows, features, labels, 0.1, 0.2)
        labels[250:500] = (labels[250:500] + 1) % 10
        second = predict(rows, features, labels, 0.1, 0.2)
        np.testing.assert_array_equal(first[250:500], second[250:500])
        self.assertFalse(np.array_equal(first[500:], second[500:]))

    def test_target_and_future_chart_outcomes_never_enter_features(self) -> None:
        iso = "2026-09-01"
        day = date.fromisoformat(iso).toordinal()
        raw = np.array([(d, d % 10, (d + 3) % 10) for d in range(day - 200, day + 2)])
        digits = [[d, 0.1] for d in range(10)]
        row = {"date": iso, "market": "Example", "actual": [0, 4],
               "v2": [digits] * 3, "native": [digits] * 2}
        feature = CONTEXT["choice_features"]
        transitions = CONTEXT["STUDY"]["pooled_transitions"]
        charts = {"Example": raw}
        first = feature(row, 1, charts, raw, transitions(charts))
        raw[-2:, 1:] = 9
        row["actual"] = [9, 1]
        second = feature(row, 1, charts, raw, transitions(charts))
        np.testing.assert_array_equal(first, second)

    def test_archive_requires_exact_panel_identity_and_valid_jodi(self) -> None:
        days = [f"2025-01-{d:02}" for d in range(1, 22)]
        rows = [{"resultDate": day, "panOpen": "147", "panClose": "348",
                 "bracket": "25" if i < 20 else "24"} for i, day in enumerate(days)]
        payload = {"markets": {"Example": rows}}
        with tempfile.TemporaryDirectory() as location:
            source = Path(location) / "chart.csv.gz"
            with gzip.open(source, "wt", encoding="utf-8") as data:
                data.write("date,market,open,close\n")
                for day in days:
                    data.write(f"{day},Example,147,348\n")
            archive, audit = TRANSFER["verified_archive"](payload, source)
            self.assertEqual(len(archive["Example"]), 20)
            self.assertEqual(audit["Example"]["overlap_matches"], 20)
            # Same Sutta as 147, different complete panel.
            rows[-2]["panOpen"] = "129"
            with self.assertRaises(ValueError):
                TRANSFER["verified_archive"](payload, source)


if __name__ == "__main__":
    unittest.main()
