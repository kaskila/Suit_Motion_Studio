# 0003 · pg-boss for the queue

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Context
Jobs need a queue that survives restarts and supports delayed retries for polling.

## Decision
pg-boss, inside the same Postgres.

## Why
No extra vendor or bill. Job rows and queue entries can be written in one transaction. Inngest and Trigger.dev were turned down: they're good, but they add a dependency we don't need at pilot scale.

## How it works
Queues per provider (`kie-image`, `kie-video`, `openai`) with concurrency limits. Polling uses delayed jobs (`startAfter`).

## How it was implemented
Not implemented yet (Phase 1).

## Revisit when
More than about 10,000 jobs a day, or a managed dashboard becomes worth paying for.
