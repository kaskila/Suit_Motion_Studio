/**
 * Steps that run inside the worker and create no provider task:
 * analyze, image_qa, parallax, merge, video_qa, captions, deliver.
 * Running one again after a crash is safe (it costs a few cents of OpenAI at most).
 */
import { QA_THRESHOLDS, RETRIES, SIGNED_URL_TTL_SECONDS } from '@sms/config';
import {
  brandOwnerEmails,
  insertQaResults,
  listQaResults,
  listSteps,
  saveCaptions,
  transitionJob,
  updateJobFields,
  upsertAsset,
  type Asset,
} from '@sms/db';
import { imageJudgeDefectsOnly } from '@sms/prompts';
import { isProviderError } from '@sms/providers';
import { finishCaptions } from '../captions';
import {
  StepError,
  assetById,
  describeSuit,
  outputOf,
  personWord,
  providerUrl,
  sourceAsset,
  storageKey,
  suitSpecOf,
  usePrompt,
  type StepContext,
} from '../context';
import { aspectsOf, judgeDirectImage, judgeImage, judgeVideo, type Aspects } from '../qa';
import { CaptionsAnswer, JudgeAnswer, SuitSpec } from '../schemas';
import { sendJobToTelegram } from '../telegram';

export type LocalResult = {
  output: Record<string, unknown>;
  costUsdMicros?: number;
  request?: unknown;
  response?: unknown;
};

export type LocalStep = (ctx: StepContext) => Promise<LocalResult>;

// ---------------------------------------------------------------- analyze

export const analyze: LocalStep = async (ctx) => {
  const src = await sourceAsset(ctx);
  const system = await usePrompt(ctx, 'suit_analysis');
  const r = await ctx.deps.llm.json({
    purpose: 'suit_analysis',
    system,
    user: 'Describe the garment in this photo.',
    images: [await providerUrl(ctx, src)],
    schema: SuitSpec,
  });
  await updateJobFields(ctx.deps.db, ctx.job.id, { suitSpec: r.value });
  return {
    output: { summary: r.value.summary, personVisible: r.value.personVisible },
    costUsdMicros: r.costUsdMicros,
    request: r.request,
    response: r.response,
  };
};

// ---------------------------------------------------------------- judging

type JudgeOutcome =
  | { verified: true; answer: JudgeAnswer; aspects: Aspects; costUsdMicros: number; response: unknown }
  | { verified: false; error: string; costUsdMicros: number };

/**
 * Ask the judge about one candidate. If the judge cannot answer, the result is
 * `verified: false` (docs/02-pipeline.md, Image QA rule 4) instead of an error.
 */
async function judge(
  ctx: StepContext,
  system: string,
  images: string[],
  defectsOnly: boolean,
): Promise<JudgeOutcome> {
  const spec = suitSpecOf(ctx.job);
  try {
    const r = await ctx.deps.llm.json({
      purpose: 'image_judge',
      system: defectsOnly ? `${system}\n\n${imageJudgeDefectsOnly}` : system,
      user: `Garment description taken from IMAGE 1:\n${describeSuit(spec)}`,
      images,
      schema: JudgeAnswer,
    });
    return {
      verified: true,
      answer: r.value,
      aspects: aspectsOf(r.value),
      costUsdMicros: r.costUsdMicros,
      response: r.response,
    };
  } catch (e) {
    ctx.deps.log.warn('judge could not answer', { jobId: ctx.job.id, error: String(e) });
    if (!isProviderError(e) && !(e instanceof StepError)) throw e;
    return { verified: false, error: String(e), costUsdMicros: 0 };
  }
}

// ---------------------------------------------------------------- image_qa

