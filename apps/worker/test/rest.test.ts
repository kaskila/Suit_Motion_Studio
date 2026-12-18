/**
 * Rest when idle (docs/decisions/0035): the worker closes when there is no
 * work, starts again on /wake, and never misses a job that comes in between.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { Worker } from '../src/deps';
import { RestingWorker, startWakeServer, tokenMatches, workerHasWork } from '../src/rest';

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** A stand-in worker that records being closed. */
function fakeWorker(pending = 0) {
  const w = {
    closed: false,
    queue: { pendingAdvanceCount: async () => pending },
    close: async () => {
      w.closed = true;
    },
  };
  return w as typeof w & Worker;
}

function setup(opts: { idleMinutes?: number } = {}) {
  let clock = 0;
  let work = false;
  const started: ReturnType<typeof fakeWorker>[] = [];
  const hooks: { beforeClose?: () => void } = {};
  const rw = new RestingWorker({
    start: async () => {
      const w = fakeWorker();
      const close = w.close;
      w.close = async () => {
        hooks.beforeClose?.();
        await close();
      };
      started.push(w);
      return w;
    },
    hasWork: async () => work,
    idleMs: (opts.idleMinutes ?? 5) * 60_000,
    checkEveryMs: 3_600_000,
    log: silent,
    now: () => clock,
  });
  return {
    rw,
    started,
    hooks,
    tick: (minutes: number) => {
      clock += minutes * 60_000;
    },
    setWork: (v: boolean) => {
      work = v;
    },
  };
}

let rws: RestingWorker[] = [];
afterEach(async () => {
  await Promise.all(rws.map((r) => r.stop()));
  rws = [];
});

describe('RestingWorker', () => {
  it('rests after the idle time with no work, and not before', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    expect(s.rw.state).toBe('awake');

    s.tick(4);
    await s.rw.check();
    expect(s.rw.state).toBe('awake');

    s.tick(1);
    await s.rw.check();
    expect(s.rw.state).toBe('resting');
    expect(s.started[0]!.closed).toBe(true);
    expect(s.rw.current).toBeNull();
  });

  it('stays awake while there is work, and counts the idle time from the last work', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.setWork(true);
    s.tick(30);
    await s.rw.check();
    expect(s.rw.state).toBe('awake');

    s.setWork(false);
    s.tick(4);
    await s.rw.check();
    expect(s.rw.state).toBe('awake');
    s.tick(1);
    await s.rw.check();
    expect(s.rw.state).toBe('resting');
  });

  it('starts again on wake, as a fresh worker', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.tick(5);
    await s.rw.check();
    expect(s.rw.state).toBe('resting');

    await s.rw.wake();
    expect(s.rw.state).toBe('awake');
    expect(s.started).toHaveLength(2);
    expect(s.started[1]!.closed).toBe(false);
  });

  it('a wake while awake restarts the idle time', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.tick(4);
    await s.rw.wake();
    s.tick(4);
    await s.rw.check();
    expect(s.rw.state).toBe('awake');
    expect(s.started).toHaveLength(1);
  });

  it('does not rest when the last check before closing finds work', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.tick(5);
    // First check: no work. A job arrives before the second check.
    let calls = 0;
    (s.rw as unknown as { opts: { hasWork: () => Promise<boolean> } }).opts.hasWork = async () => ++calls > 1;
    await s.rw.check();
    expect(s.rw.state).toBe('awake');
    expect(s.started[0]!.closed).toBe(false);
  });

  it('starts again when woken while closing', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.tick(5);
    let woke: Promise<void> | undefined;
    s.hooks.beforeClose = () => {
      woke = s.rw.wake();
    };
    await s.rw.check();
    await woke;
    expect(s.rw.state).toBe('awake');
    expect(s.started).toHaveLength(2);
  });

  it('stays awake when the check fails', async () => {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    (s.rw as unknown as { opts: { hasWork: () => Promise<boolean> } }).opts.hasWork = async () => {
      throw new Error('database unreachable');
    };
    s.tick(10);
    await s.rw.check();
    expect(s.rw.state).toBe('awake');
  });
});

describe('workerHasWork', () => {
  it('counts unfinished jobs and waiting messages', async () => {
    expect(await workerHasWork(fakeWorker(0), async () => 0)).toBe(false);
    expect(await workerHasWork(fakeWorker(0), async () => 1)).toBe(true);
    expect(await workerHasWork(fakeWorker(2), async () => 0)).toBe(true);
  });
});

describe('wake server', () => {
  const token = 'a-wake-token-that-is-long-enough';
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function serve() {
    const s = setup();
    rws.push(s.rw);
    await s.rw.start();
    s.tick(5);
    await s.rw.check();
    server = await startWakeServer({ port: 0, token, worker: s.rw, log: silent });
    const { port } = server.address() as AddressInfo;
    return { s, base: `http://127.0.0.1:${port}` };
  }

  it('refuses a missing or wrong token without waking', async () => {
    const { s, base } = await serve();
    expect((await fetch(`${base}/wake`)).status).toBe(401);
    const wrong = await fetch(`${base}/wake`, { headers: { authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);
    expect(s.rw.state).toBe('resting');
  });

  it('wakes a resting worker with the right token', async () => {
    const { s, base } = await serve();
    const res = await fetch(`${base}/wake`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, state: 'awake' });
    expect(s.rw.state).toBe('awake');
  });

  it('answers /health without waking', async () => {
    const { s, base } = await serve();
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(s.rw.state).toBe('resting');
  });

  it('compares tokens', () => {
    expect(tokenMatches(token, token)).toBe(true);
    expect(tokenMatches(undefined, token)).toBe(false);
    expect(tokenMatches(token + 'x', token)).toBe(false);
  });
});
