import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ProviderError } from '../src/errors';
import { KieClient, parseCredits, parseJobRecord, parseSubmit, urlsFrom } from '../src/kie';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

function fakeFetch(answer: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fn, calls };
}

describe('KIE credits (docs/decisions/0039)', () => {
  it('reads the remaining credits from GET /api/v1/chat/credit with the key', async () => {
    const f = fakeFetch({ code: 200, msg: 'success', data: 294 });
    const kie = new KieClient({ apiKey: 'k', fetch: f.fn });
    expect(await kie.credits()).toBe(294);
    expect(f.calls[0]!.url).toBe('https://api.kie.ai/api/v1/chat/credit');
    expect(f.calls[0]!.init.method).toBe('GET');
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
  });

  it('accepts a number sent as text, and refuses an error code or a missing number', () => {
    expect(parseCredits({ code: 200, data: '12.5' })).toBe(12.5);
    expect(() => parseCredits({ code: 401, msg: 'unauthorized' })).toThrow(/credit code 401/);
    expect(() => parseCredits({ code: 200, data: null })).toThrow(/no number/);
  });
});

describe('KIE submit', () => {
  it('reads the task ID', () => {
    expect(parseSubmit(fixture('kie-submit-ok.synthetic.json'))).toBe('task_abc123');
  });

  it('turns a KIE error code into a typed error that was not accepted', () => {
    try {
      parseSubmit(fixture('kie-submit-no-credit.synthetic.json'));
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ProviderError);
      expect((e as ProviderError).kind).toBe('insufficient_balance');
      expect((e as ProviderError).retryable).toBe(false);
      expect((e as ProviderError).maybeAccepted).toBe(false);
    }
  });

  it('treats a 200 answer without a task ID as maybe accepted', () => {
    try {
      parseSubmit({ code: 200, data: {} });
      expect.fail('should throw');
    } catch (e) {
      expect((e as ProviderError).maybeAccepted).toBe(true);
    }
  });

  it('sends the image request V5 sends, as JSON, with the signature removed from the stored copy', async () => {
    const f = fakeFetch(fixture('kie-submit-ok.synthetic.json'));
    const kie = new KieClient({ apiKey: 'k', fetch: f.fn });
    const out = await kie.images.generate({
      prompt: 'a "quoted" prompt\nwith a newline',
      referenceUrls: ['https://files.example/src.jpg?X-Amz-Signature=secret'],
      callbackUrl: 'https://app.example/api/webhooks/kie/tok',
    });
    expect(out.taskId).toBe('task_abc123');
    expect(f.calls[0]!.url).toBe('https://api.kie.ai/api/v1/jobs/createTask');
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent).toEqual({
      model: 'gpt-image-2-image-to-image',
      callBackUrl: 'https://app.example/api/webhooks/kie/tok',
      input: {
        prompt: 'a "quoted" prompt\nwith a newline',
        input_urls: ['https://files.example/src.jpg?X-Amz-Signature=secret'],
        aspect_ratio: '9:16',
      },
    });
    expect(JSON.stringify(out.request)).not.toContain('secret');
  });

  it('sends Veo 3.1 Lite start and extend through the market jobs API', async () => {
    const f = fakeFetch(fixture('kie-submit-ok.synthetic.json'));
    const kie = new KieClient({ apiKey: 'k', fetch: f.fn });
    await kie.videos.start({ prompt: 'walk', imageUrl: 'https://x/img.png', callbackUrl: 'https://cb/t1' });
    await kie.videos.extend({ taskId: 'task_veo31_1', prompt: 'slow down' });
    expect(f.calls[0]!.url).toBe('https://api.kie.ai/api/v1/jobs/createTask');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({
      model: 'veo-3-1',
      callBackUrl: 'https://cb/t1',
      input: {
        prompt: 'walk',
        model: 'veo3_lite',
        image_urls: ['https://x/img.png'],
        generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO',
        aspect_ratio: '9:16',
        resolution: '720p',
        duration: 8,
        enable_translation: true,
      },
    });
    expect(f.calls[1]!.url).toBe('https://api.kie.ai/api/v1/jobs/createTask');
    expect(JSON.parse(String(f.calls[1]!.init.body))).toEqual({
      model: 'veo/extend',
      input: { task_id: 'task_veo31_1', prompt: 'slow down', model: 'lite' },
    });
  });

  it('polls images and videos at the same market jobs endpoint', async () => {
    const f = fakeFetch(fixture('kie-veo31-success.synthetic.json'));
    const kie = new KieClient({ apiKey: 'k', fetch: f.fn });
    await kie.videos.poll({ provider: 'kie', taskId: 'task_veo31_123' });
    await kie.images.poll({ provider: 'kie', taskId: 'task_abc' });
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=task_veo31_123',
      'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=task_abc',
    ]);
  });

  it('marks a submit with no answer as maybe accepted', async () => {
    const fn = (async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    }) as typeof fetch;
    const kie = new KieClient({ apiKey: 'k', fetch: fn });
    await expect(kie.videos.start({ prompt: 'p', imageUrl: 'u' })).rejects.toMatchObject({
      kind: 'timeout',
      details: { maybeAccepted: true },
    });
  });
});

describe('KIE image poll', () => {
  it('pending', () => {
    expect(parseJobRecord(fixture('kie-image-pending.synthetic.json')).state).toBe('pending');
  });
  it('success reads resultJson', () => {
    const s = parseJobRecord(fixture('kie-image-success.synthetic.json'));
    expect(s).toMatchObject({ state: 'succeeded', urls: ['https://tempfile.example/abc123.png'] });
  });
  it('internal error is retryable', () => {
    expect(parseJobRecord(fixture('kie-image-fail.synthetic.json'))).toMatchObject({
      state: 'failed',
      retryable: true,
      contentPolicy: false,
    });
  });
  it('content policy is not retryable', () => {
    expect(parseJobRecord(fixture('kie-image-policy.synthetic.json'))).toMatchObject({
      state: 'failed',
      retryable: false,
      contentPolicy: true,
    });
  });
});

describe('KIE Veo 3.1 poll', () => {
  it('success prefers result_urls over the 720p origin_urls', () => {
    expect(parseJobRecord(fixture('kie-veo31-success.synthetic.json'))).toMatchObject({
      state: 'succeeded',
      urls: ['https://tempfile.example/veo31_123.mp4'],
    });
  });
  it('failure', () => {
    expect(parseJobRecord(fixture('kie-veo31-fail.synthetic.json'))).toMatchObject({
      state: 'failed',
      message: 'Generation failed',
      retryable: true,
    });
  });
  it('a poll answer with an error code throws', () => {
    expect(() => parseJobRecord({ code: 429, msg: 'rate limited' })).toThrow(ProviderError);
  });
  it('reads every result shape KIE uses', () => {
    expect(urlsFrom('{"resultUrls":["a"]}')).toEqual(['a']);
    expect(urlsFrom('{"data":{"result_urls":["b"],"origin_urls":["c"]}}')).toEqual(['b']);
    expect(urlsFrom('{"data":{"origin_urls":["c"]}}')).toEqual(['c']);
    expect(urlsFrom('not json')).toEqual([]);
  });
});
