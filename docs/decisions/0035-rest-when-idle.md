# 0035 · Rest when idle: the worker sleeps until the website wakes it

- **Status:** Implemented (bundled worker not yet measured)
- **Date:** 2026-12-18
- **Phase:** 3 (deployment)

## Context
Production runs on free plans: Vercel, Railway and Neon ([0033](0033-hosting-vercel-and-railway.md)). The owner wants every part to rest, and cost nothing, while no job is running.

An analysis of the live setup on 2026-12-18 found that only Vercel rests today:

| Source | How often | Effect |
| --- | --- | --- |
| Worker checks the `advance-job` queue | every 1 s | a database query every second, forever |
| Worker checks the `sweep` queue | every 10 s | more queries |
| pg-boss upkeep and the sweep schedule | about every 30–60 s | more queries |
| Sweeper | every 60 s | one query, even with no jobs |
| Job page refresh | every 5 s while a job page is open, also while the job waits for review | Vercel calls and database queries, for hours if a tab stays open |

The effects:
- **Neon never sleeps.** It sleeps after 5 minutes without a query. At 0.25 CU that is about 186 CU-hours a month against the free 100, so the allowance runs out around day 16. A Neon FAQ says compute is then suspended until the next month, which would stop the website as well as the worker.
- **Railway never sleeps.** Railway Serverless stops a service after 5–10 minutes without outgoing traffic, and database queries count as outgoing traffic. The worker therefore holds its memory all month.

Checking less often cannot fix this. Any check more frequent than every 5 minutes still keeps Neon awake, and checking every 5 minutes or less often would make jobs wait minutes to start.

## Decision
Everything that runs on a timer is needed only while a job is unfinished. So:

1. **The worker rests when there is no work.** It stops checking the queue and closes its database connections. Neon then sleeps after 5 minutes, and Railway stops the container 5–10 minutes later.
2. **The website wakes the worker** with an HTTP call every time it gives the worker work. Railway starts a sleeping service on an incoming request.
3. **Job pages refresh only while it helps.** The page refreshes less often during review, and not at all in a hidden tab.
4. **Neon's compute is capped at 0.25 CU,** so a busy moment cannot use the allowance faster.
5. **The worker runs as bundled JavaScript** instead of through `tsx`, if a measurement shows it uses less memory or starts faster.

## Why
- The queue lives in Postgres, so nothing is lost while the worker sleeps. A message waits in the database until a worker reads it ([0025](0025-worker-queue-cli.md)).
- The worker has nothing to do while no job is `queued` or `running`. A job in `needs_review` waits for a person, and the decision itself wakes the worker.
- Every path that gives the worker work already goes through one function, `queue.advance()`, and the web app's calls to it come from three places:
  - starting a job;
  - a review decision;
  - a KIE callback.

  Waking the worker inside the web app's queue covers all of them in one place.
- **Other options:**

  | Option | Why not |
  | --- | --- |
  | Slower queue checks | Neon still stays awake, and jobs start later. |
  | Postgres `LISTEN/NOTIFY` | Needs a connection that stays open, which keeps Neon awake. |
  | A Vercel cron job that wakes the worker | Hobby cron runs once a day. |
  | Running the worker on Vercel | Steps need ffmpeg, about 0.5 GB of memory and several minutes, which serverless functions do not give. |
  | Running the worker on the laptop | Stays possible ([0033](0033-hosting-vercel-and-railway.md)), but jobs stop when the laptop is off. |
  | Paid Neon | Possible later. It does not make the worker rest, so Railway keeps costing. |

## How it works

### Worker: awake and resting
- **Turned on by a setting.** `WORKER_IDLE_REST_MINUTES` (default `0`, off) turns resting on. Railway sets `5`. The laptop worker keeps it off, because the website cannot reach a laptop to wake it.
- **The idle check.** While awake, the worker checks every minute whether any job is `queued` or `running`, and whether any `advance-job` message waits or runs.
- **Going to rest.** When both are zero for `WORKER_IDLE_REST_MINUTES` in a row, the worker:
  1. stops taking messages;
  2. waits for running handlers to finish;
  3. **checks once more**, then closes the queue and database connections. If that last check finds work (a job created in between), it stays awake instead.

  It logs `worker resting`. From then on it sends nothing.
