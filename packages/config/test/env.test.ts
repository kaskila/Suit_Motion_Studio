import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../src/env';
import { QA_WEIGHTS } from '../src/constants';

describe('loadEnv', () => {
  it('reads only the requested groups', () => {
    const env = loadEnv(['db'], { DATABASE_URL: 'postgres://u:p@localhost:5432/app' });
    expect(env.DATABASE_URL).toBe('postgres://u:p@localhost:5432/app');
    expect(env.NODE_ENV).toBe('development');
    expect(env.FAKE_PROVIDERS).toBe(false);
  });

  it('parses FAKE_PROVIDERS as a boolean', () => {
    expect(loadEnv([], { FAKE_PROVIDERS: '1' }).FAKE_PROVIDERS).toBe(true);
    expect(loadEnv([], { FAKE_PROVIDERS: 'true' }).FAKE_PROVIDERS).toBe(true);
    expect(loadEnv([], { FAKE_PROVIDERS: 'false' }).FAKE_PROVIDERS).toBe(false);
  });

  it('lists every missing variable in one error, without values', () => {
    let error: unknown;
    try {
      loadEnv(['db', 'kie'], {
        KIE_API_KEY: 'secret-value',
        KIE_CALLBACK_BASE_URL: 'not a url',
        DATABASE_URL: 'mysql://nope',
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(EnvError);
    const message = (error as EnvError).message;
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('KIE_CALLBACK_BASE_URL');
    expect(message).not.toContain('secret-value');
    expect((error as EnvError).problems).toHaveLength(2);
  });

  it('treats an empty optional value as not set, and fills model defaults', () => {
    const env = loadEnv(['kie', 'openai'], {
      KIE_API_KEY: 'k',
      KIE_CALLBACK_BASE_URL: '',
      OPENAI_API_KEY: 'o',
      OPENAI_VISION_MODEL: '',
    });
    expect(env.KIE_CALLBACK_BASE_URL).toBeUndefined();
    expect(env.OPENAI_VISION_MODEL).toBe('gpt-4.1');
    expect(env.OPENAI_TEXT_MODEL).toBe('gpt-4.1-mini');
  });

  it('keeps the worker awake unless resting is turned on', () => {
    const off = loadEnv(['worker'], {});
    expect(off.WORKER_IDLE_REST_MINUTES).toBe(0);
    expect(off.WORKER_WAKE_TOKEN).toBeUndefined();
    expect(off.PORT).toBeUndefined();
    const on = loadEnv(['worker'], {
      WORKER_IDLE_REST_MINUTES: '5',
      WORKER_WAKE_TOKEN: 'x'.repeat(32),
      PORT: '8080',
    });
    expect(on.WORKER_IDLE_REST_MINUTES).toBe(5);
    expect(on.PORT).toBe(8080);
    expect(() => loadEnv(['worker'], { WORKER_WAKE_TOKEN: 'short' })).toThrow(/WORKER_WAKE_TOKEN/);
    expect(loadEnv(['wake'], { WORKER_WAKE_URL: '' }).WORKER_WAKE_URL).toBeUndefined();
  });

  it('chooses OpenAI unless LLM_PROVIDER says anthropic; Claude needs no key on a laptop', () => {
    expect(loadEnv(['llm'], {}).LLM_PROVIDER).toBe('openai');
    expect(loadEnv(['llm'], { LLM_PROVIDER: 'anthropic' }).LLM_PROVIDER).toBe('anthropic');
    expect(() => loadEnv(['llm'], { LLM_PROVIDER: 'gemini' })).toThrow(/LLM_PROVIDER/);
    const claude = loadEnv(['anthropic'], { ANTHROPIC_API_KEY: '', ANTHROPIC_TEXT_MODEL: '' });
    expect(claude.ANTHROPIC_API_KEY).toBeUndefined();
    expect(claude.ANTHROPIC_VISION_MODEL).toBe('claude-opus-5-5');
    expect(claude.ANTHROPIC_TEXT_MODEL).toBe('claude-opus-5-5');
  });
});

describe('QA_WEIGHTS', () => {
  it('adds up to 1', () => {
    const total = Object.values(QA_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });
});
