/**
 * Starting and reading jobs from the web app. The admin panel and the store
 * portal use the same code; only who may see what differs.
 */
import { CREDIT_COST, UPLOAD } from '@sms/config';
import {
  BrandSuspendedError,
  DailyJobCapError,
  InsufficientCreditsError,
  getJob,
  listJobAssets,
  listQaResults,
  listSteps,
  forBrand,
  type Asset,
  type Job,
  type JobStep,
  type QaResult,
} from '@sms/db';
import { StepError, isTelegramChatId, requestExtra, startJob } from '@sms/pipeline';
import { z } from 'zod';
import { pipelineDeps, services } from './services';
import { isUploadKeyOf, sniffImage, type UploadMime } from './uploads';

const JobForm = z.object({
  type: z.enum(['photo', 'video']),
  suitType: z.enum(['wedding', 'corporate', 'casual_blazer', 'custom', 'mixed']),
  audience: z.enum(['men', 'women']),
  directImage: z.boolean(),
  keepVeoAudio: z.boolean(),
  telegram: z.boolean(),
});

export type StartResult = { jobId: string } | { error: string };

/**
 * Validate the form, hold the credits and queue the job. `allowAdminOptions`
 * lets the admin keep Veo's audio and send the result to the admin Telegram chat.
 */
export async function startJobFromForm(
  form: FormData,
  brandId: string,
  userId: string,
  allowAdminOptions: boolean,
): Promise<StartResult> {
  const photo = await readPhoto(form, userId);
  if ('error' in photo) return photo;

  const parsed = JobForm.safeParse({
    type: form.get('type'),
    suitType: form.get('suitType'),
    audience: form.get('audience'),
    directImage: form.get('directImage') === 'on',
    keepVeoAudio: allowAdminOptions && form.get('keepVeoAudio') === 'on',
    telegram: allowAdminOptions && form.get('telegram') === 'on',
  });
  if (!parsed.success) return { error: 'Choose the job type, suit type and audience.' };
  const f = parsed.data;
  if (f.directImage && f.type !== 'video')
    return { error: 'A ready model photo can only be used for a video job.' };

  const { env } = services();
  const chat = f.telegram ? env.TELEGRAM_ADMIN_CHAT_ID : undefined;
  if (f.telegram && !(chat && isTelegramChatId(chat)))
    return { error: 'The admin Telegram chat is not set up.' };

  try {
    const job = await startJob(await pipelineDeps(), {
      brandId,
      createdByUserId: userId,
      type: f.type,
      suitType: f.suitType,
      audience: f.audience,
      directImage: f.directImage,
      options: {
        ...(f.keepVeoAudio ? { keepVeoAudio: true } : {}),
        ...(chat ? { telegramChatId: chat } : {}),
      },
      photo: { bytes: photo.bytes, mime: photo.mime },
    });
    return { jobId: job.id };
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return {
        error: `Not enough credits: a ${f.type} job needs ${CREDIT_COST[f.type]}, and the balance is ${e.balance}.`,
      };
    }
    if (e instanceof DailyJobCapError)
      return { error: 'The daily job limit is reached. Try again tomorrow.' };
    if (e instanceof BrandSuspendedError)
      return { error: 'This store is suspended. Contact Suit Motion Studio.' };
    if (e instanceof StepError) return { error: e.message };
    services().log.error('could not start a job', { brandId, error: String(e) });
    return { error: 'The job could not be started. Please try again.' };
  } finally {
    // The job keeps its own copy; the upload is no longer needed either way.
    if (photo.uploadKey) {
      const key = photo.uploadKey;
      await services()
        .files.delete(key)
        .catch((e: unknown) => services().log.warn('could not delete an upload', { key, error: String(e) }));
    }
  }
}

type Photo = { bytes: Uint8Array; mime: UploadMime; uploadKey?: string };

/**
 * The suit photo: normally a key the browser uploaded to (see ./uploads),
 * or the file itself in the form, which only works for small files on Vercel.
 * The type is read from the bytes, not trusted from the browser.
 */
async function readPhoto(form: FormData, userId: string): Promise<Photo | { error: string }> {
  const tooLarge = { error: `The photo is too large: the limit is ${UPLOAD.maxBytes / 1024 / 1024} MB.` };
  const notImage = { error: 'The photo must be a JPEG, PNG or WebP image.' };

  const key = form.get('photoKey');
  if (typeof key === 'string' && key !== '') {
    if (!isUploadKeyOf(key, userId)) return { error: 'The upload was not found. Choose the photo again.' };
    let bytes: Uint8Array;
    try {
      bytes = await services().files.get(key);
    } catch {
      return { error: 'The upload was not found. Choose the photo again.' };
    }
    if (bytes.byteLength > UPLOAD.maxBytes) return tooLarge;
    const mime = sniffImage(bytes);
    return mime ? { bytes, mime, uploadKey: key } : notImage;
  }

  const file = form.get('photo');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a suit photo to upload.' };
  if (file.size > UPLOAD.maxBytes) return tooLarge;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  return mime ? { bytes, mime } : notImage;
}

export type JobDetail = {
  job: Job;
  steps: JobStep[];
  assets: Asset[];
  qa: QaResult[];
  captions: { platform: string; text: string }[];
};

/** Everything about one job. Pass `brandId` to refuse jobs of other brands. */
export async function loadJob(jobId: string, brandId: string | null): Promise<JobDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  const { db } = services();
  const job = brandId ? await forBrand(db, brandId).jobs.get(jobId) : await getJob(db, jobId);
  if (!job) return null;
  const [steps, assets, qa, captions] = await Promise.all([
    listSteps(db, jobId),
    listJobAssets(db, jobId),
    listQaResults(db, jobId),
    forBrand(db, job.brandId).jobs.captions(jobId),
  ]);
  return { job, steps, assets, qa, captions };
}

export function isActive(job: Pick<Job, 'status'>): boolean {
  return job.status === 'queued' || job.status === 'running';
}

/**
 * Where a delivered job's 3D photo is (docs/decisions/0036): made, being made,
 * the last try did not work, or never asked for. Other jobs: `unavailable`.
 */
export type ThreeDState = 'ready' | 'making' | 'failed' | 'none' | 'unavailable';

export function threeDState(detail: Pick<JobDetail, 'job' | 'steps' | 'assets'>): ThreeDState {
  if (detail.job.status !== 'delivered') return 'unavailable';
  if (detail.assets.some((a) => a.isFinal && a.kind === 'parallax_video')) return 'ready';
  // Steps come oldest first: the last parallax step is the newest try.
  const last = detail.steps.filter((s) => s.kind === 'parallax').at(-1);
  if (!last) return 'none';
  if (last.status === 'pending' || last.status === 'running') return 'making';
  return 'failed';
}

/**
 * Ask for the 3D photo of a delivered job. Pass `brandId` to refuse jobs of
 * other brands. Free: the job's credits do not change.
 */
export async function askForThreeD(
  jobId: string,
  brandId: string | null,
): Promise<{ error?: string; ok?: string }> {
  const detail = await loadJob(jobId, brandId);
  if (!detail) return { error: 'Job not found.' };
  const r = await requestExtra(await pipelineDeps(), jobId, 'parallax');
  if (r.ok) return { ok: 'Making the 3D photo. It takes about a minute: this page updates by itself.' };
  if (r.message.includes('already has')) return { error: 'This job already has a 3D photo.' };
  if (r.message.includes('not delivered'))
    return { error: 'The 3D photo can be made once the job is finished.' };
  services().log.warn('3D photo request refused', { jobId, reason: r.message });
  return { error: 'The 3D photo cannot be made for this job.' };
}
