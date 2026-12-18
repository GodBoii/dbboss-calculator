"""Protect chronological scoring and both recorded December cohorts."""
import unittest

from check_sutta_december_experts import SNAPSHOT, check_ledgers, replay, shuffle_control
from sutta_december_experts import walk
from sutta_december_shadow import load_charts


class ExpertTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rows = replay()

    def test_frozen_lists_and_pick_budgets(self) -> None:
        check_ledgers(self.rows)
        for row in self.rows:
            for i in "12":
                guard = row["guard" + i]
                self.assertLessEqual(len(set(guard) - set(row["v" + i])), 1)
                for picks in (guard, row["hedge" + i]):
                    self.assertEqual(len(picks), 5)
                    self.assertEqual(len(set(picks)), 5)

    def test_pre_open_has_no_same_day_dependency(self) -> None:
        day = "2026-12-16"
        charts = load_charts(SNAPSHOT)
        for history in charts.values():
            for date in list(history):
                if date >= day:
                    del history[date]
        rows = [r for r in self.rows if r["date"] <= day and r["phase"] != "adjusted"]
        inputs = [{k: v for k, v in r.items() if k in ("market", "date", "phase", "v1", "v2", "actual")}
                  for r in reversed(rows)]
        for r in inputs:
            if r["date"] == day:
                r["actual"] = ""
        for expected, result in zip(rows, walk(charts, inputs), strict=True):
            for key in ("hedge1", "hedge2", "guard1", "guard2"):
                self.assertEqual(expected[key], result[key])

    def test_close_control_and_missing_data(self) -> None:
        self.assertEqual(shuffle_control(self.rows, 100)[0], 5)
        with self.assertRaises(ValueError):
            shuffle_control([r for r in self.rows if r["market"] != "Madhur Night"], 100)


if __name__ == "__main__":
    unittest.main()
