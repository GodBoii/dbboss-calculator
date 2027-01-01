# Lakshmi Disha’s 30+30+30 WhatsApp game

One game covers one market, one side (Open or Close) and one market date. The bot sends three WhatsApp messages with 30 different three-digit panels each. All 90 panels compete against the same result. The bot records one hit or miss and one net amount for the entire game.

This guide describes the implementation at dbboss-calculator revision 198cbb1. Lakshmi Disha is the group identified by the requester. The examples use the software defaults. An admin can check the group’s actual starting amount, limit and activity with **settings** and **status**. No live chat history or private account data is included.

## 1. How to read the three messages

A panel (panna or patti) is a three-digit combination. The system stores the digits in the order 1 through 9 followed by 0. For example, 021 becomes 120. Keep all three characters when comparing a result with a slip.

| Message | Panel type | Per panel | Block total |
| --- | --- | ---: | ---: |
| 1 | 30 single panels (SP), three distinct digits, such as 123 | ₹10 | ₹300 |
| 2 | 30 other SPs, such as 456 | ₹5 | ₹150 |
| 3 | 30 double panels (DP), one repeated digit, such as 112 | ₹5 | ₹150 |

Each message repeats the market, side and date header. A line ending in “₹10 se 30 pana” means ₹10 for each of the 30 panels. “Total - ₹300” covers that message alone. Add ₹300, ₹150 and ₹150 to get the default ₹600 game. The final two blocks have equal totals but different payout rates.

**What counts as a hit?** Suppose 123 is in message 1 and the published panel is 123. Only message 1 wins. A different panel such as 150 also sums to 6, but that shared last digit of the sum (sutta) gives no credit for 123. A triple such as 777 cannot hit because no block contains triples.

Of 220 possible canonical panels, 120 are singles, 90 are doubles and 10 are triples. The slip covers 60 singles and 30 doubles. The fraction 90/220 describes coverage. It does not establish the chance of a hit or prove that a ranking is profitable.

## 2. How the bot calculates hishob

Hishob is the game ledger. “Played” is the total across all three messages. “Payout” is the gross return from the winning panel. The software adds a commission credit of 10% of the entire stake, including on a miss. The worker posts messages and records calculations. It has no payment integration.

**Game net = gross payout + commission credit − total played.** For a ₹600 game the credit is ₹60, so the effective cost is ₹540. Multiply only the amount on the exact winning panel by its payout rate.

| Result | Calculation | Gross | Game net |
| --- | --- | ---: | ---: |
| First SP block | ₹10 × 150 | ₹1,500 | +₹960 |
| Second SP block | ₹5 × 150 | ₹750 | +₹210 |
| DP block | ₹5 × 300 | ₹1,500 | +₹960 |
| No matching panel | No payout | ₹0 | −₹540 |

### Why a pass can still leave a loss

Consider three consecutive games with no overlap. The first misses, the second hits its lower-stake SP block and the third hits a DP. These are illustrative results.

| Game | Played | Gross | Credit | Game net | Running net |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1. Miss | ₹600 | ₹0 | ₹60 | −₹540 | −₹540 |
| 2. SP 2 | ₹1,200 | ₹1,500 | ₹120 | +₹420 | −₹120 |
| 3. DP | ₹600 | ₹1,500 | ₹60 | +₹960 | +₹840 |

Game 2 pays ₹10 × 150 because the stake doubled. Its Pass resets the next regular game to ₹600 even though the cumulative balance is still −₹120. The bot tests whether a panel hit. It never waits for the day to break even before resetting.

**Ledger check.** Two passes and one fail give ₹2,400 played, ₹3,000 gross and ₹240 commission. The final net is ₹3,000 + ₹240 − ₹2,400 = +₹840. A pending result contributes nothing until it settles.

## 3. Progression, overlap and the daily stop

The group has one consecutive-miss count across markets and both sides. For a regular game the total is the configured base multiplied by 2 raised to that count. At the default limit, the fourth consecutive miss closes the day to new games.

