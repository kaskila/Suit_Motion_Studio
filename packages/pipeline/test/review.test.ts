/**
 * Admin decisions on jobs in needs_review: approve, reject, replay.
 */
import { describe, expect, it } from 'vitest';
import { forBrand } from '@sms/db';
import { FAILING_JUDGE, PASSING_JUDGE } from '../src/fakes';
import { resolveReview } from '../src/runner';
import { makeBrand, makeWorld, photoJob, startJob, summary, useDb, videoJob } from './harness';

const db = useDb();

/** A photo job whose three images all fail the check. */
async function jobInReview() {
  const w = makeWorld(db);
  const { brand } = await makeBrand(db, 5);
  w.llm.on('image_judge', () => FAILING_JUDGE);
  const job = await startJob(w.deps, photoJob(brand.id));
  await w.run();
  expect((await summary(db, job.id)).job.status).toBe('needs_review');
  return { w, brand, job };
}

describe('resolveReview', () => {
  it('approve delivers the kept image and settles the credits, still marked as reviewed', async () => {
    const { w, brand, job } = await jobInReview();
    const r = await resolveReview(w.deps, job.id, { kind: 'approve' });
    expect(r).toEqual({ ok: true, message: 'approved; continuing with captions' });
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.job.reviewReason).toBe('qa_failed');
    expect(s.ledger).toEqual(['hold', 'settle']);
    expect(await forBrand(db, brand.id).credits.balance()).toBe(4);
    expect(w.kie.submitCount('image')).toBe(3);
  });

  it('reject fails the job, returns the credits and tells the store', async () => {
    const { w, brand, job } = await jobInReview();
    const r = await resolveReview(w.deps, job.id, { kind: 'reject', reason: 'colour is wrong' });
    expect(r.ok).toBe(true);

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('failed');
    expect(s.job.failureReason).toContain('colour is wrong');
    expect(s.ledger).toEqual(['hold', 'refund']);
    expect(await forBrand(db, brand.id).credits.balance()).toBe(5);
    expect(w.mailer.sent.some((m) => m.subject.includes('could not finish'))).toBe(true);
  });

  it('replay runs the job again from the chosen step', async () => {
    const { w, job } = await jobInReview();
    w.llm.on('image_judge', () => PASSING_JUDGE);
    const r = await resolveReview(w.deps, job.id, { kind: 'replay', from: 'image' });
    expect(r.ok).toBe(true);
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(w.kie.submitCount('image')).toBe(4);
    expect(s.trail).toContain('image#4:succeeded');
  });

  it('approve is refused when the job did not stop at a quality check', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', result: 'policy' });
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const r = await resolveReview(w.deps, job.id, { kind: 'approve' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/nothing to approve.*image \(failed, content_policy\)/);
  });

  it('refuses a step the job type does not have, and finished jobs', async () => {
    const { w, job } = await jobInReview();
    expect((await resolveReview(w.deps, job.id, { kind: 'replay', from: 'merge' })).message).toBe(
      'a photo job has no merge step',
    );

    const w2 = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    const done = await startJob(w2.deps, videoJob(brand.id));
    await w2.run();
    expect((await resolveReview(w2.deps, done.id, { kind: 'approve' })).message).toBe(
      'job is already delivered',
    );
  });
});
