/**
 * The only doors into brand data.
 *
 * - `forBrand(db, brandId)`: everything a store owner's request may touch.
 *   Every query filters by brandId, so one brand can never read another's data.
 * - `asAdmin(db, userId)`: platform admin actions. Checks the role first and
 *   writes an AuditLog row for every change, in the same transaction.
 *
 * See docs/decisions/0017-tenant-isolation.md.
 */
import { and, count, desc, eq, gte, sum } from 'drizzle-orm';
import { createCredentialUser, type NewCredentialUser } from './accounts';
import type { Db, Executor } from './client';
import { ForbiddenError, NotFoundError } from './errors';
import { createJobWithHold, type NewJobInput } from './jobs';
import { changeCredits, refundJob } from './ledger';
import {
  account,
  asset,
  auditLog,
  brand,
  caption,
  creditLedger,
  job,
  jobStep,
  session,
  user,
} from './schema';

export type Brand = typeof brand.$inferSelect;
export type BrandProfileUpdate = Partial<
  Pick<Brand, 'name' | 'logoAssetId' | 'colours' | 'locations' | 'whatsapp' | 'defaultAudience'>
>;

export function forBrand(db: Db, brandId: string) {
  const ownsJob = (jobId: string) => and(eq(job.id, jobId), eq(job.brandId, brandId));

  return {
    brandId,

    brand: {
      async get() {
        const [row] = await db.select().from(brand).where(eq(brand.id, brandId));
        return row ?? null;
      },
      /** Only profile fields. Credits, caps and status change through asAdmin. */
      async updateProfile(fields: BrandProfileUpdate) {
        const [row] = await db.update(brand).set(fields).where(eq(brand.id, brandId)).returning();
        return row ?? null;
      },
    },

    jobs: {
      create(input: Omit<NewJobInput, 'brandId'>) {
        return createJobWithHold(db, { ...input, brandId });
      },
      async get(jobId: string) {
        const [row] = await db.select().from(job).where(ownsJob(jobId));
        return row ?? null;
      },
      list(options: { limit?: number } = {}) {
        return db
          .select()
          .from(job)
          .where(eq(job.brandId, brandId))
          .orderBy(desc(job.createdAt))
          .limit(options.limit ?? 50);
      },
      async steps(jobId: string) {
        const rows = await db
          .select({ step: jobStep })
          .from(jobStep)
          .innerJoin(job, eq(job.id, jobStep.jobId))
          .where(ownsJob(jobId))
          .orderBy(jobStep.createdAt);
        return rows.map((r) => r.step);
      },
      async captions(jobId: string) {
        const rows = await db
          .select({ caption })
          .from(caption)
          .innerJoin(job, eq(job.id, caption.jobId))
          .where(ownsJob(jobId));
        return rows.map((r) => r.caption);
      },
    },

    assets: {
      async get(assetId: string) {
        const [row] = await db
          .select()
          .from(asset)
          .where(and(eq(asset.id, assetId), eq(asset.brandId, brandId)));
        return row ?? null;
      },
      list(options: { jobId?: string } = {}) {
        const filter = options.jobId
          ? and(eq(asset.brandId, brandId), eq(asset.jobId, options.jobId))
          : eq(asset.brandId, brandId);
        return db.select().from(asset).where(filter).orderBy(asset.createdAt);
      },
    },

    credits: {
      async balance() {
        const [row] = await db
          .select({ balance: brand.creditBalance })
          .from(brand)
          .where(eq(brand.id, brandId));
        if (!row) throw new NotFoundError(`Brand ${brandId} not found`);
        return row.balance;
      },
      history(options: { limit?: number } = {}) {
        return db
          .select()
          .from(creditLedger)
          .where(eq(creditLedger.brandId, brandId))
          .orderBy(desc(creditLedger.seq))
          .limit(options.limit ?? 100);
      },
    },
  };
}

export type BrandScope = ReturnType<typeof forBrand>;

async function audit(
  exec: Executor,
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  data: Record<string, unknown> = {},
) {
  await exec.insert(auditLog).values({ actorUserId, action, targetType, targetId, data });
}

