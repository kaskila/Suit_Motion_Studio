# 0003 · pg-boss for the queue

- **Status:** Implemented (queue layout changed: see [0025](0025-worker-queue-cli.md))
- **Date:** 2026-12-15
- **Phase:** 1

## Context
Jobs need a queue that survives restarts and supports delayed retries for polling.

## Decision
pg-boss, inside the same Postgres.

## Why
No extra vendor or bill. Job rows and queue entries can be written in one transaction. Inngest and Trigger.dev were turned down: they're good, but they add a dependency we don't need at pilot scale.

## How it works
First plan: queues per provider (`kie-image`, `kie-video`, `openai`) with concurrency limits. Built instead: one `advance-job` queue with one waiting message per job, and a `sweep` schedule. Polling uses delayed jobs (`startAfter`). See [0025](0025-worker-queue-cli.md) for why.

## How it was implemented
`packages/queue` (`PgBossQueue`), in the `pgboss` schema of the same database. Details and tests in [0025](0025-worker-queue-cli.md).

## Revisit when
More than about 10,000 jobs a day, or a managed dashboard becomes worth paying for.
