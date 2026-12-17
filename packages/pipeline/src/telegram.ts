/**
 * Sending a finished job to a Telegram chat (docs/decisions/0028): the final
 * photo and video as files, then the five captions as plain text, ready to
 * copy into each platform.
 */
import { forBrand, getJob, listJobAssets, type Platform } from '@sms/db';
import type { PipelineDeps } from './deps';

const PLATFORM_LABEL: Record<Platform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  youtube_shorts: 'YouTube Shorts',
};

/** Telegram allows 4096 characters per message; keep a margin. */
const TEXT_CHUNK = 3900;

/** A Telegram chat ID: a number, negative for groups and channels. */
export function isTelegramChatId(v: string): boolean {
  return /^-?\d{1,20}$/.test(v);
}

export type TelegramSendResult = { photos: number; videos: number; captionMessages: number };

export async function sendJobToTelegram(
  deps: PipelineDeps,
  jobId: string,
  chatId: string,
): Promise<TelegramSendResult> {
  if (!isTelegramChatId(chatId)) throw new Error(`"${chatId}" is not a Telegram chat ID`);
  const job = await getJob(deps.db, jobId);
  if (!job) throw new Error(`job ${jobId} not found`);
  const scope = forBrand(deps.db, job.brandId);
  const brand = await scope.brand.get();
  // The GIF is the same loop as parallax_video, smaller: Telegram gets the video only.
  const finals = (await listJobAssets(deps.db, jobId)).filter(
    (a) => a.isFinal && a.kind !== 'thumbnail' && a.kind !== 'parallax_gif',
  );
  const suit = job.suitType.replace('_', ' ');
  const result: TelegramSendResult = { photos: 0, videos: 0, captionMessages: 0 };

  for (const a of finals) {
    const file = {
      bytes: await deps.files.get(a.storageKey),
      filename: a.storageKey.split('/').pop()!,
      mime: a.mime,
    };
    if (a.kind === 'final_video') {
      await deps.messenger.sendVideo(chatId, file, `${brand?.name ?? 'Your store'}: your ${suit} suit video`);
      result.videos++;
    } else if (a.kind === 'parallax_video') {
      await deps.messenger.sendVideo(chatId, file, `${brand?.name ?? 'Your store'}: 3D photo loop`);
      result.videos++;
    } else {
      await deps.messenger.sendPhoto(chatId, file, `${brand?.name ?? 'Your store'}: your ${suit} suit photo`);
      result.photos++;
    }
  }

  const captions = await scope.jobs.captions(jobId);
  const blocks = captions.map((c) => `${PLATFORM_LABEL[c.platform]}:\n${c.text}`);
  for (const chunk of chunked(['Captions, ready to copy:', ...blocks], TEXT_CHUNK)) {
    await deps.messenger.sendText(chatId, chunk);
    result.captionMessages++;
  }
  return result;
}

/** Join blocks into messages no longer than `max`, splitting only between blocks when possible. */
export function chunked(blocks: string[], max: number): string[] {
  const out: string[] = [];
  let current = '';
  for (const block of blocks) {
    // A block longer than one message is cut into pieces; the last piece carries on.
    const pieces: string[] = [];
    for (let i = 0; i < block.length; i += max) pieces.push(block.slice(i, i + max));
    for (const piece of pieces) {
      if (!current) current = piece;
      else if (current.length + 2 + piece.length <= max) current = `${current}\n\n${piece}`;
      else {
        out.push(current);
        current = piece;
      }
    }
  }
  if (current) out.push(current);
  return out;
}
