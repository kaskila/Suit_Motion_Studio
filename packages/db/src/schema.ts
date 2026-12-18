/**
 * Database schema. Column names are written in camelCase here and stored in
 * snake_case (drizzle `casing: 'snake_case'`). See docs/03-data-model.md.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------- enums

export const userRole = pgEnum('user_role', ['owner', 'admin']);
export const audience = pgEnum('audience', ['men', 'women']);
export const suitType = pgEnum('suit_type', ['wedding', 'corporate', 'casual_blazer', 'custom', 'mixed']);
export const brandStatus = pgEnum('brand_status', ['active', 'suspended']);
export const jobType = pgEnum('job_type', ['photo', 'video']);
export const jobStatus = pgEnum('job_status', [
  'queued',
  'running',
  'needs_review',
  'delivered',
  'failed',
  'cancelled',
]);
export const stepKind = pgEnum('step_kind', [
  'analyze',
  'image',
  'image_qa',
  'parallax',
  'video_1',
  'extend',
  'merge',
  'video_qa',
  'captions',
  'deliver',
]);
/**
 * pending → running → succeeded | failed            (work done inside the worker)
 * pending → submitting → waiting → succeeded | failed (a paid provider task)
 */
export const stepStatus = pgEnum('step_status', [
  'pending',
  'running',
  'submitting',
  'waiting',
  'succeeded',
  'failed',
]);
export const reviewReason = pgEnum('review_reason', [
  'qa_failed',
  'judge_unavailable',
  'submit_unknown',
  'content_policy',
]);
export const assetKind = pgEnum('asset_kind', [
  'source_photo',
  'generated_image',
  'clip',
  'final_video',
  'thumbnail',
  'qa_frame',
  'logo',
  'parallax_video',
  'parallax_gif',
]);
export const platform = pgEnum('platform', ['facebook', 'instagram', 'tiktok', 'linkedin', 'youtube_shorts']);
export const ledgerReason = pgEnum('ledger_reason', [
  'purchase',
  'hold',
  'settle',
  'refund',
  'adjustment',
  'pilot_grant',
]);
export const paymentProvider = pgEnum('payment_provider', ['manual', 'flutterwave']);
export const paymentStatus = pgEnum('payment_status', ['pending', 'succeeded', 'failed']);

// ---------------------------------------------------------------- helpers

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const id = () => uuid().primaryKey().defaultRandom();

// ---------------------------------------------------------------- brands

export const brand = pgTable(
  'brand',
  {
    id: id(),
    name: text().notNull(),
    logoAssetId: uuid(),
    colours: jsonb().$type<{ primary?: string; secondary?: string }>().notNull().default({}),
    locations: jsonb().$type<{ label: string; city: string }[]>().notNull().default([]),
    whatsapp: text(),
    defaultAudience: audience().notNull().default('men'),
    autoDeliverFlagged: boolean().notNull().default(false),
    dailyJobCap: integer().notNull().default(10),
    status: brandStatus().notNull().default('active'),
    /**
     * Cached balance. Changed only by packages/db/src/ledger.ts, in the same
     * transaction as the ledger row. The ledger stays the source of truth.
     */
    creditBalance: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('brand_credit_balance_non_negative', sql`${t.creditBalance} >= 0`)],
);

// ---------------------------------------------------------------- auth (Better Auth core tables)

export const user = pgTable(
  'user',
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    role: userRole().notNull().default('owner'),
    brandId: uuid().references(() => brand.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('user_brand_idx').on(t.brandId),
    check('user_owner_has_brand', sql`${t.role} = 'admin' OR ${t.brandId} IS NOT NULL`),
  ],
);

