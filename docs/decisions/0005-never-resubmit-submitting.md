# 0005 · Never resubmit a step left in `submitting`

- **Status:** Implemented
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
Phase 0 added the `submitting` step status and the `callbackToken` column (`packages/db/src/schema.ts`). Phase 1 added the logic, described in full in [0023](0023-step-runner.md):
- `submitTask` in `packages/pipeline/src/runner.ts` moves the step from `pending` to `submitting` with a compare-and-set. Only the worker whose update succeeds calls KIE.
- A submit that gets no answer (`ProviderError.maybeAccepted`, set by `packages/providers/src/http.ts` for timeouts and dropped connections) leaves the step in `submitting`.
- `checkSubmitting` waits `SUBMIT_UNKNOWN_WAIT_SECONDS` (10 min) for a callback naming the task. Then it sends the job to `needs_review` with reason `submit_unknown`.
- Tests in `packages/pipeline/test/resume.test.ts`: five workers racing on one step submit once; a lost answer is never resubmitted; a callback rescues a lost answer; a crash between the claim and the submit does not resubmit.

## Revisit when
KIE supports idempotency keys. Then resubmitting with the same key becomes safe.
