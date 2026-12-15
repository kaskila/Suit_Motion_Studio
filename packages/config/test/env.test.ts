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
      loadEnv(['db', 'kie'], { KIE_API_KEY: 'secret-value', DATABASE_URL: 'mysql://nope' });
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
});

describe('QA_WEIGHTS', () => {
  it('adds up to 1', () => {
    const total = Object.values(QA_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });
});
