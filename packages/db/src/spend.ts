/**
 * What the providers cost us and what is left (docs/decisions/0039):
 * - every LLM call is recorded with its cost, so LLM spending can be shown
 *   apart from KIE's;
 * - the worker saves the KIE balance it reads, for the admin dashboard.
 */
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Executor } from './client';
import { job, llmUsage, providerBalance } from './schema';

export type NewLlmUsage = typeof llmUsage.$inferInsert;
export type ProviderBalance = typeof providerBalance.$inferSelect;

export async function recordLlmUsage(exec: Executor, row: NewLlmUsage): Promise<void> {
  await exec.insert(llmUsage).values(row);
}

/** Save a balance; returns the one it replaces, if any. */
export async function saveProviderBalance(
  exec: Executor,
  row: ProviderBalance,
): Promise<ProviderBalance | null> {
  const before = await getProviderBalance(exec, row.provider);
  await exec
    .insert(providerBalance)
    .values(row)
    .onConflictDoUpdate({
      target: providerBalance.provider,
      set: { amount: row.amount, unit: row.unit, checkedAt: row.checkedAt },
    });
  return before;
}

export async function getProviderBalance(exec: Executor, provider: string): Promise<ProviderBalance | null> {
  const [row] = await exec.select().from(providerBalance).where(eq(providerBalance.provider, provider));
  return row ?? null;
}

/** LLM spending between two times, per provider, in micro-dollars. */
export async function llmSpend(exec: Executor, from: Date, to: Date): Promise<Record<string, number>> {
  const rows = await exec
    .select({ provider: llmUsage.provider, micros: sql<string>`sum(${llmUsage.costUsdMicros})` })
    .from(llmUsage)
    .where(and(gte(llmUsage.createdAt, from), lt(llmUsage.createdAt, to)))
    .groupBy(llmUsage.provider);
  return Object.fromEntries(rows.map((r) => [r.provider, Number(r.micros ?? 0)]));
}

export type LlmCostPerJob = { type: 'photo' | 'video'; jobs: number; averageMicros: number };

/** Average LLM cost of the jobs delivered since `from`, by job type. */
export async function llmCostPerJob(exec: Executor, from: Date): Promise<LlmCostPerJob[]> {
  const rows = await exec
    .select({
      type: job.type,
      jobs: sql<number>`count(distinct ${job.id})::int`,
      micros: sql<string>`sum(${llmUsage.costUsdMicros})`,
    })
    .from(llmUsage)
    .innerJoin(job, eq(job.id, llmUsage.jobId))
    .where(and(eq(job.status, 'delivered'), gte(job.finishedAt, from)))
    .groupBy(job.type);
  return rows
    .map((r) => ({ type: r.type, jobs: r.jobs, averageMicros: r.jobs ? Number(r.micros) / r.jobs : 0 }))
    .sort((a, b) => a.type.localeCompare(b.type));
}
