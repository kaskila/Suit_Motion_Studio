import { z } from 'zod';

/**
 * Environment variables, grouped by the part of the system that needs them.
 * A program asks only for the groups it uses, so the worker does not need
 * payment keys and a test does not need provider keys.
 */
/** An empty value in .env counts as not set, so defaults and `optional()` apply. */
const blankAsUnset = (v: unknown) => (v === '' ? undefined : v);

const boolFlag = z
  .enum(['0', '1', 'true', 'false'])
  .default('0')
  .transform((v) => v === '1' || v === 'true');

export const envGroups = {
  core: z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    /** Use instant fake providers instead of paid APIs. */
    FAKE_PROVIDERS: boolFlag,
  }),
  db: z.object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** `websocket` only for local networks that block port 5432 (docs/decisions/0022). */
    DATABASE_TRANSPORT: z.enum(['tcp', 'websocket']).default('tcp'),
  }),
  /** The web app's sign-in (docs/decisions/0031). */
  auth: z.object({
    /** Signs session cookies. At least 32 random characters; different in every environment. */
    BETTER_AUTH_SECRET: z.string().min(32),
    /** The web app's public address, used in password-reset links. */
    BETTER_AUTH_URL: z.preprocess(blankAsUnset, z.url().default('http://localhost:3000')),
  }),
  kie: z.object({
    KIE_API_KEY: z.string().min(1),
    /**
     * Public base URL of the callback endpoint, e.g. https://app.example.com/api/webhooks/kie.
     * Leave empty on a laptop that KIE cannot reach: steps then rely on polling alone.
     */
    KIE_CALLBACK_BASE_URL: z.preprocess(blankAsUnset, z.url().optional()),
  }),
  openai: z.object({
    OPENAI_API_KEY: z.string().min(1),
    /** Model for photo analysis and the fidelity judge (needs vision). */
    OPENAI_VISION_MODEL: z.preprocess(blankAsUnset, z.string().min(1).default('gpt-4.1')),
    /** Model for prompt writing and captions. */
    OPENAI_TEXT_MODEL: z.preprocess(blankAsUnset, z.string().min(1).default('gpt-4.1-mini')),
  }),
  /** Which LLM the pipeline uses: OpenAI or Claude (docs/decisions/0027). */
  llm: z.object({
    LLM_PROVIDER: z.preprocess(blankAsUnset, z.enum(['openai', 'anthropic']).default('openai')),
  }),
  anthropic: z.object({
    /** Optional: without it the SDK uses an `ant auth login` profile. Servers need the key. */
    ANTHROPIC_API_KEY: z.preprocess(blankAsUnset, z.string().min(1).optional()),
    /** Model for photo analysis and the fidelity judge (needs vision). */
    ANTHROPIC_VISION_MODEL: z.preprocess(blankAsUnset, z.string().min(1).default('claude-opus-5-5')),
    /** Model for prompt writing and captions. */
    ANTHROPIC_TEXT_MODEL: z.preprocess(blankAsUnset, z.string().min(1).default('claude-opus-5-5')),
  }),
  storage: z.object({
    R2_ACCOUNT_ID: z.string().min(1),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string().min(1),
    R2_BUCKET: z.string().min(1),
  }),
  email: z.object({
    RESEND_API_KEY: z.string().min(1),
    EMAIL_FROM: z.string().min(3),
  }),
  /** Optional: without these, mail is written to the log instead of sent. */
  emailOptional: z.object({
    RESEND_API_KEY: z.preprocess(blankAsUnset, z.string().min(1).optional()),
    EMAIL_FROM: z.preprocess(blankAsUnset, z.string().min(3).optional()),
  }),
  alerts: z.object({
    TELEGRAM_BOT_TOKEN: z.string().min(1),
    TELEGRAM_ADMIN_CHAT_ID: z.string().min(1),
  }),
  /** Optional: without these, admin alerts are written to the log instead of sent. */
  alertsOptional: z.object({
    TELEGRAM_BOT_TOKEN: z.preprocess(blankAsUnset, z.string().min(1).optional()),
    TELEGRAM_ADMIN_CHAT_ID: z.preprocess(blankAsUnset, z.string().min(1).optional()),
  }),
  /** The worker process (apps/worker). */
  worker: z.object({
    /** ffmpeg and ffprobe executables; the names alone work when they are on PATH. */
    FFMPEG_PATH: z.preprocess(blankAsUnset, z.string().min(1).default('ffmpeg')),
    FFPROBE_PATH: z.preprocess(blankAsUnset, z.string().min(1).default('ffprobe')),
    /** How many jobs one worker advances at the same time. */
    WORKER_CONCURRENCY: z.preprocess(blankAsUnset, z.coerce.number().int().min(1).max(32).default(4)),
    /**
     * Minutes without work before the worker rests: it stops checking the queue
     * and closes its database connections, so Neon and Railway can sleep
     * (docs/decisions/0035). 0 keeps it awake, as on a laptop the website cannot reach.
     */
    WORKER_IDLE_REST_MINUTES: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).max(240).default(0)),
    /** Token the website sends to /wake. Required when the worker rests. */
    WORKER_WAKE_TOKEN: z.preprocess(blankAsUnset, z.string().min(24).optional()),
    /** Port for /wake and /health. Railway sets it. */
    PORT: z.preprocess(blankAsUnset, z.coerce.number().int().min(1).max(65535).optional()),
  }),
  /** The website's side of waking a resting worker (docs/decisions/0035). Both or neither. */
  wake: z.object({
    /** The worker's wake address, e.g. https://worker.up.railway.app/wake. */
    WORKER_WAKE_URL: z.preprocess(blankAsUnset, z.url().optional()),
    WORKER_WAKE_TOKEN: z.preprocess(blankAsUnset, z.string().min(24).optional()),
  }),
  monitoring: z.object({
    SENTRY_DSN: z.url().optional(),
  }),
  payments: z.object({
    FLUTTERWAVE_SECRET_KEY: z.string().min(1),
    FLUTTERWAVE_WEBHOOK_HASH: z.string().min(1),
  }),
} as const;

export type EnvGroup = keyof typeof envGroups;

type GroupOutput<G extends EnvGroup> = z.output<(typeof envGroups)[G]>;
type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void
  ? I
  : never;

/** The typed settings for the requested groups plus `core`. */
export type Env<G extends EnvGroup> = GroupOutput<'core'> & UnionToIntersection<GroupOutput<G>>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid or missing environment variables:\n  - ${problems.join('\n  - ')}`);
    this.name = 'EnvError';
  }
}

/**
 * Read and check environment variables. Throws one EnvError that lists every
 * problem at once. Values are never included in the message, only names.
 */
export function loadEnv<G extends EnvGroup>(
  groups: readonly G[],
  source: Record<string, string | undefined> = process.env,
): Env<G> {
  const names: EnvGroup[] = ['core', ...groups.filter((g) => g !== 'core')];
  const problems: string[] = [];
  const result: Record<string, unknown> = {};

  for (const name of names) {
    const parsed = envGroups[name].safeParse(source);
    if (parsed.success) {
      Object.assign(result, parsed.data);
    } else {
      for (const issue of parsed.error.issues) {
        problems.push(`${issue.path.join('.')} (${name}): ${issue.message}`);
      }
    }
  }

  if (problems.length > 0) throw new EnvError(problems);
  return result as Env<G>;
}
