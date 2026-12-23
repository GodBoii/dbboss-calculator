import unittest
from datetime import date, timedelta

import numpy as np
from threadpoolctl import threadpool_limits

from long_features import exhaustion, rolling_rates, rotation
from long_score import metrics, peer_fit
from score import metrics as original_metrics
from score import ridge


class LongHistoryTests(unittest.TestCase):
    def test_seasonal_month_isolation(self):
        panels = {(d, "A"): (o, "123") for d, o in [
            ("2020-12-12", "123"), ("2021-12-01", "112"), ("2022-01-02", "112"),
            ("2022-12-01", "112"), ("2022-12-12", "112"), ("2022-12-30", "112")]}
        rows = [dict(day="2022-12-12", market="A")]
        def forecast():
            return rolling_rates(rows, panels, 0)[0]
        a = forecast()
        for d in ["2022-01-02", "2022-12-01", "2022-12-12", "2022-12-30"]:
            panels[d, "A"] = ("123", "123")
        b = forecast()
        for k in a:
            if k.startswith("sameMonth"):
                np.testing.assert_equal(a[k], b[k])
        self.assertNotEqual(a["trailing1"], b["trailing1"])
        panels["2020-12-12", "A"] = ("112", "123")
        c = forecast()
        np.testing.assert_equal(c["sameMonth1"], b["sameMonth1"])
        self.assertGreater(c["sameMonth2"], b["sameMonth2"])

    def test_current_and_future_outcomes(self):
        panels, rows = {}, []
        for i in range(230):
            for m in ("A", "B Night", "C"):
                d = str(date(2019, 8, 1)+timedelta(days=i))
                panel = "112" if i % 4 == 0 else "123"
                panels[d, m] = (panel, "123")
                if i >= 180:
                    rows.append(dict(day=d, market=m, outcomes=[len(set(panel)), 3], features=[[.25], [.25]]))
        def features():
            rates, _ = rolling_rates(rows, panels, 0)
            return np.column_stack([*rates.values(), exhaustion(rows, panels, 0)[0], rotation(rows, 0)])
        old = features()
        for row in rows[60:]:
            row["outcomes"][0] = 2
            panels[row["day"], row["market"]] = ("122", "123")
        new = features()
        np.testing.assert_allclose(old[:63], new[:63])
        self.assertFalse(np.allclose(old[63:], new[63:]))

    def test_peer_reference_and_metrics(self):
        rng = np.random.default_rng(621)
        peers = rng.normal(size=(7, 350, 4))
        y = rng.binomial(1, .25, 350)
        p = rng.uniform(.15, .35, 350)
        sun = (np.arange(350)%7 == 6)[:, None]
        train = np.arange(350) < 270
        forecasts = []
        with threadpool_limits(limits=1):
            for a in peers:
                z = (a-a[train].mean(0))/np.maximum(a[train].std(0), 1e-6)
                forecasts.append(ridge(y, p, np.column_stack([sun, np.clip(z, -4, 4)]),
                                       [30]+[2500]*4, train, ~train))
            np.testing.assert_allclose(peer_fit(peers, sun, y, p, train, ~train),
                                       np.mean(forecasts, axis=0), atol=1e-12, rtol=0)
        days = np.arange(350)//11
        p = p.round(1)
        expected = original_metrics(days, y, p)
        for k, v in metrics(days, y, p).items():
            self.assertAlmostEqual(v, expected[k])


if __name__ == "__main__":
    unittest.main()
