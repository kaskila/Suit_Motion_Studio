/**
 * The worker process: takes `advance-job` messages from pg-boss and runs the
 * step runner, and sweeps for stuck jobs every minute (docs/decisions/0023, 0025).
 * Run several for more throughput: every step change is a compare-and-set, so
 * two workers never do the same step twice.
 *
 *   pnpm --filter @sms/worker start
 */
import { loadEnv } from '@sms/config';
import { advanceJob, sweep } from '@sms/pipeline';
import { buildWorker, type Worker } from './deps';

export async function startWorker(worker: Worker): Promise<void> {
  const { deps, queue, concurrency } = worker;
  await queue.start();
  await queue.onAdvance(concurrency, async (jobId) => {
    try {
      await advanceJob(deps, jobId);
    } catch (e) {
      // pg-boss retries the message; the sweeper is the safety net after that.
      deps.log.error('advance failed', { jobId, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  });
  await queue.onSweep(async () => {
    const ids = await sweep(deps);
    if (ids.length > 0) deps.log.info('sweeper re-queued stuck jobs', { count: ids.length });
  });
  await queue.scheduleSweep();
  deps.log.info('worker started', { concurrency });
}

async function main() {
  const worker = await buildWorker();
  await startWorker(worker);
  // Which database and mode, so a worker pointed at the wrong place is noticed
  // at once. The host only: never the user name or password.
  const env = loadEnv(['db']);
  worker.deps.log.info('worker settings', {
    database: new URL(env.DATABASE_URL).hostname,
    fakeProviders: env.FAKE_PROVIDERS,
  });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    worker.deps.log.info('worker stopping', { signal });
    // Graceful: messages being handled finish first. A step cut short is
    // picked up again by its lease or by the sweeper.
    await worker.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

// Run only when started directly, not when imported by the CLI or tests.
if (process.argv[1] && /main\.[cm]?[tj]s$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
