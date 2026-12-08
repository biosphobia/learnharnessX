# The hosted server (docs/hosting.md): the same standalone Next server the
# desktop and Android shells run, in a container, for one owner signing in
# from a browser. The Node major matches CI (.github/workflows/ci.yml).

# ─── Build ──────────────────────────────────────────────────────────────────
FROM node:26-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
	# The Electron runtime is a desktop dev dependency; its download is not needed here.
	ELECTRON_SKIP_BINARY_DOWNLOAD=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# The same steps CI's standalone job runs: plugin dependencies, the Next
# build (output: "standalone"), then the payload curation and safety checks.
RUN npm run plugins:setup \
	&& npm run build \
	&& node scripts/build-server.mjs

# ─── Run ────────────────────────────────────────────────────────────────────
FROM node:26-slim AS run

# Chromium checks interactive demos (src/agent/subagents/headless.ts reads
# CHROME_PATH). tini reaps the browser's child processes.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates chromium fonts-liberation tini \
	&& rm -rf /var/lib/apt/lists/*

# Everything that must survive a redeploy lives under one directory; mount a
# persistent disk there. HOME is inside it because the agent's file tools
# start at the home directory, where uploaded attachments are kept.
ENV NODE_ENV=production \
	NEXT_TELEMETRY_DISABLED=1 \
	HOSTNAME=0.0.0.0 \
	PORT=10000 \
	CHROME_PATH=/usr/bin/chromium \
	HOME=/var/lib/learnharness/home \
	LH_DATA_DIR=/var/lib/learnharness/data \
	LH_AUTH_FILE=/var/lib/learnharness/auth.json

WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/learnharness-entrypoint

RUN mkdir -p /var/lib/learnharness && chown node:node /var/lib/learnharness
VOLUME /var/lib/learnharness
EXPOSE 10000

# Starts as root only to hand a freshly mounted disk to the unprivileged
# `node` user, then runs the server as that user (see the script).
ENTRYPOINT ["tini", "--", "learnharness-entrypoint"]
CMD ["node", "server.js"]
