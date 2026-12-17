/**
 * Fakes for the parts the pipeline owns (media, music, queue) and default
 * fake model answers. Used by tests and by the worker with FAKE_PROVIDERS=1.
 */
import type { FakeLlmHandler, LlmPurpose } from '@sms/providers';
import type {
  Clock,
  JobQueue,
  MediaTools,
  MusicLibrary,
  MusicTrack,
  ParallaxLoop,
  ParallaxMaker,
} from './deps';
import type { CaptionsAnswer, JudgeAnswer, SuitSpec } from './schemas';

export const FAKE_SUIT_SPEC: SuitSpec = {
  garment: 'two-piece suit',
  colour: 'navy blue',
  shade: 'deep navy',
  pattern: 'solid',
  fabric: 'matte wool',
  lapel: { style: 'notch', width: 'medium' },
  buttons: { count: 2, breasted: 'single', colour: 'black' },
  pockets: 'flap pockets and a chest welt pocket',
  vents: 'double',
  fit: 'slim',
  trousers: 'slim navy trousers',
  extras: ['white shirt'],
  personVisible: false,
  summary: 'A slim navy two-piece suit with notch lapels and two buttons.',
};

export const PASSING_JUDGE: JudgeAnswer = {
  colour: 9,
  pattern: 9,
  lapel: 9,
  buttons: 9,
  fit: 8,
  defects: 9,
  mismatches: [],
  correction: '',
};

export const FAILING_JUDGE: JudgeAnswer = {
  colour: 5,
  pattern: 7,
  lapel: 4,
  buttons: 6,
  fit: 7,
  defects: 8,
  mismatches: ['lapel is peak, original is notch', 'suit is lighter blue than the original'],
  correction: 'Use notch lapels and the deep navy shade of the original.',
};

export const FAKE_CAPTIONS: CaptionsAnswer = {
  captions: [
    { platform: 'Facebook', caption: 'Deep navy, sharp lines. #SuitStyle' },
    { platform: 'Instagram', caption: 'Navy, done right. #MensStyle #SuitStyle #Tailoring #Navy #Gentleman' },
    { platform: 'TikTok', caption: 'This is how navy should fit. #SuitStyle #MensFashion #Navy' },
    { platform: 'LinkedIn', caption: 'Presence starts with a well-cut navy suit.' },
    { platform: 'YouTube Shorts', caption: 'The navy suit, done right. #SuitStyle #MensFashion #Navy' },
  ],
};

/** Answers that make a job pass every step. */
export function fakeLlmAnswers(): Partial<Record<LlmPurpose, FakeLlmHandler>> {
  return {
    suit_analysis: () => FAKE_SUIT_SPEC,
    image_prompt: () => 'A real man in a slim navy suit walking on a city street, full body, natural light.',
    image_judge: () => PASSING_JUDGE,
    video_segment_1: () => 'The man walks slowly forward, camera tracking alongside.',
    video_extension: () => 'He slows to a composed stop; the camera settles.',
    captions: () => FAKE_CAPTIONS,
  };
}

/**
 * Pretends to be ffmpeg: joins bytes. A merged video reports `durationResult`;
 * any other file (the extend clip) reports `extendSeconds`. Veo 3.1's extend
 * returns the whole 16 s video (docs/decisions/0006); set 8 for a provider that
 * returns only the new part.
 */
export class FakeMedia implements MediaTools {
  readonly merges: { clips: number; withMusic: boolean }[] = [];
  durationResult = 16;
  extendSeconds = 16;
  private readonly merged = new WeakSet<Uint8Array>();

  async mergeClips(clips: Uint8Array[], music: Uint8Array | null): Promise<Uint8Array> {
    this.merges.push({ clips: clips.length, withMusic: music !== null });
    const parts = [...clips, music ?? new Uint8Array()];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.byteLength;
    }
    this.merged.add(out);
    return out;
  }
  async frames(_video: Uint8Array, seconds: readonly number[]): Promise<Uint8Array[]> {
    return seconds.map((s) => new TextEncoder().encode(`frame@${s}`));
  }
  async thumbnail(): Promise<Uint8Array> {
    return new TextEncoder().encode('thumb');
  }
  async durationSeconds(video: Uint8Array): Promise<number> {
    return this.merged.has(video) ? this.durationResult : this.extendSeconds;
  }
}

/** Records each call; set `fail` to make the next calls throw. */
export class FakeParallax implements ParallaxMaker {
  readonly made: number[] = [];
  fail: Error | null = null;
  async make(image: Uint8Array): Promise<ParallaxLoop> {
    if (this.fail) throw this.fail;
    this.made.push(image.byteLength);
    return {
      video: new TextEncoder().encode('parallax-video'),
      gif: new TextEncoder().encode('parallax-gif'),
      details: { fake: true },
    };
  }
}

export class FakeMusic implements MusicLibrary {
  constructor(
    private readonly tracks: MusicTrack[] = [
      { id: 'fake-track', title: 'Fake', bytes: new Uint8Array([1, 2, 3]) },
    ],
  ) {}
  async pick(): Promise<MusicTrack | null> {
    return this.tracks[0] ?? null;
  }
}

export class FakeClock implements Clock {
  constructor(private t = new Date('2026-12-15T09:00:00Z')) {}
  now(): Date {
    return new Date(this.t);
  }
  set(d: Date) {
    this.t = new Date(d);
  }
  advance(seconds: number) {
    this.t = new Date(this.t.getTime() + seconds * 1000);
  }
}

/**
 * An in-memory queue that runs with a fake clock: `drain` jumps the clock to
 * each message's time and runs it, so a 16-minute video job takes milliseconds.
 * At most one message per job waits at a time (like pg-boss singleton keys).
 */
export class TestQueue implements JobQueue {
  private pending = new Map<string, Date>();
  runs = 0;

  constructor(private readonly clock: FakeClock) {}

  async advance(jobId: string, delaySeconds = 0): Promise<void> {
    const at = new Date(this.clock.now().getTime() + delaySeconds * 1000);
    const existing = this.pending.get(jobId);
    if (!existing || at < existing) this.pending.set(jobId, at);
  }

  get size(): number {
    return this.pending.size;
  }

  /** Run messages in time order until none are left (or `maxRuns` is reached). */
  async drain(handler: (jobId: string) => Promise<void>, maxRuns = 500): Promise<void> {
    let n = 0;
    while (this.pending.size > 0) {
      if (++n > maxRuns)
        throw new Error(`TestQueue: more than ${maxRuns} runs, the job seems stuck in a loop`);
      const [jobId, at] = [...this.pending.entries()].sort((a, b) => a[1].getTime() - b[1].getTime())[0]!;
      this.pending.delete(jobId);
      if (at > this.clock.now()) this.clock.set(at);
      this.runs++;
      await handler(jobId);
    }
  }
}
