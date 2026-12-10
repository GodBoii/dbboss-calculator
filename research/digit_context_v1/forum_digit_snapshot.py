"""Capture anonymous, timestamped public panel guesses before the app's result cutoffs."""

import argparse
import hashlib
import json
import re
import subprocess
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from itertools import combinations
from pathlib import Path

import requests
from bs4 import BeautifulSoup


SOURCE = "https://dpboss.direct/matka-guessing-forum"
IST = timezone(timedelta(hours=5, minutes=30))
TOKEN = re.compile(r"(?<!\d)[0-9]{3}(?!\d)")
PANEL_ORDER = {digit: key for key, digit in enumerate("1234567890")}


def timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Expected a timezone on the public timestamp")
    return parsed


def posts_from_html(html: bytes, tags: dict[str, tuple[str, str]], started: datetime) -> dict:
    extracted = {}
    soup = BeautifulSoup(html, "html.parser")
    for article in soup.select("article[aria-labelledby]"):
        header = article.find("header", recursive=False)
        if header is None:
            continue
        posted = header.select_one("time[datetime]")
        body = next((a for a in article.find_all("a", recursive=False)
                     if a.get("href", "").startswith("/post/")), None)
        if posted is None or body is None:
            continue
        category = next((tags[text.casefold()] for span in header.select("time ~ span")
                         if (text := span.get_text(" ", strip=True)).casefold() in tags), None)
        if category is None:
            continue
        posted_at = timestamp(posted["datetime"])
        if posted_at > started or posted_at.astimezone(IST).date() != started.astimezone(IST).date():
            continue
        # The first direct post link is the body. Quoted material is a separate sibling link.
        tokens = {token for token in TOKEN.findall(body.get_text(" ", strip=True))
                  if list(token) == sorted(token, key=PANEL_ORDER.__getitem__)}
        if not 1 <= len(tokens) <= 20:
            continue
        extracted[body["href"].split("?", 1)[0]] = (category, tokens)
    return extracted


def read_charts() -> dict:
    raw = subprocess.check_output(["node", "scripts/sutta-top5-live-input.cjs", "outcomes-partial"], timeout=55)
    return json.loads(raw)["charts"]


def is_unposted(chart: list, day: str, side: str) -> bool:
    index = 1 if side == "open" else 2
    return not any(row[0] == day and TOKEN.fullmatch(row[index] or "") for row in chart)


def capture(pages: int) -> dict:
    timing = json.loads(subprocess.check_output(["node", "-r", "./research/dp_panel_v3/ts-loader.cjs", "-e",
        "const {MARKET_TIMINGS,RESULT_CHECK_TIMINGS}=require('./src/lib/market-schedule.ts');"
        "console.log(JSON.stringify([MARKET_TIMINGS,RESULT_CHECK_TIMINGS]));"], timeout=20))
    fitted, checks = timing
    tags = {f"{market.casefold()} {side}": (market, side) for market in fitted for side in ("open", "close")}
    started = datetime.now(timezone.utc)
    day = started.astimezone(IST).date()
    before = read_charts()
    posts = {}
    hashes = []
    for page in range(1, pages + 1):
        response = requests.get(SOURCE, params={"page": page, "limit": 25}, timeout=15)
        response.raise_for_status()
        hashes.append(hashlib.sha256(response.content).hexdigest())
        posts.update(posts_from_html(response.content, tags, started))
    after = read_charts()
    finished = datetime.now(timezone.utc)
    output = []
    by_market = defaultdict(list)
    for category, choices in posts.values():
        by_market[category].append(choices)
    for market, side in sorted(tags.values()):
        timing_key = f"{side}Minutes"
        minute = min(fitted[market][timing_key], checks[market][timing_key]) - 10
        cutoff = datetime.combine(day, time(), IST) + timedelta(minutes=minute)
        if finished >= cutoff or market not in before or market not in after:
            continue
        if not all(is_unposted(charts[market], day.isoformat(), side) for charts in (before, after)):
            continue
        digits, joint, absent, panel_mass = Counter(), Counter(), Counter(), Counter()
        all_pairs = set(combinations("0123456789", 2))
        for panel_choices in by_market[market, side]:
            for panel in sorted(panel_choices):
                panel_mass[panel] += 1 / len(panel_choices)
            present = [set(panel) for panel in panel_choices]
            digits.update({digit for panel in present for digit in panel})
            joint.update("".join(pair) for pair in all_pairs if any(set(pair) <= panel for panel in present))
            # An absence vote means at least one explicitly guessed panel excludes both digits.
            absent.update("".join(pair) for pair in all_pairs if any(set(pair).isdisjoint(panel) for panel in present))
        output.append({"market": market, "side": side, "cutoff": cutoff.isoformat(), "posts": len(by_market[market, side]),
                       "digitVotes": dict(digits), "bothPresentVotes": dict(joint), "bothAbsentVotes": dict(absent),
                       "postWeightedPanels": dict(panel_mass)})
    return {"source": SOURCE, "targetDateIST": day.isoformat(), "startedAt": started.isoformat(),
            "finishedAt": finished.isoformat(), "pageSha256": hashes, "rows": output}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pages", type=int, choices=range(1, 11), default=3)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = capture(args.pages)
    with args.output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, sort_keys=True)
        handle.write("\n")
    populated = sum(row["posts"] > 0 for row in result["rows"])
    print(f"Captured {populated}/{len(result['rows'])} eligible market-sides with usable guesses")


if __name__ == "__main__":
    main()
