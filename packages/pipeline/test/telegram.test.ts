/**
 * Optional Telegram delivery: only when the job asks for it, and never at the
 * cost of the delivery itself.
 */
import { describe, expect, it } from 'vitest';
import { ProviderError } from '@sms/providers';
import { requestExtra } from '../src/runner';
import { chunked, isTelegramChatId, sendJobToTelegram } from '../src/telegram';
import { makeBrand, makeWorld, photoJob, startJob, summary, useDb, videoJob } from './harness';

const db = useDb();
const CHAT = '5845224424';

describe('Telegram delivery', () => {
  it('is not used unless the job asks for it', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();
    expect(w.messenger.sent).toEqual([]);
    const deliver = (await summary(db, job.id)).steps.find((s) => s.kind === 'deliver')!;
    expect(deliver.output!.telegram).toBe('not_requested');
  });

  it('sends the photo, then the five captions, to the chosen chat', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id, { options: { telegramChatId: CHAT } }));
    await w.run();

    // The 3D photo is made later, on request, and is not sent (docs/decisions/0036).
    expect(w.messenger.sent.map((m) => m.kind)).toEqual(['photo', 'text']);
    expect(w.messenger.sent.every((m) => m.chatId === CHAT)).toBe(true);
    expect(w.messenger.sent[0]!.file).toBe('generated_image-1.png');
    const text = w.messenger.sent[1]!.text!;
    for (const label of ['Facebook:', 'Instagram:', 'TikTok:', 'LinkedIn:', 'YouTube Shorts:']) {
      expect(text).toContain(label);
    }
    expect(text).toContain('#AIgenerated');
    const deliver = (await summary(db, job.id)).steps.find((s) => s.kind === 'deliver')!;
    expect(deliver.output!.telegram).toBe('sent');
  });

  it('sends the photo and the video for a video job, without the thumbnail', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db, 10);
    await startJob(w.deps, videoJob(brand.id, { options: { telegramChatId: CHAT } }));
    await w.run();
    expect(w.messenger.sent.map((m) => m.kind).sort()).toEqual(['photo', 'text', 'video']);
  });

  it('a Telegram failure does not undo the delivery; the admin is told', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    w.messenger.failWith = new ProviderError('telegram', 'invalid_request', 'Bad Request: chat not found');
    const job = await startJob(w.deps, photoJob(brand.id, { options: { telegramChatId: CHAT } }));
    await w.run();

    const s = await summary(db, job.id);
    expect(s.job.status).toBe('delivered');
    expect(s.ledger).toEqual(['hold', 'settle']);
    expect(s.steps.find((x) => x.kind === 'deliver')!.output!.telegram).toBe('failed');
    expect(w.alerts.sent.some((t) => t.includes('sending it to Telegram failed'))).toBe(true);
    expect(w.mailer.sent).toHaveLength(1);
  });

  it('can send a finished job again by hand, with its 3D photo (not the GIF), and refuses a bad chat ID', async () => {
    const w = makeWorld(db);
    const { brand } = await makeBrand(db);
    const job = await startJob(w.deps, photoJob(brand.id));
    await w.run();
    await requestExtra(w.deps, job.id, 'parallax');
    await w.run();
    expect(await sendJobToTelegram(w.deps, job.id, CHAT)).toEqual({
      photos: 1,
      videos: 1,
      captionMessages: 1,
    });
    expect(w.messenger.sent.find((m) => m.kind === 'video')!.file).toBe('parallax_video-1.mp4');
    await expect(sendJobToTelegram(w.deps, job.id, '@mystore')).rejects.toThrow(/not a Telegram chat ID/);
  });
});

describe('helpers', () => {
  it('recognises chat IDs', () => {
    expect(isTelegramChatId('5845224424')).toBe(true);
    expect(isTelegramChatId('-1001234567890')).toBe(true);
    expect(isTelegramChatId('abc')).toBe(false);
  });

  it('splits long caption sets between blocks, and cuts a block that is too long', () => {
    expect(chunked(['aaa', 'bbb'], 10)).toEqual(['aaa\n\nbbb']);
    expect(chunked(['aaaaaa', 'bbbbbb'], 10)).toEqual(['aaaaaa', 'bbbbbb']);
    expect(chunked(['x'.repeat(25)], 10)).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
    for (const m of chunked(
      Array.from({ length: 5 }, () => 'y'.repeat(2200)),
      3900,
    )) {
      expect(m.length).toBeLessThanOrEqual(3900);
    }
  });
});
