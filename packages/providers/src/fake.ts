/**
 * In-memory providers for tests and FAKE_PROVIDERS=1. They follow the same
 * interfaces as the real adapters and record every call, so tests can check
 * for example that a task was never submitted twice.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { z } from 'zod';
import { ProviderError } from './errors';
import type {
  AdminAlerts,
  FileStore,
  ImageGenerator,
  LlmClient,
  LlmPurpose,
  LlmRequest,
  LlmResult,
  Mail,
  Mailer,
  Messenger,
  OutgoingFile,
  StoredFile,
  Submitted,
  TaskRef,
  TaskStatus,
  VideoGenerator,
} from './types';

const FAKE_FILES = 'https://fake.files/';
const FAKE_CDN = 'https://fake.kie/';

// ---------------------------------------------------------------- files

export class FakeFileStore implements FileStore {
  readonly files = new Map<string, { body: Uint8Array; mime: string }>();
  /** Files that live on a provider's servers, reachable by URL. */
  readonly remote = new Map<string, { body: Uint8Array; mime: string }>();

  async put(key: string, body: Uint8Array, mime: string): Promise<StoredFile> {
    this.files.set(key, { body, mime });
    return { key, bytes: body.byteLength, mime };
  }

  async putFromUrl(key: string, url: string, mimeHint?: string): Promise<StoredFile> {
    const src = url.startsWith(FAKE_FILES) ? this.files.get(keyFromSigned(url)) : this.remote.get(url);
    if (!src)
      throw new ProviderError('download', 'invalid_request', `fake: nothing at ${url}`, { status: 404 });
    return this.put(key, src.body, mimeHint ?? src.mime);
  }

  /** A file reachable at a URL, if this store can see it right now. */
  peek(url: string): { body: Uint8Array; mime: string } | undefined {
    return url.startsWith(FAKE_FILES) ? this.files.get(keyFromSigned(url)) : this.remote.get(url);
  }

  async get(key: string): Promise<Uint8Array> {
    const f = this.files.get(key);
    if (!f) throw new ProviderError('r2', 'invalid_request', `fake: no such file ${key}`);
    return f.body;
  }

  async signedUrl(key: string, ttlSeconds: number): Promise<string> {
    return `${FAKE_FILES}${key}?ttl=${ttlSeconds}&sig=fake`;
  }

  async signedUploadUrl(key: string, mime: string, ttlSeconds: number): Promise<string> {
    return `${FAKE_FILES}${key}?upload=${encodeURIComponent(mime)}&ttl=${ttlSeconds}&sig=fake`;
  }

  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }
}

/**
 * A FakeFileStore that also keeps files in a folder, so the web app and a
 * separate worker share them in fake mode. Development only: there is no
 * access control, and the folder is git-ignored (`.data/`).
 */
export class DiskFakeFileStore extends FakeFileStore {
  constructor(private readonly dir: string) {
    super();
  }

  private pathOf(key: string): string {
    const full = resolve(this.dir, key);
    if (!full.startsWith(resolve(this.dir) + sep)) throw new Error(`fake: key outside the folder: ${key}`);
    return full;
  }

  override async put(key: string, body: Uint8Array, mime: string): Promise<StoredFile> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    await writeFile(`${path}.mime`, mime);
    return super.put(key, body, mime);
  }

  override async putFromUrl(key: string, url: string, mimeHint?: string): Promise<StoredFile> {
    // A file another process stored (the web app's upload) is loaded from disk first.
    const own = fakeKeyFromUrl(url);
    if (own && !this.files.has(own)) await this.get(own);
    return super.putFromUrl(key, url, mimeHint);
  }

  override peek(url: string): { body: Uint8Array; mime: string } | undefined {
    const own = fakeKeyFromUrl(url);
    if (own && !this.files.has(own)) {
      try {
        const path = this.pathOf(own);
        const body = new Uint8Array(readFileSync(path));
        let mime = 'application/octet-stream';
        try {
          mime = readFileSync(`${path}.mime`, 'utf8');
        } catch {
          // no sidecar: keep the generic type
        }
        this.files.set(own, { body, mime });
      } catch {
        return undefined;
      }
    }
    return super.peek(url);
  }

  override async get(key: string): Promise<Uint8Array> {
    if (this.files.has(key)) return super.get(key);
    const path = this.pathOf(key);
    try {
      const body = new Uint8Array(await readFile(path));
      const mime = await readFile(`${path}.mime`, 'utf8').catch(() => 'application/octet-stream');
      this.files.set(key, { body, mime });
      return body;
    } catch {
      throw new ProviderError('r2', 'invalid_request', `fake: no such file ${key}`);
    }
  }

  /** The stored type of a file, for serving it. */
  async mimeOf(key: string): Promise<string> {
    return readFile(`${this.pathOf(key)}.mime`, 'utf8').catch(() => 'application/octet-stream');
  }

  override async delete(key: string): Promise<void> {
    const path = this.pathOf(key);
    await rm(path, { force: true });
    await rm(`${path}.mime`, { force: true });
    return super.delete(key);
  }
}

