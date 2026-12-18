/**
 * KIE adapter. Everything goes through the market jobs API
 * (`/api/v1/jobs/createTask`, polled with `/api/v1/jobs/recordInfo`):
 * gpt-image-2 image-to-image, Veo 3.1 Lite image-to-video, and Veo 3.1 extend
 * (docs/decisions/0029). Fixtures in test/fixtures/kie-*.json check the parsing.
 */
import { KIE } from '@sms/config';
import { ProviderError, looksLikeContentPolicy, type ProviderErrorKind } from './errors';
import { redactUrls, requestJson, type FetchFn } from './http';
import type { CreditBalance, ImageGenerator, Submitted, TaskRef, TaskStatus, VideoGenerator } from './types';

export type KieOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchFn;
  imageModel?: string;
};

type Envelope = { code?: unknown; msg?: unknown; message?: unknown; data?: unknown };

/** KIE puts its own status code in the body, often with HTTP 200. */
export function kindForKieCode(code: number, msg: string): ProviderErrorKind {
  if (looksLikeContentPolicy(msg)) return 'content_policy';
  switch (code) {
    case 401:
    case 403:
      return 'unauthorized';
    case 402:
      return 'insufficient_balance';
    case 429:
      return 'rate_limited';
    case 455:
    case 500:
    case 503:
      return 'unavailable';
    case 501:
      return 'generation_failed';
    default:
      return code >= 500 ? 'unavailable' : 'invalid_request';
  }
}

function asEnvelope(body: unknown): Envelope {
  return body && typeof body === 'object' ? (body as Envelope) : {};
}

function messageOf(env: Envelope): string {
  const m = env.msg ?? env.message;
  return typeof m === 'string' ? m : '';
}

/** Read `{ code: 200, data: { taskId } }` from a create-task answer. */
export function parseSubmit(body: unknown): string {
  const env = asEnvelope(body);
  const code = typeof env.code === 'number' ? env.code : Number(env.code);
  if (code !== 200) {
    const msg = messageOf(env);
    // KIE answered with an error code, so the task was not created.
    throw new ProviderError('kie', kindForKieCode(code, msg), `code ${code}: ${msg}`, { raw: body });
  }
  const data = env.data as { taskId?: unknown } | undefined;
  if (!data || typeof data.taskId !== 'string' || !data.taskId) {
    throw new ProviderError('kie', 'bad_response', 'no data.taskId in the answer', {
      raw: body,
      // The task may exist even though we cannot read its ID.
      maybeAccepted: true,
    });
  }
  return data.taskId;
}

function checkPollEnvelope(body: unknown): Record<string, unknown> {
  const env = asEnvelope(body);
  const code = typeof env.code === 'number' ? env.code : Number(env.code);
  if (code !== 200) {
    const msg = messageOf(env);
    throw new ProviderError('kie', kindForKieCode(code, msg), `poll code ${code}: ${msg}`, { raw: body });
  }
  if (!env.data || typeof env.data !== 'object') {
    throw new ProviderError('kie', 'bad_response', 'poll answer has no data', { raw: body });
  }
  return env.data as Record<string, unknown>;
}

/**
 * Result URLs from a `resultJson`, a JSON string. Images use `{ resultUrls }`.
 * Veo 3.1 may use `{ resultUrls }` or `{ data: { result_urls, origin_urls } }`
 * (result_urls is the chosen resolution, origin_urls the 720p original).
 */
export function urlsFrom(value: unknown): string[] {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (Array.isArray(v)) return v.filter((u): u is string => typeof u === 'string' && u.length > 0);
  if (!v || typeof v !== 'object') return [];
  const o = v as Record<string, unknown>;
  for (const key of ['resultUrls', 'result_urls', 'data', 'origin_urls']) {
    const urls = urlsFrom(o[key]);
    if (urls.length > 0) return urls;
  }
  return [];
}

function failed(message: string, raw: unknown, codeHint?: unknown): TaskStatus {
  const contentPolicy = looksLikeContentPolicy(message);
  const code = Number(codeHint);
  // 4xx-style failure codes mean the input was refused; retrying the same input will not help.
  const inputRefused = Number.isFinite(code) && code >= 400 && code < 500;
  return {
    state: 'failed',
    contentPolicy,
    retryable: !contentPolicy && !inputRefused,
    message: message || 'task failed with no message',
    raw,
  };
}