export const session = pgTable(
  'session',
  {
    id: text().primaryKey(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    token: text().notNull().unique(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('session_user_idx').on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('account_user_idx').on(t.userId)],
);

export const verification = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------- jobs

export type JobOptions = {
  skinTone?: string;
  ageBand?: string;
  build?: string;
  keepVeoAudio?: boolean;
  /**
   * Also send the finished work to this Telegram chat. Chosen per job by the
   * person who starts it; absent means email only (docs/decisions/0028).
   */
  telegramChatId?: string;
};

export const job = pgTable(
  'job',
  {
    id: id(),
    brandId: uuid()
      .notNull()
      .references(() => brand.id, { onDelete: 'restrict' }),
    createdByUserId: text().references(() => user.id, { onDelete: 'set null' }),
    type: jobType().notNull(),
    directImage: boolean().notNull().default(false),
    audience: audience().notNull(),
    suitType: suitType().notNull(),
    scene: text(),
    options: jsonb().$type<JobOptions>().notNull().default({}),
    status: jobStatus().notNull().default('queued'),
    currentStep: stepKind(),
    suitSpec: jsonb().$type<Record<string, unknown>>(),
    promptVersions: jsonb().$type<Record<string, number>>().notNull().default({}),
    creditsHeld: integer().notNull(),
    costUsdMicros: bigint({ mode: 'number' }).notNull().default(0),
    needsReview: boolean().notNull().default(false),
    reviewReason: reviewReason(),
    failureReason: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('job_brand_created_idx').on(t.brandId, t.createdAt),
    index('job_status_idx').on(t.status),
    check('job_credits_held_positive', sql`${t.creditsHeld} > 0`),
  ],
);

export const jobStep = pgTable(
  'job_step',
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    kind: stepKind().notNull(),
    attempt: integer().notNull().default(1),
    status: stepStatus().notNull().default('pending'),
    provider: text(),
    providerTaskId: text(),
    callbackToken: text(),
    pollCount: integer().notNull().default(0),
    lastPolledAt: timestamp({ withTimezone: true }),
    /** Set by the KIE callback endpoint. A callback newer than the last poll triggers a poll at once. */
    callbackReceivedAt: timestamp({ withTimezone: true }),
    /** Backoff: the step is not started before this time. */
    notBefore: timestamp({ withTimezone: true }),
    input: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** The step's result in our own terms (asset IDs, QA verdict), read by later steps. */
    output: jsonb().$type<Record<string, unknown>>(),
    requestJson: jsonb(),
    responseJson: jsonb(),
    costUsdMicros: bigint({ mode: 'number' }).notNull().default(0),
    error: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('job_step_attempt_uq').on(t.jobId, t.kind, t.attempt),
    uniqueIndex('job_step_provider_task_uq').on(t.provider, t.providerTaskId),
    uniqueIndex('job_step_callback_token_uq').on(t.callbackToken),
  ],
);

export const asset = pgTable(
  'asset',
  {
    id: id(),
    brandId: uuid()
      .notNull()
      .references(() => brand.id, { onDelete: 'restrict' }),
    jobId: uuid().references(() => job.id, { onDelete: 'cascade' }),
    jobStepId: uuid().references(() => jobStep.id, { onDelete: 'set null' }),
    kind: assetKind().notNull(),
    storageKey: text().notNull().unique(),
    mime: text().notNull(),
    bytes: integer().notNull(),
    isFinal: boolean().notNull().default(false),
    sourceUrl: text(),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('asset_brand_idx').on(t.brandId), index('asset_job_idx').on(t.jobId)],
);

export type QaAspects = {
  colour: number;
  pattern: number;
  lapel: number;
  buttons: number;
  fit: number;
  defects: number;
};

export const qaResult = pgTable(
  'qa_result',
  {
    id: id(),
    jobStepId: uuid()
      .notNull()
      .references(() => jobStep.id, { onDelete: 'cascade' }),
    candidateAssetId: uuid()
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    verified: boolean().notNull(),
    aspects: jsonb().$type<QaAspects>(),
    score: integer(),
    pass: boolean().notNull(),
    mismatches: jsonb().$type<string[]>().notNull().default([]),
    correction: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('qa_result_step_idx').on(t.jobStepId),
    check('qa_result_score_range', sql`${t.score} IS NULL OR (${t.score} BETWEEN 0 AND 100)`),
  ],
);

export const caption = pgTable(
  'caption',
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    platform: platform().notNull(),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('caption_job_platform_uq').on(t.jobId, t.platform)],
);

// ---------------------------------------------------------------- money

