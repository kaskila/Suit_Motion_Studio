/**
 * Rest when idle (docs/decisions/0035). While no job is queued or running and
 * no queue message waits, the worker closes its queue and database connections
 * and sends nothing, so Neon and Railway can sleep. The website calls /wake when
 * it gives the worker work; the worker then starts again exactly as at boot.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Logger } from '@sms/providers';
import type { Worker } from './deps';

export type RestState = 'starting' | 'awake' | 'closing' | 'resting' | 'stopped';

export type RestingWorkerOptions = {
  /** Builds and starts a worker: the same as a fresh start. */
  start: () => Promise<Worker>;
  /** True while the worker has something to do. Read from the database. */
  hasWork: (worker: Worker) => Promise<boolean>;
  /** Rest after this long without work. */
  idleMs: number;
  /** How often to check for work while awake. */
  checkEveryMs?: number;
  log: Logger;
  now?: () => number;
};

/** Counts unfinished jobs and waiting messages: either one means there is work. */
export async function workerHasWork(worker: Worker, countJobs: () => Promise<number>): Promise<boolean> {
  if ((await countJobs()) > 0) return true;
  return (await worker.queue.pendingAdvanceCount()) > 0;
}

export class RestingWorker {
  private worker: Worker | null = null;
  private stateNow: RestState = 'resting';
  private lastBusy = 0;
  private timer: NodeJS.Timeout | null = null;
  /** A wake that came while the worker was closing: start again once closed. */
  private wakeWhileClosing = false;
  /** One start or rest at a time. */
  private busy: Promise<void> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly opts: RestingWorkerOptions) {
    this.now = opts.now ?? Date.now;
  }

  get state(): RestState {
    return this.stateNow;
  }

  /** The running worker, or null while resting. */
  get current(): Worker | null {
    return this.worker;
  }

  /** Start at boot. */
  async start(): Promise<void> {
    await this.serial(() => this.startNow());
  }

  /**
   * The website has given the worker work. Starts it if resting; if it is
   * closing, it starts again once closed. Resolves when the worker is awake.
   */
  async wake(): Promise<void> {
    this.lastBusy = this.now();
    if (this.stateNow === 'stopped') return;
    if (this.stateNow === 'closing') this.wakeWhileClosing = true;
    await this.serial(async () => {
      if (this.stateNow === 'resting') {
        this.opts.log.info('worker awake');
        await this.startNow();
      }
    });
  }

  /** One idle check: rests when there has been no work for idleMs. Exposed for tests. */
  async check(): Promise<void> {
    await this.serial(async () => {
      const worker = this.worker;
      if (this.stateNow !== 'awake' || !worker) return;
      if (await this.safeHasWork(worker)) {
        this.lastBusy = this.now();
        return;
      }
      if (this.now() - this.lastBusy < this.opts.idleMs) return;
      await this.restNow(worker);
    });
  }

  /** Stop for good (SIGTERM). */
  async stop(): Promise<void> {
    this.clearTimer();
    await this.serial(async () => {
      const worker = this.worker;
      this.worker = null;
      this.stateNow = 'stopped';
      if (worker) await worker.close();
    });
  }

  private async startNow(): Promise<void> {
    this.stateNow = 'starting';
    try {
      this.worker = await this.opts.start();
    } catch (e) {
      this.stateNow = 'resting';
      throw e;
    }
    this.stateNow = 'awake';
    this.lastBusy = this.now();
    this.restartTimer();
  }

  private async restNow(worker: Worker): Promise<void> {
    this.stateNow = 'closing';
    this.wakeWhileClosing = false;
    this.clearTimer();
    // Check again just before closing: a job may have come in since the last check.
    if (await this.safeHasWork(worker)) {
      this.stateNow = 'awake';
      this.lastBusy = this.now();
      this.restartTimer();
      return;
    }
    await worker.close();
    this.worker = null;
    if (this.wakeWhileClosing) {
      this.wakeWhileClosing = false;
      this.opts.log.info('worker woken while going to rest: starting again');
      await this.startNow();
      return;
    }
    this.stateNow = 'resting';
    this.opts.log.info('worker resting', { idleMinutes: Math.round(this.opts.idleMs / 60_000) });
  }

  /** A failed check counts as work: never rest on an error. */
  private async safeHasWork(worker: Worker): Promise<boolean> {
    try {
      return await this.opts.hasWork(worker);
    } catch (e) {
      this.opts.log.warn('could not check for work; staying awake', { error: String(e) });
      return true;
    }
  }

  private restartTimer() {
    this.clearTimer();
    this.timer = setInterval(() => {
      this.check().catch((e) => this.opts.log.error('idle check failed', { error: String(e) }));
    }, this.opts.checkEveryMs ?? 60_000);
    this.timer.unref();
  }

  private clearTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private serial(fn: () => Promise<void>): Promise<void> {
    const next = this.busy.then(fn, fn);
    // Keep the chain going after a failure; the caller still sees the error.
    this.busy = next.catch(() => undefined);
    return next;
  }
}

/** Compares tokens in constant time. */
export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * GET /health: 200, never touches the database.
 * GET /wake with `Authorization: Bearer <token>`: wakes the worker, then 200.
 */
export function startWakeServer(opts: {
  port: number;
  token: string;
  worker: RestingWorker;
  log: Logger;
}): Promise<Server> {
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const send = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET' && req.method !== 'POST') return send(405, { error: 'method not allowed' });
    if (path === '/health') return send(200, { ok: true, state: opts.worker.state });
    if (path !== '/wake') return send(404, { error: 'not found' });

    const header = req.headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!tokenMatches(given, opts.token)) return send(401, { error: 'unauthorized' });

    opts.worker.wake().then(
      () => send(200, { ok: true, state: opts.worker.state }),
      (e) => {
        opts.log.error('wake failed', { error: String(e) });
        send(503, { error: 'could not start' });
      },
    );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, () => {
      opts.log.info('wake server listening', { port: opts.port });
      resolve(server);
    });
  });
}