/** Throws ForbiddenError unless the user exists and is a platform admin. */
export async function asAdmin(db: Db, actorUserId: string) {
  const [actor] = await db.select({ role: user.role }).from(user).where(eq(user.id, actorUserId));
  if (actor?.role !== 'admin') throw new ForbiddenError(`User ${actorUserId} is not an admin`);

  return {
    actorUserId,

    /** Read or act inside one brand, for support. Reads are not audited. */
    brand: (brandId: string) => forBrand(db, brandId),

    /** Record an admin decision made elsewhere (review approve, replay), for the audit trail. */
    audit(action: string, targetType: string, targetId: string, data: Record<string, unknown> = {}) {
      return audit(db, actorUserId, action, targetType, targetId, data);
    },

    auditLog(options: { targetId?: string; limit?: number } = {}) {
      return db
        .select({ entry: auditLog, actorEmail: user.email })
        .from(auditLog)
        .leftJoin(user, eq(user.id, auditLog.actorUserId))
        .where(options.targetId ? eq(auditLog.targetId, options.targetId) : undefined)
        .orderBy(desc(auditLog.createdAt))
        .limit(options.limit ?? 100);
    },

    users: {
      /**
       * An owner account for a pilot store, made by the admin (the store then
       * signs in with the password the admin gives them). Audited.
       */
      createOwner(brandId: string, input: Omit<NewCredentialUser, 'role' | 'brandId'>) {
        return db.transaction(async (tx) => {
          const [b] = await tx.select({ id: brand.id }).from(brand).where(eq(brand.id, brandId));
          if (!b) throw new NotFoundError(`Brand ${brandId} not found`);
          const created = await createCredentialUser(tx, { ...input, role: 'owner', brandId });
          await audit(tx, actorUserId, 'user.create_owner', 'brand', brandId, {
            userId: created.id,
            email: created.email,
          });
          return created;
        });
      },
      /**
       * Give a store owner a new password, for when they cannot reset it by
       * email. Signs them out everywhere. Only owners: an admin changes their
       * own password while signed in.
       */
      resetOwnerPassword(userId: string, passwordHash: string) {
        return db.transaction(async (tx) => {
          const [u] = await tx
            .select({ id: user.id, email: user.email, role: user.role, brandId: user.brandId })
            .from(user)
            .where(eq(user.id, userId));
          if (!u) throw new NotFoundError(`User ${userId} not found`);
          if (u.role !== 'owner') throw new ForbiddenError('Only a store owner’s password can be reset here');
          const changed = await tx
            .update(account)
            .set({ password: passwordHash, updatedAt: new Date() })
            .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')))
            .returning({ id: account.id });
          if (changed.length === 0) throw new NotFoundError(`User ${userId} has no password sign-in`);
          await tx.delete(session).where(eq(session.userId, userId));
          await audit(tx, actorUserId, 'user.reset_password', 'user', userId, {
            email: u.email,
            brandId: u.brandId,
          });
          return { email: u.email };
        });
      },
      ofBrand(brandId: string) {
        return db
          .select({ id: user.id, name: user.name, email: user.email, createdAt: user.createdAt })
          .from(user)
          .where(eq(user.brandId, brandId))
          .orderBy(user.createdAt);
      },
    },

    brands: {
      list() {
        return db.select().from(brand).orderBy(brand.name);
      },
      async get(brandId: string) {
        const [row] = await db.select().from(brand).where(eq(brand.id, brandId));
        return row ?? null;
      },
      setAutoDeliverFlagged(brandId: string, autoDeliverFlagged: boolean) {
        return db.transaction(async (tx) => {
          const [before] = await tx
            .select({ value: brand.autoDeliverFlagged })
            .from(brand)
            .where(eq(brand.id, brandId));
          if (!before) throw new NotFoundError(`Brand ${brandId} not found`);
          await tx.update(brand).set({ autoDeliverFlagged }).where(eq(brand.id, brandId));
          await audit(tx, actorUserId, 'brand.set_auto_deliver', 'brand', brandId, {
            before: before.value,
            after: autoDeliverFlagged,
          });
        });
      },
      create(input: { name: string; defaultAudience?: Brand['defaultAudience']; dailyJobCap?: number }) {
        return db.transaction(async (tx) => {
          const [row] = await tx.insert(brand).values(input).returning();
          await audit(tx, actorUserId, 'brand.create', 'brand', row!.id, { name: input.name });
          return row!;
        });
      },
      setStatus(brandId: string, status: Brand['status'], reason: string) {
        return db.transaction(async (tx) => {
          const [before] = await tx.select({ status: brand.status }).from(brand).where(eq(brand.id, brandId));
          if (!before) throw new NotFoundError(`Brand ${brandId} not found`);
          await tx.update(brand).set({ status }).where(eq(brand.id, brandId));
          await audit(tx, actorUserId, 'brand.set_status', 'brand', brandId, {
            before: before.status,
            after: status,
            reason,
          });
        });
      },
      setDailyJobCap(brandId: string, dailyJobCap: number) {
        return db.transaction(async (tx) => {
          const [before] = await tx
            .select({ cap: brand.dailyJobCap })
            .from(brand)
            .where(eq(brand.id, brandId));
          if (!before) throw new NotFoundError(`Brand ${brandId} not found`);
          await tx.update(brand).set({ dailyJobCap }).where(eq(brand.id, brandId));
          await audit(tx, actorUserId, 'brand.set_daily_cap', 'brand', brandId, {
            before: before.cap,
            after: dailyJobCap,
          });
        });
      },
    },

    credits: {
      /** Positive or negative correction. A note is required. */
      adjust(brandId: string, delta: number, note: string) {
        return db.transaction(async (tx) => {
          const entry = await changeCredits(tx, { brandId, delta, reason: 'adjustment', actorUserId, note });
          await audit(tx, actorUserId, 'credit.adjust', 'brand', brandId, {
            delta,
            note,
            ledgerId: entry.id,
          });
          return entry;
        });
      },
      /** Free credits for a pilot store, or credits paid by cash or transfer (docs/decisions/0016). */
      grant(brandId: string, credits: number, note: string) {
        return db.transaction(async (tx) => {
          const entry = await changeCredits(tx, {
            brandId,
            delta: credits,
            reason: 'pilot_grant',
            actorUserId,
            note,
          });
          await audit(tx, actorUserId, 'credit.grant', 'brand', brandId, {
            credits,
            note,
            ledgerId: entry.id,
          });
          return entry;
        });
      },
    },

    jobs: {
      async get(jobId: string) {
        const [row] = await db.select().from(job).where(eq(job.id, jobId));
        return row ?? null;
      },
      /** Jobs across all brands, newest first, with the brand's name. */
      list(
        options: { status?: Job['status']; brandId?: string; needsReview?: boolean; limit?: number } = {},
      ) {
        const filters = [
          options.status ? eq(job.status, options.status) : undefined,
          options.brandId ? eq(job.brandId, options.brandId) : undefined,
          options.needsReview !== undefined ? eq(job.needsReview, options.needsReview) : undefined,
        ].filter((f) => f !== undefined);
        return db
          .select({ job, brandName: brand.name })
          .from(job)
          .innerJoin(brand, eq(brand.id, job.brandId))
          .where(filters.length ? and(...filters) : undefined)
          .orderBy(desc(job.createdAt))
          .limit(options.limit ?? 100);
      },
      /** Reject a job and give its credits back. */
      rejectAndRefund(jobId: string, reason: string) {
        return db.transaction(async (tx) => {
          const result = await refundJob(tx, jobId, { actorUserId, note: reason });
          await tx
            .update(job)
            .set({
              status: 'failed',
              failureReason: `rejected: ${reason}`,
              needsReview: false,
              finishedAt: new Date(),
            })
            .where(eq(job.id, jobId));
          await audit(tx, actorUserId, 'job.reject', 'job', jobId, { reason, refund: result.status });
          return result;
        });
      },
    },
  };
}

