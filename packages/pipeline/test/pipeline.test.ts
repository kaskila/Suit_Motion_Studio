import { describe, expect, it } from 'vitest';
import { SWEEP_STALE_SECONDS } from '@sms/config';
import {
  countUnfinishedJobs,
  forBrand,
  listJobAssets,
  listQaResults,
  requestExtraStep,
  verifyLedger,
} from '@sms/db';
import { ProviderError } from '@sms/providers';
import { FAILING_JUDGE, FAKE_CAPTIONS, PASSING_JUDGE } from '../src/fakes';
import { advanceJob, requestExtra, sweep } from '../src/runner';
import { makeBrand, makeWorld, photoJob, startJob, summary, useDb, videoJob } from './harness';

const db = useDb();

const VIDEO_TRAIL = [
  'analyze#1:succeeded',
  'image#1:succeeded',
  'image_qa#1:succeeded',
  'video_1#1:succeeded',
  'extend#1:succeeded',
  'merge#1:succeeded',
  'video_qa#1:succeeded',
  'captions#1:succeeded',
  'deliver#1:succeeded',
];

describe('happy paths', () => {
  it('a photo job is delivered with a photo, five labelled captions and settled credits, and no 3D loop', async () => {
    const w = makeWorld(db);
    const { brand, ownerEmail } = await makeBrand(db, 5);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail).toEqual([
      'analyze#1:succeeded',
      'image#1:succeeded',
      'image_qa#1:succeeded',
      'captions#1:succeeded',
      'deliver#1:succeeded',
    ]);
    expect(s.ledger).toEqual(['hold', 'settle']);
    expect(await forBrand(db, brand.id).credits.balance()).toBe(4);

    const captions = await forBrand(db, brand.id).jobs.captions(job.id);
    expect(captions).toHaveLength(5);
    for (const c of captions) expect(c.text).toContain('#AIgenerated');
    expect(captions.find((c) => c.platform === 'linkedin')!.text).toContain('Visual created with AI.');

    const finals = (await listJobAssets(db, job.id)).filter((a) => a.isFinal);
    expect(finals.map((a) => a.kind)).toEqual(['generated_image']);
    for (const f of finals) expect(w.files.files.has(f.storageKey)).toBe(true);
    // The 3D photo is only made when someone asks for it (docs/decisions/0036).
    expect(w.parallax.made).toHaveLength(0);
    expect(w.mailer.sent[0]!.text).not.toContain('3D photo loop');

    expect(w.kie.submitCount()).toBe(1);
    expect(w.mailer.sent).toHaveLength(1);
    expect(w.mailer.sent[0]!.to).toEqual([ownerEmail]);
    expect(s.job.costUsdMicros).toBe(s.steps.reduce((n, x) => n + x.costUsdMicros, 0));
    expect(s.job.costUsdMicros).toBeGreaterThan(0);
    expect(Object.keys(s.job.promptVersions).sort()).toEqual([
      'captions',
      'image_judge',
      'image_prompt',
      'suit_analysis',
    ]);
  });

  it('a video job runs all nine steps, extends the right task and merges with music', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail).toEqual(VIDEO_TRAIL);
    expect(w.kie.submitCount('image')).toBe(1);
    expect(w.kie.submitCount('video_start')).toBe(1);
    expect(w.kie.submitCount('video_extend')).toBe(1);

    const v1 = s.steps.find((x) => x.kind === 'video_1')!;
    const extendTask = [...w.kie.tasks.values()].find((t) => t.kind === 'video_extend')!;
    expect(extendTask.parentTaskId).toBe(v1.providerTaskId);
    // Veo 3.1's extend is already the whole 16 s video: it is used on its own.
    expect(w.media.merges).toEqual([{ clips: 1, withMusic: true }]);

    const finals = (await listJobAssets(db, job.id))
      .filter((a) => a.isFinal)
      .map((a) => a.kind)
      .sort();
    expect(finals).toEqual(['final_video', 'generated_image', 'thumbnail']);
    // Four video frames judged, each stored for the review screen.
    const frames = (await listJobAssets(db, job.id)).filter((a) => a.kind === 'qa_frame');
    expect(frames).toHaveLength(4);
    expect(await verifyLedger(db)).toEqual([]);
  });

  it('joins both clips when the extend returns only the new 8 seconds', async () => {
    const w = makeWorld(db);
    w.media.extendSeconds = 8;
    const { brand } = await makeBrand(db, 10);
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(w.media.merges).toEqual([{ clips: 2, withMusic: true }]);
    expect(s.steps.find((x) => x.kind === 'merge')!.output).toMatchObject({ clipsJoined: 2 });
  });

  it('fails the merge when the video comes out far longer than 16 s', async () => {
    const w = makeWorld(db);
    w.media.durationResult = 24;
    const { brand } = await makeBrand(db, 10);
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('failed');
    expect(await verifyLedger(db)).toEqual([]);
  });

  it('a direct-image video job uses the store photo as the first frame and checks only defects', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    const job = await startJob(w.deps, videoJob(brand.id, { directImage: true }));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail.map((t) => t.split('#')[0])).toEqual([
      'analyze',
      'image_qa',
      'video_1',
      'extend',
      'merge',
      'video_qa',
      'captions',
      'deliver',
    ]);
    expect(w.kie.submitCount('image')).toBe(0);
    const startTask = [...w.kie.tasks.values()].find((t) => t.kind === 'video_start')!;
    expect(startTask.inputUrls[0]).toContain('source_photo-1.jpg');
    const judgeCall = w.llm.callsFor('image_judge')[0]!;
    expect(judgeCall.images).toHaveLength(1);
    expect(judgeCall.system).toContain('Only one photo is given');
  });
});

