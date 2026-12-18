/**
 * Provider balances and spending for the admin dashboard (docs/decisions/0039).
 * KIE's balance is the one the worker last read; LLM spending comes from the
 * cost recorded with every LLM call.
 */
import { KIE_CREDIT_USD_MICROS, PRICES, PROVIDER_BALANCE } from '@sms/config';
import { getProviderBalance, llmCostPerJob, llmSpend, type LlmCostPerJob } from '@sms/db';
import { services } from './services';

/** The studio works in Zambian time (UTC+2 all year): days and months start there. */
const OFFSET_MS = 2 * 3600 * 1000;

/** The starts of today, this month and last month, in Zambian time. */
export function periodStarts(now: Date): { today: Date; month: Date; lastMonth: Date } {
  const local = new Date(now.getTime() + OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const at = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd) - OFFSET_MS);
  return { today: at(y, m, local.getUTCDate()), month: at(y, m, 1), lastMonth: at(y, m - 1, 1) };
}

/** KIE credits one job of each type takes, from the prices the pipeline charges. */
export const KIE_CREDITS_PER_JOB = {
  photo: PRICES.kie.image / KIE_CREDIT_USD_MICROS,
  video: (PRICES.kie.image + PRICES.kie.veoStart + PRICES.kie.veoExtend) / KIE_CREDIT_USD_MICROS,
};

export type KieView = {
  credits: number;
  usdMicros: number;
  photoJobs: number;
  videoJobs: number;
  checkedAt: Date;
  low: boolean;
} | null;

export function kieView(balance: { amount: number; checkedAt: Date } | null): KieView {
  if (!balance) return null;
  const credits = balance.amount;
  return {
    credits,
    usdMicros: credits * KIE_CREDIT_USD_MICROS,
    photoJobs: Math.max(0, Math.floor(credits / KIE_CREDITS_PER_JOB.photo)),
    videoJobs: Math.max(0, Math.floor(credits / KIE_CREDITS_PER_JOB.video)),
    checkedAt: balance.checkedAt,
    low: credits < PROVIDER_BALANCE.kieLowCredits,
  };
}

export type SpendView = {
  kie: KieView;
  llm: { today: Record<string, number>; month: Record<string, number>; lastMonth: Record<string, number> };
  perJob: LlmCostPerJob[];
};

export async function loadSpend(now = new Date()): Promise<SpendView> {
  const { db } = services();
  const p = periodStarts(now);
  const [balance, today, month, lastMonth, perJob] = await Promise.all([
    getProviderBalance(db, 'kie'),
    llmSpend(db, p.today, now),
    llmSpend(db, p.month, now),
    llmSpend(db, p.lastMonth, p.month),
    llmCostPerJob(db, new Date(now.getTime() - 30 * 24 * 3600 * 1000)),
  ]);
  return { kie: kieView(balance), llm: { today, month, lastMonth }, perJob };
}
