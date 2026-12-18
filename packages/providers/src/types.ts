import type { z } from 'zod';

/**
 * Interfaces the pipeline depends on. Each has a real adapter (kie.ts,
 * openai.ts, r2.ts, notify.ts) and a fake (fake.ts). See docs/01-architecture.md.
 */

/** Raw provider traffic, kept on the JobStep for debugging (30 days). */
export type Traffic = { request: unknown; response: unknown };

export type TaskRef = { provider: 'kie'; taskId: string };

export type Submitted = TaskRef & Traffic;

export type TaskStatus =
  | { state: 'pending'; raw: unknown }
  | { state: 'succeeded'; urls: string[]; raw: unknown }
  | {
      state: 'failed';
      retryable: boolean;
      contentPolicy: boolean;
      message: string;
      raw: unknown;
    };

export interface ImageGenerator {
  generate(i: { prompt: string; referenceUrls: string[]; callbackUrl?: string }): Promise<Submitted>;
  poll(t: TaskRef): Promise<TaskStatus>;
}

export interface VideoGenerator {
  start(i: { prompt: string; imageUrl: string; callbackUrl?: string }): Promise<Submitted>;
  /** KIE returns only the new 8 seconds (docs/decisions/0006). */
  extend(i: { taskId: string; prompt: string; callbackUrl?: string }): Promise<Submitted>;
  poll(t: TaskRef): Promise<TaskStatus>;
}

/** What each call is for. Fakes answer by purpose; logs and costs are grouped by it. */
export type LlmPurpose =
  'suit_analysis' | 'image_prompt' | 'image_judge' | 'video_segment_1' | 'video_extension' | 'captions';

export type LlmRequest = {
  purpose: LlmPurpose;
  system: string;
  user: string;
  /** Image URLs the model can see, in order. Needs a vision model. */
  images?: string[];
};

export type LlmResult<T> = Traffic & {
  value: T;
  model: string;
  costUsdMicros: number;
};

export interface LlmClient {
  text(i: LlmRequest): Promise<LlmResult<string>>;
  /** Asks for a JSON object and checks it with the schema. A mismatch throws `bad_response`. */
  json<S extends z.ZodType>(i: LlmRequest & { schema: S }): Promise<LlmResult<z.output<S>>>;
}

/** A provider that can say how much credit is left (KIE, docs/decisions/0039). */
export interface CreditBalance {
  credits(): Promise<number>;
}

export type StoredFile = { key: string; bytes: number; mime: string };

export interface FileStore {
  put(key: string, body: Uint8Array, mime: string): Promise<StoredFile>;
  /** Copies a provider output into our storage. Safe to repeat. */
  putFromUrl(key: string, url: string, mimeHint?: string): Promise<StoredFile>;
  get(key: string): Promise<Uint8Array>;
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
  /**
   * A link a browser can PUT one file to, so large uploads skip the web
   * server. The upload must send the same Content-Type.
   */
  signedUploadUrl(key: string, mime: string, ttlSeconds: number): Promise<string>;
  delete(key: string): Promise<void>;
}

export type Mail = { to: string[]; subject: string; text: string; html?: string };

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export interface AdminAlerts {
  send(text: string): Promise<void>;
}

export type OutgoingFile = { bytes: Uint8Array; filename: string; mime: string };

/** Sends finished work to a chat the store chose (Telegram). */
export interface Messenger {
  sendText(chatId: string, text: string): Promise<void>;
  sendPhoto(chatId: string, file: OutgoingFile, caption?: string): Promise<void>;
  sendVideo(chatId: string, file: OutgoingFile, caption?: string): Promise<void>;
}

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}