/** Market jobs `recordInfo`: `data.state` is waiting | queuing | generating | success | fail. */
export function parseJobRecord(body: unknown): TaskStatus {
  const data = checkPollEnvelope(body);
  const state = String(data.state ?? '');
  if (state === 'success') {
    const urls = urlsFrom(data.resultJson);
    if (urls.length === 0) return failed('task succeeded but returned no result URL', body);
    return { state: 'succeeded', urls, raw: body };
  }
  if (state === 'fail') {
    return failed(String(data.failMsg ?? ''), body, data.failCode);
  }
  return { state: 'pending', raw: body };
}

/**
 * The answer of `GET /api/v1/chat/credit`: `{ code: 200, data: <credits> }`
 * (KIE Common API, "Get Remaining Credits").
 */
export function parseCredits(body: unknown): number {
  const env = asEnvelope(body);
  const code = typeof env.code === 'number' ? env.code : Number(env.code);
  if (code !== 200) {
    const msg = messageOf(env);
    throw new ProviderError('kie', kindForKieCode(code, msg), `credit code ${code}: ${msg}`, { raw: body });
  }
  const credits =
    typeof env.data === 'number'
      ? env.data
      : typeof env.data === 'string' && env.data.trim() !== ''
        ? Number(env.data)
        : NaN;
  if (!Number.isFinite(credits)) {
    throw new ProviderError('kie', 'bad_response', 'credit answer has no number in data', { raw: body });
  }
  return credits;
}

/** One client for images and videos: both are market jobs, polled the same way. */
export class KieClient implements CreditBalance {
  private readonly baseUrl: string;
  private readonly imageModel: string;

  constructor(private readonly opts: KieOptions) {
    this.baseUrl = opts.baseUrl ?? KIE.baseUrl;
    this.imageModel = opts.imageModel ?? KIE.imageModel;
  }

  private headers() {
    return { authorization: `Bearer ${this.opts.apiKey}` };
  }

  private async createTask(request: Record<string, unknown>): Promise<Submitted> {
    const res = await requestJson(
      `${this.baseUrl}/api/v1/jobs/createTask`,
      { method: 'POST', headers: this.headers(), body: request },
      { provider: 'kie', fetch: this.opts.fetch, timeoutMs: 60_000 },
    );
    const taskId = parseSubmit(res.body);
    return { provider: 'kie', taskId, request: redactUrls(request), response: res.body };
  }

  async poll(t: TaskRef): Promise<TaskStatus> {
    const res = await requestJson(
      `${this.baseUrl}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(t.taskId)}`,
      { method: 'GET', headers: this.headers() },
      { provider: 'kie', fetch: this.opts.fetch, timeoutMs: 30_000 },
    );
    return parseJobRecord(res.body);
  }

  /** The account's remaining credits. */
  async credits(): Promise<number> {
    const res = await requestJson(
      `${this.baseUrl}/api/v1/chat/credit`,
      { method: 'GET', headers: this.headers() },
      { provider: 'kie', fetch: this.opts.fetch, timeoutMs: 10_000 },
    );
    return parseCredits(res.body);
  }

  // ---- ImageGenerator

  generate(i: { prompt: string; referenceUrls: string[]; callbackUrl?: string }): Promise<Submitted> {
    return this.createTask({
      model: this.imageModel,
      ...(i.callbackUrl ? { callBackUrl: i.callbackUrl } : {}),
      input: {
        prompt: i.prompt,
        input_urls: i.referenceUrls,
        aspect_ratio: KIE.aspect,
      },
    });
  }

  // ---- VideoGenerator

  /** Veo 3.1 Lite: the image is the first frame of an 8 s vertical clip. */
  start(i: { prompt: string; imageUrl: string; callbackUrl?: string }): Promise<Submitted> {
    return this.createTask({
      model: KIE.videoModel,
      ...(i.callbackUrl ? { callBackUrl: i.callbackUrl } : {}),
      input: {
        prompt: i.prompt,
        model: KIE.videoTier,
        image_urls: [i.imageUrl],
        generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO',
        aspect_ratio: KIE.aspect,
        resolution: KIE.videoResolution,
        duration: 8,
        enable_translation: true,
      },
    });
  }

  /** Continues a Veo 3.1 task from its last frame. The result is only the new clip (docs/decisions/0006). */
  extend(i: { taskId: string; prompt: string; callbackUrl?: string }): Promise<Submitted> {
    return this.createTask({
      model: KIE.extendModel,
      ...(i.callbackUrl ? { callBackUrl: i.callbackUrl } : {}),
      input: { task_id: i.taskId, prompt: i.prompt, model: KIE.extendTier },
    });
  }

  get images(): ImageGenerator {
    return { generate: (i) => this.generate(i), poll: (t) => this.poll(t) };
  }

  get videos(): VideoGenerator {
    return {
      start: (i) => this.start(i),
      extend: (i) => this.extend(i),
      poll: (t) => this.poll(t),
    };
  }
}
