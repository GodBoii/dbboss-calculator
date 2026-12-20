"""Local-only DP shadow registration. Never sends picks or contacts a provider."""

import argparse
import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from research.dp_2026 import rolling_dual as model

IST = timezone(timedelta(hours=5, minutes=30))
VERSION = "dp-shadow-2026-v1"
GUARD = timedelta(minutes=10)
GRACE = timedelta(hours=48)
HISTORY_FRESH = timedelta(minutes=90)
SCHEDULE_FRESH = timedelta(hours=24)
# Proof-of-registration checksum, not a cryptographic timestamp or authentication.
HERE = Path(__file__).resolve().parent
FROZEN_TIMING = {
    "open": "logit_interactions_shrunk",
    "close_before_open": "logit_interactions:0.05",
    "close_after_open": "open_kind_shrunk",
}
FROZEN_PANELS = {
    "open": "recent_pool",
    "close_before_open": "exact_freq:0.3",
    "close_after_open": "exact_freq:0.3",
}
UNIVERSE = {
    a + b + c
    for i, a in enumerate(model.DIGITS)
    for j, b in enumerate(model.DIGITS[i:], i)
    for c in model.DIGITS[j:]
}
K = 20
EVIDENCE_DPS = 200
EVIDENCE_WEEKS = 8


def now():
    return datetime.now(timezone.utc)


def timestamp(value):
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.utcoffset() is None:
        raise ValueError("Timestamps must include UTC or a numeric offset")
    return result.astimezone(timezone.utc)


def parse_day(text):
    day = date.fromisoformat(text)
    if day.isoformat() != text or day.year not in (2026, 2027):
        raise ValueError("Expected an ISO day in 2026 or 2027")
    return day


