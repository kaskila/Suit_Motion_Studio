import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenAiClient, costFor } from '../src/openai';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

function scriptedFetch(answers: { status: number; body: unknown }[]) {
  const sent: unknown[] = [];
  const fn = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
  return { fn, sent };
}

const opts = { apiKey: 'k', visionModel: 'gpt-4.1', textModel: 'gpt-4.1-mini', retryDelayMs: 0 };

describe('OpenAI adapter', () => {
  it('parses JSON answers with the schema and records cost', async () => {
    const f = scriptedFetch([{ status: 200, body: fixture('openai-json.synthetic.json') }]);
    const llm = new OpenAiClient({ ...opts, fetch: f.fn });
    const r = await llm.json({
      purpose: 'image_judge',
      system: 's',
      user: 'u',
      images: ['https://files.example/a.png?sig=secret'],
      schema: z.object({ colour: z.number(), label: z.string() }),
    });
    expect(r.value).toEqual({ colour: 9, label: 'navy' });
    expect(r.model).toBe('gpt-4.1');
    // 1000 input × $2/M + 200 output × $8/M = $0.0036
    expect(r.costUsdMicros).toBe(3600);
    const body = f.sent[0] as { response_format: unknown; messages: { content: unknown }[] };
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(JSON.stringify(r.request)).not.toContain('secret');
  });

  it('uses the text model when there are no images', async () => {
    const f = scriptedFetch([
      { status: 200, body: { choices: [{ message: { content: ' a prompt ' } }], usage: {} } },
    ]);
    const r = await new OpenAiClient({ ...opts, fetch: f.fn }).text({
      purpose: 'image_prompt',
      system: 's',
      user: 'u',
    });
    expect(r.value).toBe('a prompt');
    expect((f.sent[0] as { model: string }).model).toBe('gpt-4.1-mini');
  });

  it('retries 429 and 5xx inside the call', async () => {
    const f = scriptedFetch([
      { status: 429, body: { error: 'slow down' } },
      { status: 503, body: { error: 'busy' } },
      { status: 200, body: { choices: [{ message: { content: 'ok' } }] } },
    ]);
    const r = await new OpenAiClient({ ...opts, fetch: f.fn }).text({
      purpose: 'captions',
      system: 's',
      user: 'u',
    });
    expect(r.value).toBe('ok');
    expect(f.sent).toHaveLength(3);
  });

  it('an account out of credit (429 insufficient_quota) is not retried', async () => {
    // The shape OpenAI sent on 2026-12-16 when the account had no credit left.
    const f = scriptedFetch([
      {
        status: 429,
        body: {
          error: {
            message: 'You have no credits remaining. Add credits to continue using the API.',
            type: 'insufficient_quota',
            code: 'credit_balance_exhausted',
          },
        },
      },
    ]);
    await expect(
      new OpenAiClient({ ...opts, fetch: f.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'insufficient_balance', retryable: false });
    expect(f.sent).toHaveLength(1);
  });

  it('does not retry a 400', async () => {
    const f = scriptedFetch([{ status: 400, body: { error: 'bad' } }]);
    await expect(
      new OpenAiClient({ ...opts, fetch: f.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(f.sent).toHaveLength(1);
  });

  it('a wrong JSON shape is a bad_response', async () => {
    const f = scriptedFetch([
      { status: 200, body: { choices: [{ message: { content: '{"colour":"blue"}' } }] } },
    ]);
    await expect(
      new OpenAiClient({ ...opts, fetch: f.fn }).json({
        purpose: 'image_judge',
        system: 's',
        user: 'u',
        schema: z.object({ colour: z.number() }),
      }),
    ).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('a refusal is a content_policy error', async () => {
    const f = scriptedFetch([
      { status: 200, body: { choices: [{ message: { content: null, refusal: 'no' } }] } },
    ]);
    await expect(
      new OpenAiClient({ ...opts, fetch: f.fn }).text({ purpose: 'captions', system: 's', user: 'u' }),
    ).rejects.toMatchObject({ kind: 'content_policy' });
  });

  it('unknown models cost 0', () => {
    expect(costFor('some-new-model', { prompt_tokens: 10 })).toBeNull();
  });
});
