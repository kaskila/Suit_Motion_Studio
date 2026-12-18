/**
 * Rest and wake against the real queue on the throwaway Postgres: the worker
 * rests with nothing to do, a message the website queues while it rests is
 * handled after /wake, and an unfinished job keeps it awake.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { countUnfinishedJobs, createDb, createSqlExecutor, schema } from '@sms/db';
import { PgBossQueue } from '@sms/queue';
import type { Worker } from '../src/deps';
import { RestingWorker, workerHasWork } from '../src/rest';

const silent = { debug() {}, info() {}, warn() {}, error() {} };

const waitFor = async (check: () => boolean | Promise<boolean>, ms = 20_000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out waiting');
};

describe('resting worker on the real queue', () => {
  const url = inject('databaseUrl');
  const db = createDb(url, { maxConnections: 2 });
  // The website's side: queues messages without supervising.
  const web = new PgBossQueue({ databaseUrl: url, supervise: false, maxConnections: 2 });
  const handled: string[] = [];
  let starts = 0;
  afterAll(async () => {
    await web.stop();
    await db.close();
  });

  /** A worker with the real queue; its handler only records the job ID. */
  const startWorker = async (): Promise<Worker> => {
    starts++;
    const queue = new PgBossQueue({ databaseUrl: url, maxConnections: 2 });
    const handle = createDb(url, { maxConnections: 2 });
    await queue.start();
    await queue.onAdvance(2, async (jobId) => {
      handled.push(jobId);
    });
    return {
      queue,
      db: handle,
      close: async () => {
        await queue.stop();
        await handle.close();
      },
    } as unknown as Worker;
  };

  it('rests, then handles a message queued while resting once woken', async () => {
    await web.start();
    const rw = new RestingWorker({
      start: startWorker,
      // Only this test's messages: other test files share the database.
      hasWork: async (w) => (await w.queue.pendingAdvanceCount()) > 0,
      idleMs: 300,
      checkEveryMs: 100,
      log: silent,
    });
    try {
      await rw.start();
      await waitFor(() => rw.state === 'resting');
      expect(rw.current).toBeNull();

      const id = randomUUID();
      await web.advance(id);
      // Resting: nothing reads the queue.
      await new Promise((r) => setTimeout(r, 1500));
      expect(handled).not.toContain(id);

      await rw.wake();
      expect(rw.state).toBe('awake');
      await waitFor(() => handled.includes(id));
      expect(starts).toBe(2);

      // Nothing left: it rests again.
      await waitFor(() => rw.state === 'resting');
    } finally {
      await rw.stop();
    }
  });

  it('counts a queued or running job and a waiting 3D photo as work, and not a job in review', async () => {
    const before = await countUnfinishedJobs(db.db);
    const [brand] = await db.db
      .insert(schema.brand)
      .values({ name: `rest test ${randomUUID()}` })
      .returning();
    const base = {
      brandId: brand!.id,
      type: 'photo' as const,
      suitType: 'corporate' as const,
      audience: 'men' as const,
      creditsHeld: 1,
    };
    await db.db.insert(schema.job).values({ ...base, status: 'needs_review' });
    expect(await countUnfinishedJobs(db.db)).toBe(before);
    await db.db.insert(schema.job).values({ ...base, status: 'queued' });
    expect(await countUnfinishedJobs(db.db)).toBe(before + 1);
    // A 3D photo asked for on a delivered job is work too (docs/decisions/0036).
    const [done] = await db.db
      .insert(schema.job)
      .values({ ...base, status: 'delivered' })
      .returning();
    expect(await countUnfinishedJobs(db.db)).toBe(before + 1);
    await db.db.insert(schema.jobStep).values({ jobId: done!.id, kind: 'parallax' });
    expect(await countUnfinishedJobs(db.db)).toBe(before + 2);

    const fake = { queue: { pendingAdvanceCount: async () => 0 } } as unknown as Worker;
    expect(await workerHasWork(fake, () => countUnfinishedJobs(db.db))).toBe(true);

    // Leave nothing for other tests' sweepers to find.
    const sql = createSqlExecutor(url, { maxConnections: 1 });
    await sql.executeSql('DELETE FROM job WHERE brand_id = $1', [brand!.id]);
    await sql.close();
    expect(await countUnfinishedJobs(db.db)).toBe(before);
  });
});
