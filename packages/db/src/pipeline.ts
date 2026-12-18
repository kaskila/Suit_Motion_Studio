/**
 * Data access for the job pipeline (packages/pipeline). Every change of step
 * status is a compare-and-set: it applies only if the step is still in the
 * expected status, so two workers can never both submit the same step.
 * Moving a job to its next step locks the job row (see transitionJob).
 */
import { and, asc, desc, eq, inArray, isNull, lt, max, sql } from 'drizzle-orm';
import type { Executor } from './client';
import { NotFoundError } from './errors';
import type { Job } from './jobs';
import { refundJob, settleJob } from './ledger';
import { asset, caption, job, jobStep, promptVersion, qaResult, user } from './schema';

export type JobStep = typeof jobStep.$inferSelect;
export type NewJobStep = typeof jobStep.$inferInsert;
export type StepKind = JobStep['kind'];
export type StepStatus = JobStep['status'];
export type Asset = typeof asset.$inferSelect;
export type NewAsset = typeof asset.$inferInsert;
export type QaResult = typeof qaResult.$inferSelect;
export type ReviewReason = NonNullable<Job['reviewReason']>;
export type Platform = (typeof caption.$inferSelect)['platform'];

export const TERMINAL_JOB_STATUSES: readonly Job['status'][] = ['delivered', 'failed', 'cancelled'];

// ---------------------------------------------------------------- reads

export async function getJob(exec: Executor, jobId: string): Promise<Job | undefined> {
  const [row] = await exec.select().from(job).where(eq(job.id, jobId));
  return row;
}

export async function getStep(exec: Executor, stepId: string): Promise<JobStep | undefined> {
  const [row] = await exec.select().from(jobStep).where(eq(jobStep.id, stepId));
  return row;
}

export async function listSteps(exec: Executor, jobId: string): Promise<JobStep[]> {
  return exec
    .select()
    .from(jobStep)
    .where(eq(jobStep.jobId, jobId))
    .orderBy(asc(jobStep.createdAt), asc(jobStep.attempt));
}

/** The newest attempt of a step kind. */
export async function latestStep(
  exec: Executor,
  jobId: string,
  kind: StepKind,
): Promise<JobStep | undefined> {
  const [row] = await exec
    .select()
    .from(jobStep)
    .where(and(eq(jobStep.jobId, jobId), eq(jobStep.kind, kind)))
    .orderBy(desc(jobStep.attempt))
    .limit(1);
  return row;
}

export async function findStepByCallbackToken(exec: Executor, token: string): Promise<JobStep | undefined> {
  const [row] = await exec.select().from(jobStep).where(eq(jobStep.callbackToken, token));
  return row;
}

// ---------------------------------------------------------------- step changes

/**
 * Change a step only if its status is one of `from`. Returns the updated row,
 * or undefined when another worker got there first.
 */
export async function casStep(
  exec: Executor,
  stepId: string,
  from: readonly StepStatus[],
  set: Partial<NewJobStep>,
): Promise<JobStep | undefined> {
  const [row] = await exec
    .update(jobStep)
    .set(set)
    .where(and(eq(jobStep.id, stepId), inArray(jobStep.status, [...from])))
    .returning();
  return row;
}

/** Update fields that do not change the status (poll counters, prepared prompt). */
export async function updateStep(exec: Executor, stepId: string, set: Partial<NewJobStep>): Promise<void> {
  await exec.update(jobStep).set(set).where(eq(jobStep.id, stepId));
}