export const imageQa: LocalStep = async (ctx) => {
  const { db } = ctx.deps;
  const src = await sourceAsset(ctx);
  const direct = ctx.job.directImage;
  const candidate: Asset = direct ? src : await assetById(ctx, (await outputOf(ctx, 'image')).assetId);

  const system = await usePrompt(ctx, 'image_judge');
  const images = direct
    ? [await providerUrl(ctx, src)]
    : [await providerUrl(ctx, src), await providerUrl(ctx, candidate)];
  const j = await judge(ctx, system, images, direct);

  const verdict = j.verified ? (direct ? judgeDirectImage(j.aspects) : judgeImage(j.aspects)) : null;
  await insertQaResults(db, [
    {
      jobStepId: ctx.step.id,
      candidateAssetId: candidate.id,
      verified: j.verified,
      aspects: j.verified ? j.aspects : null,
      score: verdict?.score ?? null,
      pass: verdict?.pass ?? false,
      mismatches: j.verified ? j.answer.mismatches : [],
      correction: j.verified ? j.answer.correction : null,
    },
  ]);

  const pass = verdict?.pass ?? false;
  const steps = await listSteps(db, ctx.job.id);
  const imagesMade = steps.filter((s) => s.kind === 'image' && s.status === 'succeeded').length;
  const final = pass || !j.verified || direct || imagesMade >= 1 + RETRIES.imageQa;

  let approvedAssetId: string | null = null;
  if (pass) approvedAssetId = candidate.id;
  else if (final) approvedAssetId = await bestImage(ctx, candidate.id);

  return {
    output: {
      pass,
      verified: j.verified,
      score: verdict?.score ?? null,
      candidateAssetId: candidate.id,
      approvedAssetId,
      final,
      mismatches: j.verified ? j.answer.mismatches : [],
      correction: j.verified ? j.answer.correction : '',
    },
    costUsdMicros: j.costUsdMicros,
    response: j.verified ? j.response : { error: j.error },
  };
};

/** The highest-scoring image judged so far on this job (rule 3: keep the best one). */
async function bestImage(ctx: StepContext, fallbackId: string): Promise<string> {
  const results = await listQaResults(ctx.deps.db, ctx.job.id);
  const imageSteps = new Set(
    (await listSteps(ctx.deps.db, ctx.job.id)).filter((s) => s.kind === 'image_qa').map((s) => s.id),
  );
  const scored = results.filter((r) => imageSteps.has(r.jobStepId) && r.verified && r.score !== null);
  scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return scored[0]?.candidateAssetId ?? fallbackId;
}

// ---------------------------------------------------------------- parallax

/**
 * The free 3D-photo loop of the approved model photo (docs/decisions/0034).
 * The model is never moved, only the background, so no new quality check is
 * needed. It is made after delivery, when someone asks (docs/decisions/0036),
 * so its files are final at once. If it cannot be made, the step still
 * succeeds with `skipped`, and it can be asked for again.
 */
export const parallax: LocalStep = async (ctx) => {
  const { files, db, log } = ctx.deps;
  const qa = await outputOf(ctx, 'image_qa');
  const image = await assetById(ctx, qa.approvedAssetId);
  let loop;
  try {
    loop = await ctx.deps.parallax.make(await files.get(image.storageKey));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log.warn('parallax loop skipped', { jobId: ctx.job.id, error });
    return { output: { skipped: true, imageAssetId: image.id, error: error.slice(0, 500) } };
  }

  const n = ctx.step.attempt;
  const videoKey = storageKey(ctx.job, `parallax_video-${n}`, 'mp4');
  const gifKey = storageKey(ctx.job, `parallax_gif-${n}`, 'gif');
  const storedVideo = await files.put(videoKey, loop.video, 'video/mp4');
  const storedGif = await files.put(gifKey, loop.gif, 'image/gif');
  // Jobs that ran this step before delivery (before 0036) have it marked final by `deliver`.
  const common = {
    brandId: ctx.job.brandId,
    jobId: ctx.job.id,
    jobStepId: ctx.step.id,
    isFinal: ctx.job.status === 'delivered',
  };
  const videoAsset = await upsertAsset(db, {
    ...common,
    kind: 'parallax_video',
    storageKey: videoKey,
    mime: storedVideo.mime,
    bytes: storedVideo.bytes,
  });
  const gifAsset = await upsertAsset(db, {
    ...common,
    kind: 'parallax_gif',
    storageKey: gifKey,
    mime: storedGif.mime,
    bytes: storedGif.bytes,
  });
  return {
    output: {
      skipped: false,
      imageAssetId: image.id,
      videoAssetId: videoAsset.id,
      gifAssetId: gifAsset.id,
      ...loop.details,
    },
  };
};

