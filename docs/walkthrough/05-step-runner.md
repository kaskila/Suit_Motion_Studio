# 05 · The step runner

The step runner is the engine that moves a job from one step to the next. It is the most careful part of the code, because it spends real money and must survive crashes. Code: `packages/pipeline/src/runner.ts`, `flow.ts`, `packages/db/src/pipeline.ts`. Records: [0005](../decisions/0005-never-resubmit-submitting.md), [0023](../decisions/0023-step-runner.md).

## One function: `advanceJob(jobId)`

Every time the worker gets a message for a job, it calls `advanceJob`. That function looks at the job's current step and does **one** thing:

- a step that hasn't started → start it;
- a step waiting on a provider → check whether the provider has finished (if it's time to);
- a step that succeeded → create the next step from the flow;
- nothing to do yet → tell the queue when to come back.

It is **idempotent**: calling it twice, or from two workers at once, gives the same result as calling it once. That makes it safe to retry after any failure.

## Changes are compare-and-set

Each status change says what the step must currently be: "set this step to `waiting`, *only if* it is still `submitting`". If another worker got there first, the change does nothing and this worker backs off. `transitionJob` also locks the job row while it changes the job, its step and (on failure) the refund together.

## Two kinds of step

```
work inside the worker:  pending → running → succeeded | failed
a paid provider task:    pending → submitting → waiting → succeeded | failed
```

**Local steps** (analyze, image_qa, merge, video_qa, captions, deliver) hold a **lease** while `running`: 3 minutes by default, 6 for merge, 5 for video_qa. If the worker dies, the lease runs out and another worker runs the step again.

**Task steps** (image, video_1, extend) follow the **submit protocol**:

1. Mark the step `submitting` and commit. *Then* call the provider.
2. When the provider returns a task id, store it and mark the step `waiting`.

If the worker crashes between 1 and 2, we don't know whether KIE took the task. A step in `submitting` is **never submitted again** automatically, because that could pay twice. Instead it waits 10 minutes for a matching callback and then goes to a person for review (`submit_unknown`).

## Waiting for providers: polling

KIE tasks take minutes. A `waiting` step is checked on a timer: images every 30 seconds, videos every 60, up to 20 checks. Between checks the job isn't held by anyone; the queue simply delivers the next "advance" message at the right time. A KIE callback (once the web app receives them) just pulls that check forward.

## When something fails

- A failure with a retryable kind (timeout, network, rate limit, provider unavailable) is tried again after **30 s, then 120 s, then 300 s**. Each step kind has its own retry limit (for example 2 new tasks for a failed image or video).
- A failure that won't fix itself (invalid request, unauthorized, out of credit) fails the job at once.
- A failed job is refunded in the same transaction that marks it failed.

## Loops for quality

- **image_qa** that fails asks for a new image, up to 3 images in total.
- **video_qa** that fails remakes the video once.
- If the judge itself can't answer (provider down), the job goes to review (`judge_unavailable`) rather than passing unchecked.
- If the last try still fails, the job goes to review (`qa_failed`), unless the brand has chosen to auto-deliver flagged jobs.

## The sweeper

Once a minute a **sweeper** looks for jobs that have made no progress for 2 minutes (a lost message, an expired lease) and queues them again. Because `advanceJob` is idempotent, an extra nudge is always harmless.
