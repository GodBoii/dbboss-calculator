"""Compare JavaScript predictions with the selected Python models panel by panel."""

import argparse
import json
from pathlib import Path

import numpy as np

from top40_learned_cutoff import inputs, shortlist


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("calibration", type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    frozen = json.loads(args.calibration.read_text(encoding="utf-8"))
    with args.ledger.open(encoding="utf-8-sig") as source:
        next(source)
        events = [json.loads(line) for line in source if line.strip()]
    assert events, "Pass a nonempty production replay"
    for channel in ("open", "known"):
        recipe = frozen[channel]["selected"]
        keep = recipe["keep"]
        for event in events:
            x, eligible, base, _ = inputs(event, channel)
            eligible[base[:keep]] = False
            anchor = np.zeros(len(eligible))
            anchor[base] = np.arange(40, 0, -1) / 40
            scores = anchor + recipe["strength"] * (x @ np.array(recipe["weights"]))
            expected = shortlist(scores[None, :], eligible[None, :], base[None, :], keep)[0]
            observed = event[channel]["experts"]["learnedCutoff40"]
            np.testing.assert_array_equal(observed, expected, err_msg=f"{event['market']}/{event['date']}/{channel}")
    print(f"Exact panel and order parity on {len(events) * 2} forecasts")


if __name__ == "__main__":
    main()