describe('fidelity QA', () => {
  it('a failed image is regenerated with the judge’s corrections', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    let n = 0;
    w.llm.on('image_judge', () => (++n === 1 ? FAILING_JUDGE : PASSING_JUDGE));
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail).toContain('image#2:succeeded');
    expect(w.kie.submitCount('image')).toBe(2);
    const secondPrompt = w.llm.callsFor('image_prompt')[1]!;
    expect(secondPrompt.user).toContain('lapel is peak, original is notch');
    expect(secondPrompt.user).toContain('Use notch lapels');
  });

  it('three failed images send the job to review with the best image kept, credits still held', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 5);
    const scores = [
      { ...FAILING_JUDGE, colour: 6 },
      { ...FAILING_JUDGE, colour: 6, lapel: 8, buttons: 8 },
      { ...FAILING_JUDGE, colour: 5 },
    ];
    let n = 0;
    w.llm.on('image_judge', () => scores[n++]);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('needs_review');
    expect(s.job.reviewReason).toBe('qa_failed');
    expect(w.kie.submitCount('image')).toBe(3);
    expect(s.ledger).toEqual(['hold']);

    const lastQa = s.steps.filter((x) => x.kind === 'image_qa').pop()!;
    const qa = await listQaResults(db, job.id);
    const best = qa.reduce((a, b) => ((b.score ?? 0) > (a.score ?? 0) ? b : a));
    expect(lastQa.output!.approvedAssetId).toBe(best.candidateAssetId);
    expect(w.alerts.sent.some((t) => t.includes('needs review (qa_failed)'))).toBe(true);
  });

  it('a brand with autoDeliverFlagged gets the job delivered with a warning', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 5, { autoDeliverFlagged: true });
    w.llm.on('image_judge', () => FAILING_JUDGE);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.job.needsReview).toBe(true);
    expect(s.job.reviewReason).toBe('qa_failed');
    expect(w.alerts.sent.some((t) => t.includes('delivered with a warning'))).toBe(true);
  });

  it('when the judge is down, the job goes to review as unverified', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.llm.on('image_judge', () => new ProviderError('openai', 'unavailable', 'HTTP 503'));
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('needs_review');
    expect(s.job.reviewReason).toBe('judge_unavailable');
    const qa = await listQaResults(db, job.id);
    expect(qa[0]).toMatchObject({ verified: false, pass: false, score: null });
  });

  it('a failed video is redone once with corrections, then passes', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    let frameCalls = 0;
    w.llm.on('image_judge', () => {
      // The first call is the image check; the next four are frames of the first video.
      frameCalls++;
      return frameCalls >= 2 && frameCalls <= 5 ? { ...FAILING_JUDGE, colour: 6 } : PASSING_JUDGE;
    });
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(w.kie.submitCount('video_start')).toBe(2);
    expect(w.kie.submitCount('video_extend')).toBe(2);
    expect(s.trail).toContain('video_qa#2:succeeded');
    expect(w.llm.callsFor('video_segment_1')[1]!.user).toContain('lapel is peak');
    // The final video is the second one.
    const finalVideo = (await listJobAssets(db, job.id)).find((a) => a.isFinal && a.kind === 'final_video')!;
    expect(finalVideo.storageKey).toContain('final_video-2.mp4');
  });
});

