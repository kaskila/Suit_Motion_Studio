/**
 * The credit ledger. Every credit change goes through `writeEntry`, which runs
 * while the brand row is locked (SELECT ... FOR UPDATE). That one rule is what
 * stops two jobs started at the same moment from spending the same credits.
 * See docs/decisions/0011-credit-ledger-locking.md.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor, Tx } from './client';
import { InsufficientCreditsError, LedgerConflictError, NotFoundError } from './errors';
import { brand, creditLedger, job } from './schema';

export type LedgerEntry = typeof creditLedger.$inferSelect;
type LedgerReason = LedgerEntry['reason'];

export type LockedBrand = {
  id: string;
  status: 'active' | 'suspended';
  creditBalance: number;
  dailyJobCap: number;
};

/** Lock the brand row for the rest of the transaction. */
export async function lockBrand(tx: Tx, brandId: string): Promise<LockedBrand> {
  const [row] = await tx
    .select({
      id: brand.id,
      status: brand.status,
      creditBalance: brand.creditBalance,
      dailyJobCap: brand.dailyJobCap,
    })
    .from(brand)
    .where(eq(brand.id, brandId))
    .for('update');
  if (!row) throw new NotFoundError(`Brand ${brandId} not found`);
  return row;
}

/** Write one ledger row and update the cached balance. The brand must already be locked. */
export async function writeEntry(
  tx: Tx,
  locked: LockedBrand,
  entry: {
    delta: number;
    reason: LedgerReason;
    jobId?: string | null;
    paymentId?: string | null;
    actorUserId?: string | null;
    note?: string | null;
  },
): Promise<LedgerEntry> {
  const balanceAfter = locked.creditBalance + entry.delta;
  if (balanceAfter < 0) throw new InsufficientCreditsError(locked.creditBalance, -entry.delta);

  await tx.update(brand).set({ creditBalance: balanceAfter }).where(eq(brand.id, locked.id));
  const [row] = await tx
    .insert(creditLedger)
    .values({ ...entry, brandId: locked.id, balanceAfter })
    .returning();
  locked.creditBalance = balanceAfter;
  return row!;
}

/** Add credits outside a job: a pilot grant, a manual adjustment, or a purchase. */
export async function changeCredits(
  exec: Executor,
  input: {
    brandId: string;
    delta: number;
    reason: 'adjustment' | 'pilot_grant' | 'purchase';
    actorUserId?: string | null;
    paymentId?: string | null;
    note?: string | null;
  },
): Promise<LedgerEntry> {
  return exec.transaction(async (tx) => {
    const locked = await lockBrand(tx, input.brandId);
    return writeEntry(tx, locked, input);
  });
}

type JobEntries = { hold?: LedgerEntry; settle?: LedgerEntry; refund?: LedgerEntry };

async function lockJobLedger(tx: Tx, jobId: string): Promise<{ locked: LockedBrand; entries: JobEntries }> {
  const [row] = await tx.select({ brandId: job.brandId }).from(job).where(eq(job.id, jobId));
  if (!row) throw new NotFoundError(`Job ${jobId} not found`);
  const locked = await lockBrand(tx, row.brandId);
  const rows = await tx
    .select()
    .from(creditLedger)
    .where(and(eq(creditLedger.jobId, jobId), inArray(creditLedger.reason, ['hold', 'settle', 'refund'])));
  const entries: JobEntries = {};
  for (const r of rows) entries[r.reason as keyof JobEntries] = r;
  return { locked, entries };
}

export type SettleResult = { status: 'settled' | 'already_settled'; entry: LedgerEntry };

/** The job was delivered: the held credits are spent. Safe to call twice. */
export async function settleJob(exec: Executor, jobId: string): Promise<SettleResult> {
  return exec.transaction(async (tx) => {
    const { locked, entries } = await lockJobLedger(tx, jobId);
    if (entries.settle) return { status: 'already_settled', entry: entries.settle };
    if (entries.refund) throw new LedgerConflictError(`Job ${jobId} was already refunded`);
    if (!entries.hold) throw new LedgerConflictError(`Job ${jobId} has no credit hold`);
    const entry = await writeEntry(tx, locked, { delta: 0, reason: 'settle', jobId });
    return { status: 'settled', entry };
  });
}

export type RefundResult = { status: 'refunded' | 'already_refunded'; entry: LedgerEntry };

/** The job failed or was rejected: give the held credits back. Safe to call twice. */
export async function refundJob(
  exec: Executor,
  jobId: string,
  options: { actorUserId?: string | null; note?: string | null } = {},
): Promise<RefundResult> {
  return exec.transaction(async (tx) => {
    const { locked, entries } = await lockJobLedger(tx, jobId);
    if (entries.refund) return { status: 'already_refunded', entry: entries.refund };
    if (entries.settle) throw new LedgerConflictError(`Job ${jobId} was already settled`);
    if (!entries.hold) throw new LedgerConflictError(`Job ${jobId} has no credit hold`);
    const entry = await writeEntry(tx, locked, {
      delta: -entries.hold.delta,
      reason: 'refund',
      jobId,
      actorUserId: options.actorUserId ?? null,
      note: options.note ?? null,
    });
    return { status: 'refunded', entry };
  });
}

export type LedgerMismatch = {
  brandId: string;
  cachedBalance: number;
  ledgerSum: number;
  lastBalanceAfter: number;
};

/**
 * The nightly check: for every brand, the cached balance, the sum of all
 * ledger deltas and the latest balanceAfter must be equal.
 */
export async function verifyLedger(exec: Executor): Promise<LedgerMismatch[]> {
  const result = await exec.execute<{
    brand_id: string;
    cached_balance: number;
    ledger_sum: string;
    last_balance_after: number;
  }>(sql`
    SELECT b.id AS brand_id,
           b.credit_balance AS cached_balance,
           COALESCE((SELECT SUM(l.delta) FROM credit_ledger l WHERE l.brand_id = b.id), 0) AS ledger_sum,
           COALESCE((SELECT l.balance_after FROM credit_ledger l
                     WHERE l.brand_id = b.id ORDER BY l.seq DESC LIMIT 1), 0) AS last_balance_after
    FROM brand b
  `);
  return result.rows
    .map((r) => ({
      brandId: r.brand_id,
      cachedBalance: Number(r.cached_balance),
      ledgerSum: Number(r.ledger_sum),
      lastBalanceAfter: Number(r.last_balance_after),
    }))
    .filter((r) => r.cachedBalance !== r.ledgerSum || r.cachedBalance !== r.lastBalanceAfter);
}
