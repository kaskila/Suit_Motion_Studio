/**
 * Claude adapter, the other `LlmClient` next to OpenAI (docs/decisions/0027).
 * Uses Anthropic's official SDK: structured outputs checked by our zod
 * schemas, images passed by URL, and server-side refusal fallbacks.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { PRICES } from '@sms/config';
import type { z } from 'zod';
import { ProviderError } from './errors';
import { kindForStatus, redactUrls, type FetchFn } from './http';
import type { LlmClient, LlmPurpose, LlmRequest, LlmResult, Logger } from './types';

export type AnthropicOptions = {
  /** Leave out to use the SDK's own lookup (ANTHROPIC_API_KEY or an `ant auth login` profile). */
  apiKey?: string;
  visionModel: string;
  textModel: string;
  baseUrl?: string;
  fetch?: FetchFn;
  log?: Logger;
  /** Retries inside the SDK (429, 5xx, connection errors). Tests set 0. */
  maxRetries?: number;
};

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * How hard Claude thinks for each job. Judging and analysing the garment decide
 * whether a store gets the right suit, so they think harder; writing prompts
 * and captions is routine. Claude Opus 5.5 defaults to `medium`, so it is set
 * explicitly either way.
 */
const EFFORT: Record<LlmPurpose, Effort> = {
  suit_analysis: 'high',
  image_judge: 'high',
  image_prompt: 'medium',
  video_segment_1: 'medium',
  video_extension: 'medium',
  captions: 'medium',
};

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

type Usage = { input_tokens?: number | null; output_tokens?: number | null };

export function claudeCostFor(model: string, usage: Usage | undefined): number | null {
  const price = PRICES.anthropicPerMillionTokens[model];
  if (!price || !usage) return null;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0; // thinking tokens are billed as output
  return Math.round((input * price.input + output * price.output) / 1_000_000);
}

export class AnthropicClient implements LlmClient {
  private readonly client: Anthropic;

  constructor(private readonly opts: AnthropicOptions) {
    this.client = new Anthropic({
      ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
      ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
      ...(opts.fetch ? { fetch: opts.fetch as unknown as typeof fetch } : {}),
      maxRetries: opts.maxRetries ?? 2,
      timeout: 300_000,
    });
  }

  async text(i: LlmRequest): Promise<LlmResult<string>> {
    const request = this.request(i);
    const msg = await this.send(i, () => this.client.beta.messages.create(request));
    return this.result(i, request, msg, textOf(msg).trim());
  }

  async json<S extends z.ZodType>(i: LlmRequest & { schema: S }): Promise<LlmResult<z.output<S>>> {
    const base = this.request(i);
    const request = {
      ...base,
      output_config: { ...base.output_config, format: betaZodOutputFormat(i.schema) },
    };
    const msg = await this.send(i, () => this.client.beta.messages.parse(request));
    // Structured outputs make the JSON valid; our schema still has the last word
    // (it holds rules JSON Schema cannot, such as "exactly five captions").
    let parsed: unknown;
    try {
      parsed = JSON.parse(textOf(msg));
    } catch {
      throw new ProviderError('anthropic', 'bad_response', `${i.purpose}: answer is not JSON`, { raw: msg });
    }
    const checked = i.schema.safeParse(parsed);
    if (!checked.success) {
      const problems = checked.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ');
      throw new ProviderError(
        'anthropic',
        'bad_response',
        `${i.purpose}: answer has the wrong shape: ${problems}`,
        {
          raw: msg,
        },
      );
    }
    return this.result(i, request, msg, checked.data as z.output<S>);
  }

  private request(i: LlmRequest) {
    const model = i.images?.length ? this.opts.visionModel : this.opts.textModel;
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(i.images ?? []).map((url): Anthropic.Beta.BetaImageBlockParam => ({
        type: 'image',
        source: { type: 'url', url },
      })),
      { type: 'text', text: i.user },
    ];
    return {
      model,
      max_tokens: 16_000,
      system: i.system,
      messages: [{ role: 'user' as const, content }],
      output_config: { effort: EFFORT[i.purpose] },
      // If the model declines, Anthropic retries on a suitable fallback model in the same call.
      betas: [FALLBACK_BETA],
      fallbacks: 'default' as const,
    };
  }

  /** Call the API and turn its errors and refusals into ProviderErrors. */
  private async send<M extends Anthropic.Beta.BetaMessage>(
    i: LlmRequest,
    call: () => Promise<M>,
  ): Promise<M> {
    let msg: M;
    try {
      msg = await call();
    } catch (e) {
      throw toProviderError(i.purpose, e);
    }
    if (msg.stop_reason === 'refusal') {
      throw new ProviderError('anthropic', 'content_policy', `${i.purpose}: Claude declined the request`, {
        raw: msg,
      });
    }
    if (msg.stop_reason === 'max_tokens') {
      throw new ProviderError('anthropic', 'bad_response', `${i.purpose}: answer was cut off at max_tokens`, {
        raw: msg,
      });
    }
    return msg;
  }

  private result<T>(i: LlmRequest, request: object, msg: Anthropic.Beta.BetaMessage, value: T): LlmResult<T> {
    const cost = claudeCostFor(msg.model, msg.usage);
    if (cost === null)
      this.opts.log?.warn('anthropic: no price for model, cost recorded as 0', { model: msg.model });
    if (!textOf(msg).trim()) {
      throw new ProviderError('anthropic', 'bad_response', `${i.purpose}: empty answer`, { raw: msg });
    }
    return { value, model: msg.model, costUsdMicros: cost ?? 0, request: redactUrls(request), response: msg };
  }
}

function textOf(msg: Anthropic.Beta.BetaMessage): string {
  return msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

function toProviderError(purpose: LlmPurpose, e: unknown): ProviderError {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.APIConnectionTimeoutError) {
    return new ProviderError('anthropic', 'timeout', `${purpose}: no answer in time`);
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return new ProviderError('anthropic', 'network', `${purpose}: ${e.message}`);
  }
  if (e instanceof Anthropic.APIError && typeof e.status === 'number') {
    return new ProviderError(
      'anthropic',
      kindForStatus(e.status, e.message),
      `HTTP ${e.status}: ${e.message}`,
      {
        status: e.status,
        raw: e.error,
      },
    );
  }
  // The SDK could not read the answer (for example a structured output it could not parse).
  return new ProviderError(
    'anthropic',
    'bad_response',
    `${purpose}: ${e instanceof Error ? e.message : String(e)}`,
  );
}
