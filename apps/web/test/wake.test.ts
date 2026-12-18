/**
 * Waking a resting worker from the website (docs/decisions/0035).
 */
import { describe, expect, it } from 'vitest';
import { wakingQueue } from '../src/server/services';
import { pingWorker, wakeTarget } from '../src/server/wake';

const target = { url: 'https://worker.example/wake', token: 't'.repeat(32) };
const noSleep = async () => undefined;

function fakeFetch(answers: (number | 'error')[]) {
  const calls: { url: string; auth: string | null }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
    const next = answers.shift() ?? 'error';
    if (next === 'error') throw new Error('connection refused');
    return new Response(null, { status: next });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('pingWorker', () => {
  it('sends the token and stops at the first 200', async () => {
    const f = fakeFetch([200]);
    expect(await pingWorker(target, { fetch: f.fn, sleep: noSleep })).toBe(true);
    expect(f.calls).toEqual([{ url: target.url, auth: `Bearer ${target.token}` }]);
  });

  it('tries again while the worker starts (errors and 502s)', async () => {
    const f = fakeFetch(['error', 502, 503, 200]);
    const slept: number[] = [];
    const ok = await pingWorker(target, {
      fetch: f.fn,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    expect(ok).toBe(true);
    expect(f.calls).toHaveLength(4);
    expect(slept).toEqual([2000, 5000, 10000]);
  });

  it('gives up after the last try, and at once on a wrong token', async () => {
    const down = fakeFetch([]);
    expect(await pingWorker(target, { fetch: down.fn, sleep: noSleep })).toBe(false);
    expect(down.calls).toHaveLength(6);

    const refused = fakeFetch([401]);
    expect(await pingWorker(target, { fetch: refused.fn, sleep: noSleep })).toBe(false);
    expect(refused.calls).toHaveLength(1);
  });
});

describe('wakeTarget', () => {
  it('is set up only with both the address and the token', () => {
    expect(wakeTarget({})).toBeNull();
    expect(wakeTarget({ WORKER_WAKE_URL: target.url })).toBeNull();
    expect(wakeTarget({ WORKER_WAKE_URL: target.url, WORKER_WAKE_TOKEN: target.token })).toEqual(target);
  });
});

describe('wakingQueue', () => {
  it('wakes the worker after every message, once it is queued', async () => {
    const order: string[] = [];
    const queue = wakingQueue(
      {
        advance: async (jobId, delay) => {
          order.push(`advance ${jobId} ${delay ?? 0}`);
        },
      },
      () => order.push('wake'),
    );
    await queue.advance('a');
    await queue.advance('b', 30);
    expect(order).toEqual(['advance a 0', 'wake', 'advance b 30', 'wake']);
  });

  it('does not wake when queueing failed', async () => {
    let woke = false;
    const queue = wakingQueue(
      {
        advance: async () => {
          throw new Error('database down');
        },
      },
      () => {
        woke = true;
      },
    );
    await expect(queue.advance('a')).rejects.toThrow('database down');
    expect(woke).toBe(false);
  });
});
