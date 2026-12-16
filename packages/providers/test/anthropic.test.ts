/**
 * The Claude adapter against scripted HTTP answers in the Messages API shape.
 * No network: the SDK is given a fake fetch.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AnthropicClient, claudeCostFor } from '../src/anthropic';

function scriptedFetch(answers: { status: number; body: unknown }[]) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    return new Response(JSON.stringify(a.body), {
      status: a.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fn, sent };
}

/** A Messages API answer, as the API returns it (synthetic content). */
function message(text: string, extra: Record<string, unknown> = {}) {
  return {
    id: 'msg_synthetic',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text },
    ],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 2000, output_tokens: 500 },
    ...extra,
  };
}

const opts = {
  apiKey: 'test-key',
  visionModel: 'claude-opus-5-5',
  textModel: 'claude-opus-5-5',
  maxRetries: 0,
};
const Judge = z.object({ colour: z.number().int().min(0).max(10), label: z.string() });

describe('Claude adapter', () => {
  it('sends images by URL with structured output, then checks the answer with the schema', async () => {
    const f = scriptedFetch([{ status: 200, body: message('{"colour": 9, "label": "ivory"}') }]);
    const llm = new AnthropicClient({ ...opts, fetch: f.fn });
    const r = await llm.json({
      purpose: 'image_judge',
      system: 'judge',
      user: 'compare',
      images: ['https://files.example/a.png?X-Amz-Signature=secret'],
      schema: Judge,
    });

    expect(r.value).toEqual({ colour: 9, label: 'ivory' });
    expect(r.model).toBe('claude-opus-5-5');
    // 2000 × $4/M + 500 × $20/M = $0.018
    expect(r.costUsdMicros).toBe(18_000);

    const sent = f.sent[0]!;
    expect(sent.url).toContain('/v1/messages');
    expect(sent.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(sent.body).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'judge',
      fallbacks: 'default',
      output_config: { effort: 'high', format: { type: 'json_schema' } },
    });
    const content = (sent.body.messages as { content: { type: string; source?: { type: string } }[] }[])[0]!
      .content;
    expect(content.map((c) => c.type)).toEqual(['image', 'text']);
    expect(content[0]!.source!.type).toBe('url');
    // The stored request does not keep signed URLs.
    expect(JSON.stringify(r.request)).not.toContain('secret');
  });

  it('uses medium effort for routine writing', async () => {
    const f = scriptedFetch([{ status: 200, body: message('  A man walks forward.  ') }]);
    const r = await new AnthropicClient({ ...opts, fetch: f.fn }).text({
      purpose: 'video_segment_1',
      system: 's',
      user: 'u',
    });
    expect(r.value).toBe('A man walks forward.');
    expect(f.sent[0]!.body).toMatchObject({ output_config: { effort: 'medium' } });
    expect(f.sent[0]!.body.output_config).not.toHaveProperty('format');
  });

  it('a shape our schema rejects is a bad_response', async () => {
    const f = scriptedFetch([{ status: 200, body: message('{"colour": 42, "label": "ivory"}') }]);
    await expect(
      new AnthropicClient({ ...opts, fetch: f.fn }).json({
        purpose: 'image_judge',
        system: 's',
        user: 'u',
        schema: Judge,
      }),
    ).rejects.toMatchObject({ provider: 'anthropic', kind: 'bad_response' });
  });

  it('a refusal (after any fallback) is content_policy', async () => {
    const f = scriptedFetch([
      {
        status: 200,
        body: message('', {
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: null, explanation: null },
        }),
      },
    ]);
    await expect(
      new AnthropicClient({ ...opts, fetch: f.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'content_policy' });
  });

  it('cost uses the model that answered (a fallback can answer instead)', async () => {
    const f = scriptedFetch([{ status: 200, body: message('ok', { model: 'claude-opus-4-8' }) }]);
    const r = await new AnthropicClient({ ...opts, fetch: f.fn }).text({
      purpose: 'captions',
      system: 's',
      user: 'u',
    });
    expect(r.model).toBe('claude-opus-4-8');
    expect(r.costUsdMicros).toBe(
      claudeCostFor('claude-opus-4-8', { input_tokens: 2000, output_tokens: 500 }),
    );
  });

  it('an account with too little credit is insufficient_balance, not retried', async () => {
    const f = scriptedFetch([
      {
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Your credit balance is too low to access the Anthropic API.',
          },
        },
      },
    ]);
    await expect(
      new AnthropicClient({ ...opts, fetch: f.fn, maxRetries: 2 }).text({
        purpose: 'captions',
        system: 's',
        user: 'u',
      }),
    ).rejects.toMatchObject({ kind: 'insufficient_balance', retryable: false });
    expect(f.sent).toHaveLength(1);
  });

  it('maps a bad key and an overloaded API', async () => {
    const auth = scriptedFetch([
      {
        status: 401,
        body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } },
      },
    ]);
    await expect(
      new AnthropicClient({ ...opts, fetch: auth.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'unauthorized' });

    const busy = scriptedFetch([
      { status: 529, body: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
    ]);
    await expect(
      new AnthropicClient({ ...opts, fetch: busy.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'unavailable', retryable: true });
  });
});
