# The worker: Node, ffmpeg and the workspace packages it needs (docs/decisions/0025).
# Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t sms-worker .
# Settings come from the environment (see .env.example); nothing secret is baked in.
FROM node:26-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Corepack is no longer shipped with Node, so pnpm is installed at the pinned version.
ARG PNPM_VERSION=12.29.0
RUN npm install -g pnpm@${PNPM_VERSION}

WORKDIR /app
COPY . .
# Production dependencies of the worker and the packages it uses; no test Postgres.
RUN pnpm install --frozen-lockfile --prod --filter @sms/worker...
# The depth model for the 3D-photo loop (about 100 MB, docs/decisions/0034),
# downloaded now so no job waits for it.
RUN pnpm --filter @sms/worker prefetch-models

ENV NODE_ENV=production
USER node
CMD ["pnpm", "--filter", "@sms/worker", "start"]
