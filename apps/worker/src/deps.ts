/**
 * Builds the pipeline's dependencies from the environment.
 *
 * FAKE_PROVIDERS=1 swaps every paid or external service for an instant fake
 * (KIE, OpenAI, storage, ffmpeg, music) while keeping the real database and
 * queue, so the whole worker can be tried for free. Without it, the real
 * services are used; mail and admin alerts fall back to the log when their
 * keys are not set.
 */
import { resolve } from 'node:path';
import { FAKE_FILES_FOLDER, loadEnv } from '@sms/config';
import { createDb, seedPrompts, type DbHandle } from '@sms/db';
import {
  FakeMedia,
  FakeParallax,
  FakeMusic,
  KieBalance,
  fakeLlmAnswers,
  systemClock,
  type PipelineDeps,
} from '@sms/pipeline';
import { PROMPT_SEEDS } from '@sms/prompts';
import {
  AnthropicClient,
  DiskFakeFileStore,
  type FakeFileStore,
  FakeKie,
  FakeLlm,
  KieClient,
  LogAlerts,
  LogMailer,
  LogMessenger,
  OpenAiClient,
  R2FileStore,
  ResendMailer,
  TelegramAlerts,
  TelegramMessenger,
  consoleLogger,
  type LlmClient,
  type Logger,
} from '@sms/providers';
import { PgBossQueue } from '@sms/queue';
import { FfmpegMedia } from './ffmpeg';
import { StoredMusicLibrary } from './music';
import { DepthParallax } from './parallax';

export type Worker = {
  deps: PipelineDeps;
  queue: PgBossQueue;
  db: DbHandle;
  fake: { kie: FakeKie; files: FakeFileStore } | null;
  concurrency: number;
  close: () => Promise<void>;
};

export const LEVELS = {
  fatal: 'error',
  error: 'error',
  warn: 'warn',
  info: 'info',
  debug: 'debug',
  trace: 'debug',
} as const;

/** OpenAI or Claude, from LLM_PROVIDER. Only the chosen provider's settings are required. */
export function buildLlm(log: Logger): LlmClient {
  const { LLM_PROVIDER } = loadEnv(['llm']);
  if (LLM_PROVIDER === 'anthropic') {
    const env = loadEnv(['anthropic']);
    log.info('LLM: Claude', { vision: env.ANTHROPIC_VISION_MODEL, text: env.ANTHROPIC_TEXT_MODEL });
    return new AnthropicClient({
      apiKey: env.ANTHROPIC_API_KEY,
      visionModel: env.ANTHROPIC_VISION_MODEL,
      textModel: env.ANTHROPIC_TEXT_MODEL,
      log,
    });
  }
  const env = loadEnv(['openai']);
  log.info('LLM: OpenAI', { vision: env.OPENAI_VISION_MODEL, text: env.OPENAI_TEXT_MODEL });
  return new OpenAiClient({
    apiKey: env.OPENAI_API_KEY,
    visionModel: env.OPENAI_VISION_MODEL,
    textModel: env.OPENAI_TEXT_MODEL,
    log,
  });
}

/** The worker runs from apps/worker; the folder is at the repository root. */
const FAKE_FILES_DIR = resolve(process.cwd(), '../..', FAKE_FILES_FOLDER);

export async function buildWorker(opts: { supervise?: boolean; log?: Logger } = {}): Promise<Worker> {
  const base = loadEnv(['db', 'worker', 'emailOptional', 'alertsOptional']);
  const log = opts.log ?? consoleLogger(LEVELS[base.LOG_LEVEL]);
  const db = createDb(base.DATABASE_URL, { transport: base.DATABASE_TRANSPORT, maxConnections: 10 });
  const queue = new PgBossQueue({
    databaseUrl: base.DATABASE_URL,
    transport: base.DATABASE_TRANSPORT,
    supervise: opts.supervise ?? true,
  });

  // Prompts are versioned rows; the first run of a fresh database adds version 1 of each.
  await seedPrompts(db.db, PROMPT_SEEDS);

  const mailer =
    base.RESEND_API_KEY && base.EMAIL_FROM
      ? new ResendMailer({ apiKey: base.RESEND_API_KEY, from: base.EMAIL_FROM })
      : new LogMailer(log);
  const alerts =
    base.TELEGRAM_BOT_TOKEN && base.TELEGRAM_ADMIN_CHAT_ID
      ? new TelegramAlerts({ botToken: base.TELEGRAM_BOT_TOKEN, chatId: base.TELEGRAM_ADMIN_CHAT_ID })
      : new LogAlerts(log);

  // Telegram delivery uses the same bot as the admin alerts; the chat comes from each job.
  const messenger = base.TELEGRAM_BOT_TOKEN
    ? new TelegramMessenger({ botToken: base.TELEGRAM_BOT_TOKEN })
    : new LogMessenger(log);

  const common = {
    db: db.db,
    mailer,
    messenger,
    alerts,
    queue,
    clock: systemClock,
    log,
  };

  let deps: PipelineDeps;
  let fake: Worker['fake'] = null;
  if (base.FAKE_PROVIDERS) {
    // On disk, so the web app (a separate process) sees the same files.
    const files = new DiskFakeFileStore(FAKE_FILES_DIR);
    // No pending answers: the CLI plays KIE's callback, which real KIE sends only when done.
    const kie = new FakeKie(files, { pendingPolls: 0 });
    fake = { kie, files };
    deps = {
      ...common,
      kieBalance: new KieBalance({ source: kie, ...common }),
      images: kie.images,
      videos: kie.videos,
      llm: new FakeLlm(fakeLlmAnswers()),
      files,
      media: new FakeMedia(),
      parallax: new FakeParallax(),
      music: new FakeMusic(),
    };
    log.warn('FAKE_PROVIDERS is on: no KIE, OpenAI, R2 or ffmpeg will be used', { files: FAKE_FILES_DIR });
  } else {
    const env = loadEnv(['kie', 'storage', 'worker']);
    const kie = new KieClient({ apiKey: env.KIE_API_KEY });
    const files = new R2FileStore({
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
    });
    const media = new FfmpegMedia({ ffmpegPath: env.FFMPEG_PATH, ffprobePath: env.FFPROBE_PATH });
    const version = await media.version();
    if (!version) throw new Error(`ffmpeg not found (FFMPEG_PATH=${env.FFMPEG_PATH})`);
    log.info('ffmpeg ready', { version });
    deps = {
      ...common,
      kieBalance: new KieBalance({ source: kie, ...common }),
      images: kie.images,
      videos: kie.videos,
      llm: buildLlm(log),
      files,
      media,
      parallax: new DepthParallax({ ffmpegPath: env.FFMPEG_PATH, ffprobePath: env.FFPROBE_PATH }),
      music: new StoredMusicLibrary(files),
      callbackBaseUrl: env.KIE_CALLBACK_BASE_URL,
    };
  }

  return {
    deps,
    queue,
    db,
    fake,
    concurrency: base.WORKER_CONCURRENCY,
    close: async () => {
      await queue.stop();
      await db.close();
    },
  };
}
