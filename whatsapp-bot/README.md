# WhatsApp group controls

## all grp Hishob

Admins in all grp Hishob can send `help`, `status`, `markets`, `settings`, `next`, `hishob`, `hishob yesterday`, `hishob week` or `hishob month` with optional / or !. Week covers seven market days including today. Month starts on the first. The daily report and each hishob command send two messages, first the combined total and then a breakdown for all four groups. Each includes sale, payment, CC and balance. Pending results hold the automatic pair. Manual requests mark affected balances as pending. Manual requests leave the nightly report enabled. Game controls are disabled in all five groups.

Keep the original DANGERS_SOURCE (Dangers 🥶) and DANGERS_DESTINATION (all grp Hishob) IDs in the server .env. Set HISHOB_GROUPS to comma-separated group IDs in order Rahul 90/10 Dolphin, 🇲🇰 NNNNN YYYYY 🇲🇰, 🕉️Punting fm cutting🕉️. Set HISHOB_OPERATOR to the verified contact's WhatsApp and linked IDs separated by a comma. The four sources are read-only. Reports and commands use the verified destination exclusively.

Only games posted or forwarded by Operator count. An explicit quoted instruction such as “SDC kara hyala” replays the quoted picks and rates once on Sridevi Close, even for another sender’s original. A missing quote holds the report. Bare market names use IST message time to infer the session. Use explicit market and side codes for clarity. A panel list can end with its per-panel amount, for example `177-233-50 T200 KNC RNC`. This plays both panels in both markets. Separate messages count separately even without K. A standalone total adds nothing. Edits and revocations update unsettled slips. Unknown market codes, inconsistent totals and unavailable results hold the day's report for review in the worker logs.

Append O or C for Open or Close. Full names work too.

| Day | Night |
| --- | --- |
| SD Sridevi | SDN Sridevi Night |
| TB Time Bazar | MB Main Bazar |
| MDD Madhur Day | MDN Madhur Night |
| MD Milan Day | MN Milan Night |
| RD Rajdhani Day | RN Rajdhani Night |
| SPD Supreme Day | SPN Supreme Night |
| K Kalyan | KN Kalyan Night |

At 00:20 IST the previous market day closes, including midnight Main Bazar Close. Payment uses 9× Sutta, 150× SP and 300× DP. The status command shows per-group sale. Positive payment plus 10% of sale less sale is Yene, negative is Dene. Tracking begins with the activation market day. No empty reports. Run `docker compose exec whatsapp-bot node control.cjs dangers-status` for verification. The one-time `dangers-test` action sends a labeled synthetic report only to the verified destination. Inspect /data/dangers-*.receipt before investigating uncertain delivery.

Send `help` in any group with the linked WhatsApp account. Only that group's admins and owner can issue commands, including from the linked phone if it is an admin. Replies are visible to everyone in the group. Private chats, forwarded messages and unrelated text are ignored. Commands accept an optional / or ! prefix.

| Command | Effect in this group |
| --- | --- |
| `status`, `settings`, `next` | Check activity, progression and next scheduled send in IST |
| `hishob`, `hishob yesterday` | Show settled games and flag outstanding results |
| `hishob week`, `hishob month` | Last seven calendar days including today, or month to date, using available records |
| `enable` | Start automatic games in a new group after confirmation |
| `amount 1200` | Change the starting amount for future submissions after confirmation. Use ₹120–₹4,800 in steps of ₹120 so each panel has a whole rupee stake |
| `limit 3` | Set a daily stop of 1–4 consecutive misses after confirmation. Applies to future settlements. Cannot reopen a stopped day |
| `pause`, `resume` | Pause immediately until a confirmed resume. An in-progress three-block submission finishes |
| `stop today` | Stop new games until midnight IST and send the daily report once outstanding games settle |

Reply `confirm` or `cancel` as the requesting admin in the same group within two minutes. A saved change invalidates other pending requests. Restarting clears requests and preserves settings, change history and receipts. Changing the base preserves the miss count. Overlap games use the base. A ₹4,800 base with four steps can reach ₹38,400 per regular game.

Aliases include `aajcha hishob`, `kal ka hisab`, `aaj kiti profit zala`, `game band kar`, `game chalu kar` and `pudhcha game konta`.

## Storage and delivery

The worker packages the app's V1 and V2 models and Game slip formatter. It opens no host ports. The original verified group uses V2_TEST_GROUP and existing /data files. Other groups start off and store independent state in /data/groups/<group-id> after commands. Manual demos require an exact, unique group name ignoring case and surrounding whitespace. A persistent marker blocks a second attempt, including after a restart or uncertain delivery.

## Scheduled group test

