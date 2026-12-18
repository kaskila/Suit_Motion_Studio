import type { Db } from '@sms/db';
import type {
  AdminAlerts,
  FileStore,
  ImageGenerator,
  LlmClient,
  Logger,
  Mailer,
  Messenger,
  VideoGenerator,
} from '@sms/providers';

/**
 * The queue as the pipeline sees it. The worker implements it with pg-boss;
 * tests use an in-memory queue with a fake clock.
 */
export interface JobQueue {
  /** Ask for the job to be advanced, now or after a delay. Repeats are harmless. */
  advance(jobId: string, delaySeconds?: number): Promise<void>;
}

/** ffmpeg work. The worker runs real ffmpeg; tests use a fake. */
export interface MediaTools {
  /**
   * Join clips in order into one H.264 MP4 (docs/02-pipeline.md, Merge and audio).
   * With `music`, the clips' own audio is dropped and the track plays under the
   * whole video, fading out over the last second. With `music: null`, the clips'
   * audio is kept with a short crossfade at each join.
   */
  mergeClips(clips: Uint8Array[], music: Uint8Array | null): Promise<Uint8Array>;
  /** One JPEG per requested second. */
  frames(video: Uint8Array, seconds: readonly number[]): Promise<Uint8Array[]>;
  thumbnail(video: Uint8Array, second: number): Promise<Uint8Array>;
  durationSeconds(video: Uint8Array): Promise<number>;
}

/** The 3D-photo loop made from one image (docs/decisions/0034). */
export type ParallaxLoop = {
  /** Seamless H.264 loop, full size. */
  video: Uint8Array;
  /** The same loop, small, for websites and email. */
  gif: Uint8Array;
  /** Numbers worth keeping on the step: sizes, timings, the depth threshold. */
  details: Record<string, unknown>;
};

/** Depth model plus ffmpeg. The worker runs the real thing; tests use a fake. */
export interface ParallaxMaker {
  make(image: Uint8Array): Promise<ParallaxLoop>;
}

export type MusicTrack = { id: string; title: string; bytes: Uint8Array };

/** Licensed music, picked by suit type (docs/decisions/0008). */
export interface MusicLibrary {
  /** A track for this suit type, or null when the library is empty. */
  pick(suitType: string, seed: string): Promise<MusicTrack | null>;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export type PipelineDeps = {
  db: Db;
  images: ImageGenerator;
  videos: VideoGenerator;
  llm: LlmClient;
  files: FileStore;
  media: MediaTools;
  parallax: ParallaxMaker;
  music: MusicLibrary;
  mailer: Mailer;
  /** Telegram delivery, for jobs whose options name a chat. */
  messenger: Messenger;
  alerts: AdminAlerts;
  queue: JobQueue;
  clock: Clock;
  log: Logger;
  /**
   * Base URL of the KIE callback endpoint, or undefined to rely on polling
   * (a laptop KIE cannot reach). The step's token is appended.
   */
  callbackBaseUrl?: string;
  /** Reads and saves the KIE balance after paid steps; absent in most tests (docs/decisions/0039). */
  kieBalance?: { refresh(opts?: { force?: boolean }): Promise<unknown> };
};