/** The storage key inside a fake signed URL, or null for any other URL. */
export function fakeKeyFromUrl(url: string): string | null {
  return url.startsWith(FAKE_FILES) ? keyFromSigned(url) : null;
}

function keyFromSigned(url: string): string {
  const rest = url.slice(FAKE_FILES.length);
  const q = rest.indexOf('?');
  return q === -1 ? rest : rest.slice(0, q);
}

// ---------------------------------------------------------------- KIE

export type FakeTaskKind = 'image' | 'video_start' | 'video_extend';

/** What the next task of a kind should do. Unplanned tasks succeed after one poll. */
export type FakeTaskPlan = {
  kind: FakeTaskKind;
  /**
   * ok: accepted. reject: KIE refuses it (nothing created).
   * lost: KIE creates the task but the answer never arrives (timeout).
   */
  submit?: 'ok' | 'reject' | 'lost';
  result?: 'success' | 'fail' | 'policy';
  /** Polls that answer `pending` before the result. Default 1, or the constructor's `pendingPolls`. */
  pendingPolls?: number;
};

type FakeTask = {
  id: string;
  kind: FakeTaskKind;
  plan: FakeTaskPlan;
  pollsLeft: number;
  prompt: string;
  inputUrls: string[];
  parentTaskId?: string;
  callbackUrl?: string;
};

export class FakeKie {
  readonly tasks = new Map<string, FakeTask>();
  /** The fake account's credits: each accepted task takes what the real one costs. Set `balanceFails` to make reading it throw. */
  balance = 500;
  balanceFails = false;
  balanceReads = 0;
  readonly submits: { kind: FakeTaskKind; taskId: string | null; prompt: string }[] = [];
  readonly polls: string[] = [];
  private readonly plans: FakeTaskPlan[] = [];
  private seq = 0;

  /**
   * `pendingPolls`: how many polls answer `pending` when a plan does not say.
   * The worker's fake mode uses 0, so a simulated callback finds the result ready.
   */
  constructor(
    private readonly files: FakeFileStore,
    private readonly defaults: { pendingPolls?: number } = {},
  ) {}

  plan(...plans: FakeTaskPlan[]): this {
    this.plans.push(...plans);
    return this;
  }

  submitCount(kind?: FakeTaskKind): number {
    return this.submits.filter((s) => !kind || s.kind === kind).length;
  }

  private takePlan(kind: FakeTaskKind): FakeTaskPlan {
    const i = this.plans.findIndex((p) => p.kind === kind);
    return i === -1 ? { kind } : this.plans.splice(i, 1)[0]!;
  }

  private submit(
    kind: FakeTaskKind,
    prompt: string,
    inputUrls: string[],
    extra: Partial<FakeTask>,
  ): Submitted {
    const plan = this.takePlan(kind);
    const submit = plan.submit ?? 'ok';
    if (submit === 'reject') {
      this.submits.push({ kind, taskId: null, prompt });
      throw new ProviderError('kie', 'unavailable', 'fake: code 500: internal error', { raw: { code: 500 } });
    }
    // Unique across fakes, like real KIE IDs (job_step has a unique index on provider + task ID).
    const id = `fake-${kind}-${++this.seq}-${randomUUID().slice(0, 8)}`;
    this.tasks.set(id, {
      id,
      kind,
      plan,
      pollsLeft: plan.pendingPolls ?? this.defaults.pendingPolls ?? 1,
      prompt,
      inputUrls,
      ...extra,
    });
    this.submits.push({ kind, taskId: id, prompt });
    this.balance -= kind === 'image' ? 6 : 30;
    if (submit === 'lost') {
      throw new ProviderError('kie', 'timeout', 'fake: no answer', { maybeAccepted: true });
    }
    const request = { kind, prompt, inputUrls };
    return { provider: 'kie', taskId: id, request, response: { code: 200, data: { taskId: id } } };
  }