The first SP block and the DP block use separate [Top 30 model choices](../backtest_reports/2026-12-25/bot-panels.md) for each market and side. The second SP block ranks the remaining 90 singles using the [market-specific ridge fit](../research/panel_bands/README.md) for seven markets from January 1, 2027. Kalyan, Milan Day and Time Bazar retain the first 30 unused V2 singles. The V2 analysis 30+30+30 preview shows all three blocks before shuffling. The first SP and DP choices are fixed in `v1Routes` in `src/lib/scheduled-panels.ts` and are shared with the app’s automatic Repeated DP view. Rerunning the comparison does not update the schedule or send messages. Rebuild the worker image to apply code changes.

The worker checks the configured name and group ID against all three receipts from the split demo. Keep the group setting in the server's untracked whatsapp-bot/.env. Leave it unset on other machines. To pause scheduled posts immediately, run `docker compose stop whatsapp-bot` in this directory. Unsetting V2_TEST_GROUP disables only the original schedule. Other enabled groups continue independently.

The worker prepares up to 90 seconds early. It submits three separate blocks during the minute beginning 20 minutes before each scheduled result in IST. Each message ends with its own total for 30 patte. The three blocks always split the total 50%, 25% and 25%. It skips unavailable forecasts. When an earlier result is pending, an eligible overlapping show starts at the configured base. Results settle in send order. By default four consecutive misses stop further games for that date including misses on overlapping games. Outstanding games still settle for the daily hishob. An interrupted submission pauses the worker's scheduled posts for review, including across restarts. Check the group before resolving any interrupted submission.

With default settings, regular games follow this sequence. Any exact hit before the daily stop resets the next regular game to ₹600.

| Consecutive misses | Game total | SP block 1 | SP block 2 | DP block |
| --- | ---: | ---: | ---: | ---: |
| 0 | ₹600 | ₹300 | ₹150 | ₹150 |
| 1 | ₹1,200 | ₹600 | ₹300 | ₹300 |
| 2 | ₹2,400 | ₹1,200 | ₹600 | ₹600 |
| 3 | ₹4,800 | ₹2,400 | ₹1,200 | ₹1,200 |

A fourth consecutive miss stops new games until the next market day. A queued hit cannot reopen a stopped day. Missing results do not count as misses. Main Bazar Close belongs to the day on which its 23:50 message was scheduled, even though the result is due at 00:10. The next day starts at the configured base. The test sends messages only and has no payment integration.

After a daily stop, the bot sends the hishob on the next 30-second report check once all submitted games have settled. Otherwise it waits for the last active market to close. A saved receipt prevents a second submission at night or after a restart.

## Local Docker Desktop

From this directory, run the following commands in a terminal.

~~~sh
docker compose up -d --build
docker compose exec whatsapp-bot node --test commands.test.cjs worker.test.cjs scheduled.test.cjs verification.test.cjs hishob.test.cjs /model/scripts/test-game-303030.cjs
docker compose exec whatsapp-bot node control.cjs pair
~~~

Scan the QR on your phone under WhatsApp → Linked devices → Link a device. Keep the QR private. Only the pairing terminal receives it. Check status before sending.

~~~sh
docker compose exec whatsapp-bot node control.cjs status
docker compose exec whatsapp-bot node control.cjs test "Exact test group name"
docker compose exec whatsapp-bot node control.cjs status
~~~

The container health check tests the control socket. Wait for ready before testing. Acknowledgement 1 means the server accepted the message, 2 means delivered and 3 means read. If the result is uncertain, verify in WhatsApp before any further action.

## Ubuntu after local verification

Use the existing clone on ubuntu-server. Stop the local worker with docker compose stop before switching. The server has a separate volume and requires its own initial QR scan. Rebuilds resume the configured schedule.

~~~sh
cd ~/apps/dbboss-calculator
git pull --ff-only origin main
cd whatsapp-bot
docker compose up -d --build
docker compose exec whatsapp-bot node control.cjs status
docker compose exec whatsapp-bot node control.cjs pair
~~~

The named session volume contains private linked-device data and the one-time marker. Keep it out of Git and backups shared with others. Rebuilds preserve it. Use WhatsApp Linked devices to revoke access. The unofficial client may break or trigger account restrictions. Chromium runs without its internal sandbox as an unprivileged container user with Linux capabilities dropped.

## Verification

Use these commands in the whatsapp-bot directory on the server.

~~~sh
docker compose exec whatsapp-bot node control.cjs monitor
docker compose exec whatsapp-bot node control.cjs status
docker compose logs -t --tail 50
~~~

Monitor shows the last 20 recorded slots in IST. It keeps 140 slots across restarts. A submitted game has three message IDs. Acceptance means WhatsApp acknowledged a message and delivery means it reported delivery. Missing acknowledgements do not trigger resending. Receipt tracking begins at deployment.

Docker health checks the scheduler and hishob heartbeats, readiness, repeated errors, incomplete sends, delayed results and recent missed windows or missing server acknowledgements. These diagnostics stay on the server. An unhealthy status does not itself restart Docker or send a group alert. For a partial submission, check the three messages against the saved state before any intervention. Never replay an expired show.