export const payment = pgTable(
  'payment',
  {
    id: id(),
    brandId: uuid()
      .notNull()
      .references(() => brand.id, { onDelete: 'restrict' }),
    provider: paymentProvider().notNull(),
    providerRef: text().notNull().unique(),
    amountMinor: integer().notNull(),
    currency: text().notNull().default('ZMW'),
    credits: integer().notNull(),
    status: paymentStatus().notNull().default('pending'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('payment_credits_positive', sql`${t.credits} > 0`)],
);

/**
 * Append-only. A trigger (migration 0001) rejects UPDATE and DELETE.
 * `seq` gives a strict order per brand, because rows are written while the
 * brand row is locked.
 */
export const creditLedger = pgTable(
  'credit_ledger',
  {
    id: id(),
    seq: bigint({ mode: 'number' }).generatedAlwaysAsIdentity().notNull(),
    brandId: uuid()
      .notNull()
      .references(() => brand.id, { onDelete: 'restrict' }),
    delta: integer().notNull(),
    reason: ledgerReason().notNull(),
    jobId: uuid().references(() => job.id, { onDelete: 'restrict' }),
    paymentId: uuid().references(() => payment.id, { onDelete: 'restrict' }),
    actorUserId: text().references(() => user.id, { onDelete: 'restrict' }),
    balanceAfter: integer().notNull(),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('credit_ledger_brand_seq_idx').on(t.brandId, t.seq),
    // One hold, one settle and one refund per job at most: repeated calls are no-ops.
    uniqueIndex('credit_ledger_job_hold_uq')
      .on(t.jobId)
      .where(sql`${t.reason} = 'hold'`),
    uniqueIndex('credit_ledger_job_settle_uq')
      .on(t.jobId)
      .where(sql`${t.reason} = 'settle'`),
    uniqueIndex('credit_ledger_job_refund_uq')
      .on(t.jobId)
      .where(sql`${t.reason} = 'refund'`),
    uniqueIndex('credit_ledger_payment_uq')
      .on(t.paymentId)
      .where(sql`${t.reason} = 'purchase'`),
    check('credit_ledger_balance_non_negative', sql`${t.balanceAfter} >= 0`),
    check(
      'credit_ledger_delta_sign',
      sql`(${t.reason} = 'hold' AND ${t.delta} < 0)
       OR (${t.reason} = 'settle' AND ${t.delta} = 0)
       OR (${t.reason} IN ('refund', 'purchase', 'pilot_grant') AND ${t.delta} > 0)
       OR (${t.reason} = 'adjustment' AND ${t.delta} <> 0)`,
    ),
    check(
      'credit_ledger_job_link',
      sql`${t.reason} NOT IN ('hold', 'settle', 'refund') OR ${t.jobId} IS NOT NULL`,
    ),
  ],
);

// ---------------------------------------------------------------- platform

export const promptVersion = pgTable(
  'prompt_version',
  {
    id: id(),
    key: text().notNull(),
    version: integer().notNull(),
    body: text().notNull(),
    active: boolean().notNull().default(false),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('prompt_version_key_version_uq').on(t.key, t.version),
    uniqueIndex('prompt_version_one_active_uq')
      .on(t.key)
      .where(sql`${t.active}`),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    actorUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    action: text().notNull(),
    targetType: text().notNull(),
    targetId: text().notNull(),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_target_idx').on(t.targetType, t.targetId)],
);

export const setting = pgTable('setting', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedByUserId: text().references(() => user.id, { onDelete: 'set null' }),
  updatedAt: updatedAt(),
});

/**
 * One row per call to an LLM (Claude or OpenAI), with what it cost, so the
 * dashboard can show LLM spending apart from KIE (docs/decisions/0039).
 */
export const llmUsage = pgTable(
  'llm_usage',
  {
    id: id(),
    jobId: uuid().references(() => job.id, { onDelete: 'set null' }),
    jobStepId: uuid().references(() => jobStep.id, { onDelete: 'set null' }),
    /** `anthropic` or `openai`, from the model name. */
    provider: text().notNull(),
    model: text().notNull(),
    purpose: text().notNull(),
    costUsdMicros: bigint({ mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('llm_usage_created_idx').on(t.createdAt), index('llm_usage_job_idx').on(t.jobId)],
);

/**
 * The last balance read from a provider that has a balance API: today only
 * KIE, in credits (docs/decisions/0039). Written by the worker.
 */
export const providerBalance = pgTable('provider_balance', {
  provider: text().primaryKey(),
  amount: integer().notNull(),
  unit: text().notNull(),
  checkedAt: timestamp({ withTimezone: true }).notNull(),
});
