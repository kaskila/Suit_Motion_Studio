/**
 * Default limits and thresholds. Phase 3 lets an admin override some of these
 * through the Setting table. These values are the fallback.
 */

export const POLLING = {
  image: { intervalSeconds: 30, maxPolls: 20 },
  video: { intervalSeconds: 60, maxPolls: 20 },
} as const;

export const RETRIES = {
  analyze: 2,
  captions: 2,
  /** Image regenerations after a failed fidelity check (so 3 images at most). */
  imageQa: 2,
  /** Video regenerations after a failed video check. */
  videoQa: 1,
} as const;

/** Weights for the suit fidelity score. They must add up to 1. See docs/decisions/0010. */
export const QA_WEIGHTS = {
  colour: 0.3,
  pattern: 0.2,
  lapel: 0.15,
  buttons: 0.15,
  fit: 0.1,
  defects: 0.1,
} as const;

export type QaAspect = keyof typeof QA_WEIGHTS;

export const QA_THRESHOLDS = {
  image: { minScore: 80, minColour: 7 },
  /** Starting values, to be tuned during calibration (docs/decisions/0009). */
  video: { minFrameScore: 70, minColour: 7, frameSeconds: [2, 6, 10, 14] },
} as const;

/** Credits per job type. Placeholders until pilot pricing is set (open question O6). */
export const CREDIT_COST = {
  photo: 1,
  video: 4,
} as const;

export const BRAND_DEFAULTS = {
  dailyJobCap: 10,
} as const;

export const UPLOAD = {
  maxBytes: 15 * 1024 * 1024,
  allowedMime: ['image/jpeg', 'image/png', 'image/webp'],
} as const;

export const SIGNED_URL_TTL_SECONDS = {
  view: 15 * 60,
  provider: 24 * 60 * 60,
} as const;

export const RETENTION_DAYS = {
  files: 90,
  providerTraffic: 30,
} as const;
