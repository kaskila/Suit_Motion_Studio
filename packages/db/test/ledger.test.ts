import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  BrandSuspendedError,
  DailyJobCapError,
  InsufficientCreditsError,
  LedgerConflictError,
} from '../src/errors';
import { createJobWithHold } from '../src/jobs';
import { changeCredits, refundJob, settleJob, verifyLedger } from '../src/ledger';
import { brand, creditLedger } from '../src/schema';
import { makeBrand, photoJob, useDb, videoJob } from './helpers';

const db = useDb();

async function brandWithCredits(credits: number, fields: Partial<typeof brand.$inferInsert> = {}) {
  const b = await makeBrand(db, { dailyJobCap: 1000, ...fields });
  if (credits > 0)
    await changeCredits(db, { brandId: b.id, delta: credits, reason: 'pilot_grant', note: 'test' });
  return b;
}

async function balanceOf(brandId: string) {
  const [row] = await db.select({ b: brand.creditBalance }).from(brand).where(eq(brand.id, brandId));
  return row!.b;
}

async function expectLedgerConsistent(brandId: string) {
  const mismatches = await verifyLedger(db);
  expect(mismatches.filter((m) => m.brandId === brandId)).toEqual([]);
}

describe('creating jobs holds credits', () => {
  it('holds the cost of the job type and records the balance after', async () => {
    const b = await brandWithCredits(10);
    const { job, hold } = await createJobWithHold(db, { brandId: b.id, ...videoJob });
    expect(job.creditsHeld).toBe(4);
    expect(hold).toMatchObject({ delta: -4, reason: 'hold', jobId: job.id, balanceAfter: 6 });
    expect(await balanceOf(b.id)).toBe(6);
  });

  it('refuses a job when the balance is too low and writes nothing', async () => {
    const b = await brandWithCredits(3);
    await expect(createJobWithHold(db, { brandId: b.id, ...videoJob })).rejects.toBeInstanceOf(
      InsufficientCreditsError,
    );
    expect(await balanceOf(b.id)).toBe(3);
    const rows = await db.select().from(creditLedger).where(eq(creditLedger.brandId, b.id));
    expect(rows).toHaveLength(1); // only the grant
  });

  it('refuses jobs for a suspended brand', async () => {
    const b = await brandWithCredits(10, { status: 'suspended' });
    await expect(createJobWithHold(db, { brandId: b.id, ...photoJob })).rejects.toBeInstanceOf(
      BrandSuspendedError,
    );
  });

  it('enforces the daily job cap', async () => {
    const b = await brandWithCredits(10, { dailyJobCap: 2 });
    await createJobWithHold(db, { brandId: b.id, ...photoJob });
    await createJobWithHold(db, { brandId: b.id, ...photoJob });
    await expect(createJobWithHold(db, { brandId: b.id, ...photoJob })).rejects.toBeInstanceOf(
      DailyJobCapError,
    );
    expect(await balanceOf(b.id)).toBe(8);
  });
});

describe('concurrent jobs cannot overspend', () => {
  it('20 one-credit jobs at once on a balance of 10: exactly 10 succeed', async () => {
    const b = await brandWithCredits(10);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => createJobWithHold(db, { brandId: b.id, ...photoJob })),
    );

    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(10);
    expect(refused).toHaveLength(10);
    for (const r of refused)
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(InsufficientCreditsError);

    expect(await balanceOf(b.id)).toBe(0);
    await expectLedgerConsistent(b.id);
  });

  it('20 four-credit jobs at once on a balance of 10: exactly 2 succeed, 2 left', async () => {
    const b = await brandWithCredits(10);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => createJobWithHold(db, { brandId: b.id, ...videoJob })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(await balanceOf(b.id)).toBe(2);
    await expectLedgerConsistent(b.id);
  });

  it('the balanceAfter sequence has no gaps or repeats', async () => {
    const b = await brandWithCredits(15);
    await Promise.allSettled(
      Array.from({ length: 20 }, () => createJobWithHold(db, { brandId: b.id, ...photoJob })),
    );
    const rows = await db
      .select({ delta: creditLedger.delta, after: creditLedger.balanceAfter })
      .from(creditLedger)
      .where(eq(creditLedger.brandId, b.id))
      .orderBy(creditLedger.seq);
    let running = 0;
    for (const r of rows) {
      running += r.delta;
      expect(r.after).toBe(running);
    }
    expect(running).toBe(0);
  });
});