| Prior misses | Factor | Played | SP 1 | SP 2 | DP | Net if missed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 1× | ₹600 | ₹300 | ₹150 | ₹150 | −₹540 |
| 1 | 2× | ₹1,200 | ₹600 | ₹300 | ₹300 | −₹1,080 |
| 2 | 4× | ₹2,400 | ₹1,200 | ₹600 | ₹600 | −₹2,160 |
| 3 | 8× | ₹4,800 | ₹2,400 | ₹1,200 | ₹1,200 | −₹4,320 |

Four misses in this sequence produce ₹9,000 played and a net loss of ₹8,100 after the ₹900 credit. This example assumes no earlier games and no overlap. The limit counts consecutive misses, so it does not cap total daily spending or loss. Hits can start new sequences and previously sent games can still settle.

### What happens when two markets overlap?

**14:45 IST.** Suppose one previous miss has settled. Milan Day Open goes out for ₹1,200. Its scheduled result is 15:05.

**14:55.** Rajdhani Day Open becomes due while Milan Day is pending. The bot sends it for the ₹600 base and places it behind Milan Day. Each submission keeps the stake it had when sent.

**15:05 and 15:15.** If both miss, the count advances from one to two and then three. The next regular game would be ₹4,800. If Milan Day is delayed, Rajdhani Day waits its turn even if its result is already visible. A later due game can also overlap at the base.

**After a stop.** If the first result triggers the stop, the queue still settles. A queued hit changes the ledger but cannot reopen that day. A missing result is never converted to a loss. An unresolved previous date blocks the new day until settlement completes.

## 4. Daily timetable in India

The scheduler creates 20 possible slots across ten markets each day. Each cell below shows **send time → scheduled result check** in Indian Standard Time. “Open” and “Close” are distinct games. The published result can arrive later than its check time.

| Market | Open (IST) | Close (IST) |
| --- | ---: | ---: |
| Sridevi | 11:15 → 11:35 | 12:15 → 12:35 |
| Time Bazar | 12:45 → 13:05 | 13:45 → 14:05 |
| Milan Day | 14:45 → 15:05 | 16:45 → 17:05 |
| Rajdhani Day | 14:55 → 15:15 | 16:55 → 17:15 |
| Kalyan | 15:25 → 15:45 | 17:25 → 17:45 |
| Sridevi Night | 18:55 → 19:15 | 19:55 → 20:15 |
| Milan Night | 20:45 → 21:05 | 22:45 → 23:05 |
| Rajdhani Night | 21:15 → 21:35 | 23:25 → 23:45 |
| Kalyan Night | 21:20 → 21:40 | 23:20 → 23:40 |
| Main Bazar | 21:40 → 22:00 | 23:50 → 00:10 next day |

### From preparation to expiry

For Sridevi Open the bot can begin preparing at 11:13:30. It can retry a missing forecast after 15 seconds. The send window opens at 11:15:00, exactly 20 minutes before the scheduled check, and ends at 11:16:00. Each of the three sends must start before that deadline. An expired slot is never replayed.

The worker checks the dated holiday declaration, market activity, data freshness, forecast availability and group controls. A skipped slot contributes no stake and no miss. A partial submission requires separate review because some messages may already be visible.

### Which day owns a midnight result?

Main Bazar Close belongs to the date of its 23:50 submission. The 00:10 result goes into that date’s hishob. Once earlier games are resolved, the next market date begins with a fresh multiplier of 1 and a zero daily balance. A persistent admin pause still applies.

## 5. System architecture

A dedicated Node.js worker runs inside Docker. It loads the calculator project’s model and formatting code directly. The website does not need to be open. A linked WhatsApp session connects the worker to the group through whatsapp-web.js and Chromium. The worker exposes no host web port.

| Layer | Input and responsibility | Output |
| --- | --- | --- |
| WhatsApp client | worker.cjs starts LocalAuth, receives messages and forwards acknowledgement events. | Group chats, message IDs and delivery updates |
| Group controls | commands.cjs checks sender permissions, resolves the group and loads its settings. | One configuration and schedule per enabled group |
| Scheduler | scheduled.cjs connects the clock, group, result readers and saved state to run-303030.cjs. | An eligible slot or a recorded reason to wait or skip |
| Forecast | sutta-top5-live-input.cjs checks charts and the result board. scheduled-panels.ts selects the ranking for each block. | Ordered candidates for one date, market and side |
| Ticket and delivery | game-ladder.cjs chooses panels. game-303030.cjs scales stakes. test-message.cjs validates and splits the slip. | Three messages tied to one pending game |
| Settlement | The scheduler checks the oldest outstanding result. The game engine calculates gross, net and the next multiplier. | Saved ledger entry and updated queue |
| Reporting | hishob.cjs prepares the daily report. group-reports.cjs answers requests. verification.cjs tracks delivery and health. | Group summaries and private operator diagnostics |

