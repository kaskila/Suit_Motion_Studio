/**
 * Wakes a resting worker (docs/decisions/0035). Called after every message the
 * web app puts on the queue, and by job pages showing an unfinished job.
 *
 * The first call to a sleeping Railway service can fail while it starts, so the
 * call is repeated in the background until the worker answers 200. The person
 * never waits for it. Without WORKER_WAKE_URL (laptop, fake mode) it does nothing.
 */
import { loadEnv } from '@sms/config';
import { after } from 'next/server';

/** Seconds before each try. */
export const WAKE_RETRY_DELAYS = [0, 2, 5, 10, 20, 40] as const;
const TRY_TIMEOUT_MS = 15_000;

export type WakeTarget = { url: string; token: string };

/** Calls the wake address until it answers 200. True when it did. */
export async function pingWorker(
  target: WakeTarget,
  opts: {
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    delays?: readonly number[];
  } = {},
): Promise<boolean> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (const delay of opts.delays ?? WAKE_RETRY_DELAYS) {
    if (delay > 0) await sleep(delay * 1000);
    try {
      const res = await doFetch(target.url, {
        method: 'GET',
        headers: { authorization: `Bearer ${target.token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(TRY_TIMEOUT_MS),
      });
      if (res.ok) return true;
      // A wrong token will not get better by trying again.
      if (res.status === 401) return false;
    } catch {
      // Starting up, or the connection dropped: try again.
    }
  }
  return false;
}

/** The wake address and token, or null when waking is not set up. */
export function wakeTarget(source?: Record<string, string | undefined>): WakeTarget | null {
  const env = loadEnv(['wake'], source);
  if (!env.WORKER_WAKE_URL || !env.WORKER_WAKE_TOKEN) return null;
  return { url: env.WORKER_WAKE_URL, token: env.WORKER_WAKE_TOKEN };
}

/**
 * Wake the worker in the background, after the response is sent. Never throws
 * and never delays the caller.
 */
export function wakeWorker(): void {
  let target: WakeTarget | null;
  try {
    target = wakeTarget();
  } catch {
    return;
  }
  if (!target) return;
  const run = async () => {
    const ok = await pingWorker(target);
    if (!ok) console.warn('[wake] the worker did not answer; the next wake will try again');
  };
  try {
    after(run);
  } catch {
    // Outside a request (scripts, tests): run without waiting.
    void run();
  }
}
