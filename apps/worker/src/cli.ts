/**
 * Developer CLI (docs/decisions/0025). Runs jobs end to end from a terminal,
 * before the web app exists.
 *
 *   pnpm job run --photo ./suit.jpg --type video [--brand "Demo Store"] [--direct]
 *                [--audience men|women] [--suit corporate|wedding|casual_blazer|custom|mixed]
 *                [--keep-veo-audio] [--telegram | --telegram-chat <chatId>]
 *   pnpm job watch <jobId>        run a worker here and follow the job until it stops
 *   pnpm job status <jobId>
 *   pnpm job telegram <jobId> [--telegram-chat <chatId>]   send a finished job to Telegram
 *
 * --telegram sends the finished work to TELEGRAM_ADMIN_CHAT_ID (your own chat);
 * --telegram-chat sends it to another chat. Without either, the job is not sent to Telegram.
 *   pnpm job approve <jobId>
 *   pnpm job reject <jobId> --reason "colour is wrong"
 *   pnpm job replay <jobId> --from image
 *   pnpm job music add <file> --id navy-groove --title "Navy Groove" --types corporate,wedding --licence "..."
 *   pnpm job music list
 *
 * With FAKE_PROVIDERS=1 nothing paid is called and files stay in memory.
 * Finished outputs are written to out/<jobId>/ (git-ignored).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnv } from '@sms/config';
import {
  TERMINAL_JOB_STATUSES,
  ensureDevBrand,
  forBrand,
  getJob,
  listJobAssets,
  listSteps,
  type Job,
  type StepKind,
} from '@sms/db';
import {
  handleKieCallback,
  isTelegramChatId,
  resolveReview,
  sendJobToTelegram,
  startJob,
  type ReviewDecision,
} from '@sms/pipeline';
import { mimeForKey, silentLogger, consoleLogger } from '@sms/providers';
import { buildWorker, type Worker } from './deps';
import { startWorker } from './main';
import { ManifestTrack, StoredMusicLibrary } from './music';

const OUT_DIR = resolve(import.meta.dirname, '../../../out');
const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const usage = `Usage:
  pnpm job run --photo <file> --type video|photo [--brand <name>] [--direct]
               [--audience men|women] [--suit <type>] [--keep-veo-audio] [--verbose]
               [--telegram | --telegram-chat <chatId>]
  pnpm job watch <jobId>
  pnpm job status <jobId>
  pnpm job telegram <jobId> [--telegram-chat <chatId>]
  pnpm job approve <jobId>
  pnpm job reject <jobId> --reason <text>
  pnpm job replay <jobId> --from <step>
  pnpm job music add <file> --id <id> --title <title> [--types a,b] [--licence <text>]
  pnpm job music list`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      photo: { type: 'string' },
      type: { type: 'string', default: 'video' },
      brand: { type: 'string', default: 'Demo Store' },
      direct: { type: 'boolean', default: false },
      audience: { type: 'string', default: 'men' },
      suit: { type: 'string', default: 'corporate' },
      'keep-veo-audio': { type: 'boolean', default: false },
      telegram: { type: 'boolean', default: false },
      'telegram-chat': { type: 'string' },
      verbose: { type: 'boolean', default: false },
      reason: { type: 'string' },
      from: { type: 'string' },
      id: { type: 'string' },
      title: { type: 'string' },
      types: { type: 'string', default: '' },
      licence: { type: 'string', default: '' },
    },
  });
  const [command, arg, arg2] = positionals;

  switch (command) {
    case 'run':
      return withWorker(values.verbose, true, async (w) => {
        if (!values.photo) throw new Error('--photo is required');
        const path = resolve(values.photo);
        const mime = MIME_BY_EXT[extname(path).toLowerCase()];
        if (!mime) throw new Error('the photo must be .jpg, .png or .webp');
        const env = loadEnv([]);
        const brand = await ensureDevBrand(w.db.db, values.brand, { minCredits: 10, nodeEnv: env.NODE_ENV });
        const job = await startJob(w.deps, {
          brandId: brand.id,
          type: oneOf(values.type, ['photo', 'video'] as const, '--type'),
          audience: oneOf(values.audience, ['men', 'women'] as const, '--audience'),
          suitType: oneOf(
            values.suit,
            ['wedding', 'corporate', 'casual_blazer', 'custom', 'mixed'] as const,
            '--suit',
          ),
          directImage: values.direct,
          options: {
            ...(values['keep-veo-audio'] ? { keepVeoAudio: true } : {}),
            ...(telegramChat(values, false) ? { telegramChatId: telegramChat(values, false) } : {}),
          },
          photo: { bytes: new Uint8Array(await readFile(path)), mime },
        });
        console.log(
          `job ${job.id} started for ${brand.name} (${brand.creditBalance} credits before the hold)`,
        );
        await follow(w, job.id);
      });

    case 'watch':
      return withWorker(values.verbose, true, (w) => follow(w, required(arg, 'jobId')));

    case 'status':
      return withWorker(false, false, async (w) => {
        await printStatus(w, required(arg, 'jobId'));
        const pending = await w.queue.pendingFor(required(arg, 'jobId'));
        for (const p of pending) console.log(`queue: ${p.state}, runs at ${p.startAfter.toISOString()}`);
      });

    case 'telegram':
      return withWorker(false, false, async (w) => {
        if (w.fake) throw new Error('files of a fake run are not kept: unset FAKE_PROVIDERS');
        const jobId = required(arg, 'jobId');
        const chatId = telegramChat(values, true)!;
        const job = await getJob(w.db.db, jobId);
        if (job?.status !== 'delivered') throw new Error(`job is ${job?.status ?? 'missing'}, not delivered`);
        const r = await sendJobToTelegram(w.deps, jobId, chatId);
        console.log(
          `sent to Telegram: ${r.photos} photo(s), ${r.videos} video(s), ${r.captionMessages} caption message(s)`,
        );
      });

    case 'approve':
    case 'reject':
    case 'replay':
      return withWorker(false, false, async (w) => {
        const jobId = required(arg, 'jobId');
        let decision: ReviewDecision;
        if (command === 'approve') decision = { kind: 'approve' };
        else if (command === 'reject')
          decision = { kind: 'reject', reason: required(values.reason, '--reason') };
        else decision = { kind: 'replay', from: required(values.from, '--from') as StepKind };
        const r = await resolveReview(w.deps, jobId, decision);
        console.log(r.ok ? r.message : `refused: ${r.message}`);
        if (r.ok && command !== 'reject')
          console.log(`a running worker picks it up; or run: pnpm job watch ${jobId}`);
        if (!r.ok) process.exitCode = 1;
      });

    case 'music':
      return music(arg, arg2, values);

    default:
      console.log(usage);
      if (command) process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- running

async function withWorker(verbose: boolean, work: boolean, fn: (w: Worker) => Promise<void>) {
  const w = await buildWorker({ supervise: work, log: verbose ? consoleLogger('debug') : quietLogger() });
  try {
    if (work) await startWorker(w);
    else await w.queue.start();
    await fn(w);
  } finally {
    await w.close();
  }
}

/** Warnings and errors only, so progress lines stay readable. */
function quietLogger() {
  const log = consoleLogger('warn');
  return { ...silentLogger, warn: log.warn, error: log.error };
}

