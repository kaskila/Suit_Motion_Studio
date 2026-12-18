# 0033 · Hosting: web on Vercel, worker on Railway, production only

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 3

## Context
[01-architecture.md](../01-architecture.md) puts the web app on Vercel and the worker on "Fly.io or Railway". Before the first deploy the owner wanted the cheapest workable setup for the pilot.

## Decision
- The web app goes on Vercel, at its free `*.vercel.app` address.
- The worker goes on Railway, built from `apps/worker/Dockerfile`. **Or** it runs on the owner's laptop against production (`pnpm worker:production`), whichever suits the month.
- There is one production environment: a new Neon project and a new R2 bucket. The laptop stays the test bed.
- No email service at launch.

## Why
- **The worker cannot sleep.** It checks the queue every few seconds and runs ffmpeg, so most free plans, which sleep idle programs, do not fit.
- **Why Railway's free plan works:** it only sleeps a service that stops sending network traffic. Our worker polls the database, so it keeps running. An idle worker uses far less than the plan's $5 of monthly credit. Its limit of 0.5 GB of memory is enough at `WORKER_CONCURRENCY=2`.
- **Options turned down:**
  - Render: free services sleep, and background workers are paid.
  - Fly.io: unclear free terms at the time.
  - Oracle Cloud Always Free: we would run the server ourselves.
  - The owner's laptop: jobs would only run while it is on.
- **Production only:** a staging environment doubles the setup for little gain while only the pilot stores use the app.
- **No email:** jobs are seen in the portal and through Telegram, and the admin can reset a password. Resend comes later and needs a domain.

## How it works
- **Vercel** builds `apps/web` (Root Directory). `apps/web/vercel.json` installs with the pinned pnpm, then runs `next build`.
- **Railway** builds the worker image from `railway.json` at the repository root:
  - Before each deploy it runs the database migrations (`pnpm --filter @sms/worker migrate`), so the schema is current before the new worker starts.
  - It restarts the worker if it crashes.
- **Settings** live in the Vercel and Railway dashboards, and in `.env.production` on the laptop if the worker runs there. They never go into the laptop's dev `.env`.
- **KIE callbacks:** the worker sets `KIE_CALLBACK_BASE_URL` to the web app's `/api/webhooks/kie`. Polling still finishes a step if a callback is lost ([0004](0004-kie-callbacks-with-polling-backup.md)).

The full list of steps is in [../05-deployment.md](../05-deployment.md).

**Running the worker locally:**
- Production settings for the laptop live in `.env.production`. It is git-ignored and Docker-ignored, and `.env.production.example` is the template.
- Only the `:production` commands read that file, and they read nothing else, so dev and production settings never mix:
  - `pnpm worker:production`;
  - `pnpm db:migrate:production`;
  - `create-admin:production`.
- Dev commands keep using `.env`.
- The worker logs the database host it connected to (never the credentials).
- Running a local and a Railway worker at the same time is safe: step changes are compare-and-set ([0023](0023-step-runner.md)).
- The reason to run locally is Neon's Free plan. An always-on worker keeps the database awake, and a whole month uses about 180 compute hours against 100 included. A worker that runs only during working hours fits inside the plan.

## How it was implemented
- `railway.json`: Dockerfile build, migrations before deploy, restart on failure.
- `apps/worker/package.json`: a `migrate` script, because the worker image has no dev tools from `@sms/db`.
- `apps/web/vercel.json`: install and build commands.
- `.env.production.example`; the scripts `worker:production` and `db:migrate:production` (root), `start:production` and `migrate:production` (worker), and `create-admin:production` (web).
- `apps/worker/src/main.ts`: the `worker settings` log line (database host, fake mode).
- `docs/05-deployment.md`: the step-by-step guide.

## First production deploy (2026-12-18)
Live at `suit-motion-studio.vercel.app`: Neon and R2 in Frankfurt, the worker on Railway. A real photo job with its 3D photo went through end to end. The live setup differs from the plan in three ways:
- **Railway does not reliably apply `railway.json`,** and stops reading config files on 2027-01-01. The pre-deploy command is therefore set in the service settings, and the Dockerfile is chosen with the `RAILWAY_DOCKERFILE_PATH` variable. `railway.json` stays as a record of the settings.
- **The service is added to an empty project.** Importing the repository directly made Railway split it into two Railpack services.
- **The R2 CORS rule needs `content-type` in lowercase.** R2 matches header names letter for letter, and browsers send them in lowercase.

## Revisit when
- Railway usage passes the free credit, or the free plan changes. Move to Railway Hobby ($5/month) or Fly.io; it is the same Dockerfile.
- Stores start paying: add a staging environment, Resend and Sentry.
- The month's Neon compute nears its limit. An always-on worker uses it up around day 16: upgrade Neon, or pause the worker outside store hours.
- A custom domain is bought. Update `BETTER_AUTH_URL`, `KIE_CALLBACK_BASE_URL` and the R2 CORS rule.
