/**
 * Crashes, lost answers, callbacks and races. The rule under test: a paid
 * KIE task is never submitted twice (docs/decisions/0005).
 */
import { describe, expect, it } from 'vitest';
import { casStep, getJob, latestStep, updateStep } from '@sms/db';
import { advanceJob, handleKieCallback, sweep } from '../src/runner';
import { makeBrand, makeWorld, photoJob, startJob, summary, useDb, videoJob } from './harness';

const db = useDb();

/** Run the queue until the job's current step is `kind` in `pending`, then stop. */
async function runUntilPending(w: ReturnType<typeof makeWorld>, jobId: string, kind: string) {
  for (let i = 0; i < 100; i++) {
    const job = (await getJob(db, jobId))!;
    if (job.currentStep === kind) {
      const step = await latestStep(db, jobId, job.currentStep);
      if (step?.status === 'pending') return step;
    }
    await w.queue.drain((id) => advanceJob(w.deps, id), 1).catch(() => {});
  }
  throw new Error(`job never reached a pending ${kind} step`);
}

describe('submit protocol', () => {
  it('five workers advancing the same pending step submit one task', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id));
    await runUntilPending(w, job.id, 'image');

    await Promise.all(Array.from({ length: 5 }, () => advanceJob(w.deps, job.id)));
    expect(w.kie.submitCount('image')).toBe(1);

    await w.run();
    expect((await getJob(db, job.id))!.status).toBe('delivered');
    expect(w.kie.submitCount('image')).toBe(1);
  });

  it('a lost submit answer is never resubmitted and goes to review after 10 minutes', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', submit: 'lost' });
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('needs_review');
    expect(s.job.reviewReason).toBe('submit_unknown');
    expect(w.kie.submitCount('image')).toBe(1);
    expect(s.steps.find((x) => x.kind === 'image')!.status).toBe('submitting');
    expect(s.ledger).toEqual(['hold']);
  });

  it('a callback that names the task rescues a lost submit answer', async () => {
    const w = makeWorld(db, { callbackBaseUrl: 'https://app.test/api/webhooks/kie' });
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', submit: 'lost' });
    const job = await startJob(w.deps, photoJob(brand.id));
    await runUntilPending(w, job.id, 'image');
    await advanceJob(w.deps, job.id); // submits; the answer is lost

    const step = (await latestStep(db, job.id, 'image'))!;
    expect(step.status).toBe('submitting');
    const task = [...w.kie.tasks.values()].find((t) => t.kind === 'image')!;
    expect(task.callbackUrl).toBe(`https://app.test/api/webhooks/kie/${step.callbackToken}`);

    expect(
      await handleKieCallback(w.deps, step.callbackToken!, { code: 200, data: { taskId: task.id } }),
    ).toBe('accepted');
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(w.kie.submitCount('image')).toBe(1);
    expect(s.steps.find((x) => x.kind === 'image')!.providerTaskId).toBe(task.id);
  });

  it('a step left in submitting by a crash is not resubmitted', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, videoJob(brand.id));
    const step = await runUntilPending(w, job.id, 'video_1');
    // The worker claimed the step and died before calling KIE.
    await casStep(db, step.id, ['pending'], {
      status: 'submitting',
      startedAt: w.clock.now(),
      callbackToken: 'tok-crash',
    });

    await w.run();
    const s = await summary(db, job.id);
    expect(w.kie.submitCount('video_start')).toBe(0);
    expect(s.job.status).toBe('needs_review');
    expect(s.job.reviewReason).toBe('submit_unknown');
  });

  it('a task already submitted before a crash is picked up by polling, not submitted again', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, videoJob(brand.id));
    await runUntilPending(w, job.id, 'extend');
    await advanceJob(w.deps, job.id); // submits extend
    expect(w.kie.submitCount('video_extend')).toBe(1);

    // A new worker starts with an empty queue: only the sweeper knows about the job.
    const w2 = makeWorld(db);
    Object.assign(w2.deps, { images: w.kie.images, videos: w.kie.videos, files: w.files });
    // Nothing is queued in the new worker. Five minutes later the sweeper finds the job.
    w2.clock.advance(300);
    expect(await sweep(w2.deps)).toContain(job.id);
    // Other test files share this database: their stale jobs are found too, but
    // they belong to other fake worlds, so this worker only runs its own job.
    await w2.queue.drain((id) => (id === job.id ? advanceJob(w2.deps, id) : Promise.resolve()));

    expect((await getJob(db, job.id))!.status).toBe('delivered');
    expect(w.kie.submitCount('video_extend')).toBe(1);
  });
});

describe('callbacks', () => {
  it('a callback with an unknown token is refused', async () => {
    const w = makeWorld(db);
    expect(await handleKieCallback(w.deps, 'no-such-token', {})).toBe('unknown_token');
  });

  it('a callback makes the worker poll at once instead of waiting for the interval', async () => {
    const w = makeWorld(db, { callbackBaseUrl: 'https://app.test/kie' });
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'video_start', pendingPolls: 0 });
    const job = await startJob(w.deps, videoJob(brand.id));
    await runUntilPending(w, job.id, 'video_1');
    await advanceJob(w.deps, job.id); // submit
    const step = (await latestStep(db, job.id, 'video_1'))!;
    expect(step.status).toBe('waiting');

    await updateStep(db, step.id, { lastPolledAt: w.clock.now() });
    w.clock.advance(5); // well inside the 60 s poll interval
    const pollsBefore = w.kie.polls.length;
    await handleKieCallback(w.deps, step.callbackToken!, { data: { taskId: step.providerTaskId } });
    await advanceJob(w.deps, job.id);
    expect(w.kie.polls.length).toBe(pollsBefore + 1);
    expect((await latestStep(db, job.id, 'video_1'))!.status).toBe('succeeded');
  });

  it('a callback naming a different task is ignored', async () => {
    const w = makeWorld(db, { callbackBaseUrl: 'https://app.test/kie' });
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id));
    await runUntilPending(w, job.id, 'image');
    await advanceJob(w.deps, job.id);
    const step = (await latestStep(db, job.id, 'image'))!;
    expect(await handleKieCallback(w.deps, step.callbackToken!, { data: { taskId: 'someone-else' } })).toBe(
      'ignored',
    );
  });
});

describe('local steps', () => {
  it('a step whose worker died is run again after its lease', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id));
    const step = await runUntilPending(w, job.id, 'captions');
    await casStep(db, step.id, ['pending'], { status: 'running', startedAt: w.clock.now() });

    await w.queue.advance(job.id);
    await w.run();
    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail).toContain('captions#1:succeeded');
  });
});
