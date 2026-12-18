/**
 * The step runner. `advanceJob` looks at a job's current step and does the one
 * thing that moves it on. It is safe to call at any time, any number of times,
 * from several workers at once:
 *
 * - every step status change is a compare-and-set (casStep / finishStep);
 * - moving to the next step locks the job row (transitionJob);
 * - a paid task is submitted only by the worker that moved the step from
 *   `pending` to `submitting`, and a step found in `submitting` is never
 *   submitted again (docs/decisions/0005).
 *
 * The queue calls advanceJob; so do KIE callbacks and the sweeper.
 *
 * A delivered job can still have extras to make, such as the 3D photo
 * (docs/decisions/0036): advanceJob runs those and nothing else.
 */
import { randomBytes } from 'node:crypto';
import {
  BACKOFF_SECONDS,
  RETRIES,
  STEP_LEASE_SECONDS,
  SUBMIT_UNKNOWN_WAIT_SECONDS,
  SWEEP_STALE_SECONDS,
} from '@sms/config';
import {
  EXTRA_STEP_KINDS,
  TERMINAL_JOB_STATUSES,
  addStepCost,
  brandOwnerEmails,
  casStep,
  findStaleExtraJobs,
  findStaleJobs,
  findStepByCallbackToken,
  finishStep,
  forBrand,
  getJob,
  latestStep,
  listSteps,
  mergeStepInput,
  requestExtraStep,
  transitionJob,
  updateStep,
  type Job,
  type JobStep,
  type StepKind,
  type Transition,
} from '@sms/db';
import { isProviderError } from '@sms/providers';
import { meteredLlm } from './balance';
import { StepError, type StepContext } from './context';
import type { PipelineDeps } from './deps';
import { flowFor, nextKind, retryLimit } from './flow';
import { LOCAL_STEPS } from './steps/local';
import { TASK_STEP_DEFS, type TaskStep } from './steps/tasks';

type Outcome = {
  retryable: boolean;
  contentPolicy?: boolean;
  insufficientBalance?: boolean;
  timedOut?: boolean;
};

const secondsBetween = (later: Date, earlier: Date) => (later.getTime() - earlier.getTime()) / 1000;

// ---------------------------------------------------------------- entry points

export async function advanceJob(deps: PipelineDeps, jobId: string): Promise<void> {
  const job = await getJob(deps.db, jobId);
  if (!job) return deps.log.warn('advance: job not found', { jobId });
  if (job.status === 'delivered') return advanceExtras(deps, job);
  if (TERMINAL_JOB_STATUSES.includes(job.status) || job.status === 'needs_review') return;

  if (!job.currentStep) {
    const first = flowFor(job)[0]!;
    await apply(deps, job, null, { kind: 'step', step: first });
    return;
  }

  const step = await latestStep(deps.db, job.id, job.currentStep);
  if (!step) return deps.log.error('advance: current step has no row', { jobId, kind: job.currentStep });

  switch (step.status) {
    case 'pending':
      return runPending(deps, job, step);
    case 'running':
      return checkLease(deps, job, step);
    case 'submitting':
      return checkSubmitting(deps, job, step);
    case 'waiting':
      return pollTask(deps, job, step);
    case 'succeeded':
      return afterSuccess(deps, job, step);
    case 'failed':
      return afterFailure(deps, job, step);
  }
}

/**
 * A KIE callback. The token in the URL identifies the step; the body is not
 * trusted: it only tells us to poll now (docs/01-architecture.md, Security).
 */
export async function handleKieCallback(
  deps: PipelineDeps,
  token: string,
  body: unknown,
): Promise<'accepted' | 'unknown_token' | 'ignored'> {
  const step = await findStepByCallbackToken(deps.db, token);
  if (!step) return 'unknown_token';
  const now = deps.clock.now();
  const taskId = (body as { data?: { taskId?: unknown } } | null)?.data?.taskId;

  if (step.status === 'submitting') {
    // The submit answer was lost but KIE tells us the task ID: carry on waiting for it.
    if (typeof taskId === 'string' && taskId) {
      await casStep(deps.db, step.id, ['submitting'], {
        status: 'waiting',
        providerTaskId: taskId,
        callbackReceivedAt: now,
      });
    }
  } else if (step.status === 'waiting') {
    if (typeof taskId === 'string' && step.providerTaskId && taskId !== step.providerTaskId) {
      deps.log.warn('callback task ID does not match the step', { stepId: step.id });
      return 'ignored';
    }
    await updateStep(deps.db, step.id, { callbackReceivedAt: now });
  } else {
    return 'ignored';
  }
  await deps.queue.advance(step.jobId);
  return 'accepted';
}