  private poll(t: TaskRef): TaskStatus {
    this.polls.push(t.taskId);
    const task = this.tasks.get(t.taskId);
    if (!task) throw new ProviderError('kie', 'invalid_request', `fake: unknown task ${t.taskId}`);
    if (task.pollsLeft > 0) {
      task.pollsLeft--;
      return { state: 'pending', raw: { state: 'generating' } };
    }
    const result = task.plan.result ?? 'success';
    if (result === 'fail') {
      return {
        state: 'failed',
        retryable: true,
        contentPolicy: false,
        message: 'fake: internal error',
        raw: {},
      };
    }
    if (result === 'policy') {
      return {
        state: 'failed',
        retryable: false,
        contentPolicy: true,
        message: 'fake: content policy violation',
        raw: {},
      };
    }
    const ext = task.kind === 'image' ? 'png' : 'mp4';
    const url = `${FAKE_CDN}${task.id}.${ext}`;
    // A fake image is a copy of the input photo, so pages that show it have a
    // real picture to display. Fake videos stay placeholder bytes.
    const photo =
      task.kind === 'image'
        ? task.inputUrls.map((u) => this.files.peek(u)).find((f) => f?.mime.startsWith('image/'))
        : undefined;
    const body = photo?.body ?? new TextEncoder().encode(`${task.kind}:${task.id}`);
    const mime = photo?.mime ?? (task.kind === 'image' ? 'image/png' : 'video/mp4');
    this.files.remote.set(url, { body, mime });
    return { state: 'succeeded', urls: [url], raw: { state: 'success', resultUrls: [url] } };
  }

  /** Like KIE's credit endpoint. */
  async credits(): Promise<number> {
    this.balanceReads++;
    if (this.balanceFails) throw new ProviderError('kie', 'unavailable', 'fake: credit endpoint down');
    return this.balance;
  }

  /** The task a callback would be about, for tests that simulate KIE calling back. */
  taskByCallbackUrl(url: string): FakeTask | undefined {
    return [...this.tasks.values()].find((t) => t.callbackUrl === url);
  }

  get images(): ImageGenerator {
    return {
      generate: async (i) => this.submit('image', i.prompt, i.referenceUrls, { callbackUrl: i.callbackUrl }),
      poll: async (t) => this.poll(t),
    };
  }

  get videos(): VideoGenerator {
    return {
      start: async (i) => this.submit('video_start', i.prompt, [i.imageUrl], { callbackUrl: i.callbackUrl }),
      extend: async (i) => {
        if (!this.tasks.has(i.taskId)) {
          throw new ProviderError('kie', 'invalid_request', `fake: extend of unknown task ${i.taskId}`);
        }
        return this.submit('video_extend', i.prompt, [], {
          parentTaskId: i.taskId,
          callbackUrl: i.callbackUrl,
        });
      },
      poll: async (t) => this.poll(t),
    };
  }
}

// ---------------------------------------------------------------- LLM

/** An answer for one call: a value, or an Error to throw. */
export type FakeLlmHandler = (req: LlmRequest) => unknown;

export class FakeLlm implements LlmClient {
  readonly calls: LlmRequest[] = [];

  constructor(private handlers: Partial<Record<LlmPurpose, FakeLlmHandler>>) {}

  /** Replace the answer for one purpose. */
  on(purpose: LlmPurpose, handler: FakeLlmHandler): this {
    this.handlers[purpose] = handler;
    return this;
  }

  callsFor(purpose: LlmPurpose): LlmRequest[] {
    return this.calls.filter((c) => c.purpose === purpose);
  }

  private answer(i: LlmRequest): unknown {
    this.calls.push(i);
    const h = this.handlers[i.purpose];
    if (!h) throw new Error(`FakeLlm: no answer set for ${i.purpose}`);
    const v = h(i);
    if (v instanceof Error) throw v;
    return v;
  }

  async text(i: LlmRequest): Promise<LlmResult<string>> {
    const v = this.answer(i);
    return {
      value: String(v),
      model: 'fake',
      costUsdMicros: 100,
      request: { purpose: i.purpose },
      response: v,
    };
  }

  async json<S extends z.ZodType>(i: LlmRequest & { schema: S }): Promise<LlmResult<z.output<S>>> {
    const v = this.answer(i);
    const checked = i.schema.safeParse(v);
    if (!checked.success) {
      throw new ProviderError(
        'openai',
        'bad_response',
        `fake ${i.purpose}: wrong shape: ${checked.error.message}`,
      );
    }
    return {
      value: checked.data,
      model: 'fake',
      costUsdMicros: 200,
      request: { purpose: i.purpose },
      response: v,
    };
  }
}

// ---------------------------------------------------------------- notifications

export class FakeMailer implements Mailer {
  readonly sent: Mail[] = [];
  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
  }
}

export class FakeMessenger implements Messenger {
  readonly sent: { chatId: string; kind: 'text' | 'photo' | 'video'; text?: string; file?: string }[] = [];
  /** Set to make every send fail, to test that delivery does not depend on it. */
  failWith: Error | null = null;

  async sendText(chatId: string, text: string): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push({ chatId, kind: 'text', text });
  }
  async sendPhoto(chatId: string, file: OutgoingFile, caption?: string): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push({ chatId, kind: 'photo', text: caption, file: file.filename });
  }
  async sendVideo(chatId: string, file: OutgoingFile, caption?: string): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push({ chatId, kind: 'video', text: caption, file: file.filename });
  }
}

export class FakeAlerts implements AdminAlerts {
  readonly sent: string[] = [];
  async send(text: string): Promise<void> {
    this.sent.push(text);
  }
}
