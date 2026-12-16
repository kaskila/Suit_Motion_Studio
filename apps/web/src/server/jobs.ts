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
import { StepError, isTelegramChatId, startJob } from '@sms/pipeline';
import { z } from 'zod';
import { pipelineDeps, services } from './services';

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
  const photo = form.get('photo');
  if (!(photo instanceof File) || photo.size === 0) return { error: 'Choose a suit photo to upload.' };
  if (!(UPLOAD.allowedMime as readonly string[]).includes(photo.type)) {
    return { error: 'The photo must be a JPEG, PNG or WebP image.' };
  }
  if (photo.size > UPLOAD.maxBytes) {
    return { error: `The photo is too large: the limit is ${UPLOAD.maxBytes / 1024 / 1024} MB.` };
  }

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
      photo: { bytes: new Uint8Array(await photo.arrayBuffer()), mime: photo.type },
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
  }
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
