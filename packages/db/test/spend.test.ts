/**
 * Provider spending and balances (docs/decisions/0039). Times are far from
 * today so rows from other tests never fall inside the windows read here.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { changeCredits } from '../src/ledger';
import { createJobWithHold } from '../src/jobs';
import { job } from '../src/schema';
import {
  getProviderBalance,
  llmCostPerJob,
  llmSpend,
  recordLlmUsage,
  saveProviderBalance,
} from '../src/spend';
import { makeBrand, photoJob, useDb, videoJob } from './helpers';

const db = useDb();

describe('LLM spending', () => {
  it('adds up spending per provider inside the window only', async () => {
    const at = (iso: string) => new Date(iso);
    const row = (provider: string, costUsdMicros: number, createdAt: Date) =>
      recordLlmUsage(db, { provider, model: 'm', purpose: 'captions', costUsdMicros, createdAt });
    await row('anthropic', 1_000, at('2001-03-01T10:00:00Z'));
    await row('anthropic', 2_500, at('2001-03-31T21:59:59Z'));
    await row('openai', 400, at('2001-03-15T00:00:00Z'));
    await row('anthropic', 9_999, at('2001-02-28T23:59:59Z')); // before the window
    await row('anthropic', 9_999, at('2001-04-01T00:00:00Z')); // the window's end is not in it

    expect(await llmSpend(db, at('2001-03-01T00:00:00Z'), at('2001-04-01T00:00:00Z'))).toEqual({
      anthropic: 3_500,
      openai: 400,
    });
    expect(await llmSpend(db, at('2001-05-01T00:00:00Z'), at('2001-06-01T00:00:00Z'))).toEqual({});
  });

  it('averages the LLM cost of delivered jobs by type', async () => {
    const b = await makeBrand(db, { dailyJobCap: 1000 });
    await changeCredits(db, { brandId: b.id, delta: 100, reason: 'pilot_grant', note: 'test' });
    const finishedAt = new Date('2090-01-02T00:00:00Z');
    const deliver = async (
      input: typeof photoJob | typeof videoJob,
      costs: number[],
      status = 'delivered',
    ) => {
      const { job: j } = await createJobWithHold(db, { brandId: b.id, ...input });
      await db
        .update(job)
        .set({ status: status as 'delivered', finishedAt })
        .where(eq(job.id, j.id));
      for (const c of costs)
        await recordLlmUsage(db, {
          jobId: j.id,
          provider: 'anthropic',
          model: 'm',
          purpose: 'captions',
          costUsdMicros: c,
        });
    };
    await deliver(photoJob, [100, 300]);
    await deliver(photoJob, [200]);
    await deliver(videoJob, [1_000, 500]);
    await deliver(videoJob, [50_000], 'failed'); // only delivered jobs count

    expect(await llmCostPerJob(db, new Date('2090-01-01T00:00:00Z'))).toEqual([
      { type: 'photo', jobs: 2, averageMicros: 300 },
      { type: 'video', jobs: 1, averageMicros: 1_500 },
    ]);
  });
});

describe('provider balance', () => {
  it('keeps one row per provider and returns the one it replaces', async () => {
    const provider = `kie-test-${Date.now()}`;
    const first = { provider, amount: 300, unit: 'credits', checkedAt: new Date('2030-01-01T00:00:00Z') };
    expect(await saveProviderBalance(db, first)).toBeNull();
    const second = { ...first, amount: 80, checkedAt: new Date('2030-01-01T01:00:00Z') };
    expect(await saveProviderBalance(db, second)).toEqual(first);
    expect(await getProviderBalance(db, provider)).toEqual(second);
  });
});
