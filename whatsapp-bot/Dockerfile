FROM node:24-bookworm-slim AS deps
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
USER node

FROM deps
COPY *.cjs ./
# Only the exclusive volume owner can clear Chromium's previous container lock.
CMD ["flock", "-n", "-F", "/data/worker.lock", "sh", "-ec", "for f in /data/auth/session/SingletonLock /data/auth/session/SingletonSocket /data/auth/session/SingletonCookie; do if [ -L \"$f\" ]; then unlink \"$f\"; fi; done; exec node worker.cjs"]