/** Print each step as it changes, until the job is finished or needs review. */
async function follow(w: Worker, jobId: string): Promise<void> {
  const started = Date.now();
  const shown = new Map<string, string>();
  const calledBack = new Set<string>();
  const stamp = () => `${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s`;

  for (;;) {
    const job = await getJob(w.db.db, jobId);
    if (!job) throw new Error(`job ${jobId} not found`);
    const steps = await listSteps(w.db.db, jobId);
    for (const s of steps) {
      const key = `${s.kind}#${s.attempt}`;
      const line = `${s.status}${s.error ? ` (${s.error.slice(0, 160)})` : ''}`;
      if (shown.get(key) !== line) {
        shown.set(key, line);
        console.log(`${stamp()}  ${key.padEnd(12)} ${line}`);
      }
      // With fake providers nobody calls back: play KIE's part so the job does not wait for polls.
      if (w.fake && s.status === 'waiting' && s.callbackToken && !calledBack.has(s.id)) {
        calledBack.add(s.id);
        await handleKieCallback(w.deps, s.callbackToken, { data: { taskId: s.providerTaskId } });
      }
    }
    const stopped = TERMINAL_JOB_STATUSES.includes(job.status) || job.status === 'needs_review';
    // deliver marks the job delivered a moment before it records its own finish.
    if (stopped && (!steps.some((s) => s.status === 'running') || Date.now() - started > 600_000)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('');
  await printStatus(w, jobId);
  await saveOutputs(w, jobId);
}

// ---------------------------------------------------------------- reporting

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(3)}`;

async function printStatus(w: Worker, jobId: string): Promise<void> {
  const job = await getJob(w.db.db, jobId);
  if (!job) throw new Error(`job ${jobId} not found`);
  const steps = await listSteps(w.db.db, jobId);
  console.log(`job ${job.id}`);
  console.log(`  ${job.type}${job.directImage ? ' (direct image)' : ''}, ${job.audience}, ${job.suitType}`);
  console.log(`  status: ${job.status}${job.currentStep ? ` at ${job.currentStep}` : ''}`);
  if (job.needsReview)
    console.log(`  review: ${job.reviewReason}${job.failureReason ? ` — ${job.failureReason}` : ''}`);
  else if (job.failureReason) console.log(`  failure: ${job.failureReason}`);
  console.log(`  credits held: ${job.creditsHeld}, cost so far: ${usd(job.costUsdMicros)}`);
  console.log('  steps:');
  for (const s of steps) {
    const took =
      s.startedAt && s.finishedAt
        ? `${Math.round((s.finishedAt.getTime() - s.startedAt.getTime()) / 1000)}s`
        : '';
    console.log(
      `    ${`${s.kind}#${s.attempt}`.padEnd(12)} ${s.status.padEnd(10)} ${usd(s.costUsdMicros).padStart(8)} ${took.padStart(5)}`,
    );
  }
  if (job.status === 'delivered') {
    const captions = await forBrand(w.db.db, job.brandId).jobs.captions(job.id);
    console.log('  captions:');
    for (const c of captions)
      console.log(`    [${c.platform}] ${c.text.replace(/\s+/g, ' ').slice(0, 140)}…`);
  }
}

/** Write the job's images and videos to out/<jobId>/ for a look. */
async function saveOutputs(w: Worker, jobId: string): Promise<void> {
  const job = (await getJob(w.db.db, jobId)) as Job;
  const assets = (await listJobAssets(w.db.db, jobId)).filter((a) => a.kind !== 'qa_frame');
  if (assets.length === 0) return;
  const dir = join(OUT_DIR, jobId);
  await mkdir(dir, { recursive: true });
  for (const a of assets) {
    const name = `${a.isFinal ? 'FINAL-' : ''}${basename(a.storageKey)}`;
    await writeFile(join(dir, name), await w.deps.files.get(a.storageKey));
  }
  console.log(
    `\n${assets.length} files saved to ${dir}${job.status === 'delivered' ? '' : ' (job not delivered)'}`,
  );
}

// ---------------------------------------------------------------- music

async function music(sub: string | undefined, file: string | undefined, values: Record<string, unknown>) {
  const w = await buildWorker({ supervise: false, log: quietLogger() });
  try {
    if (w.fake) throw new Error('music commands need real storage: unset FAKE_PROVIDERS');
    const library = new StoredMusicLibrary(w.deps.files);
    if (sub === 'list') {
      const { tracks } = await library.manifest();
      if (tracks.length === 0) console.log('the music library is empty: merged videos keep Veo’s own audio');
      for (const t of tracks)
        console.log(`${t.id}  "${t.title}"  ${t.suitTypes.join(',') || 'any'}  ${t.file}`);
      return;
    }
    if (sub !== 'add') throw new Error(usage);
    const path = resolve(required(file, 'file'));
    const ext = extname(path).toLowerCase();
    const id = required(values.id as string | undefined, '--id');
    const track = ManifestTrack.parse({
      id,
      title: required(values.title as string | undefined, '--title'),
      file: `${id}${ext}`,
      suitTypes: String(values.types ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      licence: values.licence ?? '',
    });
    const mime = mimeForKey(track.file) ?? (ext === '.mp3' ? 'audio/mpeg' : 'application/octet-stream');
    const next = await library.add(track, new Uint8Array(await readFile(path)), mime);
    console.log(`added ${track.id}; the library has ${next.tracks.length} track(s)`);
  } finally {
    await w.close();
  }
}

// ---------------------------------------------------------------- helpers

/**
 * The Telegram chat chosen on the command line: --telegram-chat, or --telegram
 * for the admin's own chat. `fallbackToAdmin` makes the admin chat the default.
 */
function telegramChat(values: { telegram?: boolean; 'telegram-chat'?: string }, fallbackToAdmin: boolean) {
  const explicit = values['telegram-chat'];
  if (explicit) {
    if (!isTelegramChatId(explicit)) throw new Error('--telegram-chat must be a numeric Telegram chat ID');
    return explicit;
  }
  if (!values.telegram && !fallbackToAdmin) return undefined;
  const admin = loadEnv(['alertsOptional']).TELEGRAM_ADMIN_CHAT_ID;
  if (!admin)
    throw new Error('--telegram needs TELEGRAM_ADMIN_CHAT_ID in .env, or use --telegram-chat <chatId>');
  return admin;
}

function required(v: string | undefined, name: string): string {
  if (!v) throw new Error(`${name} is required\n\n${usage}`);
  return v;
}

function oneOf<const T extends readonly string[]>(v: string, allowed: T, name: string): T[number] {
  if (!(allowed as readonly string[]).includes(v))
    throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  return v as T[number];
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
