/**
 * Runs real ffmpeg on small generated clips. Skipped when ffmpeg is not installed.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FfmpegMedia } from '../src/ffmpeg';

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const available = hasFfmpeg();
let dir = '';

/** A 720x1280 test clip of `seconds` length at 24 fps, with a tone unless `silent`. */
function clip(name: string, seconds: number, opts: { silent?: boolean; size?: string } = {}): Uint8Array {
  const out = join(dir, name);
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  args.push('-f', 'lavfi', '-i', `testsrc2=size=${opts.size ?? '720x1280'}:rate=24:duration=${seconds}`);
  if (!opts.silent) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast');
  if (!opts.silent) args.push('-c:a', 'aac', '-shortest');
  args.push(out);
  execFileSync('ffmpeg', args);
  return new Uint8Array(readFileSync(out));
}

function tone(name: string, seconds: number): Uint8Array {
  const out = join(dir, name);
  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=220:duration=${seconds}`,
    '-c:a',
    'libmp3lame',
    out,
  ]);
  return new Uint8Array(readFileSync(out));
}

function streams(bytes: Uint8Array): string[] {
  const path = join(dir, `probe-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(path, bytes);
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,width,height',
    '-of',
    'json',
    path,
  ]).toString();
  return (JSON.parse(out) as { streams: { codec_type: string; codec_name: string }[] }).streams.map(
    (s) => `${s.codec_type}:${s.codec_name}`,
  );
}

describe.skipIf(!available)('FfmpegMedia (real ffmpeg)', () => {
  const media = new FfmpegMedia();
  let a: Uint8Array;
  let b: Uint8Array;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sms-ffmpeg-test-'));
    a = clip('a.mp4', 8);
    b = clip('b.mp4', 8);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reports its version', async () => {
    expect(await media.version()).toMatch(/ffmpeg version/);
  });

  it('measures a clip', async () => {
    expect(await media.durationSeconds(a)).toBeCloseTo(8, 0);
  });

  it('joins two 8 s clips under one music track into a 16 s H.264 video', async () => {
    // A 5 s track is shorter than the video, so it must loop to cover all 16 s.
    const out = await media.mergeClips([a, b], tone('t.mp3', 5));
    expect(await media.durationSeconds(out)).toBeCloseTo(16, 0);
    expect(streams(out)).toEqual(['video:h264', 'audio:aac']);
  }, 120_000);

  it('keeps the clips’ own audio when there is no music', async () => {
    const out = await media.mergeClips([a, b], null);
    expect(await media.durationSeconds(out)).toBeCloseTo(16, 0);
    expect(streams(out)).toEqual(['video:h264', 'audio:aac']);
  }, 120_000);

  it('re-encodes a single 16 s clip (a Veo 3.1 extend) with music or with its own audio', async () => {
    const whole = clip('whole.mp4', 16);
    for (const music of [tone('t2.mp3', 5), null]) {
      const out = await media.mergeClips([whole], music);
      expect(await media.durationSeconds(out)).toBeCloseTo(16, 0);
      expect(streams(out)).toEqual(['video:h264', 'audio:aac']);
    }
  }, 120_000);

  it('makes a silent video when a clip has no audio and there is no music', async () => {
    const silent = clip('silent.mp4', 8, { silent: true });
    const out = await media.mergeClips([a, silent], null);
    expect(await media.durationSeconds(out)).toBeCloseTo(16, 0);
    expect(streams(out)).toEqual(['video:h264']);
  }, 120_000);

  it('fits a clip of a different size to the first one', async () => {
    const odd = clip('odd.mp4', 8, { size: '540x960' });
    const out = await media.mergeClips([a, odd], null);
    expect(await media.durationSeconds(out)).toBeCloseTo(16, 0);
  }, 120_000);

  it('takes JPEG frames and a thumbnail', async () => {
    const frames = await media.frames(a, [1, 3, 6]);
    expect(frames).toHaveLength(3);
    for (const f of frames) expect([f[0], f[1]]).toEqual([0xff, 0xd8]);
    const thumb = await media.thumbnail(a, 4);
    expect([thumb[0], thumb[1]]).toEqual([0xff, 0xd8]);
  }, 60_000);

  it('fails clearly when asked for a frame past the end', async () => {
    await expect(media.frames(a, [30])).rejects.toThrow(/no frame at 30 s/);
  });

  it('fails clearly on bytes that are not a video', async () => {
    await expect(media.durationSeconds(new TextEncoder().encode('not a video'))).rejects.toThrow();
  });
});
