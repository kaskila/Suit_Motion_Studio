import { UPLOAD } from '@sms/config';
import { createJobWithHold, transitionJob, upsertAsset, type Job, type NewJobInput } from '@sms/db';
import { StepError, storageKey } from './context';
import type { PipelineDeps } from './deps';

export type StartJobInput = NewJobInput & {
  photo: { bytes: Uint8Array; mime: string };
};

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Check an upload's type and size (docs/01-architecture.md, Security essentials). */
export function checkUpload(photo: { bytes: Uint8Array; mime: string }): void {
  if (!(UPLOAD.allowedMime as readonly string[]).includes(photo.mime)) {
    throw new StepError(`photo must be JPEG, PNG or WebP, not ${photo.mime}`);
  }
  if (photo.bytes.byteLength > UPLOAD.maxBytes) {
    throw new StepError(`photo is larger than ${UPLOAD.maxBytes / 1024 / 1024} MB`);
  }
  if (photo.bytes.byteLength === 0) throw new StepError('photo is empty');
}

/**
 * Create a job, hold its credits, store the source photo and queue the job.
 * If the photo cannot be stored, the job fails at once and the credits come back.
 */
export async function startJob(deps: PipelineDeps, input: StartJobInput): Promise<Job> {
  checkUpload(input.photo);
  if (input.type === 'photo' && input.directImage) {
    throw new StepError('direct image is only for video jobs: a photo job would return the same photo');
  }

  const { job } = await createJobWithHold(deps.db, input);
  try {
    const key = storageKey(job, 'source_photo-1', EXT[input.photo.mime]!);
    const stored = await deps.files.put(key, input.photo.bytes, input.photo.mime);
    await upsertAsset(deps.db, {
      brandId: job.brandId,
      jobId: job.id,
      kind: 'source_photo',
      storageKey: key,
      mime: stored.mime,
      bytes: stored.bytes,
    });
  } catch (e) {
    await transitionJob(deps.db, job.id, null, {
      kind: 'fail',
      reason: `source photo upload failed: ${String(e)}`,
    });
    throw e;
  }
  await deps.queue.advance(job.id);
  return job;
}
