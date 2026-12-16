# 0023 · The step runner: one safe "advance" call, compare-and-set, and a sweeper

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 1

## Context
A job runs for 15 to 25 minutes across nine steps, three of which start paid KIE tasks. Workers crash, deploys restart them, KIE callbacks and polls can arrive together, and the queue can deliver a message twice. Whatever happens, a paid task must never be submitted twice ([0005](0005-never-resubmit-submitting.md)), a job must never get stuck, and credits must always end up settled or refunded.

## Decision
All pipeline work goes through one function, `advanceJob(jobId)`. It reads the job's current step and does **the one thing that moves it on**. It is safe to call at any time, any number of times, from any number of workers. Three rules make that true:

1. **Every step status change is a compare-and-set.** "Move from `pending` to `submitting`" only succeeds if the step is still `pending`. The one worker whose update succeeds is the only one allowed to call KIE.
2. **Moving a job to its next step locks the job row** (`transitionJob`). The move only applies if the step it starts from is still the newest attempt of the job's current step, so two workers that both see "image_qa succeeded" create one next step, not two.
3. **A sweeper** sends every job that has not changed for 2 minutes back to the queue. Lost queue messages, crashed workers and missed callbacks all heal through the same path.

## Why
- One entry point is easy to reason about and easy to test: the queue, KIE callbacks and the sweeper all call the same function.
- Compare-and-set needs no long-held locks. A provider call can take a minute, and holding a Postgres transaction open for that long would be fragile.
- Turned down: a state machine that keeps work in memory, or a per-job lock held for the whole step. Both lose work or deadlock when a worker dies mid-step.

## How it works

```mermaid
flowchart TD
  A[advanceJob] --> S{current step status}
  S -- none yet --> F[create first step]
  S -- pending --> P{paid task?}
  P -- no --> L[claim: pending→running<br/>run handler<br/>running→succeeded / failed]
  P -- yes --> T[write prompt once, save it<br/>claim: pending→submitting<br/>submit to KIE<br/>submitting→waiting]
  S -- running --> R[lease over? back to pending]
  S -- submitting --> U[under 10 min: wait for a callback<br/>after: needs_review submit_unknown]
  S -- waiting --> W[poll if due, or a callback came in<br/>copy result to R2, then succeeded]
  S -- succeeded --> N[decide next step<br/>QA loops, review, deliver]
  S -- failed --> X[retry with backoff<br/>or review, or fail + refund]
```

**Step kinds**
- *Local steps* (`analyze`, `image_qa`, `merge`, `video_qa`, `captions`, `deliver`) run inside the worker: `pending → running → succeeded | failed`. If a worker dies, the step stays `running` until its lease runs out (3 minutes, 6 for `merge`, 5 for `video_qa`). It then goes back to `pending` and runs again. Running one again costs at most a few cents of OpenAI.
- *Task steps* (`image`, `video_1`, `extend`) follow the submit protocol: `pending → submitting → waiting → succeeded | failed`.

**The submit protocol, step by step**
1. If the step has no prompt yet, the prompt writer runs and the prompt is saved in `input.prompt`. A retry or a restart reuses it.
2. Compare-and-set `pending → submitting` with a fresh random `callbackToken`. Only the winner goes on.
3. Submit to KIE.
   - If KIE answers with an error code, nothing was created, so the step fails normally and may be retried.
   - If **no answer** comes back (timeout or dropped connection), KIE may have created the task. The step **stays in `submitting`**. If a callback naming the task arrives within 10 minutes, the step moves to `waiting` with that task ID. Otherwise the job goes to `needs_review` with reason `submit_unknown`, and it is never submitted again.
4. Compare-and-set `submitting → waiting` with the task ID, then poll after the interval.

**Polling**
- Image steps are polled every 30 s and video steps every 60 s.
- The limit is **time-based**: 20 intervals after the submit, so 10 minutes for images and 20 for videos. Extra polls triggered by callbacks or the sweeper don't use up the limit.
- A failed poll (a network error) is not a failed task: the worker tries again next interval.
- On success, the file is **copied into R2 first**, and only then is the step marked succeeded. If the copy fails, the worker tries again in 30 s.

**Callbacks**
- `handleKieCallback(token, body)` finds the step by its token. It does not trust the body: it only records that a callback came, and asks for the job to be advanced.
- The next advance then polls KIE at once, even inside the poll interval, and that poll decides the result.
- A callback for an unknown token is refused. One whose task ID doesn't match the step is ignored.

**Retries and backoff**
- A failed step is retried as a new attempt (a new `job_step` row).
- The waits before each retry are 30 s, 2 min, then 5 min, set through `notBefore`.
- Limits per step:
  - `analyze` and `captions`: 2 retries
  - KIE task steps: 2 retries
  - `deliver`: 3 retries
  - other steps: 1 retry