describe('settling and refunding', () => {
  it('settles once; a second settle is a no-op', async () => {
    const b = await brandWithCredits(5);
    const { job } = await createJobWithHold(db, { brandId: b.id, ...photoJob });
    expect((await settleJob(db, job.id)).status).toBe('settled');
    expect((await settleJob(db, job.id)).status).toBe('already_settled');
    expect(await balanceOf(b.id)).toBe(4);
    await expectLedgerConsistent(b.id);
  });

  it('refunds the held amount once, even when called concurrently', async () => {
    const b = await brandWithCredits(5);
    const { job } = await createJobWithHold(db, { brandId: b.id, ...videoJob });
    const results = await Promise.all(Array.from({ length: 5 }, () => refundJob(db, job.id)));
    expect(results.filter((r) => r.status === 'refunded')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'already_refunded')).toHaveLength(4);
    expect(await balanceOf(b.id)).toBe(5);
    await expectLedgerConsistent(b.id);
  });

  it('cannot refund a settled job or settle a refunded one', async () => {
    const b = await brandWithCredits(5);
    const a = await createJobWithHold(db, { brandId: b.id, ...photoJob });
    await settleJob(db, a.job.id);
    await expect(refundJob(db, a.job.id)).rejects.toBeInstanceOf(LedgerConflictError);

    const c = await createJobWithHold(db, { brandId: b.id, ...photoJob });
    await refundJob(db, c.job.id);
    await expect(settleJob(db, c.job.id)).rejects.toBeInstanceOf(LedgerConflictError);
  });

  it('a negative adjustment cannot take the balance below zero', async () => {
    const b = await brandWithCredits(2);
    await expect(
      changeCredits(db, { brandId: b.id, delta: -3, reason: 'adjustment', note: 'test' }),
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
  });
});

describe('the ledger is append-only', () => {
  /** drizzle wraps database errors; the trigger's message is on `cause`. */
  async function expectRejectedByTrigger(query: Promise<unknown>) {
    const error = await query.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).not.toBeNull();
    const cause = (error as { cause?: { message?: string } }).cause;
    expect(cause?.message ?? (error as Error).message).toMatch(/append-only/);
  }

  it('rejects UPDATE, DELETE and TRUNCATE', async () => {
    const b = await brandWithCredits(5);
    await expectRejectedByTrigger(
      db.update(creditLedger).set({ note: 'edited' }).where(eq(creditLedger.brandId, b.id)),
    );
    await expectRejectedByTrigger(db.delete(creditLedger).where(eq(creditLedger.brandId, b.id)));
    await expectRejectedByTrigger(db.execute(sql`TRUNCATE credit_ledger`));
    const rows = await db.select().from(creditLedger).where(eq(creditLedger.brandId, b.id));
    expect(rows).toHaveLength(1);
  });
});

describe('verifyLedger', () => {
  it('reports a brand whose cached balance drifted from the ledger', async () => {
    const b = await brandWithCredits(5);
    await db.update(brand).set({ creditBalance: 7 }).where(eq(brand.id, b.id));
    const mismatch = (await verifyLedger(db)).find((m) => m.brandId === b.id);
    expect(mismatch).toEqual({ brandId: b.id, cachedBalance: 7, ledgerSum: 5, lastBalanceAfter: 5 });
    await db.update(brand).set({ creditBalance: 5 }).where(eq(brand.id, b.id));
  });
});