/**
 * The parallax step's assets at delivery, or nulls when the job has none. Only
 * jobs that were already past `image_qa` when the 3D photo became an extra
 * (docs/decisions/0036) have one at this point.
 */
async function parallaxAssets(ctx: StepContext): Promise<{ video: Asset | null; gif: Asset | null }> {
  let out;
  try {
    out = await outputOf(ctx, 'parallax');
  } catch (e) {
    if (e instanceof StepError) return { video: null, gif: null };
    throw e;
  }
  if (out.skipped || typeof out.videoAssetId !== 'string' || typeof out.gifAssetId !== 'string') {
    return { video: null, gif: null };
  }
  return { video: await assetById(ctx, out.videoAssetId), gif: await assetById(ctx, out.gifAssetId) };
}

// ---------------------------------------------------------------- merge

/** The final video should be about 16 s; outside these bounds something went wrong. */
const MIN_VIDEO_SECONDS = 14;
const MAX_VIDEO_SECONDS = 20;

export const merge: LocalStep = async (ctx) => {
  const { files, media, music, db, log } = ctx.deps;
  const clip1 = await assetById(ctx, (await outputOf(ctx, 'video_1')).assetId);
  const clip2 = await assetById(ctx, (await outputOf(ctx, 'extend')).assetId);
  const [a, b] = await Promise.all([files.get(clip1.storageKey), files.get(clip2.storageKey)]);

  const keepVeoAudio = ctx.job.options.keepVeoAudio === true;
  const track = keepVeoAudio ? null : await music.pick(ctx.job.suitType, ctx.job.id);
  if (!keepVeoAudio && !track) {
    log.warn('music library is empty: keeping the clips’ own audio', { jobId: ctx.job.id });
  }

  // Veo 3.1's extend returns the whole video: the first clip again, then the
  // new seconds (docs/decisions/0006). Joining it to the first clip would play
  // the opening twice, so a full-length extend is used on its own.
  const extendSeconds = await media.durationSeconds(b);
  const extendIsWhole = extendSeconds >= MIN_VIDEO_SECONDS;
  const clips = extendIsWhole ? [b] : [a, b];

  const finalVideo = await media.mergeClips(clips, track?.bytes ?? null);
  const duration = await media.durationSeconds(finalVideo);
  if (duration < MIN_VIDEO_SECONDS || duration > MAX_VIDEO_SECONDS) {
    throw new StepError(`merged video is ${duration.toFixed(1)} s long, expected about 16 s`);
  }
  const thumb = await media.thumbnail(finalVideo, Math.min(12, duration - 1));

  const n = ctx.step.attempt;
  const videoKey = storageKey(ctx.job, `final_video-${n}`, 'mp4');
  const thumbKey = storageKey(ctx.job, `thumbnail-${n}`, 'jpg');
  const storedVideo = await files.put(videoKey, finalVideo, 'video/mp4');
  const storedThumb = await files.put(thumbKey, thumb, 'image/jpeg');
  // Jobs that ran this step before delivery (before 0036) have it marked final by `deliver`.
  const common = {
    brandId: ctx.job.brandId,
    jobId: ctx.job.id,
    jobStepId: ctx.step.id,
    isFinal: ctx.job.status === 'delivered',
  };
  const videoAsset = await upsertAsset(db, {
    ...common,
    kind: 'final_video',
    storageKey: videoKey,
    mime: storedVideo.mime,
    bytes: storedVideo.bytes,
  });
  const thumbAsset = await upsertAsset(db, {
    ...common,
    kind: 'thumbnail',
    storageKey: thumbKey,
    mime: storedThumb.mime,
    bytes: storedThumb.bytes,
  });

  return {
    output: {
      videoAssetId: videoAsset.id,
      thumbnailAssetId: thumbAsset.id,
      musicTrackId: track?.id ?? null,
      keptVeoAudio: !track,
      durationSeconds: duration,
      extendSeconds,
      clipsJoined: clips.length,
    },
  };
};

