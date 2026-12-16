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
  /** New provider tasks after a task fails for a retryable reason (image, video_1, extend). */
  task: 2,
  /** Extra tries of an OpenAI call inside one step, for timeouts, 429 and 5xx. */
  llmCall: 2,
} as const;

/** Wait before retry number n (1-based) of a failed step. The last value repeats. */
export const BACKOFF_SECONDS = [30, 120, 300] as const;

/**
 * A step that runs inside the worker (no provider task) is `running` while it
 * works. If the worker dies, the step is run again once its lease is over.
 */
export const STEP_LEASE_SECONDS = {
  default: 180,
  merge: 360,
  video_qa: 300,
} as const;

/** How long a step left in `submitting` waits for a matching callback before review (docs/decisions/0005). */
export const SUBMIT_UNKNOWN_WAIT_SECONDS = 600;

/** Jobs with no progress for this long are picked up again by the sweeper. */
export const SWEEP_STALE_SECONDS = 120;

/**
 * Prices used to fill JobStep.costUsdMicros (1 USD = 1,000,000 micros).
 * KIE bills in credits; 1 credit ≈ $0.005 at the standard top-up (30 credits ≈ $0.15).
 */
export const KIE_CREDIT_USD_MICROS = 5_000;

export const PRICES = {
  kie: {
    /** gpt-image-2 image-to-image: 6 credits, measured on 2026-12-16 (balance 432 → 426). */
    image: 6 * KIE_CREDIT_USD_MICROS,
    /** Veo 3.1 Lite, 8 s at 720p: 30 credits (kie.ai pricing, 2026-12-16). */
    veoStart: 30 * KIE_CREDIT_USD_MICROS,
    /** Veo 3.1 extend, lite tier: 30 credits, measured on 2026-12-16 (balance 426 → 360 for 6 + 30 + 30). */
    veoExtend: 30 * KIE_CREDIT_USD_MICROS,
  },
  /** Per million tokens, by model name. Unknown models are costed at 0 and logged. */
  openaiPerMillionTokens: {
    'gpt-4.1': { input: 2_000_000, output: 8_000_000 },
    'gpt-4.1-mini': { input: 400_000, output: 1_600_000 },
    'gpt-4o': { input: 2_500_000, output: 10_000_000 },
  } as Record<string, { input: number; output: number }>,
  /** Anthropic list prices, per million tokens (thinking is billed as output). */
  anthropicPerMillionTokens: {
    'claude-opus-5-5': { input: 4_000_000, output: 20_000_000 },
    'claude-sonnet-5-5': { input: 2_000_000, output: 10_000_000 },
    'claude-haiku-5-5': { input: 100_000, output: 500_000 },
    // Possible server-side fallback models.
    'claude-opus-5': { input: 5_000_000, output: 25_000_000 },
    'claude-opus-4-8': { input: 5_000_000, output: 25_000_000 },
    'claude-sonnet-5': { input: 2_000_000, output: 10_000_000 },
  } as Record<string, { input: number; output: number }>,
} as const;

export const KIE = {
  baseUrl: 'https://api.kie.ai',
  imageModel: 'gpt-image-2-image-to-image',
  /**
   * Veo 3.1 through the market jobs API (docs/decisions/0029). `veo3_fast` and
   * `veo3` were withdrawn on 2026-12-09; Lite is the tier left.
   */
  videoModel: 'veo-3-1',
  videoTier: 'veo3_lite',
  extendModel: 'veo/extend',
  extendTier: 'lite',
  /** 720p: extend always returns 720p, so both halves match. */
  videoResolution: '720p',
  aspect: '9:16',
} as const;

/** The AI label added by code to every caption (docs/decisions/0013). */
export const AI_LABEL = {
  hashtag: '#AIgenerated',
  line: 'Visual created with AI.',
  /** Platforms that also get the plain-language line. */
  linePlatforms: ['facebook', 'linkedin'],
} as const;

export const CAPTION_MAX_CHARS = 2200;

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
  /** Browsers upload straight to storage under this prefix, then the job copies the file. */
  prefix: 'uploads/',
  /** How long a browser's upload link stays valid. */
  linkTtlSeconds: 10 * 60,
} as const;

export const SIGNED_URL_TTL_SECONDS = {
  view: 15 * 60,
  provider: 24 * 60 * 60,
} as const;

export const RETENTION_DAYS = {
  files: 90,
  providerTraffic: 30,
} as const;

/**
 * Fake mode only: where the web app and the worker share files, relative to
 * the repository root (git-ignored). See DiskFakeFileStore.
 */
export const FAKE_FILES_FOLDER = '.data/fake-files';
