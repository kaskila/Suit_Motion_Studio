/**
 * Provider spending and balances (docs/decisions/0039).
 *
 * - `KieBalance` reads KIE's remaining credits and saves them for the admin
 *   dashboard. The worker calls it when it starts and after each paid step.
 *   It never throws: a balance that cannot be read must not stop a job.
 * - `meteredLlm` records the cost of every LLM call with its job and step,
 *   so LLM spending can be shown apart from KIE's.
 */
import { PROVIDER_BALANCE } from '@sms/config';
import { recordLlmUsage, saveProviderBalance, type Db } from '@sms/db';
import type { AdminAlerts, CreditBalance, LlmClient, LlmRequest, Logger } from '@sms/providers';
import type { Clock } from './deps';

export class KieBalance {
  private lastReadAt = 0;
  private inFlight: Promise<number | null> | null = null;

  constructor(
    private readonly o: {
      source: CreditBalance;
      db: Db;
      alerts: AdminAlerts;
      log: Logger;
      clock: Clock;
      lowCredits?: number;
      minGapSeconds?: number;
    },
  ) {}

  /** Read and save the balance. Returns it, or null when it was skipped or could not be read. */
  refresh(opts: { force?: boolean } = {}): Promise<number | null> {
    const now = this.o.clock.now().getTime();
    const gap = (this.o.minGapSeconds ?? PROVIDER_BALANCE.kieMinGapSeconds) * 1000;
    if (this.inFlight) return this.inFlight;
    if (!opts.force && now - this.lastReadAt < gap) return Promise.resolve(null);
    this.lastReadAt = now;
    this.inFlight = this.read().finally(() => (this.inFlight = null));
    return this.inFlight;
  }

  private async read(): Promise<number | null> {
    let credits: number;
    try {
      credits = await this.o.source.credits();
    } catch (e) {
      this.o.log.warn('could not read the KIE balance', { error: String(e) });
      return null;
    }
    try {
      const before = await saveProviderBalance(this.o.db, {
        provider: 'kie',
        amount: Math.floor(credits),
        unit: 'credits',
        checkedAt: this.o.clock.now(),
      });
      const low = this.o.lowCredits ?? PROVIDER_BALANCE.kieLowCredits;
      // Alert once, when the balance goes below the limit, not on every read below it.
      if (credits < low && (before === null || before.amount >= low)) {
        await this.o.alerts
          .send(
            `KIE has ${Math.floor(credits)} credits left (below ${low}). Top it up before jobs start failing.`,
          )
          .catch((e: unknown) => this.o.log.warn('low KIE balance alert failed', { error: String(e) }));
      }
    } catch (e) {
      this.o.log.warn('could not save the KIE balance', { error: String(e) });
    }
    return credits;
  }
}

/** The provider an LLM model belongs to, from its name. */
export function llmProviderOf(model: string): 'anthropic' | 'openai' {
  return model.startsWith('claude') ? 'anthropic' : 'openai';
}

/**
 * An LLM client that records each call's cost against a job and step. A
 * failed record is logged; it never fails the call.
 */
export function meteredLlm(
  llm: LlmClient,
  where: { db: Db; log: Logger; jobId: string; jobStepId: string },
): LlmClient {
  const record = async (purpose: LlmRequest['purpose'], model: string, costUsdMicros: number) => {
    try {
      await recordLlmUsage(where.db, {
        jobId: where.jobId,
        jobStepId: where.jobStepId,
        provider: llmProviderOf(model),
        model,
        purpose,
        costUsdMicros,
      });
    } catch (e) {
      where.log.warn('could not record LLM usage', { jobId: where.jobId, error: String(e) });
    }
  };
  return {
    async text(i) {
      const r = await llm.text(i);
      await record(i.purpose, r.model, r.costUsdMicros);
      return r;
    },
    async json(i) {
      const r = await llm.json(i);
      await record(i.purpose, r.model, r.costUsdMicros);
      return r;
    },
  };
}
