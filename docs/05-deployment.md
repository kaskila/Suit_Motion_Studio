# Deployment

The production setup ([decision 0033](decisions/0033-hosting-vercel-and-railway.md)):

| Part | Where | Notes |
| --- | --- | --- |
| Web app (admin panel and store portal) | Vercel, `https://<project>.vercel.app` | Builds `apps/web` |
| Worker (runs jobs, ffmpeg) | Railway, **or** this laptop | Railway builds `apps/worker/Dockerfile` from `railway.json`. Locally: `pnpm worker:production` |
| Database | Neon, a **new** production project | Never the dev database |
| Files | Cloudflare R2, a **new** production bucket | Never the dev bucket |

**Rule:** production keys and the production database link go into the Vercel and Railway dashboards. On the laptop they go only into `.env.production`, if the worker runs locally. Never put them in `.env` (dev), in chat or in git.

Do the steps in order: Vercel's address is needed for the worker's settings and the R2 CORS rule.

## 1. Neon: the production database

1. In the Neon console, create a **new project**, for example `suit-motion-prod`. Pick the region nearest the stores (and use the same region for Vercel's functions in step 3).
2. Copy the connection string from **Connect**. Use the direct link: turn **Connection pooling** off, because the queue (pg-boss) needs a direct connection. Keep it to paste into Vercel and Railway.

There is no need to create tables: Railway runs the migrations before every deploy.

> **Compute hours:** the worker checks the queue every few seconds, so the database never goes to sleep. Running all month at the smallest size uses about 180 compute hours. The Free plan includes 100 per project. See "Database compute" at the end.

## 2. Cloudflare R2: the production bucket

1. **R2 → Create bucket**, for example `suit-motion-prod`. Keep it private.
2. **R2 → Manage API tokens → Create API token**: permission **Object Read & Write**, limited to this bucket. Keep the Access Key ID and Secret Access Key. The Account ID is on the R2 overview page.
3. **Bucket → Settings → CORS policy**: add this rule, with your Vercel address in place of the placeholder. You can add it after step 3, once you know the address.

   ```json
   [
     {
       "AllowedOrigins": ["https://YOUR-PROJECT.vercel.app"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   Write `content-type` in lowercase: R2 matches header names letter for letter, and browsers send the name in lowercase, so `"Content-Type"` blocks every upload.

   Browsers upload suit photos straight to R2 ([0032](decisions/0032-direct-uploads-to-r2.md)), so without this rule every upload fails.
4. **Bucket → Settings → Object lifecycle rules**: add a rule for the prefix `uploads/` that deletes objects after **1 day**. It removes uploads from job forms that were never sent.
5. Music: tracks live in the bucket under `library/music/` ([0026](decisions/0026-music-library-in-storage.md)). Until tracks are added there, videos have no music.

**Local development with real storage:** the dev bucket needs the same CORS rule with `"http://localhost:3000"` as the origin. Fake mode needs nothing.

## 3. Vercel: the web app

1. **Add New → Project**, then import the GitHub repository `Suit_Motion_Studio`.
2. **Root Directory:** `apps/web`. The framework (Next.js) is detected. The install and build commands come from `apps/web/vercel.json`.
3. **Settings → General → Node.js Version:** 24.x or later.
4. **Settings → Functions → Region:** the region nearest your Neon database.
5. **Environment variables** (Production):

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | the production Neon link from step 1 |
   | `DATABASE_TRANSPORT` | `tcp` |
   | `BETTER_AUTH_SECRET` | a **new** random value (see below), not the laptop one |
   | `BETTER_AUTH_URL` | `https://YOUR-PROJECT.vercel.app` |
   | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | from step 2 |
   | `R2_BUCKET` | the production bucket's name |
   | `FAKE_PROVIDERS` | `0` |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID` | optional: admin alerts |

   To make a secret, run this in a terminal and paste the output into Vercel:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
6. **Deploy.** If you only learn the final address after the first deploy, set `BETTER_AUTH_URL` to it, then choose **Redeploy**.

## 4. Railway: the worker

1. **New Project → Empty project**, then **+ Create → GitHub Repo → `Suit_Motion_Studio`**. Do not pick the repository on the first screen: Railway then splits the monorepo into a `@sms/web` and a `@sms/worker` service, both built with Railpack, which has no ffmpeg, no depth model and no migration step. The first deploy crashes because nothing is set yet; that is expected.
2. **Settings** (use the **Filter Settings** box to find each one):
   - **Root Directory:** empty (the repository root).
   - **Pre-deploy Command:** `pnpm --filter @sms/worker migrate`. It creates and updates the tables before each deploy. Without it the worker stops at `Failed query: insert into "prompt_version"`.
   - **Custom Start Command:** empty. The Dockerfile starts the worker.
   - **Railway Config File:** `/railway.json` (optional). Railway stops reading config files on 2027-01-01, so the settings above and `RAILWAY_DOCKERFILE_PATH` below must not depend on it.
3. **Variables** (Raw Editor):

   | Name | Value |
   | --- | --- |
   | `RAILWAY_DOCKERFILE_PATH` | `apps/worker/Dockerfile` |
   | `DATABASE_URL` | the same production Neon link |
   | `DATABASE_TRANSPORT` | `tcp` |
   | `FAKE_PROVIDERS` | `0` |
   | `KIE_API_KEY` | your KIE key |
   | `KIE_CALLBACK_BASE_URL` | `https://YOUR-PROJECT.vercel.app/api/webhooks/kie` |
   | `LLM_PROVIDER` | `anthropic` (or `openai` with `OPENAI_API_KEY`) |
   | `ANTHROPIC_API_KEY` | your Anthropic key |
   | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | as in Vercel |
   | `WORKER_CONCURRENCY` | `2` (the free plan has 0.5 GB of memory) |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID` | optional: Telegram delivery and alerts |
   | `WORKER_IDLE_REST_MINUTES` | `5`: rest after 5 minutes without work (item 5 below) |
   | `WORKER_WAKE_TOKEN` | a new random value, the same on Vercel (item 5 below) |

   Only these are needed. Leave out a variable you do not use rather than leaving it empty: an empty required value stops the worker at start-up. The worker does not need `BETTER_AUTH_*`.
4. Deploy. The first build takes 5–10 minutes (it downloads the depth model). In **Deployments → Logs**, check for `Migrations applied.` in the pre-deploy step and the worker's start-up line after it.
5. **Rest when idle** ([0035](decisions/0035-rest-when-idle.md)). The worker rests when it has no work, and the website wakes it:
   - **Settings → Networking → Generate Domain.** Railway asks for the port: enter the one in the deploy log's `wake server listening` line (Railway's `PORT`, usually `8080`). Note the address, e.g. `https://<worker>.up.railway.app`.
   - **Settings → Serverless:** on. Railway then stops the container when the worker has sent nothing for 5–10 minutes, and starts it on the next request.
   - **On Vercel:** add `WORKER_WAKE_URL` = `https://<worker>.up.railway.app/wake` and `WORKER_WAKE_TOKEN` = the same value as on Railway, then redeploy.
   - **Neon:** Branches → `main` → Compute → Edit: maximum **0.25 CU**.
   - **Check:** `https://<worker>.up.railway.app/health` answers `{"ok":true,...}`. About 15–20 minutes after the last job, the log shows `worker resting`, Railway shows the service as **Sleeping**, and Neon shows the compute as **Idle**. The next job wakes it: the log shows `worker started`.

   Make the token the same way as `BETTER_AUTH_SECRET`. Railway normally sets `PORT` itself; if the worker stops with `WORKER_IDLE_REST_MINUTES needs WORKER_WAKE_TOKEN and PORT`, add `PORT` = `8080`.

## 5. Running the worker locally instead (optional)

The worker can run on the laptop rather than on Railway, for example to keep the database asleep while the laptop is off (see the last section). The web app stays on Vercel either way. Jobs started while no worker runs wait in the queue and start as soon as one does.

1. Copy `.env.production.example` to `.env.production` in the repository folder, and fill it in with the **production** values. The file is git-ignored and never goes into a Docker image.
2. Run the migrations once, and again after each update that adds one:

   ```
   pnpm.cmd db:migrate:production
   ```
3. Download the depth model for the 3D-photo loop once (about 100 MB, kept in `.data/models`). Without this, the first 3D photo someone asks for downloads it:

   ```
   pnpm.cmd --filter @sms/worker prefetch-models
   ```
4. Start the worker:

   ```
   pnpm.cmd worker:production
   ```

   The `worker settings` line shows which database host it uses, so check that it is the production one.
5. To switch back to Railway, stop the local worker (Ctrl+C) and start the Railway service. To use only the laptop, open the Railway service's **Settings** and remove the deployment, or pause the service.

Running both at once is safe, because a step is never done twice, but it wastes compute.

`pnpm worker`, `pnpm web` and the tests keep using `.env` (dev). Only the `:production` commands read `.env.production`, and they read nothing else.

## 6. The first admin account

The admin is created from the laptop.

**With `.env.production` (step 5):**

```
pnpm.cmd --filter @sms/web create-admin:production --email <your email> --name "<your name>"
```

**Without it:** type the link into one terminal window only.

1. Open a **new** PowerShell window in the repository folder.
2. Run the following, pasting the production link between the quotes:

   ```
   $env:DATABASE_URL = "<production Neon link>"
   pnpm.cmd --filter @sms/web create-admin --email <your email> --name "<your name>"
   ```
3. Close the window afterwards. Settings typed in the window take precedence over the same names in `.env`, so this run uses production while `.env` keeps pointing at dev.

Either way, note the password it prints. It is shown once.

## 7. Smoke test

1. Open `https://YOUR-PROJECT.vercel.app` and sign in as the admin.
2. **Stores → New store:** create a store and grant it a few credits.
3. **New job:** upload a photo larger than 5 MB, then run a photo job for that store. It costs about $0.15.
4. Watch it reach **Delivered** and check that the model photo shows.
5. In the worker's logs (Railway, or the local terminal), check that the job's steps ran. KIE callbacks show as requests to `/api/webhooks/kie/...` in Vercel's logs.

## Updating

Pushing to `main` redeploys both:
- Vercel builds the web app.
- Railway builds the worker and runs any new migrations first. For example, `0004_provider_spend` ([0039](decisions/0039-provider-balances.md)) needs no other step.

A worker on the laptop does not update itself. After pulling the new code, stop it, run `pnpm.cmd db:migrate:production` and start it again. Vercel may already be running the new web app, so do this soon after pushing.

## Database compute: where the worker runs matters

An awake worker checks the queue every second, so the database stays awake while the worker is awake. Neon's Free plan includes 100 compute hours a month per project, and a whole month at the smallest size uses about 180.

| Worker runs | Database awake | On Neon Free |
| --- | --- | --- |
| On Railway, resting when idle (section 4, item 5) | While jobs run, plus about 10 minutes after each burst | About 50 compute hours at 30 separate jobs a day |
| On Railway, `WORKER_IDLE_REST_MINUTES=0` | All the time | Runs out around day 16 |
| On the laptop, during working hours (about 10 h a day) | About 300 h a month | About 75 compute hours, within the plan |

A worker that rests starts the first job after a quiet spell about 30–60 seconds later, while Railway and Neon start. Jobs in the same burst do not wait. Website visits also wake the database, for 5 minutes each time.
