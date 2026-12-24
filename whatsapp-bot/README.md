# WhatsApp delivery test

This worker is independent of Next.js and the game scheduler. It opens no host ports. It only posts a fixed, labeled demo when explicitly invoked. The group name must match exactly and uniquely. A persistent marker blocks a second attempt, including after a restart or uncertain delivery.

## Local Docker Desktop

From this directory, run the following commands in a terminal.

~~~sh
docker compose up -d --build
docker compose exec whatsapp-bot node --test worker.test.cjs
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

Use the existing clone on ubuntu-server. Stop the local worker with docker compose stop before switching. The server has a separate volume and requires its own QR scan. Updating code never sends a test.

~~~sh
cd ~/apps/dbboss-calculator
git pull --ff-only origin main
cd whatsapp-bot
docker compose up -d --build
docker compose exec whatsapp-bot node control.cjs status
docker compose exec whatsapp-bot node control.cjs pair
~~~

The named session volume contains private linked-device data and the one-time marker. Keep it out of Git and backups shared with others. Rebuilds preserve it. Use WhatsApp Linked devices to revoke access. The unofficial client may break or trigger account restrictions. Chromium runs without its internal sandbox as an unprivileged container user with Linux capabilities dropped.
