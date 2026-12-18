/**
 * The free 3D-photo loop on photo jobs (docs/decisions/0034).
 *
 * 1. Depth: Depth Anything V2 Small estimates how near each pixel is
 *    (parallax-depth.mjs, in a child process).
 * 2. Layers: the model and anything as near (the depth threshold) become a
 *    still foreground. Behind it, the hole is filled from the surrounding
 *    background, which is usually out of focus anyway.
 * 3. Motion: each frame is computed here with sub-pixel (bilinear) sampling:
 *    only the background moves, more the farther away it is, on a small
 *    ellipse that ends where it starts. The whole frame is zoomed in a little,
 *    always by the same amount. The foreground is laid on top unchanged, so the
 *    suit and the face stay exactly as image QA approved them and are the same
 *    in every frame. ffmpeg only encodes the frames.
 *
 * The first version moved pixels with ffmpeg's displace filter, which works in
 * whole pixels; at the slower speed the owner asked for, that showed as
 * stepping. Rendering it at double size fixed the stepping but took 280 s.
 *
 * The GIF used to blur the face (docs/decisions/0036): it was 320 px wide, its
 * 256 colours were chosen from the moving background only, and a slow zoom
 * moved the face in every frame. Now the face is still, the palette comes from
 * the whole frame, and ordered dithering keeps skin smooth.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS_FOLDER, PARALLAX } from '@sms/config';
import type { ParallaxLoop, ParallaxMaker } from '@sms/pipeline';
import sharp from 'sharp';
import { FfmpegError } from './ffmpeg';

export type ParallaxOptions = {
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Where the depth model is kept. Defaults to `.data/models` at the repository root. */
  modelCacheDir?: string;
  /** Kill a stuck depth run or ffmpeg after this long. */
  timeoutMs?: number;
  /** Replaces the depth model, for tests: write a depth PNG for the input image. */
  estimateDepth?: (inputPng: string, outputPng: string) => Promise<void>;
};

const DEPTH_SCRIPT = fileURLToPath(new URL('./parallax-depth.mjs', import.meta.url));

/** The worker runs from apps/worker; the models folder is at the repository root. */
export const DEFAULT_MODEL_CACHE = resolve(process.cwd(), '../..', MODELS_FOLDER);

export class DepthParallax implements ParallaxMaker {
  private readonly ffmpeg: string;
  private readonly cacheDir: string;
  private readonly timeoutMs: number;
  private readonly depthOverride: ParallaxOptions['estimateDepth'];

  constructor(options: ParallaxOptions = {}) {
    this.ffmpeg = options.ffmpegPath ?? 'ffmpeg';
    this.cacheDir = options.modelCacheDir ?? DEFAULT_MODEL_CACHE;
    this.timeoutMs = options.timeoutMs ?? 300_000;
    this.depthOverride = options.estimateDepth;
  }

