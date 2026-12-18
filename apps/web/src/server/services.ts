/**
 * The web app's connections, made once per server process: database, queue,
 * file storage, mail and alerts. The web app never calls KIE, the LLM or
 * ffmpeg; the worker does (docs/01-architecture.md, Who does what).
 */
import { resolve } from 'node:path';
import { FAKE_FILES_FOLDER, loadEnv, type Env } from '@sms/config';
import { createDb, type Db, type DbHandle } from '@sms/db';
import { systemClock, type JobQueue, type PipelineDeps } from '@sms/pipeline';
import {
  DiskFakeFileStore,
  LogAlerts,
  LogMailer,
  LogMessenger,
  R2FileStore,
  ResendMailer,
  TelegramAlerts,
  consoleLogger,
  type AdminAlerts,
  type FileStore,
  type Logger,
  type Mailer,
} from '@sms/providers';
import { PgBossQueue } from '@sms/queue';
import { wakeWorker } from './wake';

export type WebEnv = Env<'db' | 'auth' | 'emailOptional' | 'alertsOptional'>;

export type Services = {
  env: WebEnv;
  db: Db;
  files: FileStore;
  /**
   * Fake mode only: the same store, to serve files from disk. Set here rather
   * than tested with instanceof, because Next bundles each route separately.
   */
  localFiles: DiskFakeFileStore | null;
  mailer: Mailer;
  alerts: AdminAlerts;
  log: Logger;
  /** Started on first use: most requests never touch the queue. */
  queue: () => Promise<PgBossQueue>;
};

const LEVELS = {
  fatal: 'error',
  error: 'error',
  warn: 'warn',
  info: 'info',
  debug: 'debug',
  trace: 'debug',
} as const;

// Kept on globalThis so hot reload in development does not open new pools each time.
const store = globalThis as unknown as { __smsWeb?: Services; __smsDbHandle?: DbHandle };

export function services(): Services {
  store.__smsWeb ??= build();
  return store.__smsWeb;
}

function build(): Services {
  const env = loadEnv(['db', 'auth', 'emailOptional', 'alertsOptional']);
  const log = consoleLogger(LEVELS[env.LOG_LEVEL]);
  const handle = createDb(env.DATABASE_URL, { transport: env.DATABASE_TRANSPORT, maxConnections: 5 });
  store.__smsDbHandle = handle;

  let files: FileStore;
  let localFiles: DiskFakeFileStore | null = null;
  if (env.FAKE_PROVIDERS) {
    // Shared with a worker in fake mode; the web app runs from apps/web.
    files = localFiles = new DiskFakeFileStore(
      resolve(/* turbopackIgnore: true */ process.cwd(), '../..', FAKE_FILES_FOLDER),
    );
  } else {
    const s = loadEnv(['storage']);
    files = new R2FileStore({
      accountId: s.R2_ACCOUNT_ID,
      accessKeyId: s.R2_ACCESS_KEY_ID,
      secretAccessKey: s.R2_SECRET_ACCESS_KEY,
      bucket: s.R2_BUCKET,
    });
  }

  // The same test as emailEnabled(), written out so the types know both are set.
  const mailer =
    env.RESEND_API_KEY && env.EMAIL_FROM
      ? new ResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
      : new LogMailer(log);
  const alerts =
    env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_CHAT_ID
      ? new TelegramAlerts({ botToken: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_ADMIN_CHAT_ID })
      : new LogAlerts(log);

  let queue: Promise<PgBossQueue> | null = null;
  const startQueue = () => {
    queue ??= (async () => {
      // No maintenance or schedules here: the worker supervises the queue.
      const q = new PgBossQueue({
        databaseUrl: env.DATABASE_URL,
        transport: env.DATABASE_TRANSPORT,
        supervise: false,
        maxConnections: 2,
      });
      await q.start();
      return q;
    })().catch((e) => {
      queue = null;
      throw e;
    });
    return queue;
  };

  return { env, db: handle.db, files, localFiles, mailer, alerts, log, queue: startQueue };
}

/**
 * The queue as the pipeline sees it, waking a resting worker after each message
 * (docs/decisions/0035). New jobs, review decisions, replays and KIE callbacks
 * all reach the worker through here.
 */
export function wakingQueue(queue: JobQueue, wake: () => void = wakeWorker): JobQueue {
  return {
    advance: async (jobId, delaySeconds) => {
      await queue.advance(jobId, delaySeconds);
      wake();
    },
  };
}

/** A part of the pipeline that only the worker has. Calling it is a bug. */
function workerOnly<T extends object>(what: string): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      return () => {
        throw new Error(`${what}.${String(prop)} runs in the worker, not in the web app`);
      };
    },
  });
}

/**
 * Dependencies for the pipeline functions the web app calls: startJob,
 * resolveReview and handleKieCallback. They only touch the database, the
 * queue, storage, mail and alerts.
 */
export async function pipelineDeps(): Promise<PipelineDeps> {
  const s = services();
  return {
    db: s.db,
    files: s.files,
    mailer: s.mailer,
    alerts: s.alerts,
    log: s.log,
    clock: systemClock,
    queue: wakingQueue(await s.queue()),
    images: workerOnly('images'),
    videos: workerOnly('videos'),
    llm: workerOnly('llm'),
    media: workerOnly('media'),
    parallax: workerOnly('parallax'),
    music: workerOnly('music'),
    messenger: new LogMessenger(s.log),
  };
}

/**
 * Whether email really goes out. Production launched without it (0033): then
 * reset links cannot be sent, and the admin resets passwords instead (0038).
 */
export function emailEnabled(
  env: { RESEND_API_KEY?: string; EMAIL_FROM?: string } = services().env,
): boolean {
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}