- **The wake address.** The worker listens on `PORT`, which Railway sets.
  - `GET /wake` with the header `Authorization: Bearer <WORKER_WAKE_TOKEN>` answers `200`.
  - If the worker is resting, the call first makes it start the queue again and run the sweeper once. That run picks up anything that arrived while it slept. It logs `worker awake`.
  - A call without the right token gets `401` and does not touch the database.
  - `GET /health` answers `200` without touching the database.
- **Where a wake lands.** If Railway has already stopped the container, the request starts a new one. The worker then starts as usual, and the start-up itself is the wake.

### Website: waking the worker
- **One helper.** `wakeWorker()` calls `WORKER_WAKE_URL` with the token.
  - The first call to a sleeping service can fail or time out while Railway starts it. So the helper tries again in the background, at 0, 2, 5, 10, 20 and 40 s, until it gets a `200`. It uses Next.js `after()`, so the person never waits for it.
  - Without `WORKER_WAKE_URL` (laptop and fake mode) it does nothing.
- **Where it is called.** The web app's queue calls `wakeWorker()` after every `advance()`. That covers new jobs from stores and admins, review decisions, replays and KIE callbacks.
- **The backup.** A job page that shows a `queued` or `running` job calls `wakeWorker()` when it loads. If a wake call was ever lost, the job starts the next time anyone looks at it.

### Job page refresh
| Job state | Refresh |
| --- | --- |
| `queued` or `running` | every 5 s, as now |
| `needs_review` | every 60 s, stopping after 10 minutes. A **Refresh** button stays. |
| finished | none, as now |
| tab hidden | paused; one refresh when the tab is shown again |

### Settings
| Name | Where | Value |
| --- | --- | --- |
| `WORKER_IDLE_REST_MINUTES` | Railway | `5` |
| `WORKER_WAKE_TOKEN` | Railway and Vercel | the same new random value |
| `WORKER_WAKE_URL` | Vercel | `https://<worker>.up.railway.app/wake` |

**In the dashboards:**
- **Railway:** Settings → Networking → **Generate Domain** for the worker, and Settings → **Serverless** turned on.
- **Neon:** the `main` compute set to 0.25 CU at most.

### Bundled worker
- **The idea.** `esbuild` bundles `apps/worker/src/main.ts` and the workspace packages into one `dist/main.mjs`. Native and large packages stay outside the bundle: `sharp`, `@huggingface/transformers`, `onnxruntime-node` and `pg-boss`. The Dockerfile then runs `node dist/main.mjs`.
- **The check before switching.** Measure the worker's idle memory and start-up time on Railway with `tsx` and with the bundle. Switch only if the bundle saves at least 50 MB or 2 s.

## Expected cost
- **Each burst of jobs keeps things awake beyond the job itself:**
  - Neon: about 10 minutes (5 before the worker rests, then 5 before Neon sleeps);
  - Railway: about 15 minutes (5 before the worker rests, then 5–10 before Railway sleeps).
- **Neon:** at 30 separate jobs a day, about 6–7 hours a day, or roughly **50 CU-hours a month** at 0.25 CU. Jobs that come together share one awake period. A quiet day costs only what people's visits to the website cost.
- **Railway:** billed only while awake, about a quarter of today's cost or less.
- **Vercel:** unchanged, free.
- **The price paid:** the first job after a quiet spell starts about 30–60 s later, while Railway and Neon start. Jobs in the same burst do not wait.

