/**
 * The job queue on pg-boss, in the same Postgres as everything else
 * (docs/decisions/0025). One queue, `advance-job`, carries job IDs; the worker
 * answers each message with `advanceJob`. A `sweep` schedule runs every minute.
 *
 * At most one message per job waits at a time (policy `short` keyed by job ID),
 * like the test queue. A message asking for "now" pulls a waiting later one
 * forward, so a KIE callback is not stuck behind a 60-second poll.
 */
import { createSqlExecutor, type DbTransport, type SqlExecutor } from '@sms/db';
import type { JobQueue } from '@sms/pipeline';
import { PgBoss } from 'pg-boss';

export const ADVANCE_QUEUE = 'advance-job';
export const SWEEP_QUEUE = 'sweep';
export const QUEUE_SCHEMA = 'pgboss';

export type AdvanceMessage = { jobId: string };

export type QueueOptions = {
  databaseUrl: string;
  transport?: DbTransport;
  /** Run pg-boss maintenance and schedules here. True for workers, false for the web app. */
  supervise?: boolean;
  maxConnections?: number;
};

export class PgBossQueue implements JobQueue {
  readonly boss: PgBoss;
  private readonly sql: SqlExecutor;
  private started = false;

  constructor(private readonly options: QueueOptions) {
    // Our own SQL runner so pg-boss works over Neon's WebSocket transport too.
    this.sql = createSqlExecutor(options.databaseUrl, {
      transport: options.transport,
      maxConnections: options.maxConnections ?? 4,
    });
    const supervise = options.supervise ?? true;
    this.boss = new PgBoss({
      db: { executeSql: (text, values) => this.sql.executeSql(text, values) },
      schema: QUEUE_SCHEMA,
      supervise,
      schedule: supervise,
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.boss.start();
    await this.ensureQueues();
    this.started = true;
  }

  async stop(): Promise<void> {
    if (this.started) await this.boss.stop({ graceful: true, timeout: 30_000 });
    this.started = false;
    await this.sql.close();
  }

  private async ensureQueues(): Promise<void> {
    const existing = new Set((await this.boss.getQueues()).map((q) => q.name));
    if (!existing.has(ADVANCE_QUEUE)) {
      await this.boss.createQueue(ADVANCE_QUEUE, {
        policy: 'short',
        // advanceJob is short; long steps hold a lease in the database instead.
        expireInSeconds: 900,
        retryLimit: 3,
        retryDelay: 30,
        retentionSeconds: 7 * 24 * 3600,
        deleteAfterSeconds: 24 * 3600,
      });
    }
    if (!existing.has(SWEEP_QUEUE)) {
      await this.boss.createQueue(SWEEP_QUEUE, {
        policy: 'short',
        expireInSeconds: 120,
        retryLimit: 0,
        deleteAfterSeconds: 3600,
      });
    }
  }

  async advance(jobId: string, delaySeconds = 0): Promise<void> {
    const startAfter = new Date(Date.now() + Math.max(0, delaySeconds) * 1000);
    const id = await this.boss.send(ADVANCE_QUEUE, { jobId } satisfies AdvanceMessage, {
      singletonKey: jobId,
      startAfter,
    });
    if (id !== null || delaySeconds > 0) return;
    // A message for this job already waits, maybe for a later time: bring it to now.
    await this.boss.update(ADVANCE_QUEUE, undefined, { singletonKey: jobId, startAfter });
  }

  /** Run the sweeper every minute (pg-boss keeps one schedule across all workers). */
  async scheduleSweep(): Promise<void> {
    await this.boss.schedule(SWEEP_QUEUE, '* * * * *', null, { singletonKey: 'sweep' });
  }

  async onAdvance(concurrency: number, handler: (jobId: string) => Promise<void>): Promise<string> {
    return this.boss.work<AdvanceMessage>(
      ADVANCE_QUEUE,
      { localConcurrency: concurrency, pollingIntervalSeconds: 1 },
      async ([job]) => {
        if (job) await handler(job.data.jobId);
      },
    );
  }

  async onSweep(handler: () => Promise<void>): Promise<string> {
    return this.boss.work(SWEEP_QUEUE, { pollingIntervalSeconds: 10 }, async () => handler());
  }

  /**
   * `advance-job` messages that wait (now or later), wait for a retry, or run.
   * Read from the table, not from pg-boss's cached statistics, so it is exact
   * when the worker decides whether it may rest (docs/decisions/0035).
   */
  async pendingAdvanceCount(): Promise<number> {
    const { rows } = await this.sql.executeSql(
      `SELECT count(*)::int AS n FROM ${QUEUE_SCHEMA}.job WHERE name = $1 AND state IN ('created', 'retry', 'active')`,
      [ADVANCE_QUEUE],
    );
    return Number((rows[0] as { n: number } | undefined)?.n ?? 0);
  }

  /** Messages waiting or running for one job (for tests and `job status`). */
  async pendingFor(jobId: string): Promise<{ state: string; startAfter: Date }[]> {
    const jobs = await this.boss.findJobs<AdvanceMessage>(ADVANCE_QUEUE, { key: jobId });
    return jobs
      .filter((j) => j.state === 'created' || j.state === 'retry' || j.state === 'active')
      .map((j) => ({ state: j.state, startAfter: new Date(j.startAfter) }))
      .sort((a, b) => a.startAfter.getTime() - b.startAfter.getTime());
  }
}