export type AdminScope = Awaited<ReturnType<typeof asAdmin>>;

type Job = typeof job.$inferSelect;

export type PlatformStats = {
  jobsByStatus: Partial<Record<Job['status'], number>>;
  needsReview: number;
  costUsdMicros: number;
  creditsSettled: number;
};

/** Counts for the admin dashboard, for jobs created since `since`. */
export async function platformStats(db: Db, since: Date): Promise<PlatformStats> {
  const byStatus = await db
    .select({ status: job.status, n: count() })
    .from(job)
    .where(gte(job.createdAt, since))
    .groupBy(job.status);
  const [cost] = await db
    .select({ micros: sum(job.costUsdMicros) })
    .from(job)
    .where(gte(job.createdAt, since));
  const [review] = await db.select({ n: count() }).from(job).where(eq(job.needsReview, true));
  // A settle row has delta 0 (the hold already took the credits), so count delivered jobs' holds.
  const [settled] = await db
    .select({ n: sum(job.creditsHeld) })
    .from(job)
    .where(and(eq(job.status, 'delivered'), gte(job.createdAt, since)));
  return {
    jobsByStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
    needsReview: review?.n ?? 0,
    costUsdMicros: Number(cost?.micros ?? 0),
    creditsSettled: Number(settled?.n ?? 0),
  };
}
