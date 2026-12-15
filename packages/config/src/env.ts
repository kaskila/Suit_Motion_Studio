import { z } from 'zod';

/**
 * Environment variables, grouped by the part of the system that needs them.
 * A program asks only for the groups it uses, so the worker does not need
 * payment keys and a test does not need provider keys.
 */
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
  auth: z.object({
    BETTER_AUTH_SECRET: z.string().min(32),
  }),
  kie: z.object({
    KIE_API_KEY: z.string().min(1),
    KIE_CALLBACK_BASE_URL: z.url(),
  }),
  openai: z.object({
    OPENAI_API_KEY: z.string().min(1),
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
  alerts: z.object({
    TELEGRAM_BOT_TOKEN: z.string().min(1),
    TELEGRAM_ADMIN_CHAT_ID: z.string().min(1),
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