### What is shared between groups?

The client, process and model code are shared. The chart reader can reuse data. Each group has its own base, miss limit, pause status, queue, running net and receipts. A group’s loss does not increase another group’s stake. A client outage can affect every group on that worker.

## 6. How V1 and V2 choose the panels

V2 builds a full ranking of 220 canonical panels and a preferred list of 20 doubles. The scheduled bot can replace the first 30 singles, the 30 doubles or both with V1 selections. The table shows **first SP model / DP model**. The second SP block always takes the first 30 remaining V2 singles after removing duplicates.

| Market | Open SP 1 / DP | Close SP 1 / DP |
| --- | --- | --- |
| Sridevi | V2 / V2 | V1 / V1 |
| Time Bazar | V2 / V1 | V2 / V2 |
| Milan Day | V2 / V2 | V2 / V2 |
| Rajdhani Day | V2 / V2 | V1 / V2 |
| Kalyan | V1 / V2 | V2 / V2 |
| Sridevi Night | V1 / V2 | V1 / V1 |
| Milan Night | V1 / V2 | V1 / V2 |
| Rajdhani Night | V2 / V1 | V2 / V2 |
| Kalyan Night | V2 / V2 | V2 / V1 |
| Main Bazar | V1 / V2 | V2 / V1 |

### How a ranking becomes a slip

**Check the evidence.** Open forecasts require an eligible date before the result. Close forecasts require a confirmed Open for that date and an undeclared Close. The worker checks the market calendar and chart history. V1 uses earlier history for the target and peer markets, with the known Open passed separately for Close.

**Select distinct panels.** For V2 doubles, take the preferred 20 first and fill the remaining ten from the ranking, skipping duplicates. When V1 supplies doubles, all 30 V1 choices take priority. The ticket builder validates the candidate pool and checks that the completed slip has 90 distinct panels and the correct total.

**Format after selection.** Shuffling within a block changes display order only. It cannot move an SP from ₹10 to ₹5. The route table is fixed in source code from a historical comparison. A new result or a rerun of that comparison does not automatically change the deployed choices.

## 7. Delivery and result verification

### Before the first message

The original test group is bound to a configured name and three submitted demo receipts that must share one WhatsApp group ID. Other groups start disabled and use their own ID when enabled. The worker retrieves the target chat and checks the ID, group type and configured name when one applies. A similar display name alone cannot redirect a scheduled send.

The scheduler checks that the slot is still due after looking up the chat. It saves the ticket with a partial flag before sending anything. After each send it requires a distinct message ID and rejects an explicit failure. It saves the ID before moving to the next block. After all three succeed it clears the partial flag.

| Evidence | What it establishes |
| --- | --- |
| Three stored IDs | The client returned an identifier for each block. Delivery still needs separate evidence. |
| ACK 0 or −1 | At 0, acceptance is pending. At −1, WhatsApp reports a failure. |
| ACK 1, 2 or 3 | The server accepted the message, delivery was reported, or a read was reported, respectively. |
| Heart reaction | The worker matched the exact winning message and attempted to mark it. The ledger can settle even if the reaction fails. |

### How the bot decides a result is usable

At the scheduled check the worker reads the market chart and result board together. It accepts a chart value from one matching dated row or a reported board value for the same date and side. If both supply panels they must agree. A missing chart can be tolerated. A failed board request, conflicting values or no usable panel leaves the game pending for another check, normally after 30 seconds.

The oldest pending game settles first. The worker saves the result and promotes the next queued game before attempting the heart reaction. It checks the original message ID, exact text, destination and sender before reacting. A reaction failure cannot reverse the saved result or cause a second settlement.