/** Send jobs that have not moved for a while back to the queue. Run every minute. */
export async function sweep(deps: PipelineDeps): Promise<string[]> {
  const olderThan = new Date(deps.clock.now().getTime() - SWEEP_STALE_SECONDS * 1000);
  const ids = [
    ...(await findStaleJobs(deps.db, olderThan)),
    ...(await findStaleExtraJobs(deps.db, olderThan)),
  ];
  for (const id of ids) await deps.queue.advance(id);
  return ids;
}

// ---------------------------------------------------------------- extras after delivery

export type ExtraResult = { ok: true; message: string } | { ok: false; message: string };

/**
 * Ask for an extra on a delivered job: today only the 3D photo
 * (docs/decisions/0036). It is free: the job's status and credits do not
 * change, and nothing is sent again by email or Telegram. The caller checks
 * that the person may see the job.
 */
export async function requestExtra(deps: PipelineDeps, jobId: string, kind: StepKind): Promise<ExtraResult> {
  if (!EXTRA_STEP_KINDS.includes(kind)) return { ok: false, message: `${kind} is not an extra` };
  const job = await getJob(deps.db, jobId);
  if (!job) return { ok: false, message: 'job not found' };
  if (job.status !== 'delivered') return { ok: false, message: 'the job is not delivered yet' };
  const qa = await latestStep(deps.db, job.id, 'image_qa');
  if (!qa?.output || typeof qa.output.approvedAssetId !== 'string') {
    return { ok: false, message: 'this job has no approved model photo' };
  }
  const last = await latestStep(deps.db, job.id, kind);
  if (last?.status === 'succeeded' && last.output && !last.output.skipped) {
    return { ok: false, message: 'this job already has a 3D photo' };
  }
  const r = await requestExtraStep(deps.db, job.id, kind);
  if (!('step' in r)) return { ok: false, message: 'the job is not delivered yet' };
  // Queued again even when one was already waiting: a lost queue message is then replaced.
  await deps.queue.advance(job.id);
  return { ok: true, message: r.created ? 'making the 3D photo' : 'the 3D photo is already being made' };
}

/** Run the extras of a delivered job that are waiting, or check on one that is running. */
async function advanceExtras(deps: PipelineDeps, job: Job): Promise<void> {
  for (const kind of EXTRA_STEP_KINDS) {
    const step = await latestStep(deps.db, job.id, kind);
    if (step?.status === 'pending') return runLocal(deps, job, step);
    if (step?.status === 'running') return checkLease(deps, job, step);
  }
}

// ---------------------------------------------------------------- review decisions

export type ReviewDecision =
  /** Accept what the job has and carry on (after a failed or skipped quality check). */
  | { kind: 'approve' }
  /** Stop the job; its credits are returned and the store is told. */
  | { kind: 'reject'; reason: string }
  /** Run the job again from one step. Can create paid tasks again. */
  | { kind: 'replay'; from: StepKind };

export type ReviewResult = { ok: true; message: string } | { ok: false; message: string };

/**
 * An admin's decision on a job in `needs_review` (docs/02-pipeline.md, Review).
 * `replay` also works on a running job, to restart it from a step by hand.
 */
