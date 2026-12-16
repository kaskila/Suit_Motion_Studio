# 07 · The queue and the worker

Code: `packages/queue/src/index.ts`, `apps/worker/src/`. Records: [0002](../decisions/0002-two-programs-one-postgres.md), [0003](../decisions/0003-pg-boss-queue.md), [0025](../decisions/0025-worker-queue-cli.md).

## pg-boss: a queue inside Postgres

**pg-boss** is a job queue that stores its messages in Postgres tables (in a `pgboss` schema). There is no separate queue server (no Redis) to run or pay for, and a message can be queued in the same database as the job it belongs to.

Two queues are used:

| Queue | Message | Notes |
| --- | --- | --- |
| `advance-job` | "call `advanceJob` for job X", optionally "not before time T" | One message per job at most is waiting (the job id is the *singleton key*). Asking to advance a job that already has a later message pulls that message forward instead of adding a second one. |
| `sweep` | "run the sweeper" | Scheduled every minute with a cron expression. |

If handling a message throws, pg-boss tries it again (3 times, 30 s apart). Messages that run longer than 15 minutes are treated as lost.

pg-boss runs over a small adapter (`createSqlExecutor`) so it works on both connection types, including Neon's WebSocket transport.

## The worker

`pnpm worker` starts `apps/worker/src/main.ts`, which:

1. reads the settings and builds the **dependencies**: database, queue, file store, KIE, the LLM chosen by `LLM_PROVIDER`, mailer, alerts, Telegram messenger, ffmpeg and the music library (`deps.ts`). With `FAKE_PROVIDERS=1`, the database and queue are real and everything else is a fake;
2. checks ffmpeg is installed and copies the prompt seeds into the database;
3. handles up to `WORKER_CONCURRENCY` jobs at once (default 4);
4. on Ctrl+C or a stop signal, finishes the messages in hand (up to 30 s) and exits.

The worker holds no state of its own. Several can run side by side; the queue and the compare-and-set updates stop them from treading on each other.

## ffmpeg

**ffmpeg** is the standard command-line tool for video. `FfmpegMedia` (`ffmpeg.ts`) runs it as a child process for merge, still frames and thumbnails, and uses **ffprobe** to read a clip's size, frame rate, length and whether it has sound. `FFMPEG_PATH` and `FFPROBE_PATH` point to them if they aren't on the PATH.

## The music library

Tracks live in R2 under `library/music/`, with a `manifest.json` listing each track's title, length and licence. `pnpm job music add` uploads a track and updates the manifest. The worker caches the manifest for 5 minutes.

## Docker

`apps/worker/Dockerfile` builds the image the worker will run in when hosted: Node 26 on Debian slim, plus ffmpeg, with only the worker's production dependencies, running as a non-root user. GitHub builds it on every push to make sure it still works.
