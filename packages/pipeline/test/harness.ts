import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, inject } from 'vitest';
import { changeCredits, createDb, forBrand, getJob, listSteps, schema, seedPrompts, type Db } from '@sms/db';
import { PROMPT_SEEDS } from '@sms/prompts';
import {
  FakeAlerts,
  FakeFileStore,
  FakeKie,
  FakeLlm,
  FakeMailer,
  FakeMessenger,
  consoleLogger,
  silentLogger,
} from '@sms/providers';
import { advanceJob } from '../src/runner';
import { FakeClock, FakeMedia, FakeParallax, FakeMusic, TestQueue, fakeLlmAnswers } from '../src/fakes';
import type { PipelineDeps } from '../src/deps';
import { startJob, type StartJobInput } from '../src/start';

export function useDb(): Db {
  const handle = createDb(inject('databaseUrl'), { maxConnections: 10 });
  beforeAll(async () => {
    await seedPrompts(handle.db, PROMPT_SEEDS);
  });
  afterAll(() => handle.close());
  return handle.db;
}

export function makeWorld(db: Db, opts: { callbackBaseUrl?: string } = {}) {
  const clock = new FakeClock(new Date());
  const files = new FakeFileStore();
  const kie = new FakeKie(files);
  const llm = new FakeLlm(fakeLlmAnswers());
  const media = new FakeMedia();
  const parallax = new FakeParallax();
  const mailer = new FakeMailer();
  const alerts = new FakeAlerts();
  const messenger = new FakeMessenger();
  const queue = new TestQueue(clock);
  const deps: PipelineDeps = {
    db,
    images: kie.images,
    videos: kie.videos,
    llm,
    files,
    media,
    parallax,
    music: new FakeMusic(),
    mailer,
    messenger,
    alerts,
    queue,
    clock,
    log: process.env.PIPELINE_DEBUG ? consoleLogger('debug') : silentLogger,
    callbackBaseUrl: opts.callbackBaseUrl,
  };
  return {
    deps,
    clock,
    files,
    kie,
    llm,
    media,
    parallax,
    mailer,
    messenger,
    alerts,
    queue,
    /** Run the queue until it is empty. */
    run: () => queue.drain((id) => advanceJob(deps, id)),
  };
}

export async function makeBrand(
  db: Db,
  credits = 20,
  fields: Partial<typeof schema.brand.$inferInsert> = {},
) {
  const [b] = await db
    .insert(schema.brand)
    .values({ name: `Store ${randomUUID().slice(0, 6)}`, ...fields })
    .returning();
  await changeCredits(db, { brandId: b!.id, delta: credits, reason: 'pilot_grant' });
  const ownerId = randomUUID();
  await db.insert(schema.user).values({
    id: ownerId,
    name: 'Owner',
    email: `${ownerId}@store.test`,
    role: 'owner',
    brandId: b!.id,
  });
  return { brand: b!, ownerEmail: `${ownerId}@store.test` };
}

export const PHOTO = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mime: 'image/jpeg' };

export function videoJob(brandId: string, extra: Partial<StartJobInput> = {}): StartJobInput {
  return { brandId, type: 'video', audience: 'men', suitType: 'corporate', photo: PHOTO, ...extra };
}

export function photoJob(brandId: string, extra: Partial<StartJobInput> = {}): StartJobInput {
  return { brandId, type: 'photo', audience: 'women', suitType: 'wedding', photo: PHOTO, ...extra };
}

export { startJob };

export async function summary(db: Db, jobId: string) {
  const job = (await getJob(db, jobId))!;
  const steps = await listSteps(db, jobId);
  const ledger = await forBrand(db, job.brandId).credits.history();
  return {
    job,
    steps,
    trail: steps.map((s) => `${s.kind}#${s.attempt}:${s.status}`),
    ledger: ledger
      .filter((l) => l.jobId === jobId)
      .map((l) => l.reason)
      .reverse(),
  };
}