export async function resolveReview(
  deps: PipelineDeps,
  jobId: string,
  decision: ReviewDecision,
): Promise<ReviewResult> {
  const job = await getJob(deps.db, jobId);
  if (!job) return { ok: false, message: `job ${jobId} not found` };
  if (TERMINAL_JOB_STATUSES.includes(job.status))
    return { ok: false, message: `job is already ${job.status}` };
  const step = job.currentStep ? await latestStep(deps.db, job.id, job.currentStep) : undefined;

  if (decision.kind === 'replay') {
    if (!flowFor(job).includes(decision.from))
      return { ok: false, message: `a ${job.type} job has no ${decision.from} step` };
    const r = await transitionJob(deps.db, job.id, step?.id ?? null, { kind: 'step', step: decision.from });
    if (!r.applied) return { ok: false, message: `not applied (${r.reason}): try again` };
    await deps.queue.advance(job.id);
    return { ok: true, message: `replaying from ${decision.from}` };
  }

  if (job.status !== 'needs_review') return { ok: false, message: `job is ${job.status}, not needs_review` };
  if (!step) return { ok: false, message: 'job has no current step' };

  if (decision.kind === 'reject') {
    const t: Transition = { kind: 'fail', reason: `rejected in review: ${decision.reason}` };
    const r = await transitionJob(deps.db, job.id, step.id, t);
    if (!r.applied) return { ok: false, message: `not applied (${r.reason}): try again` };
    await afterApplied(deps, job, t);
    return { ok: true, message: `rejected; ${job.creditsHeld} credits returned` };
  }

  // approve: only after a quality check, whose output already names the image to keep.
  if (step.status !== 'succeeded' || (step.kind !== 'image_qa' && step.kind !== 'video_qa')) {
    return {
      ok: false,
      message: `nothing to approve: the job stopped at ${step.kind} (${step.status}, ${job.reviewReason ?? 'no reason'}). Use replay or reject.`,
    };
  }
  const next = nextKind(job, step.kind)!;
  const r = await transitionJob(deps.db, job.id, step.id, {
    kind: 'step',
    step: next,
    flag: job.reviewReason ?? undefined,
  });
  if (!r.applied) return { ok: false, message: `not applied (${r.reason}): try again` };
  await deps.queue.advance(job.id);
  return { ok: true, message: `approved; continuing with ${next}` };
}

// ---------------------------------------------------------------- context

async function contextFor(deps: PipelineDeps, job: Job, step: JobStep): Promise<StepContext> {
  const brand = await forBrand(deps.db, job.brandId).brand.get();
  if (!brand) throw new StepError(`brand ${job.brandId} not found`);
  // Every LLM call of the step is recorded with its cost (docs/decisions/0039).
  const llm = meteredLlm(deps.llm, { db: deps.db, log: deps.log, jobId: job.id, jobStepId: step.id });
  return { deps: { ...deps, llm }, job, step, brand };
}

// ---------------------------------------------------------------- pending

async function runPending(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const now = deps.clock.now();
  if (step.notBefore && step.notBefore > now) {
    await deps.queue.advance(job.id, Math.ceil(secondsBetween(step.notBefore, now)));
    return;
  }
  const def = TASK_STEP_DEFS[step.kind as keyof typeof TASK_STEP_DEFS];
  if (def) return submitTask(deps, job, step, def);
  return runLocal(deps, job, step);
}

async function runLocal(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const handler = LOCAL_STEPS[step.kind as keyof typeof LOCAL_STEPS];
  const claimed = await casStep(deps.db, step.id, ['pending'], {
    status: 'running',
    startedAt: deps.clock.now(),
  });
  if (!claimed) return deps.log.debug('step already claimed', { jobId: job.id, kind: step.kind });

  try {
    const ctx = await contextFor(deps, job, claimed);
    const r = await handler(ctx);
    await finishStep(deps.db, step.id, ['running'], {
      status: 'succeeded',
      output: r.output,
      costUsdMicros: claimed.costUsdMicros + (r.costUsdMicros ?? 0),
      requestJson: r.request ?? null,
      responseJson: r.response ?? null,
    });
  } catch (e) {
    await failStep(deps, step, ['running'], e);
  }
  await deps.queue.advance(job.id);
}

/** Running steps whose worker died are run again once their lease is over. */
async function checkLease(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const lease =
    STEP_LEASE_SECONDS[step.kind as keyof typeof STEP_LEASE_SECONDS] ?? STEP_LEASE_SECONDS.default;
  const age = step.startedAt ? secondsBetween(deps.clock.now(), step.startedAt) : Infinity;
  if (age < lease) {
    await deps.queue.advance(job.id, Math.ceil(lease - age) + 1);
    return;
  }
  deps.log.warn('step lease expired, running it again', { jobId: job.id, kind: step.kind });
  if (await casStep(deps.db, step.id, ['running'], { status: 'pending' })) await deps.queue.advance(job.id);
}

// ---------------------------------------------------------------- the submit protocol