// ---------------------------------------------------------------- video_qa

export const videoQa: LocalStep = async (ctx) => {
  const { files, media, db } = ctx.deps;
  const src = await sourceAsset(ctx);
  const video = await assetById(ctx, (await outputOf(ctx, 'merge')).videoAssetId);
  const seconds = QA_THRESHOLDS.video.frameSeconds;
  const frames = await media.frames(await files.get(video.storageKey), seconds);

  const system = await usePrompt(ctx, 'image_judge');
  const srcUrl = await providerUrl(ctx, src);
  // Jobs that ran this step before delivery (before 0036) have it marked final by `deliver`.
  const common = {
    brandId: ctx.job.brandId,
    jobId: ctx.job.id,
    jobStepId: ctx.step.id,
    isFinal: ctx.job.status === 'delivered',
  };

  const results = [];
  for (const [i, frame] of frames.entries()) {
    const key = storageKey(ctx.job, `qa_frame-${ctx.step.attempt}-${seconds[i]}s`, 'jpg');
    const stored = await files.put(key, frame, 'image/jpeg');
    const frameAsset = await upsertAsset(db, {
      ...common,
      kind: 'qa_frame',
      storageKey: key,
      mime: stored.mime,
      bytes: stored.bytes,
    });
    const j = await judge(ctx, system, [srcUrl, await providerUrl(ctx, frameAsset)], false);
    results.push({ frameAsset, j });
  }

  const allVerified = results.every((r) => r.j.verified);
  const aspects = results.flatMap((r) => (r.j.verified ? [r.j.aspects] : []));
  const verdict = allVerified ? judgeVideo(aspects) : null;

  await insertQaResults(
    db,
    results.map(({ frameAsset, j }) => {
      const score = j.verified ? judgeImage(j.aspects).score : null;
      return {
        jobStepId: ctx.step.id,
        candidateAssetId: frameAsset.id,
        verified: j.verified,
        aspects: j.verified ? j.aspects : null,
        score,
        pass: j.verified
          ? score! >= QA_THRESHOLDS.video.minFrameScore && j.aspects.colour >= QA_THRESHOLDS.video.minColour
          : false,
        mismatches: j.verified ? j.answer.mismatches : [],
        correction: j.verified ? j.answer.correction : null,
      };
    }),
  );

  const mismatches = [...new Set(results.flatMap((r) => (r.j.verified ? r.j.answer.mismatches : [])))];
  const correction = results.map((r) => (r.j.verified ? r.j.answer.correction : '')).find((c) => c) ?? '';
  return {
    output: {
      pass: verdict?.pass ?? false,
      verified: allVerified,
      minScore: verdict?.minScore ?? null,
      frameScores: verdict?.frameScores ?? [],
      mismatches,
      correction,
    },
    costUsdMicros: results.reduce((sum, r) => sum + r.j.costUsdMicros, 0),
  };
};

// ---------------------------------------------------------------- captions

export const captions: LocalStep = async (ctx) => {
  const spec = suitSpecOf(ctx.job);
  const system = await usePrompt(ctx, 'captions');
  const locations = ctx.brand.locations.map((l) => `${l.label}, ${l.city}`).join('; ');
  const user = [
    `Store Name: ${ctx.brand.name}`,
    `For who: ${ctx.job.audience}`,
    `Suit Description: ${spec.summary} Colour: ${spec.colour} (${spec.shade}). Pattern: ${spec.pattern}. Fabric: ${spec.fabric}. Fit: ${spec.fit}. Occasion: ${ctx.job.suitType.replace('_', ' ')}.`,
    `Store locations: ${locations || 'none given'}`,
  ].join('\n');
  const r = await ctx.deps.llm.json({ purpose: 'captions', system, user, schema: CaptionsAnswer });
  const rows = finishCaptions(r.value);
  await saveCaptions(ctx.deps.db, ctx.job.id, rows);
  return {
    output: { platforms: rows.map((x) => x.platform) },
    costUsdMicros: r.costUsdMicros,
    request: r.request,
    response: r.response,
  };
};

