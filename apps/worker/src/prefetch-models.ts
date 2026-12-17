/**
 * Downloads the depth model for the 3D-photo loop (docs/decisions/0034) into
 * `.data/models`. The Docker build runs it, so a deployed worker never
 * downloads while a job waits. On a laptop the first job does it instead.
 *
 *   pnpm --filter @sms/worker prefetch-models
 */
import { DEFAULT_MODEL_CACHE, DepthParallax } from './parallax';

await new DepthParallax().prefetch();
console.log(`Depth model ready in ${DEFAULT_MODEL_CACHE}`);