**If only one or two blocks appear**, check the group and stored IDs together. A crash can occur after WhatsApp accepts a message but before the worker records its ID. The saved partial flag blocks automatic continuation across restarts. Do not resend on the strength of a missing acknowledgement alone.

## 8. Group admin controls

Only a group admin or owner can issue commands, including when using the linked phone. Replies appear in the group. Private chats, forwarded commands and unrelated text are ignored. Commands accept an optional / or ! prefix.

| Command | Effect in this group |
| --- | --- |
| help or menu | List available controls and reporting commands. |
| status or settings | Show activity, base, miss count and pending games. Settings also shows the progression and split. |
| next | Estimate the next eligible slot and amount. Results and forecast availability can change the estimate. |
| hishob | Show today’s settled games and flag pending results. |
| hishob yesterday | Read the preceding calendar date in IST. |
| hishob week or hishob month | Show the last seven dates including today, or the current month to date, using available records. |
| enable | Request activation for a new group. |
| amount 1200 | Request a ₹1,200 base for future games. The existing miss count stays in effect. |
| limit 3 | Request a stop after three consecutive misses. The supported range is 1 to 4. |
| pause or resume | Pause new sends immediately or request a confirmed restart. A three-block send already underway finishes. |
| stop today | Immediately block new games for the current IST date. Pending games continue to settle. |
| confirm or cancel | Approve or discard your own pending change in the same group within two minutes. |

**Confirmation rules.** Enable, resume, amount and limit require confirmation. A saved change invalidates other pending requests. Requests expire at the date boundary and disappear on restart. A change cannot reopen a day stopped by the miss limit.

**Why multiples of ₹120?** Each panel gets 1/60 of the total in SP 1 and 1/120 in SP 2 and DP. Bases from ₹120 to ₹4,800 in ₹120 steps keep every amount in whole rupees. With a ₹4,800 base, the fourth regular game can reach ₹38,400.

The bot also recognizes “aajcha hishob” for today, “kal ka hisab” for yesterday, “pudhcha game konta” for next, “game band kar” for pause and “game chalu kar” for resume.

## 9. Storage, reporting and troubleshooting

Docker keeps the session volume at /data. The original verified group uses files there. Additional groups use /data/groups/<group-id>. Keep the linked-device credentials in /data/auth, pairing QR, private group IDs and server environment file out of shared reports and source control.

| Stored file | Purpose |
| --- | --- |
| controls.json | Saved settings, processed command identifiers and change history |
| v2-test.json | Market date, multiplier, pending ticket, queue, partial and stop flags, settled entries and net |
| hishob-YYYY-MM-DD.json | Dated report snapshot with a waiting flag for unresolved games |
| Matching .receipt file | A report attempt marked unconfirmed or the returned message ID |
| verification.json | Up to 140 recent slot records, including send evidence and acknowledgement updates |

### When the daily report appears

Every 30 seconds the reporter checks saved dates. It requires a settlement and no pending or partial game. After a daily stop it can report immediately on the next check. Otherwise it waits until at least 20:15 IST and verifies the last active Close, skipping holidays and inactive markets. A late Main Bazar result can move the report past midnight.

The reporter rereads the snapshot before sending and reserves a receipt first. An unconfirmed receipt prevents an automatic duplicate. If older entry details are unavailable, the report can show an opening balance. Reconcile that amount plus gross and commission minus played against the final net.

### Operator checks

From the whatsapp-bot directory, run **docker compose exec whatsapp-bot node control.cjs status** for readiness. Replace **status** with **monitor** for the last 20 slots. Use **docker compose logs -t --tail 50** for recent errors. These checks stay on the server.

Check missed windows, result delays over ten minutes, acceptance pending over two minutes and stalled scheduler or report loops. An unhealthy Docker check alone does not restart the worker. Compare the chat, IDs and receipts before any intervention. Never replay an expired slot.

**Source map.** The market clock is in src/lib/market-schedule.ts. The ranking choices are in src/lib/scheduled-panels.ts. The ticket and state engines are in scripts/game-ladder.cjs, game-303030.cjs and run-303030.cjs. The WhatsApp modules listed in section 5 and their tests are in whatsapp-bot/.