// ---------------------------------------------------------------- deliver

export const deliver: LocalStep = async (ctx) => {
  const { db, files, mailer, alerts, log } = ctx.deps;
  const finalIds: string[] = [];
  let videoKey: string | null = null;
  let imageKey: string | null = null;
  let loopKey: string | null = null;

  if (!ctx.job.directImage) {
    const qa = await outputOf(ctx, 'image_qa');
    const img = await assetById(ctx, qa.approvedAssetId);
    finalIds.push(img.id);
    imageKey = img.storageKey;
  }
  const loop = await parallaxAssets(ctx);
  if (loop.video && loop.gif) {
    finalIds.push(loop.video.id, loop.gif.id);
    loopKey = loop.video.storageKey;
  }
  if (ctx.job.type === 'video') {
    const m = await outputOf(ctx, 'merge');
    finalIds.push(String(m.videoAssetId), String(m.thumbnailAssetId));
    videoKey = (await assetById(ctx, m.videoAssetId)).storageKey;
  }

  const t = await transitionJob(db, ctx.job.id, ctx.step.id, { kind: 'deliver', finalAssetIds: finalIds });
  if (!t.applied) return { output: { delivered: false, reason: t.reason } };

  // Notifications are best effort: the job is delivered and the credits settled either way.
  let emailed = 0;
  try {
    const to = await brandOwnerEmails(db, ctx.job.brandId);
    if (to.length > 0) {
      const ttl = SIGNED_URL_TTL_SECONDS.provider;
      const links = [
        imageKey ? `Photo: ${await files.signedUrl(imageKey, ttl)}` : null,
        videoKey ? `Video: ${await files.signedUrl(videoKey, ttl)}` : null,
        loopKey ? `3D photo loop: ${await files.signedUrl(loopKey, ttl)}` : null,
      ].filter(Boolean);
      await mailer.send({
        to,
        subject: ctx.job.type === 'video' ? 'Your suit video is ready' : 'Your suit photo is ready',
        text: [
          `Hello ${ctx.brand.name},`,
          '',
          `Your ${ctx.job.type} for the ${personWord(ctx.job)}’s ${ctx.job.suitType.replace('_', ' ')} suit is ready, with five captions.`,
          '',
          ...links,
          '',
          'These links work for 24 hours.',
        ].join('\n'),
      });
      emailed = to.length;
    }
  } catch (e) {
    log.error('delivery email failed', { jobId: ctx.job.id, error: String(e) });
  }
  // Telegram only when the person who started the job chose it. Best effort, like the email.
  let telegram: 'not_requested' | 'sent' | 'failed' = 'not_requested';
  const chatId = ctx.job.options.telegramChatId;
  if (chatId) {
    try {
      await sendJobToTelegram(ctx.deps, ctx.job.id, chatId);
      telegram = 'sent';
    } catch (e) {
      telegram = 'failed';
      log.error('telegram delivery failed', { jobId: ctx.job.id, error: String(e) });
      await alerts
        .send(
          `Job ${ctx.job.id} was delivered, but sending it to Telegram failed: ${String(e).slice(0, 300)}`,
        )
        .catch(() => {});
    }
  }
  if (t.job.needsReview) {
    await alerts
      .send(
        `Job ${ctx.job.id} (${ctx.brand.name}) was delivered with a warning: ${t.job.reviewReason}. Please check it.`,
      )
      .catch((e) => log.error('admin alert failed', { error: String(e) }));
  }
  return { output: { delivered: true, emailed, telegram, finalAssetIds: finalIds } };
};

export const LOCAL_STEPS = {
  analyze,
  image_qa: imageQa,
  parallax,
  merge,
  video_qa: videoQa,
  captions,
  deliver,
} as const;
