/**
 * Provider spending and balances (docs/decisions/0039): the KIE balance is
 * read after paid steps and saved, a low balance alerts once, and every LLM
 * call is recorded with its job.
 */
import { describe, expect, it } from 'vitest';
import { getProviderBalance, llmCostPerJob, schema } from '@sms/db';
import { KieBalance, llmProviderOf } from '../src/balance';
import { makeBrand, makeWorld, photoJob, startJob, summary, useDb, videoJob } from './harness';

const db = useDb();

function withBalance(w: ReturnType<typeof makeWorld>, lowCredits = 100) {
  const tracker = new KieBalance({
    source: w.kie,
    db,
    alerts: w.alerts,
    log: w.deps.log,
    clock: w.clock,
    lowCredits,
    minGapSeconds: 0,
  });
  w.deps.kieBalance = tracker;
  return tracker;
}

describe('the KIE balance', () => {
  it('is read after each paid step of a job and saved', async () => {
    const w = makeWorld(db);
    withBalance(w);
    w.kie.balance = 400;
    const { brand } = await makeBrand(db, 10);
    await startJob(w.deps, videoJob(brand.id));
    await w.run();

    // Three paid tasks (image, video, extend): read after each submit and each result.
    expect(w.kie.balanceReads).toBe(6);
    const saved = await getProviderBalance(db, 'kie');
    expect(saved).toMatchObject({ amount: 400 - 66, unit: 'credits' });
  });

  it('alerts once when it goes below the limit, and again only after a top-up', async () => {
    const w = makeWorld(db);
    const tracker = withBalance(w, 100);
    const lowAlerts = () => w.alerts.sent.filter((t) => t.includes('KIE has')).length;

    w.kie.balance = 150;
    await tracker.refresh({ force: true });
    w.kie.balance = 90;
    await tracker.refresh({ force: true });
    w.kie.balance = 60;
    await tracker.refresh({ force: true });
    expect(lowAlerts()).toBe(1);
    expect(w.alerts.sent.at(-1)).toContain('KIE has 90 credits left');

    w.kie.balance = 500; // topped up
    await tracker.refresh({ force: true });
    w.kie.balance = 80;
    await tracker.refresh({ force: true });
    expect(lowAlerts()).toBe(2);
  });

  it('never stops a job when it cannot be read', async () => {
    const w = makeWorld(db);
    withBalance(w);
    w.kie.balanceFails = true;
    const { brand } = await makeBrand(db, 5);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();
    expect((await summary(db, job.id)).job.status).toBe('delivered');
    expect(w.kie.balanceReads).toBeGreaterThan(0);
  });

  it('is not read more often than the gap allows, unless forced', async () => {
    const w = makeWorld(db);
    const tracker = new KieBalance({
      source: w.kie,
      db,
      alerts: w.alerts,
      log: w.deps.log,
      clock: w.clock,
      minGapSeconds: 10,
    });
    expect(await tracker.refresh()).toBe(500);
    expect(await tracker.refresh()).toBeNull();
    expect(await tracker.refresh({ force: true })).toBe(500);
    w.clock.advance(11);
    expect(await tracker.refresh()).toBe(500);
    expect(w.kie.balanceReads).toBe(3);
  });
});

describe('LLM spending', () => {
  it('records every LLM call of a job with its step, purpose and cost', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 5);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const rows = (await db.select().from(schema.llmUsage)).filter((r) => r.jobId === job.id);
    // analyze, the image prompt, the image check and the captions.
    expect(rows.map((r) => r.purpose).sort()).toEqual([
      'captions',
      'image_judge',
      'image_prompt',
      'suit_analysis',
    ]);
    expect(rows.every((r) => r.jobStepId !== null && r.provider === 'openai' && r.model === 'fake')).toBe(
      true,
    );
    // The fake charges 100 for text and 200 for JSON answers.
    expect(rows.every((r) => r.costUsdMicros === 100 || r.costUsdMicros === 200)).toBe(true);
    // The recorded LLM cost is part of what the job cost, not on top of it.
    const s = await summary(db, job.id);
    expect(s.job.costUsdMicros).toBeGreaterThanOrEqual(rows.reduce((a, r) => a + r.costUsdMicros, 0));

    const perJob = await llmCostPerJob(db, new Date(Date.now() - 3600_000));
    expect(perJob.find((p) => p.type === 'photo')!.averageMicros).toBeGreaterThan(0);
  });

  it('tells Claude from OpenAI by the model name', () => {
    expect(llmProviderOf('claude-opus-5-5')).toBe('anthropic');
    expect(llmProviderOf('gpt-4.1')).toBe('openai');
  });
});
