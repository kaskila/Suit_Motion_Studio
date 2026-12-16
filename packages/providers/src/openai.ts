/**
 * OpenAI adapter over the Chat Completions API, called with fetch so the
 * adapter stays small and its parsing can be tested with recorded answers.
 */
import { PRICES, RETRIES } from '@sms/config';
import type { z } from 'zod';
import { ProviderError, isProviderError } from './errors';
import { redactUrls, requestJson, type FetchFn } from './http';
import type { LlmClient, LlmRequest, LlmResult, Logger } from './types';

export type OpenAiOptions = {
  apiKey: string;
  visionModel: string;
  textModel: string;
  baseUrl?: string;
  fetch?: FetchFn;
  log?: Logger;
  /** Wait between tries of one call. Tests set it to 0. */
  retryDelayMs?: number;
};

type Usage = { prompt_tokens?: number; completion_tokens?: number };

export function costFor(model: string, usage: Usage | undefined): number | null {
  const price = PRICES.openaiPerMillionTokens[model];
  if (!price || !usage) return null;
  const input = usage.prompt_tokens ?? 0;
  const output = usage.completion_tokens ?? 0;
  return Math.round((input * price.input + output * price.output) / 1_000_000);
}

/** Read the text and the usage from a chat completion answer. */
export function parseCompletion(body: unknown): { content: string; usage?: Usage; refusal?: string } {
  const b = body as {
    choices?: { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }[];
    usage?: Usage;
  };
  const choice = b?.choices?.[0];
  const message = choice?.message;
  if (!message) throw new ProviderError('openai', 'bad_response', 'no choices[0].message', { raw: body });
  if (typeof message.refusal === 'string' && message.refusal) {
    return { content: '', usage: b.usage, refusal: message.refusal };
  }
  if (typeof message.content !== 'string' || !message.content.trim()) {
    throw new ProviderError(
      'openai',
      'bad_response',
      `empty answer (finish_reason ${String(choice?.finish_reason)})`,
      {
        raw: body,
      },
    );
  }
  return { content: message.content, usage: b.usage };
}

export class OpenAiClient implements LlmClient {
  private readonly baseUrl: string;

  constructor(private readonly opts: OpenAiOptions) {
    this.baseUrl = opts.baseUrl ?? 'https://api.openai.com/v1';
  }

  async text(i: LlmRequest): Promise<LlmResult<string>> {
    const r = await this.call(i, false);
    return { ...r, value: r.content.trim() };
  }

  async json<S extends z.ZodType>(i: LlmRequest & { schema: S }): Promise<LlmResult<z.output<S>>> {
    const r = await this.call(i, true);
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.content);
    } catch {
      throw new ProviderError('openai', 'bad_response', `${i.purpose}: answer is not JSON`, {
        raw: r.response,
      });
    }
    const checked = i.schema.safeParse(parsed);
    if (!checked.success) {
      const problems = checked.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ');
      throw new ProviderError(
        'openai',
        'bad_response',
        `${i.purpose}: answer has the wrong shape: ${problems}`,
        {
          raw: r.response,
        },
      );
    }
    return { ...r, value: checked.data };
  }

  private async call(i: LlmRequest, asJson: boolean) {
    const model = i.images?.length ? this.opts.visionModel : this.opts.textModel;
    const userContent = i.images?.length
      ? [
          { type: 'text', text: i.user },
          ...i.images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } })),
        ]
      : i.user;
    const request = {
      model,
      messages: [
        { role: 'system', content: i.system },
        { role: 'user', content: userContent },
      ],
      ...(asJson ? { response_format: { type: 'json_object' } } : {}),
    };

    const tries = 1 + RETRIES.llmCall;
    let lastError: unknown;
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        const res = await requestJson(
          `${this.baseUrl}/chat/completions`,
          { method: 'POST', headers: { authorization: `Bearer ${this.opts.apiKey}` }, body: request },
          { provider: 'openai', fetch: this.opts.fetch, timeoutMs: 120_000 },
        );
        const parsed = parseCompletion(res.body);
        const cost = costFor(model, parsed.usage);
        if (cost === null) this.opts.log?.warn('openai: no price for model, cost recorded as 0', { model });
        if (parsed.refusal) {
          throw new ProviderError(
            'openai',
            'content_policy',
            `${i.purpose}: model refused: ${parsed.refusal}`,
            {
              raw: res.body,
            },
          );
        }
        return {
          content: parsed.content,
          model,
          costUsdMicros: cost ?? 0,
          request: redactUrls(request),
          response: res.body,
        };
      } catch (e) {
        lastError = e;
        // Repeating an OpenAI call is safe: it creates nothing.
        const retry = isProviderError(e) && e.retryable && e.kind !== 'bad_response' && attempt < tries;
        if (!retry) throw e;
        this.opts.log?.warn('openai: retrying call', { purpose: i.purpose, attempt, error: String(e) });
        await sleep((this.opts.retryDelayMs ?? 2_000) * attempt * attempt);
      }
    }
    throw lastError;
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