async function submitTask(deps: PipelineDeps, job: Job, step: JobStep, def: TaskStep): Promise<void> {
  let input = step.input;

  // 1. Write the prompt once and keep it, so a retry or a crash never changes it.
  if (typeof input.prompt !== 'string') {
    try {
      const ctx = await contextFor(deps, job, step);
      const prepared = await def.prepare(ctx);
      await mergeStepInput(deps.db, step.id, prepared.input);
      await addStepCost(deps.db, step.id, prepared.costUsdMicros);
      input = { ...input, ...prepared.input };
    } catch (e) {
      await failStep(deps, step, ['pending'], e);
      await deps.queue.advance(job.id);
      return;
    }
  }

  // 2. Claim the step. Only the worker that moves it out of `pending` may submit.
  const token = randomBytes(24).toString('base64url');
  const claimed = await casStep(deps.db, step.id, ['pending'], {
    status: 'submitting',
    provider: 'kie',
    callbackToken: token,
    startedAt: deps.clock.now(),
  });
  if (!claimed) return deps.log.debug('task already claimed', { jobId: job.id, kind: step.kind });

  // 3. Submit.
  const callbackUrl = deps.callbackBaseUrl
    ? `${deps.callbackBaseUrl.replace(/\/$/, '')}/${token}`
    : undefined;
  let submitted;
  try {
    const ctx = await contextFor(deps, job, claimed);
    submitted = await def.submit(ctx, input, callbackUrl);
  } catch (e) {
    if (isProviderError(e) && e.maybeAccepted) {
      // KIE may have created the task. Leave the step in `submitting`: a callback
      // may still name it; otherwise checkSubmitting sends the job to review.
      deps.log.warn('submit answer lost: not resubmitting', {
        jobId: job.id,
        kind: step.kind,
        error: String(e),
      });
      await updateStep(deps.db, step.id, { error: String(e) });
      await deps.queue.advance(job.id, 120);
      return;
    }
    await failStep(deps, step, ['submitting'], e);
    await deps.queue.advance(job.id);
    return;
  }

  // 4. Record the task. If a callback already did, this changes nothing.
  await casStep(deps.db, step.id, ['submitting'], {
    status: 'waiting',
    providerTaskId: submitted.taskId,
    requestJson: submitted.request,
    responseJson: submitted.response,
  });
  await addStepCost(deps.db, step.id, def.priceUsdMicros);
  await refreshKieBalance(deps);
  await deps.queue.advance(job.id, def.pollIntervalSeconds);
}

/** After KIE takes or settles a task, read its balance for the dashboard. Never throws. */
async function refreshKieBalance(deps: PipelineDeps): Promise<void> {
  await deps.kieBalance?.refresh().catch(() => undefined);
}

/** Resume rule for `submitting`: never resubmit; wait for a callback, then review. */
async function checkSubmitting(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const age = step.startedAt ? secondsBetween(deps.clock.now(), step.startedAt) : Infinity;
  if (age < SUBMIT_UNKNOWN_WAIT_SECONDS) {
    await deps.queue.advance(job.id, Math.min(120, Math.ceil(SUBMIT_UNKNOWN_WAIT_SECONDS - age) + 1));
    return;
  }
  await apply(deps, job, step.id, {
    kind: 'review',
    reason: 'submit_unknown',
    note: `${step.kind}: KIE may have created a task but its ID is unknown. Check the KIE dashboard before redoing the step.`,
  });
}