- A retry keeps the step's input, so it reuses the same prompt and corrections.
- OpenAI calls also retry inside one attempt, twice, for 429, 5xx and timeouts. Repeating an OpenAI call creates nothing.
- A content-policy block goes straight to review. Running out of retries fails the job: the credits are refunded, the store is emailed and the admin is alerted.

**QA loops** ([0010](0010-qa-score-in-code.md))
- **Image passes:** go on to the next step.
- **Image fails, fewer than 3 images made:** a new `image` attempt, with the judge's mismatches and correction in its input. The prompt writer receives them.
- **Image fails, 3 images made:** the best-scoring image is kept, and the job goes to `needs_review` (`qa_failed`). If the brand has `autoDeliverFlagged`, the job is delivered with a flag and the admin is alerted instead.
- **Judge down:** the result is `verified: false`, and the job goes to review (`judge_unavailable`). The flag rule above applies here too.
- **Video fails once:** `video_1` and `extend` are redone with the corrections. A second failure goes to review or is flagged.

**Credits** follow the job: they are held at creation ([0011](0011-credit-ledger-locking.md)). `deliver` settles them in the same transaction that marks the job `delivered` and the final files `isFinal`. `fail` refunds them in the same transaction that marks the job `failed`.

## How it was implemented
- **Runner:** `packages/pipeline/src/runner.ts` has `advanceJob`, `handleKieCallback` and `sweep`.
- **Step handlers:**
  - `steps/local.ts`: analyze, image_qa, merge, video_qa, captions, deliver
  - `steps/tasks.ts`: image, video_1, extend, each with prepare, submit, poll and store
- **Flow and retry limits:** `flow.ts`.
- **Database:** `packages/db/src/pipeline.ts`.
  - `casStep` and `finishStep` (which also adds the step's cost to the job)
  - `transitionJob`, which locks the job row, plus the asset, QA, caption and prompt helpers
  - Following the package rule, only `@sms/db` writes SQL.
- **Migration** `0002_pipeline_step_fields.sql` adds:
  - the `running` status
  - `job_step.output`, `last_polled_at`, `callback_received_at` and `not_before`
- **Constants** (all in `@sms/config`): `RETRIES`, `BACKOFF_SECONDS`, `STEP_LEASE_SECONDS`, `SUBMIT_UNKNOWN_WAIT_SECONDS` and `SWEEP_STALE_SECONDS`.
- **Starting a job:** `startJob` (`start.ts`) checks the upload (JPEG, PNG or WebP, at most 15 MB), creates the job and holds its credits, stores the source photo and queues the job. If the photo cannot be stored, the job fails and is refunded at once.
- **Direct-image jobs still run `analyze`.** Captions and the video judge need the SuitSpec. This is a small change from [docs/02-pipeline.md](../02-pipeline.md), which listed `image_qa` as the first step. The store photo's `image_qa` checks only defects (pass at `defects ≥ 7`), and there's no regeneration: the store's own photo can't be remade.

**Tests:** 31 in `packages/pipeline/test`. They run on the throwaway Postgres with fake providers and a fake clock, so a 16-minute video job takes milliseconds.
- `pipeline.test.ts`:
  - happy paths for photo, video and direct-image jobs
  - an image regenerated with corrections
  - three failed images leading to review with the best image kept
  - delivery with a flag
  - the judge being down
  - a video redone once
  - task retry with backoff and the prompt reused
  - a job that fails and is refunded, with the email and the alert
  - content policy
  - the polling window running out
  - a malformed OpenAI answer
- `resume.test.ts`:
  - five workers racing on one pending step, which submit once
  - a lost submit answer, which is never resubmitted and goes to review
  - a callback that rescues a lost answer
  - a crash between the claim and the submit
  - a new worker resuming through the sweeper without resubmitting
  - callbacks with an unknown token, a mismatched task ID, or arriving early (which triggers a poll at once)
  - a lease expiring
- `units.test.ts`: scoring, captions, the flow, and the upload checks.

**Found while testing:**
- **The test database encoding.** On Windows, the throwaway Postgres was created in WIN1252 and could not store the 👔 emoji in the V5 caption prompt. The test setup now runs `initdb` with UTF-8, which matches Neon ([0019](0019-embedded-postgres-for-tests.md)).
- **A test bug:** the sweeper test enqueued every stale job in the shared test database, including jobs from tests running in parallel. It now runs only its own job.

## Revisit when
- A job needs a step that depends on two earlier steps at once (the runner assumes one current step).
- Queue volume makes the 2-minute sweeper too coarse or too heavy (it reads at most 100 jobs per run).
- KIE documents an idempotency key for task creation: then a lost submit answer could be retried safely instead of going to review.
