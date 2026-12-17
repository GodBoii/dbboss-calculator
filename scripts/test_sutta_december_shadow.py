"""Regression checks for date isolation and the actual frozen night cohort."""
import json
import unittest
from pathlib import Path

from sutta_december_shadow import DAY, NIGHT, predict


def entry(day: int, market: str, phase: str = "open") -> dict[str, str]:
    return dict(market=market, date=f"2026-12-{day:02}", phase=phase, v1="0123456789",
                v2="9876543210", before1="0123456789", before2="9876543210")


class DecemberTests(unittest.TestCase):
    def setUp(self) -> None:
        self.charts = {m: {f"2026-12-{d:02}": ("123", "456") for d in range(1, 6)}
                       for m in DAY | NIGHT}
        self.rows = [entry(d, m, p) for d in range(1, 5) for m in sorted(DAY | NIGHT)
                     for p in ("open", "close", "adjusted")]

    def test_target_night_and_future_do_not_change_predictions(self) -> None:
        expected = predict(self.charts, self.rows)
        for market in DAY | NIGHT:
            self.charts[market]["2026-12-05"] = ("000", "999")
        for market in NIGHT:
            self.charts[market]["2026-12-04"] = ("000", "999")
        actual = predict(self.charts, self.rows[::-1])
        for a, b in zip(expected, actual, strict=True):
            if a["phase"] == "adjusted" and a["date"] == "2026-12-04":
                continue
            a.pop("actual")
            b.pop("actual")
            self.assertEqual(a, b)

    def test_day_models_and_adjusted_close_cannot_see_current_close(self) -> None:
        expected = predict(self.charts, self.rows)
        for m in DAY | NIGHT:
            self.charts[m]["2026-12-04"] = ("123", "000")
        for a, b in zip(expected, predict(self.charts, self.rows), strict=True):
            if a["market"] in DAY:
                a.pop("actual")
                b.pop("actual")
                self.assertEqual(a, b)

    def test_duplicate_and_bad_ranking_rejected(self) -> None:
        with self.assertRaises(ValueError):
            predict(self.charts, self.rows * 2)
        with self.assertRaises(ValueError):
            predict(self.charts, [dict(self.rows[0], v1="0012345678")])

    def test_frozen_night_contract(self) -> None:
        path = Path(__file__).resolve().parents[1] / "backtest_reports/2026-12-17-sutta-night.jsonl"
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(rows), 14)
        self.assertEqual({(r["market"], r["phase"]) for r in rows},
                         {(m, p) for m in NIGHT for p in ("open", "close")})
        for row in rows:
            self.assertEqual(row["actual"], "")
            for i in "12":
                base, shadow = row["v" + i], row["shadow" + i]
                self.assertEqual(base[:3], shadow[:3])
                self.assertEqual(len(set(shadow)), 5)
                self.assertLessEqual(len(set(shadow) - set(base)), 1)


if __name__ == "__main__":
    unittest.main()