describe('provider failures', () => {
  it('a retryable task failure is retried after a backoff', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', result: 'fail' });
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail.slice(0, 3)).toEqual(['analyze#1:succeeded', 'image#1:failed', 'image#2:succeeded']);
    const retry = s.steps.find((x) => x.kind === 'image' && x.attempt === 2)!;
    const failedAt = s.steps.find((x) => x.kind === 'image' && x.attempt === 1)!.finishedAt!;
    expect(retry.notBefore!.getTime() - failedAt.getTime()).toBeGreaterThan(25_000);
    // The retry reuses the prompt instead of writing a new one.
    expect(retry.input.prompt).toBe(s.steps.find((x) => x.kind === 'image' && x.attempt === 1)!.input.prompt);
    expect(w.llm.callsFor('image_prompt')).toHaveLength(1);
  });

  it('a task that keeps failing fails the job, refunds the credits and tells the store and the admin', async () => {
    const w = makeWorld(db);
    const { brand, ownerEmail } = await makeBrand(db, 10);
    w.kie.plan(
      { kind: 'video_start', result: 'fail' },
      { kind: 'video_start', result: 'fail' },
      { kind: 'video_start', result: 'fail' },
    );
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('failed');
    expect(w.kie.submitCount('video_start')).toBe(3);
    expect(s.ledger).toEqual(['hold', 'refund']);
    expect(await forBrand(db, brand.id).credits.balance()).toBe(10);
    expect(w.mailer.sent.find((m) => m.subject.includes('could not finish'))!.to).toEqual([ownerEmail]);
    expect(w.alerts.sent.some((t) => t.includes('failed') && t.includes('refunded'))).toBe(true);
  });

  it('a content-policy block goes to review without a retry', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', result: 'policy' });
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('needs_review');
    expect(s.job.reviewReason).toBe('content_policy');
    expect(w.kie.submitCount('image')).toBe(1);
  });

  it('a task that never finishes fails after the polling window', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.kie.plan({ kind: 'image', pendingPolls: 1000 });
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('failed');
    expect(s.steps.find((x) => x.kind === 'image')!.error).toMatch(/no result after 1[01] minutes/);
    expect(s.ledger).toEqual(['hold', 'refund']);
  });

  it('OpenAI answers with the wrong shape are retried as a new attempt', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    let calls = 0;
    w.llm.on('captions', () => (++calls === 1 ? { captions: [] } : FAKE_CAPTIONS));
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.trail).toContain('captions#1:failed');
    expect(s.trail).toContain('captions#2:succeeded');
  });
});

