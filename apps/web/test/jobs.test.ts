import { randomUUID } from 'node:crypto';
import { createDb, forBrand, getJob, listJobAssets, schema } from '@sms/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';

// Settings for the web app's services, pointed at the test database.
process.env.DATABASE_URL = inject('databaseUrl');
process.env.DATABASE_TRANSPORT = 'tcp';
process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-long-enough-1234567890';
process.env.FAKE_PROVIDERS = '1';

const { services } = await import('../src/server/services');
const { askForThreeD, loadJob, startJobFromForm, threeDState } = await import('../src/server/jobs');
const { newUploadKey } = await import('../src/server/uploads');

const handle = createDb(inject('databaseUrl'), { maxConnections: 2 });
const db = handle.db;

afterAll(async () => {
  await (await services().queue()).stop();
  await handle.close();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function form(
  fields: Record<string, string>,
  photo: File | null = new File([PNG], 'suit.png', { type: 'image/png' }),
) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  if (photo) f.set('photo', photo);
  return f;
}

async function storeWithCredits(credits: number) {
  const [brand] = await db
    .insert(schema.brand)
    .values({ name: `Store ${randomUUID().slice(0, 6)}` })
    .returning();
  const userId = randomUUID();
  await db
    .insert(schema.user)
    .values({ id: userId, name: 'O', email: `${userId}@t.test`, brandId: brand!.id });
  if (credits) {
    const admin = randomUUID();
    await db.insert(schema.user).values({ id: admin, name: 'A', email: `${admin}@t.test`, role: 'admin' });
    const { asAdmin } = await import('@sms/db');
    await (await asAdmin(db, admin)).credits.grant(brand!.id, credits, 'test');
  }
  return { brandId: brand!.id, userId };
}

const VIDEO = { type: 'video', suitType: 'wedding', audience: 'men' };

describe('starting a job from the web form', () => {
  let ready: Awaited<ReturnType<typeof storeWithCredits>>;
  beforeAll(async () => {
    ready = await storeWithCredits(10);
  });

  it('holds the credits, stores the photo and queues the job', async () => {
    const result = await startJobFromForm(form(VIDEO), ready.brandId, ready.userId, false);
    expect(result).toHaveProperty('jobId');
    const jobId = (result as { jobId: string }).jobId;
    const job = await getJob(db, jobId);
    expect(job).toMatchObject({
      type: 'video',
      status: 'queued',
      creditsHeld: 4,
      createdByUserId: ready.userId,
    });
    expect(await forBrand(db, ready.brandId).credits.balance()).toBe(6);
    const [photo] = await listJobAssets(db, jobId);
    expect(photo).toMatchObject({ kind: 'source_photo', mime: 'image/png' });
    expect([...(await services().files.get(photo!.storageKey))]).toEqual([...PNG]);
    expect(await (await services().queue()).pendingFor(jobId)).toHaveLength(1);
  });

  it('ignores admin options from a store', async () => {
    const result = await startJobFromForm(
      form({ ...VIDEO, telegram: 'on', keepVeoAudio: 'on' }),
      ready.brandId,
      ready.userId,
      false,
    );
    const job = await getJob(db, (result as { jobId: string }).jobId);
    expect(job?.options).toEqual({});
  });

  it('explains a missing photo, a wrong file type and a bad combination', async () => {
    expect(await startJobFromForm(form(VIDEO, null), ready.brandId, ready.userId, false)).toEqual({
      error: 'Choose a suit photo to upload.',
    });
    const gif = new File([new Uint8Array([1])], 'x.gif', { type: 'image/gif' });
    expect(await startJobFromForm(form(VIDEO, gif), ready.brandId, ready.userId, false)).toEqual({
      error: 'The photo must be a JPEG, PNG or WebP image.',
    });
    expect(
      await startJobFromForm(
        form({ ...VIDEO, type: 'photo', directImage: 'on' }),
        ready.brandId,
        ready.userId,
        false,
      ),
    ).toEqual({ error: 'A ready model photo can only be used for a video job.' });
  });

  it('says how many credits are missing', async () => {
    const poor = await storeWithCredits(0);
    expect(await startJobFromForm(form(VIDEO), poor.brandId, poor.userId, false)).toEqual({
      error: 'Not enough credits: a video job needs 4, and the balance is 0.',
    });
  });
});

describe('starting a job from a direct upload', () => {
  let ready: Awaited<ReturnType<typeof storeWithCredits>>;
  beforeAll(async () => {
    ready = await storeWithCredits(10);
  });

  async function uploaded(userId: string, bytes: Uint8Array) {
    const key = newUploadKey(userId, 'image/png');
    await services().files.put(key, bytes, 'image/png');
    return key;
  }

  it('copies the uploaded photo under the job and removes the upload', async () => {
    const key = await uploaded(ready.userId, PNG);
    const result = await startJobFromForm(
      form({ ...VIDEO, photoKey: key }, null),
      ready.brandId,
      ready.userId,
      false,
    );
    const jobId = (result as { jobId: string }).jobId;
    const [photo] = await listJobAssets(db, jobId);
    expect(photo).toMatchObject({ kind: 'source_photo', mime: 'image/png' });
    expect([...(await services().files.get(photo!.storageKey))]).toEqual([...PNG]);
    await expect(services().files.get(key)).rejects.toThrow();
  });

  it("refuses another user's upload, a missing one and one that is not an image", async () => {
    const notFound = { error: 'The upload was not found. Choose the photo again.' };
    const theirs = await uploaded(randomUUID(), PNG);
    expect(
      await startJobFromForm(form({ ...VIDEO, photoKey: theirs }, null), ready.brandId, ready.userId, false),
    ).toEqual(notFound);
    expect(
      await startJobFromForm(
        form({ ...VIDEO, photoKey: newUploadKey(ready.userId, 'image/png') }, null),
        ready.brandId,
        ready.userId,
        false,
      ),
    ).toEqual(notFound);
    const text = await uploaded(ready.userId, new TextEncoder().encode('not a picture'));
    expect(
      await startJobFromForm(form({ ...VIDEO, photoKey: text }, null), ready.brandId, ready.userId, false),
    ).toEqual({ error: 'The photo must be a JPEG, PNG or WebP image.' });
  });
});

describe('reading a job', () => {
  it('only shows a store its own jobs', async () => {
    const a = await storeWithCredits(5);
    const b = await storeWithCredits(5);
    const result = await startJobFromForm(form({ ...VIDEO, type: 'photo' }), a.brandId, a.userId, false);
    const jobId = (result as { jobId: string }).jobId;

    expect((await loadJob(jobId, a.brandId))?.job.id).toBe(jobId);
    expect(await loadJob(jobId, b.brandId)).toBeNull();
    // The admin view (no brand) sees it, with its source photo.
    expect((await loadJob(jobId, null))?.assets.map((x) => x.kind)).toEqual(['source_photo']);
    expect(await loadJob('not-a-uuid', null)).toBeNull();
  });
});

describe('the 3D photo button (docs/decisions/0036)', () => {
  type Detail = Parameters<typeof threeDState>[0];
  const detail = (status: string, steps: string[], loop = false) =>
    ({
      job: { status },
      steps: steps.map((st) => ({ kind: 'parallax', status: st })),
      assets: loop ? [{ kind: 'parallax_video', isFinal: true }] : [],
    }) as unknown as Detail;

  it('shows the button, the progress or nothing', () => {
    expect(threeDState(detail('running', []))).toBe('unavailable');
    expect(threeDState(detail('delivered', []))).toBe('none');
    expect(threeDState(detail('delivered', ['pending']))).toBe('making');
    expect(threeDState(detail('delivered', ['succeeded', 'running']))).toBe('making');
    // A try that was skipped (it could not be made) has no loop: the button comes back.
    expect(threeDState(detail('delivered', ['succeeded']))).toBe('failed');
    expect(threeDState(detail('delivered', ['succeeded'], true))).toBe('ready');
  });

  it("refuses another store's job and a job that is not finished", async () => {
    const a = await storeWithCredits(5);
    const b = await storeWithCredits(5);
    const result = await startJobFromForm(form({ ...VIDEO, type: 'photo' }), a.brandId, a.userId, false);
    const jobId = (result as { jobId: string }).jobId;
    expect(await askForThreeD(jobId, b.brandId)).toEqual({ error: 'Job not found.' });
    expect(await askForThreeD(jobId, a.brandId)).toEqual({
      error: 'The 3D photo can be made once the job is finished.',
    });
  });
});