  async make(image: Uint8Array): Promise<ParallaxLoop> {
    const dir = await mkdtemp(join(tmpdir(), 'sms-parallax-'));
    try {
      const { width: W, height: H } = await writeSource(image, join(dir, 'src.png'));

      const t0 = Date.now();
      await this.estimateDepth(join(dir, 'src.png'), join(dir, 'depth.png'));
      const depthMs = Date.now() - t0;

      const rgb = await sharp(join(dir, 'src.png')).removeAlpha().raw().toBuffer();
      const depth = await sharp(join(dir, 'depth.png'))
        .resize(W, H, { fit: 'fill' })
        .greyscale()
        .blur(1.5)
        .extractChannel(0)
        .raw()
        .toBuffer();
      const threshold = depthThreshold(depth);
      const layers = await buildLayers(rgb, depth, W, H, threshold);

      const t1 = Date.now();
      const amplitudePx = Math.round(PARALLAX.amplitude * W);
      await this.encode(join(dir, 'loop.mp4'), layers, W, H, amplitudePx, threshold);
      await this.runFfmpeg(gifArgs(join(dir, 'loop.mp4'), join(dir, 'loop.gif')));
      const renderMs = Date.now() - t1;

      const [video, gif] = await Promise.all([
        readFile(join(dir, 'loop.mp4')),
        readFile(join(dir, 'loop.gif')),
      ]);
      return {
        video: new Uint8Array(video),
        gif: new Uint8Array(gif),
        details: {
          width: W,
          height: H,
          threshold,
          foregroundShare: Math.round(layers.foregroundShare * 1000) / 1000,
          amplitudePx,
          seconds: PARALLAX.seconds,
          depthMs,
          renderMs,
          videoBytes: video.byteLength,
          gifBytes: gif.byteLength,
        },
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Downloads the depth model now, e.g. while building the Docker image. */
  prefetch(): Promise<void> {
    return this.runNode([DEPTH_SCRIPT, PARALLAX.depthModel, this.cacheDir, '--prefetch']);
  }

  private estimateDepth(input: string, output: string): Promise<void> {
    if (this.depthOverride) return this.depthOverride(input, output);
    return this.runNode([DEPTH_SCRIPT, PARALLAX.depthModel, this.cacheDir, input, output]);
  }

  /** Computes every frame and pipes it to ffmpeg as raw RGB, which encodes the MP4. */
  private encode(out: string, layers: Layers, W: number, H: number, amp: number, thr: number): Promise<void> {
    const { seconds, fps } = PARALLAX;
    const total = Math.round(seconds * fps);
    return new Promise((done, fail) => {
      const ff = spawn(this.ffmpeg, [
        '-v',
        'error',
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${W}x${H}`,
        '-r',
        String(fps),
        '-i',
        'pipe:0',
        '-c:v',
        'libx264',
        '-preset',
        'slow',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        out,
      ]);
      let stderr = '';
      ff.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      const timer = setTimeout(() => ff.kill('SIGKILL'), this.timeoutMs);
      ff.on('error', (e) => {
        clearTimeout(timer);
        fail(e);
      });
      ff.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) done();
        else fail(new FfmpegError(`ffmpeg failed encoding the loop: ${stderr.trim().slice(-500)}`, stderr));
      });
      ff.stdin.on('error', () => {}); // reported through 'close'

      void (async () => {
        const frame = Buffer.alloc(W * H * 3);
        for (let f = 0; f < total; f++) {
          renderFrame(layers, W, H, amp, thr, f / fps, frame);
          // A copy per write: the buffer is reused for the next frame.
          if (!ff.stdin.write(Buffer.from(frame))) {
            await new Promise<void>((r) => ff.stdin.once('drain', () => r()));
          }
        }
        ff.stdin.end();
      })().catch((e: unknown) => {
        ff.kill('SIGKILL');
        fail(e);
      });
    });
  }

  private runFfmpeg(args: string[]): Promise<void> {
    return run(this.ffmpeg, ['-v', 'error', '-y', ...args], this.timeoutMs);
  }

  private runNode(args: string[]): Promise<void> {
    return run(process.execPath, args, this.timeoutMs);
  }
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((done, fail) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error) {
        const tail = String(stderr).trim().split('\n').slice(-5).join('\n');
        fail(new FfmpegError(`${cmd.split(/[\\/]/).pop()} failed: ${tail || error.message}`, String(stderr)));
      } else done();
    });
  });
}

/**
 * Writes the image as PNG, scaled to at most PARALLAX.maxWidth and to even
 * sides (H.264 needs them). EXIF rotation is applied first.
 */
async function writeSource(image: Uint8Array, path: string): Promise<{ width: number; height: number }> {
  const oriented = sharp(image).rotate();
  const meta = await sharp(await oriented.toBuffer()).metadata();
  if (!meta.width || !meta.height) throw new Error('parallax: the image has no size');
  const width = even(Math.min(PARALLAX.maxWidth, meta.width));
  const height = even(Math.round((meta.height * width) / meta.width));
  await sharp(image).rotate().resize(width, height, { fit: 'fill' }).removeAlpha().png().toFile(path);
  const written = await stat(path);
  if (written.size === 0) throw new Error('parallax: could not write the image');
  return { width, height };
}

function even(n: number): number {
  return Math.max(2, n - (n % 2));
}

/**
 * The depth that separates the model from the background. Otsu's method finds
 * the value that best splits the depth histogram in two; the threshold is then
 * moved part of the way towards the typical depth of the near group, so the
 * cut runs close around the person rather than through the floor in front of
 * the background. Kept within bounds so a flat picture still gets a usable split.
 */
export function depthThreshold(depth: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of depth) hist[v]!++;
  const total = depth.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i]!;
  let sumLow = 0;
  let countLow = 0;
  let best = 0;
  let otsu = 128;
  let nearMean = 192;
  for (let t = 0; t < 256; t++) {
    countLow += hist[t]!;
    if (countLow === 0) continue;
    const countHigh = total - countLow;
    if (countHigh === 0) break;
    sumLow += t * hist[t]!;
    const meanLow = sumLow / countLow;
    const meanHigh = (sumAll - sumLow) / countHigh;
    const between = countLow * countHigh * (meanLow - meanHigh) ** 2;
    if (between > best) {
      best = between;
      otsu = t;
      nearMean = meanHigh;
    }
  }
  const t = otsu + THRESHOLD_TOWARDS_NEAR * (nearMean - otsu);
  return Math.round(Math.min(200, Math.max(90, t)));
}

/** How far the threshold moves from Otsu's split towards the near group's mean (tuned on real photos). */
const THRESHOLD_TOWARDS_NEAR = 0.45;

export type Layers = {
  /** RGBA: the image, with alpha 255 where it is foreground. */
  fg: Buffer;
  /** RGB: the background with the foreground filled in. */
  bg: Buffer;
  /** Depth of the filled background, to move it by. */
  bgDepth: Buffer;
  foregroundShare: number;
};

/** Depth units either side of the threshold over which the foreground fades in. */
const FEATHER = 14;

export async function buildLayers(
  rgb: Buffer,
  depth: Buffer,
  W: number,
  H: number,
  threshold: number,
): Promise<Layers> {
  const N = W * H;
  const alpha = Buffer.alloc(N);
  let fgCount = 0;
  for (let i = 0; i < N; i++) {
    const t = Math.min(1, Math.max(0, (depth[i]! - (threshold - FEATHER)) / (2 * FEATHER)));
    alpha[i] = Math.round(255 * t * t * (3 - 2 * t));
    if (alpha[i]! > 128) fgCount++;
  }

  // sharp returns 3 channels after blurring a 1-channel image unless told otherwise.
  const blur = async (buf: Buffer, channels: 1 | 3, sigma: number) => {
    let p = sharp(buf, { raw: { width: W, height: H, channels } }).blur(sigma);
    if (channels === 1) p = p.extractChannel(0);
    return p.raw().toBuffer();
  };

  // The hole: the foreground grown by about 15 px, so the model's edge never
  // ends up in the background plate.
  const grown = await blur(Buffer.from(alpha.map((a) => (a > 8 ? 255 : 0))), 1, 12);
  const hole = new Uint8Array(N);
  for (let i = 0; i < N; i++) hole[i] = grown[i]! > 4 ? 1 : 0;

  // Normalised convolution at growing scales: each hole pixel takes the
  // average of the known background around it, from the nearest scale that has some.
  const fill = async (src: Buffer, channels: 1 | 3): Promise<Buffer> => {
    const known = Buffer.alloc(N);
    const premultiplied = Buffer.alloc(N * channels);
    for (let i = 0; i < N; i++) {
      if (hole[i]) continue;
      known[i] = 255;
      for (let c = 0; c < channels; c++) premultiplied[i * channels + c] = src[i * channels + c]!;
    }
    const out = Buffer.from(src);
    const done = Uint8Array.from(hole, (h) => 1 - h);
    for (const sigma of [6, 16, 40, 100, 250]) {
      const pb = await blur(premultiplied, channels, sigma);
      const wb = await blur(known, 1, sigma);
      for (let i = 0; i < N; i++) {
        if (done[i] || wb[i]! < 40) continue;
        for (let c = 0; c < channels; c++) {
          out[i * channels + c] = Math.min(255, Math.round((pb[i * channels + c]! * 255) / wb[i]!));
        }
        done[i] = 1;
      }
    }
    // Smooth the patchwork inside the hole only.
    const soft = await blur(out, channels, 10);
    for (let i = 0; i < N; i++) {
      if (!hole[i]) continue;
      for (let c = 0; c < channels; c++) out[i * channels + c] = soft[i * channels + c]!;
    }
    return out;
  };

  const fg = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) {
    fg[i * 4] = rgb[i * 3]!;
    fg[i * 4 + 1] = rgb[i * 3 + 1]!;
    fg[i * 4 + 2] = rgb[i * 3 + 2]!;
    fg[i * 4 + 3] = alpha[i]!;
  }
  return { fg, bg: await fill(rgb, 3), bgDepth: await fill(depth, 1), foregroundShare: fgCount / N };
}

/** ffmpeg arguments for the GIF: smaller, fewer frames, its own colour palette. */
function gifArgs(mp4: string, gif: string): string[] {
  const { width, fps } = PARALLAX.gif;
  return [
    '-i',
    mp4,
    '-filter_complex',
    `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];` +
      // Palette from the whole frame, so the still face gets its share of the
      // 256 colours; a fixed (Bayer) dither pattern, so skin is not speckled;
      // only the changed rectangle is stored per frame.
      `[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
    gif,
  ];
}

/**
 * One frame of the loop at time `t`, written into `out` (RGB).
 *
 * Each output pixel looks up where it came from: first through the fixed zoom
 * (about the centre), then, for the background only, through the depth shift.
 * Both lookups are bilinear, so movement happens in fractions of a pixel.
 * The foreground is sampled without any shift and blended over by its alpha.
 */
export function renderFrame(
  layers: Layers,
  W: number,
  H: number,
  amp: number,
  thr: number,
  t: number,
  out: Buffer,
): void {
  const { seconds, vertical, zoom } = PARALLAX;
  const phase = (2 * Math.PI * t) / seconds;
  const sx = (amp * Math.sin(phase)) / 255;
  const sy = (amp * vertical * Math.cos(phase)) / 255;
  const inv = 1 / zoom;
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const { fg, bg, bgDepth } = layers;
  const maxX = W - 1;
  const maxY = H - 1;

  for (let y = 0; y < H; y++) {
    const v = cy + (y - cy) * inv;
    for (let x = 0; x < W; x++) {
      const u = cx + (x - cx) * inv;

      // Depth at (u, v), bilinear.
      const x0 = u < 0 ? 0 : u > maxX ? maxX : u;
      const y0 = v < 0 ? 0 : v > maxY ? maxY : v;
      const ix = Math.min(maxX - 1, x0 | 0);
      const iy = Math.min(maxY - 1, y0 | 0);
      const fx = x0 - ix;
      const fy = y0 - iy;
      const i00 = iy * W + ix;
      const d =
        (bgDepth[i00]! * (1 - fx) + bgDepth[i00 + 1]! * fx) * (1 - fy) +
        (bgDepth[i00 + W]! * (1 - fx) + bgDepth[i00 + W + 1]! * fx) * fy;

      // Background, shifted by depth, bilinear.
      const k = d - thr;
      let bu = u + k * sx;
      let bv = v + k * sy;
      bu = bu < 0 ? 0 : bu > maxX ? maxX : bu;
      bv = bv < 0 ? 0 : bv > maxY ? maxY : bv;
      const jx = Math.min(maxX - 1, bu | 0);
      const jy = Math.min(maxY - 1, bv | 0);
      const gx = bu - jx;
      const gy = bv - jy;
      const j00 = (jy * W + jx) * 3;
      const j10 = j00 + 3;
      const j01 = j00 + W * 3;
      const j11 = j01 + 3;
      const w00 = (1 - gx) * (1 - gy);
      const w10 = gx * (1 - gy);
      const w01 = (1 - gx) * gy;
      const w11 = gx * gy;

      // Foreground at (u, v), bilinear, with its alpha.
      const f00 = i00 * 4;
      const f10 = f00 + 4;
      const f01 = f00 + W * 4;
      const f11 = f01 + 4;
      const a00 = (1 - fx) * (1 - fy);
      const a10 = fx * (1 - fy);
      const a01 = (1 - fx) * fy;
      const a11 = fx * fy;
      const alpha = (fg[f00 + 3]! * a00 + fg[f10 + 3]! * a10 + fg[f01 + 3]! * a01 + fg[f11 + 3]! * a11) / 255;

      const o = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) {
        const back = bg[j00 + c]! * w00 + bg[j10 + c]! * w10 + bg[j01 + c]! * w01 + bg[j11 + c]! * w11;
        if (alpha <= 0) {
          out[o + c] = back + 0.5;
          continue;
        }
        const front = fg[f00 + c]! * a00 + fg[f10 + c]! * a10 + fg[f01 + c]! * a01 + fg[f11 + c]! * a11;
        out[o + c] = front * alpha + back * (1 - alpha) + 0.5;
      }
    }
  }
}
