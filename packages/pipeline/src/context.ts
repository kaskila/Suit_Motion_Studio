import { SIGNED_URL_TTL_SECONDS } from '@sms/config';
import {
  type forBrand,
  getActivePrompt,
  latestStep,
  listJobAssets,
  recordPromptVersion,
  type Asset,
  type Job,
  type JobStep,
  type StepKind,
} from '@sms/db';
import type { PromptKey } from '@sms/prompts';
import type { PipelineDeps } from './deps';
import { SuitSpec } from './schemas';

export type Brand = NonNullable<Awaited<ReturnType<ReturnType<typeof forBrand>['brand']['get']>>>;

export type StepContext = {
  deps: PipelineDeps;
  job: Job;
  step: JobStep;
  brand: Brand;
};

/** A step that failed for a reason that is not the provider's fault. */
export class StepError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'StepError';
  }
}

/** Storage key layout: brands/{brandId}/jobs/{jobId}/{name}.{ext} (docs/03-data-model.md). */
export function storageKey(job: Pick<Job, 'brandId' | 'id'>, name: string, ext: string): string {
  return `brands/${job.brandId}/jobs/${job.id}/${name}.${ext}`;
}

export async function sourceAsset(ctx: StepContext): Promise<Asset> {
  const assets = await listJobAssets(ctx.deps.db, ctx.job.id);
  const src = assets.find((a) => a.kind === 'source_photo');
  if (!src) throw new StepError('the job has no source photo');
  return src;
}

export async function assetById(ctx: StepContext, id: unknown): Promise<Asset> {
  const assets = await listJobAssets(ctx.deps.db, ctx.job.id);
  const found = typeof id === 'string' ? assets.find((a) => a.id === id) : undefined;
  if (!found) throw new StepError(`asset ${String(id)} not found on this job`);
  return found;
}

/** A link a provider can download from (24 hours). */
export function providerUrl(ctx: StepContext, asset: Asset): Promise<string> {
  return ctx.deps.files.signedUrl(asset.storageKey, SIGNED_URL_TTL_SECONDS.provider);
}

/** The active prompt for a key, recorded on the job. */
export async function usePrompt(ctx: StepContext, key: PromptKey): Promise<string> {
  const p = await getActivePrompt(ctx.deps.db, key);
  if (!p) throw new StepError(`no active prompt for ${key}: run the prompt seed`);
  await recordPromptVersion(ctx.deps.db, ctx.job.id, key, p.version);
  return p.body;
}

export function suitSpecOf(job: Job): SuitSpec {
  const parsed = SuitSpec.safeParse(job.suitSpec);
  if (!parsed.success) throw new StepError('the job has no suit analysis yet');
  return parsed.data;
}

/** The output of the newest succeeded attempt of a step kind. */
export async function outputOf(
  ctx: StepContext,
  kind: StepKind,
): Promise<Record<string, unknown> & { _step: JobStep }> {
  const s = await latestStep(ctx.deps.db, ctx.job.id, kind);
  if (!s || s.status !== 'succeeded' || !s.output) throw new StepError(`step ${kind} has no result yet`);
  return { ...s.output, _step: s };
}

export function personWord(job: Job): string {
  return job.audience === 'women' ? 'woman' : 'man';
}

export function describeSuit(spec: SuitSpec): string {
  return JSON.stringify(spec, null, 2);
}

export function correctionsText(input: Record<string, unknown>): string {
  const c = input.corrections as { mismatches?: string[]; correction?: string } | undefined;
  if (!c) return '';
  const lines = (c.mismatches ?? []).map((m) => `- ${m}`).join('\n');
  return `\n\nThe previous attempt was rejected because the suit did not match the original:\n${lines}\nFix: ${c.correction ?? ''}`;
}