## Risks
- **A wake is lost.** The helper retries for about 80 s, and an open job page wakes the worker again. A job is never lost, only delayed until the next wake.
- **A job arrives just as the worker goes to rest.** The second check before closing finds it. A wake that arrives while the worker is closing makes it start again.
- **Strangers call the wake address.** Without the token nothing touches the database. Railway still starts the container for a moment, which costs a few seconds of runtime.
- **Railway's sleep timer.** Its documents say 5 or 10 minutes. Measure it after deploying and note the real value here.
- **Something still sends outgoing traffic while resting** (a forgotten timer, a library's telemetry), and Railway never sleeps. Check after deploying: the service must show **Sleeping** about 15 minutes after the last job.

## How it will be tested
- **Unit:**
  - the idle check counts only `queued`/`running` jobs and waiting messages;
  - rest is skipped when the second check finds work;
  - `/wake` refuses a missing or wrong token and resumes a resting worker;
  - `wakeWorker()` retries and stops at the first `200`.
- **Worker integration (embedded Postgres):** start a worker with a rest time of a few seconds, let it rest, create a job, call `/wake`, and the job is delivered.
- **Web:** starting a job, a review decision and a KIE callback each call `wakeWorker()`.
- **Production:**
  1. After deploying, wait about 20 minutes with no jobs. Railway shows **Sleeping**, and Neon shows the compute **Idle**.
  2. Start a photo job and time how long it takes to begin.
  3. Check Neon's CU-hours after a week.

### Checked in production (2026-12-18)
- After deploying with `WORKER_IDLE_REST_MINUTES=5`:
  - `/health` answered `{"ok":true,"state":"resting"}`;
  - `/wake` without the token answered 401;
  - the website still loaded.
- **The website woke the resting worker:** a "Make a 3D photo" request ([0036](0036-3d-photo-on-request.md)) on a delivered job was queued while the worker rested. The worker woke, made the loop, and the page showed it. That is the same wake path a new job uses, and it cost nothing.
- **Still to check:**
  - Railway shows **Sleeping** and Neon shows **Idle** after about 20 quiet minutes;
  - how long a new job takes to start from sleep;
  - Neon's CU-hours after a week.

## How it was implemented
- **`packages/config/src/env.ts`:**
  - in the `worker` group: `WORKER_IDLE_REST_MINUTES` (default 0), `WORKER_WAKE_TOKEN` (24 characters or more), `PORT`;
  - a new `wake` group for the website: `WORKER_WAKE_URL`, `WORKER_WAKE_TOKEN`.
- **`packages/db/src/pipeline.ts`:** `countUnfinishedJobs` (`queued` or `running`).
- **`packages/queue/src/index.ts`:** `pendingAdvanceCount`, read from `pgboss.job` rather than pg-boss's cached statistics.
- **`apps/worker/src/rest.ts`:**
  - `RestingWorker`: idle check, rest with a second check, wake, and starting again when woken while closing;
  - `startWakeServer`: `/wake` and `/health`;
  - `tokenMatches`: compares in constant time.
- **`apps/worker/src/main.ts`:**
  - rests only when `WORKER_IDLE_REST_MINUTES > 0`, and refuses to start without a token and port;
  - every start also runs the sweeper once.
- **`apps/web/src/server/wake.ts`:** `pingWorker`, `wakeTarget` and `wakeWorker`, which runs in `after()`.
- **`apps/web/src/server/services.ts`:** `wakingQueue` wraps the pipeline's queue.
- **Job pages:** call `wakeWorker()` for a `queued` or `running` job.
- **`AutoRefresh`:** pauses in a hidden tab and stops after `stopAfterSeconds`. The store page refreshes a job in review every 60 s for 10 minutes and has a **Refresh** button.
- **Tests:**
  - `apps/worker/test/rest.test.ts`: rest timing, the second check, wake while closing, errors, the wake server and its token;
  - `apps/worker/test/rest-db.test.ts`: the real queue on the test Postgres, where a message sent while resting is handled after a wake; plus which job states count as work;
  - `packages/queue/test`: `pendingAdvanceCount`;
  - `apps/web/test/wake.test.ts`: retries, a wrong token, and waking only after a successful queue.
- **Not done yet:** the bundled worker. It waits for the memory and start-up measurement on Railway that this record asks for.

## Revisit when
- Jobs come all day long. The worker then rarely rests, and paid plans may be simpler.
- Railway changes how Serverless decides a service is idle.
- The 30–60 s delay after a quiet spell bothers the stores.