async function pollTask(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const def = TASK_STEP_DEFS[step.kind as keyof typeof TASK_STEP_DEFS];
  if (!def || !step.providerTaskId) return deps.log.error('poll: step has no task', { stepId: step.id });
  const now = deps.clock.now();

  const sinceLastPoll = step.lastPolledAt ? secondsBetween(now, step.lastPolledAt) : Infinity;
  const callbackPending =
    !!step.callbackReceivedAt && (!step.lastPolledAt || step.callbackReceivedAt > step.lastPolledAt);
  if (sinceLastPoll < def.pollIntervalSeconds * 0.9 && !callbackPending) {
    await deps.queue.advance(job.id, Math.ceil(def.pollIntervalSeconds - sinceLastPoll));
    return;
  }

  const ctx = await contextFor(deps, job, step);
  let status;
  try {
    status = await def.poll(ctx, { provider: 'kie', taskId: step.providerTaskId });
  } catch (e) {
    // A failed poll is not a failed task: try again next interval.
    deps.log.warn('poll failed', { jobId: job.id, kind: step.kind, error: String(e) });
    await updateStep(deps.db, step.id, { lastPolledAt: now, pollCount: step.pollCount + 1 });
    await deps.queue.advance(job.id, def.pollIntervalSeconds);
    return;
  }
  await updateStep(deps.db, step.id, { lastPolledAt: now, pollCount: step.pollCount + 1 });

  if (status.state === 'pending') {
    // The limit is on time, not on the number of polls, so extra polls from callbacks or the sweeper do not count.
    const waited = step.startedAt ? secondsBetween(now, step.startedAt) : 0;
    if (waited > def.pollIntervalSeconds * def.maxPolls) {
      await finishStep(deps.db, step.id, ['waiting'], {
        status: 'failed',
        error: `no result after ${Math.round(waited / 60)} minutes`,
        output: { retryable: false, timedOut: true } satisfies Outcome,
        responseJson: status.raw,
      });
      await deps.queue.advance(job.id);
    } else {
      await deps.queue.advance(job.id, def.pollIntervalSeconds);
    }
    return;
  }

  if (status.state === 'failed') {
    await refreshKieBalance(deps);
    await finishStep(deps.db, step.id, ['waiting'], {
      status: 'failed',
      error: status.message,
      output: { retryable: status.retryable, contentPolicy: status.contentPolicy } satisfies Outcome,
      responseJson: status.raw,
    });
    await deps.queue.advance(job.id);
    return;
  }

  // Succeeded: copy the file into our storage first, then mark the step done.
  let output;
  try {
    output = await def.store(ctx, status.urls);
  } catch (e) {
    deps.log.warn('copying the result failed, will try again', { jobId: job.id, error: String(e) });
    await deps.queue.advance(job.id, 30);
    return;
  }
  await finishStep(deps.db, step.id, ['waiting'], { status: 'succeeded', output, responseJson: status.raw });
  await refreshKieBalance(deps);
  await deps.queue.advance(job.id);
}

// ---------------------------------------------------------------- failure

function outcomeOf(e: unknown): Outcome {
  if (isProviderError(e)) {
    return {
      retryable: e.retryable,
      contentPolicy: e.kind === 'content_policy',
      insufficientBalance: e.kind === 'insufficient_balance',
    };
  }
  if (e instanceof StepError) return { retryable: e.retryable };
  // A bug or an unexpected answer: one more try, then the job fails.
  return { retryable: true };
}

async function failStep(
  deps: PipelineDeps,
  step: JobStep,
  from: JobStep['status'][],
  e: unknown,
): Promise<void> {
  const outcome = outcomeOf(e);
  deps.log.warn('step failed', {
    jobId: step.jobId,
    kind: step.kind,
    attempt: step.attempt,
    error: String(e),
    ...outcome,
  });
  const raw = isProviderError(e) ? (e.details.raw ?? null) : null;
  await finishStep(deps.db, step.id, from, {
    status: 'failed',
    error: String(e).slice(0, 2000),
    output: outcome,
    responseJson: raw,
  });
  if (outcome.insufficientBalance) {
    await deps.alerts
      .send(
        `${isProviderError(e) ? e.provider.toUpperCase() : 'A provider'} says the account is out of credit. Top it up: jobs are failing.`,
      )
      .catch(() => {});
  }
}

/** Failed attempts of this kind since the last success of that kind. */
async function failuresInARow(deps: PipelineDeps, step: JobStep): Promise<number> {
  const all = (await listSteps(deps.db, step.jobId))
    .filter((s) => s.kind === step.kind)
    .sort((a, b) => b.attempt - a.attempt);
  let n = 0;
  for (const s of all) {
    if (s.status !== 'failed') break;
    n++;
  }
  return n;
}

async function afterFailure(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const outcome = (step.output ?? { retryable: false }) as Outcome;
  if (outcome.contentPolicy) {
    await apply(deps, job, step.id, {
      kind: 'review',
      reason: 'content_policy',
      note: `${step.kind}: ${step.error ?? ''}`,
    });
    return;
  }
  const failures = await failuresInARow(deps, step);
  if (outcome.retryable && failures <= retryLimit(step.kind)) {
    const wait = BACKOFF_SECONDS[Math.min(failures, BACKOFF_SECONDS.length) - 1]!;
    // Keep the corrections and the written prompt, so a retry asks for the same thing.
    await apply(deps, job, step.id, {
      kind: 'step',
      step: step.kind,
      input: step.input,
      notBefore: new Date(deps.clock.now().getTime() + wait * 1000),
    });
    return;
  }
  await apply(deps, job, step.id, {
    kind: 'fail',
    reason: `${step.kind} failed: ${step.error ?? 'unknown error'}`,
  });
}

