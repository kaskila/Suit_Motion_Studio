# 0005 · Never resubmit a step left in `submitting`

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Context
If the worker dies after KIE accepts a task but before the task ID is saved, a retry would pay twice.

## Decision
A step is marked `submitting` before the provider call. A step found in `submitting` with no task ID is never resubmitted. The worker waits 10 minutes for a callback that matches the token, then sends the job to review with reason `submit_unknown`.

## Why
One admin look is cheaper than a hidden second generation.

## How it works
See the resume rules in [02-pipeline.md](../02-pipeline.md).

## How it was implemented
Phase 0 added the `submitting` step status and the `callbackToken` column (`packages/db/src/schema.ts`). The logic comes in Phase 1.

## Revisit when
KIE supports idempotency keys. Then resubmitting with the same key becomes safe.
