/**
 * Real ffmpeg work for the merge and video_qa steps (docs/02-pipeline.md,
 * Merge and audio). Every call works in its own temporary folder, which is
 * removed afterwards, so parallel jobs cannot see each other's files.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MediaTools } from '@sms/pipeline';

export type FfmpegOptions = {
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Kill ffmpeg after this long. The merge step's lease is 360 s. */
  timeoutMs?: number;
};

type Probe = {
  durationSeconds: number;
  width: number;
  height: number;
  fps: string;
  hasAudio: boolean;
};

export class FfmpegError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'FfmpegError';
  }
}

/** Seconds of crossfade between the two clips' own audio (keepVeoAudio). */
const AUDIO_CROSSFADE_SECONDS = 0.5;
/** Music fades out over the last second. */
const MUSIC_FADE_SECONDS = 1;

export class FfmpegMedia implements MediaTools {
  private readonly ffmpeg: string;
  private readonly ffprobe: string;
  private readonly timeoutMs: number;

  constructor(options: FfmpegOptions = {}) {
    this.ffmpeg = options.ffmpegPath ?? 'ffmpeg';
    this.ffprobe = options.ffprobePath ?? 'ffprobe';
    this.timeoutMs = options.timeoutMs ?? 300_000;
  }

  /** The ffmpeg version line, or null when ffmpeg cannot be run. */
  async version(): Promise<string | null> {
    try {
      const out = await this.run(this.ffmpeg, ['-hide_banner', '-version']);
      return out.split('\n')[0]?.trim() ?? null;
    } catch {
      return null;
    }
  }

  async mergeClips(clips: Uint8Array[], music: Uint8Array | null): Promise<Uint8Array> {
    if (clips.length === 0) throw new Error('mergeClips needs at least one clip');
    return this.inTemp(async (dir) => {
      const inputs = await Promise.all(
        clips.map(async (bytes, i) => {
          const path = join(dir, `clip-${i}.mp4`);
          await writeFile(path, bytes);
          return path;
        }),
      );
      const probes = await Promise.all(inputs.map((p) => this.probe(p)));
      const first = probes[0]!;
      const total = probes.reduce((sum, p) => sum + p.durationSeconds, 0);

      // Every clip is scaled to the first clip's size and frame rate, because
      // the concat filter needs them to match. Veo clips normally already do.
      const videoChains = inputs.map(
        (_, i) =>
          `[${i}:v]scale=${first.width}:${first.height}:force_original_aspect_ratio=decrease,` +
          `pad=${first.width}:${first.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${first.fps},` +
          `setpts=PTS-STARTPTS[v${i}]`,
      );
      const joinVideo = `${inputs.map((_, i) => `[v${i}]`).join('')}concat=n=${inputs.length}:v=1:a=0[v]`;

      const args = ['-hide_banner', '-loglevel', 'error', '-y'];
      for (const p of inputs) args.push('-i', p);
      const filters = [...videoChains, joinVideo];
      let audioMap: string[] = [];

      if (music) {
        // One track under the whole video; looped if it is shorter, faded out at the end.
        const trackPath = join(dir, 'music.audio');
        await writeFile(trackPath, music);
        args.push('-stream_loop', '-1', '-i', trackPath);
        const fadeStart = Math.max(0, total - MUSIC_FADE_SECONDS).toFixed(3);
        filters.push(
          `[${inputs.length}:a]atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,` +
            `afade=t=out:st=${fadeStart}:d=${MUSIC_FADE_SECONDS}[a]`,
        );
        audioMap = ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'];
      } else if (probes.every((p) => p.hasAudio)) {
        // Keep the clips' own audio, crossfaded at each join, padded back to full length.
        let last = '[0:a]';
        for (let i = 1; i < inputs.length; i++) {
          const out = `[ax${i}]`;
          filters.push(`${last}[${i}:a]acrossfade=d=${AUDIO_CROSSFADE_SECONDS}${out}`);
          last = out;
        }
        filters.push(`${last}apad[a]`);
        audioMap = ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'];
      }
      // A clip without audio and no music: the result is silent (no audio stream).

      const out = join(dir, 'final.mp4');
      args.push(
        '-filter_complex',
        filters.join(';'),
        '-map',
        '[v]',
        ...audioMap,
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'medium',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-t',
        total.toFixed(3),
        out,
      );
      await this.run(this.ffmpeg, args);
      return new Uint8Array(await readFile(out));
    });
  }

  async frames(video: Uint8Array, seconds: readonly number[]): Promise<Uint8Array[]> {
    return this.inTemp(async (dir) => {
      const input = join(dir, 'video.mp4');
      await writeFile(input, video);
      const result: Uint8Array[] = [];
      for (const s of seconds) result.push(await this.grab(dir, input, s));
      return result;
    });
  }

  async thumbnail(video: Uint8Array, second: number): Promise<Uint8Array> {
    return this.inTemp(async (dir) => {
      const input = join(dir, 'video.mp4');
      await writeFile(input, video);
      return this.grab(dir, input, second);
    });
  }

  async durationSeconds(video: Uint8Array): Promise<number> {
    return this.inTemp(async (dir) => {
      const input = join(dir, 'video.mp4');
      await writeFile(input, video);
      return (await this.probe(input)).durationSeconds;
    });
  }

  // ------------------------------------------------------------ helpers

  private async grab(dir: string, input: string, second: number): Promise<Uint8Array> {
    const out = join(dir, `frame-${second}.jpg`);
    // -ss before -i seeks fast and is frame-accurate when re-encoding.
    // Past the end, older ffmpeg writes nothing and newer ffmpeg fails: same message either way.
    const noFrame = () => new Error(`no frame at ${second} s (is the video shorter?)`);
    await this.run(this.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-ss',
      String(second),
      '-i',
      input,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      out,
    ]).catch((e: unknown) => {
      if (e instanceof FfmpegError && /no packets|Nothing was written/.test(e.stderr)) throw noFrame();
      throw e;
    });
    const bytes = new Uint8Array(await readFile(out).catch(() => Buffer.alloc(0)));
    if (bytes.byteLength === 0) throw noFrame();
    return bytes;
  }

  private async probe(path: string): Promise<Probe> {
    const out = await this.run(this.ffprobe, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      path,
    ]);
    const data = JSON.parse(out) as {
      format?: { duration?: string };
      streams?: {
        codec_type?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        r_frame_rate?: string;
        duration?: string;
      }[];
    };
    const streams = data.streams ?? [];
    const v = streams.find((s) => s.codec_type === 'video');
    if (!v?.width || !v.height) throw new Error('the file has no video stream');
    const fps = [v.avg_frame_rate, v.r_frame_rate].find((r) => r && r !== '0/0') ?? '24';
    const duration = Number(data.format?.duration ?? v.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('could not read the video duration');
    return {
      durationSeconds: duration,
      width: v.width,
      height: v.height,
      fps,
      hasAudio: streams.some((s) => s.codec_type === 'audio'),
    };
  }

  private async inTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'sms-ffmpeg-'));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private run(file: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        file,
        args,
        { timeout: this.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => {
          if (error) {
            const tail = String(stderr).trim().split('\n').slice(-5).join('\n');
            reject(new FfmpegError(`${file} failed: ${tail || error.message}`, String(stderr)));
          } else {
            resolve(String(stdout));
          }
        },
      );
    });
  }
}