// ---------------------------------------------------------------- success: what comes next

async function afterSuccess(deps: PipelineDeps, job: Job, step: JobStep): Promise<void> {
  const out = step.output ?? {};
  const brand = await forBrand(deps.db, job.brandId).brand.get();
  const autoDeliver = brand?.autoDeliverFlagged ?? false;
  const next = nextKind(job, step.kind);

  const continueOrReview = async (reason: 'qa_failed' | 'judge_unavailable', note: string) => {
    if (autoDeliver && next) {
      await apply(deps, job, step.id, { kind: 'step', step: next, flag: reason });
    } else {
      await apply(deps, job, step.id, { kind: 'review', reason, note });
    }
  };

  if (step.kind === 'deliver') return; // deliver moved the job to `delivered` itself

  if (step.kind === 'image_qa') {
    if (out.pass) return void (await apply(deps, job, step.id, { kind: 'step', step: next! }));
    if (!out.verified) return continueOrReview('judge_unavailable', 'The judge could not check the image.');
    if (!out.final) {
      // Regenerate with the judge's corrections (rule 2).
      await apply(deps, job, step.id, {
        kind: 'step',
        step: 'image',
        input: { corrections: { mismatches: out.mismatches, correction: out.correction } },
      });
      return;
    }
    return continueOrReview(
      'qa_failed',
      `Image check failed (best score kept). Last score ${String(out.score)}.`,
    );
  }

  if (step.kind === 'video_qa') {
    if (out.pass) return void (await apply(deps, job, step.id, { kind: 'step', step: next! }));
    if (!out.verified) return continueOrReview('judge_unavailable', 'The judge could not check the video.');
    const videoChecks = (await listSteps(deps.db, job.id)).filter(
      (s) => s.kind === 'video_qa' && s.status === 'succeeded',
    ).length;
    if (videoChecks <= RETRIES.videoQa) {
      await apply(deps, job, step.id, {
        kind: 'step',
        step: 'video_1',
        input: { corrections: { mismatches: out.mismatches, correction: out.correction } },
      });
      return;
    }
    return continueOrReview(
      'qa_failed',
      `Video check failed twice. Lowest frame score ${String(out.minScore)}.`,
    );
  }

  if (!next) return deps.log.error('no step after', { jobId: job.id, kind: step.kind });
  await apply(deps, job, step.id, { kind: 'step', step: next });
}

// ---------------------------------------------------------------- applying a transition

async function apply(deps: PipelineDeps, job: Job, fromStepId: string | null, t: Transition): Promise<void> {
  const r = await transitionJob(deps.db, job.id, fromStepId, t);
  if (!r.applied)
    return deps.log.debug('transition not applied', { jobId: job.id, reason: r.reason, t: t.kind });
  await afterApplied(deps, job, t);
}

/** What follows a transition: queue the next run, or tell the admin and the store. */
async function afterApplied(deps: PipelineDeps, job: Job, t: Transition): Promise<void> {
  if (t.kind === 'step') {
    const delay = t.notBefore ? Math.max(0, Math.ceil(secondsBetween(t.notBefore, deps.clock.now()))) : 0;
    await deps.queue.advance(job.id, delay);
    return;
  }
  if (t.kind === 'review') {
    await notifyAdmin(deps, `Job ${job.id} needs review (${t.reason}). ${t.note ?? ''}`);
    return;
  }
  if (t.kind === 'fail') {
    await notifyAdmin(deps, `Job ${job.id} failed: ${t.reason}. ${job.creditsHeld} credits refunded.`);
    try {
      const to = await brandOwnerEmails(deps.db, job.brandId);
      if (to.length > 0) {
        await deps.mailer.send({
          to,
          subject: 'We could not finish your job',
          text: `We could not finish your ${job.type} this time. Your ${job.creditsHeld} credits have been returned to your balance. You can try again, or reply to this email for help.`,
        });
      }
    } catch (e) {
      deps.log.error('failure email failed', { jobId: job.id, error: String(e) });
    }
  }
}

async function notifyAdmin(deps: PipelineDeps, text: string): Promise<void> {
  await deps.alerts.send(text).catch((e) => deps.log.error('admin alert failed', { error: String(e) }));
}
