/**
 * The real pg-boss queue on the throwaway test Postgres.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { PgBossQueue } from '../src';

const waitFor = async (check: () => boolean | Promise<boolean>, ms = 15_000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out waiting');
};

describe('PgBossQueue', () => {
  let queue: PgBossQueue;
  const seen: { jobId: string; at: number }[] = [];
  /** Jobs the handler should hold for a while, to test messages sent during a run. */
  const slow = new Map<string, number>();

  beforeAll(async () => {
    queue = new PgBossQueue({ databaseUrl: inject('databaseUrl') });
    await queue.start();
    await queue.onAdvance(4, async (jobId) => {
      seen.push({ jobId, at: Date.now() });
      const hold = slow.get(jobId);
      if (hold) await new Promise((r) => setTimeout(r, hold));
    });
  }, 60_000);
  afterAll(() => queue.stop(), 60_000);

  const runsOf = (jobId: string) => seen.filter((s) => s.jobId === jobId).length;

  it('delivers a message to the worker', async () => {
    const id = randomUUID();
    await queue.advance(id);
    await waitFor(() => runsOf(id) === 1);
  });

  it('keeps one waiting message per job', async () => {
    const id = randomUUID();
    await queue.advance(id, 60);
    await queue.advance(id, 60);
    await queue.advance(id, 90);
    const pending = await queue.pendingFor(id);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.state).toBe('created');
  });

  it('pulls a later message forward when "now" is asked for (a KIE callback)', async () => {
    const id = randomUUID();
    await queue.advance(id, 600);
    const asked = Date.now();
    await queue.advance(id);
    await waitFor(() => runsOf(id) === 1);
    expect(seen.find((s) => s.jobId === id)!.at - asked).toBeLessThan(10_000);
    // Only the one message existed: once it completes, nothing is left waiting.
    await waitFor(async () => (await queue.pendingFor(id)).length === 0);
    expect(runsOf(id)).toBe(1);
  });

  it('accepts a new message while the job is being advanced', async () => {
    const id = randomUUID();
    slow.set(id, 1500);
    await queue.advance(id);
    await waitFor(async () => (await queue.pendingFor(id)).some((p) => p.state === 'active'));
    // The running advanceJob asks for the next run, as the step runner does.
    await queue.advance(id);
    await waitFor(() => runsOf(id) === 2);
  });

  it('counts waiting messages, including ones for later', async () => {
    // Let messages from earlier tests settle, so the count only changes because of this test.
    let before = -1;
    await waitFor(async () => {
      const a = await queue.pendingAdvanceCount();
      await new Promise((r) => setTimeout(r, 500));
      before = await queue.pendingAdvanceCount();
      return a === before;
    });
    const id = randomUUID();
    await queue.advance(id, 600);
    expect(await queue.pendingAdvanceCount()).toBe(before + 1);
    // Bring it forward and let it run: the count goes back down.
    await queue.advance(id);
    await waitFor(() => runsOf(id) === 1);
    // Messages from earlier tests may finish meanwhile, so the count can drop below the start.
    await waitFor(async () => (await queue.pendingAdvanceCount()) <= before);
  });

  it('waits out a delay', async () => {
    const id = randomUUID();
    const asked = Date.now();
    await queue.advance(id, 2);
    await waitFor(() => runsOf(id) === 1);
    expect(seen.find((s) => s.jobId === id)!.at - asked).toBeGreaterThanOrEqual(1900);
  });
});
