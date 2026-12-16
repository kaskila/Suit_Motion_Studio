/**
 * Steps that create a paid KIE task: image, video_1, extend. They follow the
 * submit protocol in runner.ts. Each definition says how to write the prompt
 * (done once, before submitting), how to submit, how to poll, and how to
 * store the result.
 */
import { POLLING, PRICES } from '@sms/config';
import { upsertAsset } from '@sms/db';
import { PERSON_DEFAULTS, renderPrompt } from '@sms/prompts';
import type { Submitted, TaskRef, TaskStatus } from '@sms/providers';
import {
  StepError,
  assetById,
  correctionsText,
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

export type Prepared = { input: Record<string, unknown>; costUsdMicros: number };

export type TaskStep = {
  pollIntervalSeconds: number;
  maxPolls: number;
  priceUsdMicros: number;
  /** Write the prompt. Its result is saved in `input` before the task is submitted. */
  prepare(ctx: StepContext): Promise<Prepared>;
  submit(
    ctx: StepContext,
    input: Record<string, unknown>,
    callbackUrl: string | undefined,
  ): Promise<Submitted>;
  poll(ctx: StepContext, ref: TaskRef): Promise<TaskStatus>;
  /** Copy the output into our storage and return the step's output. Safe to repeat. */
  store(ctx: StepContext, urls: string[]): Promise<Record<string, unknown>>;
};

function promptOf(input: Record<string, unknown>): string {
  if (typeof input.prompt !== 'string' || !input.prompt) throw new StepError('the step has no prompt');
  return input.prompt;
}

async function copyOutput(
  ctx: StepContext,
  urls: string[],
  kind: 'generated_image' | 'clip',
  name: string,
  ext: string,
  mime: string,
) {
  const url = urls[0];
  if (!url) throw new StepError('the task returned no file');
  const key = storageKey(ctx.job, name, ext);
  const stored = await ctx.deps.files.putFromUrl(key, url, mime);
  const asset = await upsertAsset(ctx.deps.db, {
    brandId: ctx.job.brandId,
    jobId: ctx.job.id,
    jobStepId: ctx.step.id,
    kind,
    storageKey: key,
    mime: stored.mime,
    bytes: stored.bytes,
    // Provider links expire: only the address without its query is kept, for reference.
    sourceUrl: url.split('?')[0] ?? null,
  });
  return asset;
}

// ---------------------------------------------------------------- image

export const image: TaskStep = {
  pollIntervalSeconds: POLLING.image.intervalSeconds,
  maxPolls: POLLING.image.maxPolls,
  priceUsdMicros: PRICES.kie.image,

  async prepare(ctx) {
    const spec = suitSpecOf(ctx.job);
    const opts = ctx.job.options;
    const system = renderPrompt(await usePrompt(ctx, 'image_prompt'), {
      person: personWord(ctx.job),
      skin_tone: opts.skinTone || PERSON_DEFAULTS.skin_tone,
      age_band: opts.ageBand || PERSON_DEFAULTS.age_band,
      build: opts.build || PERSON_DEFAULTS.build,
    });
    const user = [
      `Brand / Store Name: ${ctx.brand.name}`,
      `For who: ${ctx.job.audience}`,
      `Type of suit: ${ctx.job.suitType.replace('_', ' ')}`,
      ctx.job.scene ? `Scene: ${ctx.job.scene}` : null,
      `Description of the product photo:\n${describeSuit(spec)}`,
    ]
      .filter(Boolean)
      .join('\n');
    const r = await ctx.deps.llm.text({
      purpose: 'image_prompt',
      system,
      user: user + correctionsText(ctx.step.input),
    });
    return { input: { prompt: r.value }, costUsdMicros: r.costUsdMicros };
  },

  async submit(ctx, input, callbackUrl) {
    const src = await sourceAsset(ctx);
    return ctx.deps.images.generate({
      prompt: promptOf(input),
      referenceUrls: [await providerUrl(ctx, src)],
      callbackUrl,
    });
  },

  poll: (ctx, ref) => ctx.deps.images.poll(ref),

  async store(ctx, urls) {
    const asset = await copyOutput(
      ctx,
      urls,
      'generated_image',
      `generated_image-${ctx.step.attempt}`,
      'png',
      'image/png',
    );
    return { assetId: asset.id };
  },
};

// ---------------------------------------------------------------- video_1

export const video1: TaskStep = {
  pollIntervalSeconds: POLLING.video.intervalSeconds,
  maxPolls: POLLING.video.maxPolls,
  priceUsdMicros: PRICES.kie.veoStart,

  async prepare(ctx) {
    const spec = suitSpecOf(ctx.job);
    const system = await usePrompt(ctx, 'video_segment_1');
    const user = [
      `Brand / Store Name: ${ctx.brand.name}`,
      `Type of a suit: ${ctx.job.suitType.replace('_', ' ')}`,
      `Generated Image Description: a ${personWord(ctx.job)} wearing ${spec.summary}${ctx.job.scene ? ` Scene: ${ctx.job.scene}.` : ''}`,
      `Suit details that must not change:\n${describeSuit(spec)}`,
    ].join('\n');
    const r = await ctx.deps.llm.text({
      purpose: 'video_segment_1',
      system,
      user: user + correctionsText(ctx.step.input),
    });
    return { input: { prompt: r.value }, costUsdMicros: r.costUsdMicros };
  },

  async submit(ctx, input, callbackUrl) {
    const first = await firstFrame(ctx);
    return ctx.deps.videos.start({
      prompt: promptOf(input),
      imageUrl: await providerUrl(ctx, first),
      callbackUrl,
    });
  },

  poll: (ctx, ref) => ctx.deps.videos.poll(ref),

  async store(ctx, urls) {
    const asset = await copyOutput(ctx, urls, 'clip', `clip-1-${ctx.step.attempt}`, 'mp4', 'video/mp4');
    return { assetId: asset.id, taskId: ctx.step.providerTaskId };
  },
};

/** The approved image from image_qa, or the store's own photo for direct-image jobs. */
async function firstFrame(ctx: StepContext) {
  if (ctx.job.directImage) return sourceAsset(ctx);
  const qa = await outputOf(ctx, 'image_qa');
  return assetById(ctx, qa.approvedAssetId);
}

// ---------------------------------------------------------------- extend

export const extend: TaskStep = {
  pollIntervalSeconds: POLLING.video.intervalSeconds,
  maxPolls: POLLING.video.maxPolls,
  priceUsdMicros: PRICES.kie.veoExtend,

  async prepare(ctx) {
    const spec = suitSpecOf(ctx.job);
    const v1 = await outputOf(ctx, 'video_1');
    const system = await usePrompt(ctx, 'video_extension');
    const user = [
      `Brand / Store Name: ${ctx.brand.name}`,
      `Type of a suit: ${ctx.job.suitType.replace('_', ' ')}`,
      `Previous prompt: ${String(v1._step.input.prompt ?? '')}`,
      `Generated Image Description: a ${personWord(ctx.job)} wearing ${spec.summary}`,
    ].join('\n');
    // A redo after a failed video check carries the judge's corrections on video_1.
    const r = await ctx.deps.llm.text({
      purpose: 'video_extension',
      system,
      user: user + correctionsText(v1._step.input),
    });
    return { input: { prompt: r.value }, costUsdMicros: r.costUsdMicros };
  },

  async submit(ctx, input, callbackUrl) {
    const v1 = await outputOf(ctx, 'video_1');
    const taskId = v1._step.providerTaskId;
    if (!taskId) throw new StepError('video_1 has no provider task to extend');
    return ctx.deps.videos.extend({ taskId, prompt: promptOf(input), callbackUrl });
  },

  poll: (ctx, ref) => ctx.deps.videos.poll(ref),

  async store(ctx, urls) {
    // Only the new 8 seconds come back (docs/decisions/0006); merge joins the two clips.
    const asset = await copyOutput(ctx, urls, 'clip', `clip-2-${ctx.step.attempt}`, 'mp4', 'video/mp4');
    return { assetId: asset.id, taskId: ctx.step.providerTaskId };
  },
};

export const TASK_STEP_DEFS = { image, video_1: video1, extend } as const;
