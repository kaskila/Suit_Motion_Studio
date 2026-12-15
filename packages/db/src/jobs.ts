import { CREDIT_COST } from '@sms/config';
import { and, count, eq, gte, sql } from 'drizzle-orm';
import type { Executor } from './client';
import { BrandSuspendedError, DailyJobCapError } from './errors';
import { lockBrand, writeEntry, type LedgerEntry } from './ledger';
import { job, type JobOptions } from './schema';

export type Job = typeof job.$inferSelect;

export type NewJobInput = {
  brandId: string;
  createdByUserId?: string | null;
  type: Job['type'];
  audience: Job['audience'];
  suitType: Job['suitType'];
  directImage?: boolean;
  scene?: string | null;
  options?: JobOptions;
  /** Defaults to CREDIT_COST for the job type. */
  credits?: number;
};

/** The day boundary for the daily job cap. Stores are in Zambia. */
const BUSINESS_TIMEZONE = 'Africa/Lusaka';

/**
 * Create a job and hold its credits in one transaction, so a job never exists
 * without its hold and the balance check cannot race another job.
 */
export async function createJobWithHold(
  exec: Executor,
  input: NewJobInput,
): Promise<{ job: Job; hold: LedgerEntry }> {
  const credits = input.credits ?? CREDIT_COST[input.type];

  return exec.transaction(async (tx) => {
    const locked = await lockBrand(tx, input.brandId);
    if (locked.status !== 'active') throw new BrandSuspendedError(`Brand ${input.brandId} is suspended`);

    const startOfDay = sql`(date_trunc('day', now() AT TIME ZONE ${BUSINESS_TIMEZONE}) AT TIME ZONE ${BUSINESS_TIMEZONE})`;
    const [today] = await tx
      .select({ n: count() })
      .from(job)
      .where(and(eq(job.brandId, input.brandId), gte(job.createdAt, startOfDay)));
    if ((today?.n ?? 0) >= locked.dailyJobCap) {
      throw new DailyJobCapError(
        `Brand ${input.brandId} reached its daily cap of ${locked.dailyJobCap} jobs`,
      );
    }

    const [created] = await tx
      .insert(job)
      .values({
        brandId: input.brandId,
        createdByUserId: input.createdByUserId ?? null,
        type: input.type,
        audience: input.audience,
        suitType: input.suitType,
        directImage: input.directImage ?? false,
        scene: input.scene ?? null,
        options: input.options ?? {},
        creditsHeld: credits,
      })
      .returning();

    const hold = await writeEntry(tx, locked, { delta: -credits, reason: 'hold', jobId: created!.id });
    return { job: created!, hold };
  });
}