describe('the 3D photo, made after delivery when asked for (docs/decisions/0036)', () => {
  async function deliveredPhoto() {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 5);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();
    expect((await summary(db, job.id)).job.status).toBe('delivered');
    return { w, brand, job };
  }

  it('is made from the approved photo, final at once, free, and sent nowhere', async () => {
    const { w, brand, job } = await deliveredPhoto();
    const before = await summary(db, job.id);

    expect(await requestExtra(w.deps, job.id, 'parallax')).toEqual({
      ok: true,
      message: 'making the 3D photo',
    });
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.job.finishedAt).toEqual(before.job.finishedAt);
    expect(s.trail.at(-1)).toBe('parallax#1:succeeded');
    expect(s.steps.find((x) => x.kind === 'parallax')!.costUsdMicros).toBe(0);
    expect(s.ledger).toEqual(['hold', 'settle']);
    expect(await forBrand(db, brand.id).credits.balance()).toBe(4);

    const approved = before.steps.find((x) => x.kind === 'image_qa')!.output!.approvedAssetId;
    const image = (await listJobAssets(db, job.id)).find((a) => a.id === approved)!;
    expect(w.parallax.made).toEqual([w.files.files.get(image.storageKey)!.body.byteLength]);

    const finals = (await listJobAssets(db, job.id)).filter((a) => a.isFinal);
    expect(finals.map((a) => a.kind).sort()).toEqual(['generated_image', 'parallax_gif', 'parallax_video']);
    // Delivered once: no second email or Telegram message for the extra.
    expect(w.mailer.sent).toHaveLength(1);
    expect(w.messenger.sent).toEqual([]);
  });

  it('is made once: asking again while it is waiting adds nothing, and afterwards is refused', async () => {
    const { w, job } = await deliveredPhoto();
    await requestExtra(w.deps, job.id, 'parallax');
    expect(await requestExtra(w.deps, job.id, 'parallax')).toEqual({
      ok: true,
      message: 'the 3D photo is already being made',
    });
    await w.run();
    expect(w.parallax.made).toHaveLength(1);
    expect(await requestExtra(w.deps, job.id, 'parallax')).toEqual({
      ok: false,
      message: 'this job already has a 3D photo',
    });
    expect((await summary(db, job.id)).trail.filter((t) => t.startsWith('parallax'))).toEqual([
      'parallax#1:succeeded',
    ]);
  });

  it('can be asked for again when it could not be made', async () => {
    const { w, job } = await deliveredPhoto();
    w.parallax.fail = new Error('depth model missing');
    await requestExtra(w.deps, job.id, 'parallax');
    await w.run();
    let s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.steps.find((x) => x.kind === 'parallax')!.output).toMatchObject({
      skipped: true,
      error: 'depth model missing',
    });
    expect((await listJobAssets(db, job.id)).filter((a) => a.kind.startsWith('parallax'))).toEqual([]);

    w.parallax.fail = null;
    expect((await requestExtra(w.deps, job.id, 'parallax')).ok).toBe(true);
    await w.run();
    s = await summary(db, job.id);
    expect(s.trail.filter((t) => t.startsWith('parallax'))).toEqual([
      'parallax#1:succeeded',
      'parallax#2:succeeded',
    ]);
    expect(
      (await listJobAssets(db, job.id)).filter((a) => a.isFinal && a.kind === 'parallax_video'),
    ).toHaveLength(1);
  });

  it('works for video jobs too, from their model photo', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    const job = await startJob(w.deps, videoJob(brand.id));
    await w.run();
    expect((await requestExtra(w.deps, job.id, 'parallax')).ok).toBe(true);
    await w.run();
    const finals = (await listJobAssets(db, job.id)).filter((a) => a.isFinal).map((a) => a.kind);
    expect(finals).toContain('parallax_video');
  });

  it('is refused before delivery, and for steps that are not extras', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 5);
    w.llm.on('image_judge', () => FAILING_JUDGE);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();
    expect((await summary(db, job.id)).job.status).toBe('needs_review');
    expect(await requestExtra(w.deps, job.id, 'parallax')).toEqual({
      ok: false,
      message: 'the job is not delivered yet',
    });
    expect((await requestExtra(w.deps, job.id, 'image')).ok).toBe(false);
    expect(w.parallax.made).toHaveLength(0);
  });

  it('is picked up again by the sweeper when its queue message is lost', async () => {
    const { w, job } = await deliveredPhoto();
    await requestExtraStep(db, job.id, 'parallax'); // added, but never queued
    // The resting worker counts it as work, so it does not go to sleep on it.
    expect(await countUnfinishedJobs(db)).toBeGreaterThan(0);
    w.clock.advance(SWEEP_STALE_SECONDS + 1);
    expect(await sweep(w.deps)).toContain(job.id);
    // Other test files share this database: only this job is run here.
    await w.queue.drain((id) => (id === job.id ? advanceJob(w.deps, id) : Promise.resolve()));
    expect((await summary(db, job.id)).trail.at(-1)).toBe('parallax#1:succeeded');
  });
});
