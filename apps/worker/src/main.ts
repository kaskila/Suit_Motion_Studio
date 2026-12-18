/**
 * The worker process: takes `advance-job` messages from pg-boss and runs the
 * step runner, and sweeps for stuck jobs every minute (docs/decisions/0023, 0025).
 * Run several for more throughput: every step change is a compare-and-set, so
 * two workers never do the same step twice.
 *
 *   pnpm --filter @sms/worker start
 */
import { loadEnv } from '@sms/config';
import { countUnfinishedJobs } from '@sms/db';
import { advanceJob, sweep } from '@sms/pipeline';
import { consoleLogger } from '@sms/providers';
import { buildWorker, LEVELS, type Worker } from './deps';
import { RestingWorker, startWakeServer, workerHasWork } from './rest';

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
  // At once too: after a rest, stuck jobs should not wait for the first scheduled sweep.
  const ids = await sweep(deps);
  if (ids.length > 0) deps.log.info('sweeper re-queued stuck jobs', { count: ids.length });
  // The dashboard shows the KIE balance; read it now, without holding up the start (0039).
  void deps.kieBalance?.refresh({ force: true }).catch(() => undefined);
  deps.log.info('worker started', { concurrency });
}

async function buildAndStart(): Promise<Worker> {
  const worker = await buildWorker();
  try {
    await startWorker(worker);
  } catch (e) {
    await worker.close().catch(() => undefined);
    throw e;
  }
  return worker;
}

async function main() {
  const env = loadEnv(['db', 'worker']);
  const log = consoleLogger(LEVELS[env.LOG_LEVEL]);
  // Which database and mode, so a worker pointed at the wrong place is noticed
  // at once. The host only: never the user name or password.
  const settings = {
    database: new URL(env.DATABASE_URL).hostname,
    fakeProviders: env.FAKE_PROVIDERS,
    idleRestMinutes: env.WORKER_IDLE_REST_MINUTES,
  };

  let close: () => Promise<void>;
  if (env.WORKER_IDLE_REST_MINUTES > 0) {
    // Resting needs a way back: the website calls /wake (docs/decisions/0035).
    if (!env.WORKER_WAKE_TOKEN || !env.PORT) {
      throw new Error(
        'WORKER_IDLE_REST_MINUTES needs WORKER_WAKE_TOKEN and PORT, or the worker could never wake',
      );
    }
    const resting = new RestingWorker({
      start: buildAndStart,
      hasWork: (w) => workerHasWork(w, () => countUnfinishedJobs(w.db.db)),
      idleMs: env.WORKER_IDLE_REST_MINUTES * 60_000,
      log,
    });
    await resting.start();
    const server = await startWakeServer({
      port: env.PORT,
      token: env.WORKER_WAKE_TOKEN,
      worker: resting,
      log,
    });
    log.info('worker settings', settings);
    close = async () => {
      server.close();
      await resting.stop();
    };
  } else {
    const worker = await buildAndStart();
    log.info('worker settings', settings);
    close = () => worker.close();
  }

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('worker stopping', { signal });
    // Graceful: messages being handled finish first. A step cut short is
    // picked up again by its lease or by the sweeper.
    await close();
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
