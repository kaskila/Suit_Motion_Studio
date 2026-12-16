# 0025 · The worker: one pg-boss queue, real ffmpeg, and a developer CLI

- **Status:** Implemented
- **Date:** 2026-12-16
- **Phase:** 1

## Context
Slice 1 built the step runner ([0023](0023-step-runner.md)) and tested it with an in-memory queue and a fake clock. To run real jobs we need a long-running worker process, a durable queue, real video tools and a way to start and inspect jobs before any web page exists ([0015](0015-worker-cli-first.md)).

## Decision
- **One queue, `advance-job`, carrying only a job ID.** The worker answers every message with `advanceJob(jobId)`. This replaces the per-provider queues sketched in [0003](0003-pg-boss-queue.md). pg-boss still runs in the same Postgres, under its own `pgboss` schema.
- **At most one waiting message per job.** The queue uses pg-boss policy `short` with the job ID as `singletonKey`. When a message for "now" arrives while a later one waits (a KIE callback during a 60 s poll wait), the waiting message is moved forward instead of a second one being added.
- **A `sweep` schedule every minute** runs the sweeper. pg-boss keeps one schedule across all workers.
- **pg-boss uses our own SQL runner** (`createSqlExecutor` in `@sms/db`), so it works over Neon's WebSocket transport on networks that block port 5432 ([0022](0022-neon-websocket-transport.md)).
- **Real ffmpeg** (`FfmpegMedia`) implements `MediaTools` ([0007](0007-ffmpeg-on-worker.md)).
- **A developer CLI** (`pnpm job ...`) starts jobs, follows them, and lets an admin approve, reject or replay jobs in review.

## Why
- One queue keeps the rule "every decision is in `advanceJob`". Per-provider queues would split concurrency control between the queue and the runner. Provider limits can later be added inside the steps if KIE or OpenAI starts refusing requests.
- Without the singleton key, every callback and every sweep would add another message. Two messages per job turn into two polling chains that never merge, then four. One waiting message per job keeps polling at the planned rate.
- `short` (one queued, any number active) lets a running `advanceJob` queue its own next run. `stately` or `exclusive` would refuse that message while the current one is still active.
- The CLI gives the admin a working replacement for n8n before the admin panel exists, and it is the tool for Phase 2 calibration.

## How it works

```mermaid
flowchart LR
  CLI[pnpm job run] -->|startJob| DB[(Postgres)]
  CLI -->|advance| Q[advance-job queue]
  CB[KIE callback] -->|handleKieCallback| Q
  S[sweep, every minute] -->|stale jobs| Q
  Q --> W[worker: advanceJob]
  W -->|next run, maybe delayed| Q
  W --> DB
  W --> KIE & OpenAI & R2 & ffmpeg
```

- `advance(jobId, delay)` sends a message with `startAfter = now + delay`. If one already waits and the delay is 0, it updates the waiting message's `startAfter` to now. A message asking for a later time than the waiting one is dropped: the job runs sooner than asked, which `advanceJob` handles, because it re-checks the time itself.
- A failed `advanceJob` is retried by pg-boss three times, 30 s apart. After that, the sweeper picks the job up within two minutes.
- Stopping the worker (Ctrl+C or SIGTERM) waits up to 30 s for running messages. A step cut short is picked up again by its lease or by the sweeper ([0023](0023-step-runner.md)).
- **Merge** re-encodes every clip to the first clip's size and frame rate (H.264, crf 18, yuv420p, `+faststart`). With music, the track loops if it is shorter than the video and fades out over the last second. With no music (`keepVeoAudio`, or an empty library), the clips' own audio is crossfaded for 0.5 s at each join. If a clip has no audio and there is no music, the video is silent. QA frames and the thumbnail are JPEGs taken with `-ss` before `-i`.
- **Fake mode** (`FAKE_PROVIDERS=1`) keeps the real database and queue but uses instant fakes for KIE, OpenAI, storage, ffmpeg and music. The CLI plays KIE's part by calling the callback handler as soon as a task step is waiting, so a fake video job finishes in about 30 s.

CLI commands:

| Command | What it does |
| --- | --- |
| `pnpm job run --photo f.jpg --type video [--direct] [--brand ...] [--audience ...] [--suit ...] [--keep-veo-audio]` | Creates (or tops up to 10 credits) a dev brand, starts the job, runs a worker in the same process, prints each step as it changes, then prints the summary and captions and saves the files to `out/<jobId>/` |
| `pnpm job watch <id>` | Runs a worker and follows an existing job |
| `pnpm job status <id>` | Steps, cost per step, review reason, waiting queue messages |
| `pnpm job approve <id>` | Only after a failed or unverified quality check: continue with the kept image or video. The review flag stays on the job |
| `pnpm job reject <id> --reason ...` | Fail the job, return the credits, email the store |
| `pnpm job replay <id> --from <step>` | Start again from a step. Can create paid tasks again: check the KIE dashboard first for `submit_unknown` jobs |
| `pnpm job music add/list` | Manage the music library ([0026](0026-music-library-in-storage.md)) |
| `pnpm worker` | The long-running worker |

## How it was implemented
- `packages/queue/src/index.ts`: `PgBossQueue` with `advance`, `onAdvance`, `onSweep`, `scheduleSweep` and `pendingFor`. Queue `advance-job`: policy `short`, `expireInSeconds` 900, `retryLimit` 3, `retryDelay` 30.
- `packages/db/src/client.ts`: `createSqlExecutor(url, {transport})`, a plain `executeSql` over `pg` or Neon's pool. A query with several statements returns one result per statement, and the rows of all of them are returned. pg-boss checks for this: its background-migration claim fails with "Cannot read properties of undefined (reading 'some')" if only the last statement's rows come back.
- `packages/db/src/dev.ts`: `ensureDevBrand` (refuses to run with `NODE_ENV=production`). It gives a new brand a placeholder owner at a `.invalid` address, so the log mailer shows the delivery email.
- `packages/pipeline/src/runner.ts`: `resolveReview(deps, jobId, {approve | reject | replay})`. It shares the transition follow-up (queue, admin alert, store email) with the runner.
- `apps/worker/src/ffmpeg.ts` (`FfmpegMedia`), `deps.ts` (`buildWorker` from env), `main.ts` (`startWorker`, signals), `cli.ts`, `music.ts`, plus a `Dockerfile` (Node 26 slim + Debian ffmpeg, production dependencies only, runs as `node`).
- `@sms/config` has a new `worker` group: `FFMPEG_PATH`, `FFPROBE_PATH`, `WORKER_CONCURRENCY` (default 4).
- `FakeKie` takes a default `pendingPolls`. The worker's fake mode uses 0, because a real KIE callback means the result is ready.
- Tests:
  - `packages/queue/test/queue.test.ts` (5): delivery, one waiting message per job, pull-forward on "now", a new message while one is active, delays.
  - `packages/pipeline/test/review.test.ts` (5): approve, reject, replay and the refusals.
  - `apps/worker/test/ffmpeg.test.ts` (9): real ffmpeg on generated 8 s clips. Music shorter than the video loops, Veo audio is kept, a silent clip, a clip of another size, frames and thumbnail, errors. Skipped when ffmpeg is missing; CI installs it.
  - `apps/worker/test/music.test.ts` (4).
- CI builds the worker image and runs `ffmpeg -version` in it (`worker-image` job). Nothing is pushed.
- Checked by hand on Neon `dev` with `FAKE_PROVIDERS=1 pnpm job run --photo test.jpg --type video`: all nine steps delivered through the real queue in about 30 s.
- **Surprises:**
  - ffmpeg 9 fails outright when asked for a frame past the end, where older versions wrote nothing. Both now give "no frame at N s".
  - On Windows, embedded-postgres' own cleanup failed with `EBUSY` when several test packages stopped at once. The test setup now deletes the folder itself, with retries ([0019](0019-embedded-postgres-for-tests.md)).
- **Not done here:** the KIE callback route in `apps/web`. `handleKieCallback` is written and tested. The route itself will be a few lines in the web app when the web app is first deployed, because a laptop cannot receive callbacks anyway and runs on polling (`KIE_CALLBACK_BASE_URL` empty).

## Revisit when
KIE or OpenAI rate limits start failing steps (add per-provider limits), or one worker's ffmpeg work slows other jobs (run merge on its own queue).