/** Merge keys into `input`, e.g. the prompt written before submitting. */
export async function mergeStepInput(
  exec: Executor,
  stepId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await exec
    .update(jobStep)
    .set({ input: sql`${jobStep.input} || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(jobStep.id, stepId));
}

/**
 * Finish a step (succeeded or failed) and add its cost to the job, in one
 * transaction. Returns undefined if the step was not in `from`.
 */
export async function finishStep(
  exec: Executor,
  stepId: string,
  from: readonly StepStatus[],
  set: Partial<NewJobStep> & { status: 'succeeded' | 'failed' },
): Promise<JobStep | undefined> {
  return exec.transaction(async (tx) => {
    const row = await casStep(tx, stepId, from, { finishedAt: new Date(), ...set });
    if (row && row.costUsdMicros > 0) {
      await tx
        .update(job)
        .set({ costUsdMicros: sql`${job.costUsdMicros} + ${row.costUsdMicros}` })
        .where(eq(job.id, row.jobId));
    }
    return row;
  });
}

/** Add cost to a step that is still in progress (a prompt written before submit). */
export async function addStepCost(exec: Executor, stepId: string, micros: number): Promise<void> {
  if (micros <= 0) return;
  await exec
    .update(jobStep)
    .set({ costUsdMicros: sql`${jobStep.costUsdMicros} + ${micros}` })
    .where(eq(jobStep.id, stepId));
}

// ---------------------------------------------------------------- job transitions

export type Transition =
  /** Create the next step (attempt = highest attempt of that kind + 1). */
  | {
      kind: 'step';
      step: StepKind;
      input?: Record<string, unknown>;
      notBefore?: Date;
      /** Keep going but mark the job as flagged for review (brand has autoDeliverFlagged). */
      flag?: ReviewReason;
    }
  /** Stop and wait for the admin. */
  | { kind: 'review'; reason: ReviewReason; note?: string }
  /** Stop for good and refund the held credits. */
  | { kind: 'fail'; reason: string }
  /** All steps done: settle the credits and mark the final files. */
  | { kind: 'deliver'; finalAssetIds: string[] };

export type TransitionResult =
  { applied: true; job: Job; step?: JobStep } | { applied: false; reason: 'job_finished' | 'stale' };

/**
 * Move a job on. `fromStepId` must be the newest attempt of the job's current
 * step (null for the first step), otherwise someone else already moved the
 * job and nothing happens. The job row is locked for the duration, so
 * concurrent workers apply each transition once.
 */
export async function transitionJob(
  exec: Executor,
  jobId: string,
  fromStepId: string | null,
  t: Transition,
): Promise<TransitionResult> {
  return exec.transaction(async (tx) => {
    const [j] = await tx.select().from(job).where(eq(job.id, jobId)).for('update');
    if (!j) throw new NotFoundError(`Job ${jobId} not found`);
    if (TERMINAL_JOB_STATUSES.includes(j.status)) return { applied: false, reason: 'job_finished' };

    if (fromStepId === null) {
      if (j.currentStep !== null) return { applied: false, reason: 'stale' };
    } else {
      if (!j.currentStep) return { applied: false, reason: 'stale' };
      const current = await latestStep(tx, jobId, j.currentStep);
      if (current?.id !== fromStepId) return { applied: false, reason: 'stale' };
    }

    switch (t.kind) {
      case 'step': {
        const [top] = await tx
          .select({ n: max(jobStep.attempt) })
          .from(jobStep)
          .where(and(eq(jobStep.jobId, jobId), eq(jobStep.kind, t.step)));
        const [step] = await tx
          .insert(jobStep)
          .values({
            jobId,
            kind: t.step,
            attempt: (top?.n ?? 0) + 1,
            input: t.input ?? {},
            notBefore: t.notBefore ?? null,
          })
          .returning();
        const [updated] = await tx
          .update(job)
          .set({
            currentStep: t.step,
            status: 'running',
            startedAt: j.startedAt ?? new Date(),
            ...(t.flag ? { needsReview: true, reviewReason: t.flag } : {}),
          })
          .where(eq(job.id, jobId))
          .returning();
        return { applied: true, job: updated!, step };
      }
      case 'review': {
        const [updated] = await tx
          .update(job)
          .set({
            status: 'needs_review',
            needsReview: true,
            reviewReason: t.reason,
            failureReason: t.note ?? null,
          })
          .where(eq(job.id, jobId))
          .returning();
        return { applied: true, job: updated! };
      }
      case 'fail': {
        const [updated] = await tx
          .update(job)
          .set({ status: 'failed', failureReason: t.reason, finishedAt: new Date() })
          .where(eq(job.id, jobId))
          .returning();
        await refundJob(tx, jobId, { note: t.reason });
        return { applied: true, job: updated! };
      }
      case 'deliver': {
        if (t.finalAssetIds.length > 0) {
          await tx
            .update(asset)
            .set({ isFinal: true })
            .where(and(eq(asset.jobId, jobId), inArray(asset.id, t.finalAssetIds)));
        }
        await settleJob(tx, jobId);
        const [updated] = await tx
          .update(job)
          .set({ status: 'delivered', finishedAt: new Date() })
          .where(eq(job.id, jobId))
          .returning();
        return { applied: true, job: updated! };
      }
    }
  });
}

export async function updateJobFields(
  exec: Executor,
  jobId: string,
  set: Partial<Pick<Job, 'suitSpec'>>,
): Promise<void> {
  await exec.update(job).set(set).where(eq(job.id, jobId));
}

/** Record which prompt version a job used for a key. */
export async function recordPromptVersion(
  exec: Executor,
  jobId: string,
  key: string,
  version: number,
): Promise<void> {
  await exec
    .update(job)
    .set({ promptVersions: sql`${job.promptVersions} || ${JSON.stringify({ [key]: version })}::jsonb` })
    .where(eq(job.id, jobId));
}

/** Touch the job so the sweeper sees it as active. */
export async function touchJob(exec: Executor, jobId: string): Promise<void> {
  await exec.update(job).set({ updatedAt: new Date() }).where(eq(job.id, jobId));
}

/**
 * Jobs that should be moving but have not changed for a while. The sweeper
 * sends each one back to the queue; advancing a job is safe to repeat.
 */
export async function findStaleJobs(exec: Executor, olderThan: Date, limit = 100): Promise<string[]> {
  const rows = await exec
    .select({ id: job.id })
    .from(job)
    .where(and(inArray(job.status, ['queued', 'running']), lt(job.updatedAt, olderThan)))
    .orderBy(asc(job.updatedAt))
    .limit(limit);
  return rows.map((r) => r.id);
}

/**
 * Work the worker still has: jobs `queued` or `running` (not review, not
 * finished), plus extras asked for on delivered jobs that are not made yet.
 */
export async function countUnfinishedJobs(exec: Executor): Promise<number> {
  const [jobs] = await exec
    .select({ n: sql<number>`count(*)::int` })
    .from(job)
    .where(inArray(job.status, ['queued', 'running']));
  const [extras] = await exec
    .select({ n: sql<number>`count(*)::int` })
    .from(jobStep)
    .innerJoin(job, eq(job.id, jobStep.jobId))
    .where(
      and(
        eq(job.status, 'delivered'),
        inArray(jobStep.kind, EXTRA_STEP_KINDS),
        inArray(jobStep.status, ['pending', 'running']),
      ),
    );
  return (jobs?.n ?? 0) + (extras?.n ?? 0);
}

// ---------------------------------------------------------------- extras on delivered jobs

/**
 * Steps that can be run on a job after it is delivered, when someone asks for
 * them, without changing the job's status or credits (docs/decisions/0036).
 */
export const EXTRA_STEP_KINDS: StepKind[] = ['parallax'];

export type ExtraRequest =
  | { created: true; step: JobStep }
  /** One is already waiting or being made: nothing new was added. */
  | { created: false; step: JobStep }
  | { created: false; reason: 'not_delivered' };

/**
 * Add an extra step to a delivered job, unless one is already waiting or
 * running. The job row is locked, so two clicks add one step.
 */
export async function requestExtraStep(exec: Executor, jobId: string, kind: StepKind): Promise<ExtraRequest> {
  return exec.transaction(async (tx) => {
    const [j] = await tx.select().from(job).where(eq(job.id, jobId)).for('update');
    if (!j) throw new NotFoundError(`Job ${jobId} not found`);
    if (j.status !== 'delivered') return { created: false, reason: 'not_delivered' };
    const last = await latestStep(tx, jobId, kind);
    if (last && (last.status === 'pending' || last.status === 'running')) {
      return { created: false, step: last };
    }
    const [step] = await tx
      .insert(jobStep)
      .values({ jobId, kind, attempt: (last?.attempt ?? 0) + 1 })
      .returning();
    return { created: true, step: step! };
  });
}

/** Delivered jobs with an extra step that has not moved for a while: the sweeper queues them again. */
export async function findStaleExtraJobs(exec: Executor, olderThan: Date, limit = 100): Promise<string[]> {
  const rows = await exec
    .selectDistinct({ id: jobStep.jobId })
    .from(jobStep)
    .innerJoin(job, eq(job.id, jobStep.jobId))
    .where(
      and(
        eq(job.status, 'delivered'),
        inArray(jobStep.kind, EXTRA_STEP_KINDS),
        inArray(jobStep.status, ['pending', 'running']),
        lt(jobStep.updatedAt, olderThan),
      ),
    )
    .limit(limit);
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------- assets, QA, captions

/** Insert a file record. Writing the same storage key again updates it, so copies can be repeated. */
export async function upsertAsset(exec: Executor, values: NewAsset): Promise<Asset> {
  const [row] = await exec
    .insert(asset)
    .values(values)
    .onConflictDoUpdate({
      target: asset.storageKey,
      set: { bytes: values.bytes, mime: values.mime, sourceUrl: values.sourceUrl ?? null },
    })
    .returning();
  return row!;
}

export async function getAsset(exec: Executor, assetId: string): Promise<Asset | undefined> {
  const [row] = await exec.select().from(asset).where(eq(asset.id, assetId));
  return row;
}

export async function listJobAssets(exec: Executor, jobId: string): Promise<Asset[]> {
  return exec
    .select()
    .from(asset)
    .where(and(eq(asset.jobId, jobId), isNull(asset.deletedAt)))
    .orderBy(asc(asset.createdAt));
}

export async function insertQaResults(
  exec: Executor,
  rows: (typeof qaResult.$inferInsert)[],
): Promise<QaResult[]> {
  if (rows.length === 0) return [];
  return exec.insert(qaResult).values(rows).returning();
}

export async function listQaResults(exec: Executor, jobId: string): Promise<QaResult[]> {
  return exec
    .select({ qa: qaResult })
    .from(qaResult)
    .innerJoin(jobStep, eq(jobStep.id, qaResult.jobStepId))
    .where(eq(jobStep.jobId, jobId))
    .orderBy(asc(qaResult.createdAt))
    .then((rows) => rows.map((r) => r.qa));
}

export async function saveCaptions(
  exec: Executor,
  jobId: string,
  rows: { platform: Platform; text: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  await exec
    .insert(caption)
    .values(rows.map((r) => ({ jobId, ...r })))
    .onConflictDoUpdate({ target: [caption.jobId, caption.platform], set: { text: sql`excluded.text` } });
}

/** Email addresses of a brand's owners, for delivery and failure notices. */
export async function brandOwnerEmails(exec: Executor, brandId: string): Promise<string[]> {
  const rows = await exec
    .select({ email: user.email })
    .from(user)
    .where(and(eq(user.brandId, brandId), eq(user.role, 'owner')));
  return rows.map((r) => r.email);
}

// ---------------------------------------------------------------- prompts

export type ActivePrompt = { key: string; version: number; body: string };

export async function getActivePrompt(exec: Executor, key: string): Promise<ActivePrompt | undefined> {
  const [row] = await exec
    .select({ key: promptVersion.key, version: promptVersion.version, body: promptVersion.body })
    .from(promptVersion)
    .where(and(eq(promptVersion.key, key), eq(promptVersion.active, true)));
  return row;
}

/**
 * Insert version 1 of each prompt whose key has no versions yet, and make it
 * active. Keys that already exist are left alone, so edits made later are kept.
 * Returns the keys that were added.
 */
export async function seedPrompts(
  exec: Executor,
  prompts: { key: string; body: string; notes?: string }[],
): Promise<string[]> {
  const added: string[] = [];
  for (const p of prompts) {
    const rows = await exec
      .insert(promptVersion)
      .values({ key: p.key, version: 1, body: p.body, active: true, notes: p.notes ?? 'seed' })
      .onConflictDoNothing()
      .returning({ key: promptVersion.key });
    if (rows.length > 0) added.push(p.key);
  }
  return added;
}