def digest(value):
    return hashlib.sha256(
        json.dumps(
            value, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    ).hexdigest()


def identity():
    return {
        "version": VERSION,
        "timing": FROZEN_TIMING,
        "panels": FROZEN_PANELS,
        "k": K,
        "guard_minutes": int(GUARD.total_seconds() / 60),
        "result_grace_hours": int(GRACE.total_seconds() / 3600),
        "code_sha256": {
            name: hashlib.sha256((HERE / name).read_bytes()).hexdigest()
            for name in ("shadow_forward.py", "rolling_dual.py")
        },
    }


def verify_evidence(item, field, issued, ttl):
    at = timestamp(item[field])
    if not item.get("source") or at > issued or issued - at > ttl:
        raise ValueError(f"Missing, future or stale {field} evidence")
    return at


def observations(items):
    by_key = {}
    for item in items:
        day, market, side = item["day"], item["market"], item["side"]
        first_possible = datetime.combine(parse_day(day), datetime.min.time(), IST)
        at = timestamp(item["observed_at"])
        if (
            side not in ("open", "close")
            or item["panel"] not in UNIVERSE
            or not item.get("source")
            or at < first_possible
        ):
            raise ValueError("Invalid result observation")
        key = day, market, side
        earlier = by_key.get(key)
        if earlier and earlier["panel"] != item["panel"]:
            raise ValueError(f"Conflicting result observations for {key}")
        if earlier is None or at < timestamp(earlier["observed_at"]):
            by_key[key] = item
    return by_key


def schedule_slots(manifest, issued):
    history_at = verify_evidence(
        manifest["history"], "captured_at", issued, HISTORY_FRESH
    )
    history_today = history_at.astimezone(IST).date()
    chart = {}
    for market, history in manifest["history"]["charts"].items():
        for day, opened, closed in history:
            # Historical chart snapshots contain completed records only.
            d = parse_day(day)
            if (
                d.year != 2026
                or d > history_today
                or opened not in UNIVERSE
                or closed not in UNIVERSE
            ):
                raise ValueError(f"Invalid history for {market} {day}")
            if chart.setdefault((day, market), (opened, closed)) != (opened, closed):
                raise ValueError(f"Conflicting history for {market} {day}")
    obs = observations(manifest.get("observations", []))
    if any(timestamp(x["observed_at"]) > issued for x in obs.values()):
        raise ValueError("Issuer cannot use a future observation")
    slots, rejected, seen = [], [], set()
    for match in manifest["slots"]:
        day, market = match["day"], match["market"]
        d = parse_day(day)
        key = day, market
        if key in seen:
            raise ValueError("Duplicate confirmed schedule slot")
        seen.add(key)
        scheduled_open = timestamp(match["open_cutoff"])
        scheduled_close = timestamp(match["close_cutoff"])
        if (
            scheduled_open.astimezone(IST).date() != d
            or scheduled_open >= scheduled_close
            or scheduled_close - scheduled_open > timedelta(hours=12)
        ):
            raise ValueError(f"Malformed cutoff for {key}")
        verify_evidence(match, "verified_at", issued, SCHEDULE_FRESH)
        if match["status"] != "confirmed":
            rejected.append((day, market, "not_confirmed"))
            continue
        if key in chart:
            rejected.append((day, market, "already_completed_in_chart"))
            continue
        known_open = obs.get((day, market, "open"))
        known_close = obs.get((day, market, "close"))
        recent = [x for x, m in chart if m == market and x < day]
        if not recent or min(d, date(2027, 1, 1)) - parse_day(max(recent)) > timedelta(
            days=4
        ):
            rejected.append((day, market, "stale_or_missing_market_history"))
            continue
        if known_close:
            rejected.append((day, market, "close_already_observed"))
            continue

        def add(phase, cutoff, anchor=None, *, match=match):
            slots.append(
                {
                    "day": match["day"],
                    "market": match["market"],
                    "phase": phase,
                    "cutoff": cutoff.isoformat(),
                    "schedule": match,
                    "declared_open": anchor,
                }
            )

        if known_open is None and issued < scheduled_open - GUARD:
            add("open", scheduled_open)
            # These Close forecasts commit before Open rather than at the later Close cutoff.
            add("close_before_open", scheduled_open)
        elif (
            known_open
            and issued < scheduled_close - GUARD
            and scheduled_open <= timestamp(known_open["observed_at"]) <= issued
        ):
            add("close_after_open", scheduled_close, known_open)
        else:
            rejected.append((day, market, "guard_passed_or_declared_open_unverified"))
    return chart, slots, rejected


def historical_inputs(chart, target, slots):
    # A label-shaped placeholder fills the query row but is never eligible for
    # fitting or history on that date. Only the declared own Open is a feature.
    rows = [
        (day, market, *panels)
        for (day, market), panels in chart.items()
        if day < target
    ]
    queries = []
    for s in slots:
        opened = s["declared_open"]["panel"] if s["declared_open"] else "123"
        queries.append((target, s["market"], opened, "123"))
    return rows, queries


def build_forecasts(chart, slots):
    groups = {}
    for slot in slots:
        groups.setdefault((slot["day"], slot["phase"]), []).append(slot)
    output = []
    with threadpool_limits(limits=1):
        for (day, phase), same_day in sorted(groups.items()):
            rows, queries = historical_inputs(chart, day, same_day)
            dates, markets, (y, _), target, timing, rank, ps, qs, _ = (
                model.whole_day_arrays(rows, phase, query_rows=queries)
            )
            floor = np.array([x[:7] < day[:7] for x in dates])
            if floor.sum() < 100 or y[floor].sum() < 25:
                raise ValueError(
                    "Insufficient earlier monthly observations for the frozen methods"
                )
            model.monthly_forecasts(dates, y, target, timing, rank, ps, qs)
            for s in same_day:
                (i,) = np.flatnonzero((dates == day) & (markets == s["market"]))
                # Predictions are fixed before outcomes arrive. Control = no observed
                # player exposures, hence no implied game-theory edge.
                probs = {
                    "expanding_pool": float(ps[model.POOL][i]),
                    "market_weekday": float(ps["market_weekday"][i]),
                    "frozen_candidate": float(ps[FROZEN_TIMING[phase]][i]),
                    "no_exposure_negative_control": 0.25,
                }
                top = {
                    label: [
                        model.DP[j] for j in np.argsort(-qs[name][i], kind="stable")[:K]
                    ]
                    for label, name in {
                        "expanding_pool": model.POOL,
                        "market_weekday": "market_weekday_pool",
                        "frozen_candidate": FROZEN_PANELS[phase],
                        "blend": "regularized_blend",
                    }.items()
                }
                output.append({**s, "probability_dp": probs, "exact_top20": top})
    return output


def create_batch(manifest, started, forecasts, issued, excluded):
    # Revalidate after model computation, so a long run cannot miss a cutoff.
    chart, allowed, _ = schedule_slots(manifest, issued)
    issued_keys = {(s["day"], s["market"], s["phase"]) for s in allowed}
    kept = [f for f in forecasts if (f["day"], f["market"], f["phase"]) in issued_keys]
    dropped = len(forecasts) - len(kept)
    if not kept:
        raise ValueError("No admissible future forecasts; nothing registered")
    item = {
        "protocol": identity(),
        "started_at": started.isoformat(),
        "issued_at": issued.isoformat(),
        "manifest_sha256": digest(manifest),
        "history_rows_sha256": digest(
            sorted((day, market, *parts) for (day, market), parts in chart.items())
        ),
        "history_captured_at": manifest["history"]["captured_at"],
        "history_source": manifest["history"]["source"],
        "forecasts": kept,
        "excluded_market_slots": excluded,
        "expired_after_computation": dropped,
    }
    return {**item, "sha256": digest(item)}


def result_state(f, issued, found, at):
    day, market, phase = f["day"], f["market"], f["phase"]
    side = "open" if phase == "open" else "close"
    schedule = f["schedule"]
    cutoff = timestamp(f["cutoff"])
    open_time = timestamp(schedule["open_cutoff"])
    close_time = timestamp(schedule["close_cutoff"])
    boundary = open_time if side == "open" else close_time
    issue_boundary = close_time if phase == "close_after_open" else open_time
    if cutoff != issue_boundary or issued >= cutoff - GUARD:
        return "issued_at_or_after_guard", None
    before_open = found.get((day, market, "open"))
    anchor = f["declared_open"]
    if (
        phase != "close_after_open"
        and before_open
        and timestamp(before_open["observed_at"]) <= issued
    ):
        return "open_already_available", None
    if phase == "close_after_open" and (
        not anchor
        or (day, market, "open") != (anchor["day"], anchor["market"], anchor["side"])
        or not open_time <= timestamp(anchor["observed_at"]) <= issued
        or (before_open and before_open["panel"] != anchor["panel"])
    ):
        return "invalid_declared_open", None
    result = found.get((day, market, side))
    if not result:
        if at < boundary:
            return "not_due", None
        return ("pending_result" if at <= boundary + GRACE else "missing_result"), None
    observed = timestamp(result["observed_at"])
    if observed > at:
        raise ValueError("Cannot score a future observation")
    if observed <= issued or observed < boundary:
        return "result_before_verified_window", None
    if observed > boundary + GRACE:
        return "late_result", None
    return "scored", result["panel"]


def score_batches(batches, reports, at):
    found = observations(reports)
    scores, paired, seen = {}, {}, set()
    held_history = set()
    for b in batches:
        saved = {k: v for k, v in b.items() if k != "sha256"}
        if digest(saved) != b["sha256"] or b["protocol"] != identity():
            raise ValueError("Ledger checksum or frozen protocol differs")
        issued = timestamp(b["issued_at"])
        captured = timestamp(b["history_captured_at"])
        if (
            not captured <= timestamp(b["started_at"]) <= issued <= at
            or issued - captured > HISTORY_FRESH
            or not b["history_source"]
        ):
            raise ValueError(
                "Ledger issue time is inconsistent with its recorded inputs"
            )
        for f in b["forecasts"]:
            key = f["day"], f["market"], f["phase"]
            if key in seen:
                raise ValueError(f"Duplicate registration: {key}")
            seen.add(key)
            if parse_day(key[0]).year == 2027:
                held_history.add(b["history_rows_sha256"])
                if len(held_history) > 1:
                    raise ValueError(
                        "Do not mix different frozen 2026 archives in one 2027 cohort"
                    )
            if f["phase"] not in model.PHASES:
                raise ValueError("Unknown ledger phase")
            verify_evidence(f["schedule"], "verified_at", issued, SCHEDULE_FRESH)
            if (
                f["schedule"]["day"],
                f["schedule"]["market"],
                f["schedule"]["status"],
            ) != (*key[:2], "confirmed"):
                raise ValueError("Registered forecast disagrees with schedule evidence")
            states = scores.setdefault(
                key[2],
                {
                    "states": {},
                    "paired_outcomes": 0,
                    "actual_dp": 0,
                    "timing": {},
                    "patte": {},
                },
            )
            state, panel = result_state(f, issued, found, at)
            states["states"][state] = states["states"].get(state, 0) + 1
            if panel is None:
                continue
            y = int(panel in model.INDEX)
            states["paired_outcomes"] += 1
            states["actual_dp"] += y
            t, ranked = f["probability_dp"], f["exact_top20"]
            paired.setdefault(key[2], []).append(
                (
                    key[0],
                    y,
                    (t["frozen_candidate"] - y) ** 2 - (t["expanding_pool"] - y) ** 2,
                    int(panel in ranked["frozen_candidate"])
                    - int(panel in ranked["expanding_pool"]),
                )
            )
            for name, p in f["probability_dp"].items():
                if not 0 < p < 1:
                    raise ValueError("Invalid registered probability")
                m = states["timing"].setdefault(name, {"brier": 0.0, "log_loss": 0.0})
                m["brier"] += (p - y) ** 2
                m["log_loss"] -= float(np.log(p) if y else np.log1p(-p))
            for name, picks in f["exact_top20"].items():
                if (
                    len(set(picks)) != K
                    or len(picks) != K
                    or not all(x in model.INDEX for x in picks)
                ):
                    raise ValueError("Invalid registered standalone DP list")
                states["patte"][name] = states["patte"].get(name, 0) + int(
                    panel in picks
                )
    for phase, s in scores.items():
        n, dp = s["paired_outcomes"], s["actual_dp"]
        for values in s["timing"].values():
            for metric in values:
                values[metric] /= n
        s["patte"] = {
            name: {
                "hits": hits,
                "coverage": hits / dp if dp else None,
                "overall": hits / n,
            }
            for name, hits in s["patte"].items()
        }
        s["random_top20_expected_hits"] = dp * K / len(model.DP)
        pairwise_scores = paired.get(phase, [])
        week_count = len(
            {parse_day(d).isocalendar()[:2] for d, _, _, _ in pairwise_scores}
        )
        s["observed_calendar_weeks"] = week_count
        s["target_for_new_holdout"] = {
            "actual_dp": EVIDENCE_DPS,
            "weeks": EVIDENCE_WEEKS,
        }
        completed = n + sum(
            v
            for k, v in s["states"].items()
            if k not in {"scored", "not_due", "pending_result"}
        )
        s["scorable_fraction_of_resolved"] = n / completed if completed else None
        s["ready_for_paired_week_audit"] = (
            dp >= EVIDENCE_DPS and week_count >= EVIDENCE_WEEKS and n / completed >= 0.9
        )
        if s["ready_for_paired_week_audit"]:
            dates, dps, brier, rank = map(np.array, zip(*pairwise_scores))
            timing = model.paired_weeks(dates, brier, np.ones(len(dates)))
            patte = model.paired_weeks(dates, rank, dps)
            s["paired_candidate_minus_pool"] = {
                "brier": timing,
                "conditional_top20": patte,
            }
            s["qualifies_for_model_review"] = {
                "timing": timing["difference"] <= -model.BARRIER["brier"]
                and timing["ci95"][1] < 0
                and s["timing"]["frozen_candidate"]["log_loss"]
                <= s["timing"]["expanding_pool"]["log_loss"],
                "patte": patte["difference"] >= model.BARRIER["conditional_top20"]
                and patte["ci95"][0] > 0,
            }
    return scores


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    validate = sub.add_parser(
        "validate", help="Check data evidence and report admissible slots without picks"
    )
    validate.add_argument("manifest")
    register = sub.add_parser(
        "register", help="Seal a new local-only shadow batch; never overwrites"
    )
    register.add_argument("manifest")
    register.add_argument("ledger", help="New JSON file in a private location")
    score = sub.add_parser(
        "score",
        help="Score registered batches against separate timestamped observations",
    )
    score.add_argument("results")
    score.add_argument("ledgers", nargs="+")
    args = p.parse_args()
    try:
        if args.command == "score":
            batches = [read(f) for f in args.ledgers]
            result = score_batches(batches, read(args.results), now())
        else:
            manifest = read(args.manifest)
            started = now()
            chart, slots, rejected = schedule_slots(manifest, started)
            if args.command == "validate":
                result = {"admissible_count": len(slots), "rejected": rejected}
            else:
                if Path(args.ledger).exists():
                    raise ValueError(
                        "Ledger already exists; registration may not overwrite"
                    )
                forecasts = build_forecasts(chart, slots)
                batch = create_batch(manifest, started, forecasts, now(), rejected)
                with Path(args.ledger).open("x", encoding="utf-8") as output:
                    json.dump(batch, output, indent=2, allow_nan=False)
                    output.write("\n")
                result = {
                    "registered": len(batch["forecasts"]),
                    "sha256": batch["sha256"],
                    "issued_at": batch["issued_at"],
                }
        print(json.dumps(result, indent=2, allow_nan=False))
    except (KeyError, OSError, TypeError, ValueError) as error:
        p.exit(2, f"Shadow workflow refused input: {error}\n")


if __name__ == "__main__":
    main()
