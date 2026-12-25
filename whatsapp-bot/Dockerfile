FROM node:24-bookworm-slim AS deps
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY whatsapp-bot/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
USER node

FROM node:24-bookworm-slim AS model
WORKDIR /model
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=optional --no-audit --no-fund

FROM deps
# The worker reads charts directly and loads the shared model through ts-loader.
# Keep Next and the site's build tooling out of the runtime image.
COPY --from=model /model/node_modules/typescript /model/node_modules/typescript
COPY src/lib /model/src/lib
COPY src/app/api/scrape /model/src/app/api/scrape
COPY research/dp_panel_v3/ts-loader.cjs /model/research/dp_panel_v3/
COPY scripts/game-ladder.cjs scripts/game-303030.cjs scripts/run-303030.cjs scripts/sutta-top5-live-input.cjs scripts/test-game-303030.cjs /model/scripts/
COPY whatsapp-bot/*.cjs ./
# Only the exclusive volume owner can clear Chromium's previous container lock.
CMD ["flock", "-n", "-F", "/data/worker.lock", "sh", "-ec", "for f in /data/auth/session/SingletonLock /data/auth/session/SingletonSocket /data/auth/session/SingletonCookie; do if [ -L \"$f\" ]; then unlink \"$f\"; fi; done; exec node worker.cjs"]
