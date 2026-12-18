/**
 * The 3D-photo loop (docs/decisions/0034). The depth model is replaced by a
 * depth map drawn in the test, so this runs without the 100 MB download.
 * The render test needs real ffmpeg and is skipped without it.
 */
import { execFileSync } from 'node:child_process';
import { PARALLAX } from '@sms/config';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { FfmpegMedia } from '../src/ffmpeg';
import { DepthParallax, buildLayers, depthThreshold } from '../src/parallax';

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const W = 320;
const H = 480;
/** The "model": a box in the middle of the picture. */
const BOX = { x0: 110, x1: 210, y0: 140, y1: 340 };
const inBox = (x: number, y: number) => x >= BOX.x0 && x < BOX.x1 && y >= BOX.y0 && y < BOX.y1;

/** Striped background (so movement shows) with a checked box in front. */
function scene(): Buffer {
  const rgb = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (inBox(x, y)) {
        const on = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0;
        rgb[i] = on ? 230 : 30;
        rgb[i + 1] = on ? 40 : 200;
        rgb[i + 2] = 60;
      } else {
        // Wide stripes: the two compared frames are about 15 px apart, and narrow
        // stripes would repeat within that and look unchanged.
        const stripe = Math.floor(x / 40) % 2 === 0;
        rgb[i] = stripe ? 250 : 20;
        rgb[i + 1] = stripe ? 250 : 20;
        rgb[i + 2] = 200;
      }
    }
  }
  return rgb;
}

/** Near (220) inside the box, far (40) elsewhere. */
function depthOf(): Buffer {
  const d = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = inBox(x, y) ? 220 : 40;
  return d;
}

describe('depthThreshold', () => {
  it('splits a near group from a far one, leaning towards the near group', () => {
    const t = depthThreshold(depthOf());
    expect(t).toBeGreaterThan(90);
    expect(t).toBeLessThan(220);
  });

  it('stays within bounds for a flat picture', () => {
    const t = depthThreshold(new Uint8Array(1000).fill(5));
    expect(t).toBeGreaterThanOrEqual(90);
    expect(t).toBeLessThanOrEqual(200);
  });
});

describe('buildLayers', () => {
  it('keeps the box as foreground and fills the background behind it', async () => {
    const rgb = scene();
    const layers = await buildLayers(rgb, depthOf(), W, H, depthThreshold(depthOf()));
    const at = (x: number, y: number) => y * W + x;
    // Foreground alpha: opaque in the box, clear far from it.
    expect(layers.fg[at(160, 240) * 4 + 3]).toBe(255);
    expect(layers.fg[at(10, 10) * 4 + 3]).toBe(0);
    expect(layers.foregroundShare).toBeCloseTo((100 * 200) / (W * H), 1);
    // Behind the box, the plate holds background colours (blue 200), not the box (blue 60).
    expect(layers.bg[at(160, 240) * 3 + 2]).toBeGreaterThan(150);
    // Away from the box the plate is the picture unchanged.
    expect(layers.bg[at(10, 10) * 3]).toBe(rgb[at(10, 10) * 3]);
    // The filled depth behind the box is far, like its surroundings.
    expect(layers.bgDepth[at(160, 240)]).toBeLessThan(80);
  });
});

describe.skipIf(!hasFfmpeg())('DepthParallax with real ffmpeg', () => {
  it('moves the background and never the model, in a looping video plus a GIF', async () => {
    const image = await sharp(scene(), { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toBuffer();
    const maker = new DepthParallax({
      estimateDepth: async (_input, output) => {
        await sharp(depthOf(), { raw: { width: W, height: H, channels: 1 } })
          .png()
          .toFile(output);
      },
    });
    const loop = await maker.make(new Uint8Array(image));

    expect(await new FfmpegMedia().durationSeconds(loop.video)).toBeCloseTo(PARALLAX.seconds, 0);
    expect(Buffer.from(loop.gif.subarray(0, 4)).toString('latin1')).toBe('GIF8');
    expect(loop.details).toMatchObject({ width: W, height: H, seconds: PARALLAX.seconds });

    // The zoom never changes, so the box (the "model") must match in any two
    // frames. A quarter and three quarters into the loop the background shifts
    // are opposite, so the background must not.
    const quarter = Math.round((PARALLAX.fps * PARALLAX.seconds) / 4);
    const frames = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'pipe:0',
        '-vf',
        `select='eq(n\\,${quarter})+eq(n\\,${3 * quarter})'`,
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        'pipe:1',
      ],
      { input: Buffer.from(loop.video), maxBuffer: 64 * 1024 * 1024 },
    );
    const a = frames.subarray(0, W * H);
    const b = frames.subarray(W * H, 2 * W * H);
    const meanDiff = (x0: number, x1: number, y0: number, y1: number) => {
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          sum += Math.abs(a[y * W + x]! - b[y * W + x]!);
          n++;
        }
      }
      return sum / n;
    };
    // Inside the box, away from its edges.
    expect(meanDiff(130, 190, 180, 300)).toBeLessThan(3);
    // A background strip at the left.
    expect(meanDiff(10, 80, 50, 430)).toBeGreaterThan(20);
  }, 120_000);
});
