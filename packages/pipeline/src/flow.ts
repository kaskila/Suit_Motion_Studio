import { RETRIES } from '@sms/config';
import type { Job, StepKind } from '@sms/db';

/**
 * The steps of each job type (docs/02-pipeline.md). Direct-image video jobs
 * still run `analyze`: captions and the video judge need the SuitSpec.
 * The 3D photo (`parallax`) is not part of any flow: it is an extra, made
 * after delivery when someone asks for it (docs/decisions/0036).
 */
export function flowFor(job: Pick<Job, 'type' | 'directImage'>): StepKind[] {
  if (job.type === 'photo') return ['analyze', 'image', 'image_qa', 'captions', 'deliver'];
  if (job.directImage)
    return ['analyze', 'image_qa', 'video_1', 'extend', 'merge', 'video_qa', 'captions', 'deliver'];
  return ['analyze', 'image', 'image_qa', 'video_1', 'extend', 'merge', 'video_qa', 'captions', 'deliver'];
}

export function nextKind(job: Pick<Job, 'type' | 'directImage'>, kind: StepKind): StepKind | null {
  const flow = flowFor(job);
  // A photo job that was on `parallax` when it left the flow carries on as before.
  if (kind === 'parallax' && job.type === 'photo') return 'captions';
  const i = flow.indexOf(kind);
  return i === -1 || i === flow.length - 1 ? null : flow[i + 1]!;
}

/** Steps that create a paid provider task and follow the submit protocol (docs/decisions/0005). */
export const TASK_STEPS: ReadonlySet<StepKind> = new Set(['image', 'video_1', 'extend']);

/** How many times a failed step is tried again before the job fails. */
export function retryLimit(kind: StepKind): number {
  switch (kind) {
    case 'analyze':
      return RETRIES.analyze;
    case 'captions':
      return RETRIES.captions;
    case 'image':
    case 'video_1':
    case 'extend':
      return RETRIES.task;
    case 'deliver':
      return 3;
    default:
      // merge, image_qa, video_qa: judge outages are handled inside the step.
      return 1;
  }
}
