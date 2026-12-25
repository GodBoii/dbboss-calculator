# WhatsApp delivery test

The worker packages the app's V2 model and Game slip formatter. It opens no host ports. Automatic posting is off unless V2_TEST_GROUP is set. Manual demos require an exact, unique group name ignoring case and surrounding whitespace. A persistent marker blocks a second attempt, including after a restart or uncertain delivery.

## Scheduled V2 group test

The worker checks the configured name and group ID against all three receipts from the split demo. Keep the group setting in the server's untracked whatsapp-bot/.env. Leave it unset on other machines. To pause scheduled posts immediately, run `docker compose stop whatsapp-bot` in this directory. To keep the worker online without posting, unset V2_TEST_GROUP and run `docker compose up -d`.

The worker prepares up to 90 seconds early. It submits three separate blocks during the minute beginning 20 minutes before each scheduled result in IST. Each message ends with its own total for 30 patte. The three totals are ₹300, ₹150 and ₹150 at base, or ₹600, ₹300 and ₹300 after a miss. It skips unavailable forecasts. When an earlier result is pending, an eligible overlapping show starts at ₹600. Results settle in send order. Two consecutive misses stop further games for that date even if both stakes were ₹600. Outstanding games still settle for the daily hishob. An interrupted submission pauses the worker's scheduled posts for review, including across restarts. Check the group before resolving any interrupted submission.

The first game is ₹600. A miss moves to ₹1,200, a second consecutive miss stops that market day, and any exact hit returns to ₹600. Missing results do not count as misses. Main Bazar Close belongs to the day on which its 23:50 message was scheduled, even though the result is due at 00:10. The next day starts at ₹600. The test sends messages only and has no payment integration.

## Local Docker Desktop

From this directory, run the following commands in a terminal.

~~~sh
docker compose up -d --build
docker compose exec whatsapp-bot node --test worker.test.cjs scheduled.test.cjs verification.test.cjs hishob.test.cjs /model/scripts/test-game-303030.cjs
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
