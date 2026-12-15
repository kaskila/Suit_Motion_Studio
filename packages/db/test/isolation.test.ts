import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/errors';
import { changeCredits } from '../src/ledger';
import { asAdmin, forBrand } from '../src/scoped';
import { asset, auditLog, caption, job, jobStep } from '../src/schema';
import { makeAdmin, makeBrand, makeOwner, photoJob, useDb } from './helpers';

const db = useDb();

/** Brand B's data, which brand A must never see. */
let a: Awaited<ReturnType<typeof makeBrand>>;
let b: Awaited<ReturnType<typeof makeBrand>>;
let bJobId: string;
let bAssetId: string;

beforeAll(async () => {
  a = await makeBrand(db);
  b = await makeBrand(db);
  for (const x of [a, b]) {
    await changeCredits(db, { brandId: x.id, delta: 10, reason: 'pilot_grant', note: 'test' });
  }
  await forBrand(db, a.id).jobs.create(photoJob);
  const { job: bJob } = await forBrand(db, b.id).jobs.create(photoJob);
  bJobId = bJob.id;

  await db.insert(jobStep).values({ jobId: bJobId, kind: 'analyze' });
  await db.insert(caption).values({ jobId: bJobId, platform: 'instagram', text: 'B caption' });
  const [bAsset] = await db
    .insert(asset)
    .values({
      brandId: b.id,
      jobId: bJobId,
      kind: 'source_photo',
      storageKey: `brands/${b.id}/jobs/${bJobId}/source_photo-1-${randomUUID()}.jpg`,
      mime: 'image/jpeg',
      bytes: 1000,
    })
    .returning();
  bAssetId = bAsset!.id;
});

describe('forBrand never returns another brand’s data', () => {
  it('jobs', async () => {
    const scope = forBrand(db, a.id);
    expect(await scope.jobs.get(bJobId)).toBeNull();
    const list = await scope.jobs.list();
    expect(list.length).toBe(1);
    expect(list.every((j) => j.brandId === a.id)).toBe(true);
  });

  it('steps and captions of another brand’s job', async () => {
    const scope = forBrand(db, a.id);
    expect(await scope.jobs.steps(bJobId)).toEqual([]);
    expect(await scope.jobs.captions(bJobId)).toEqual([]);
    // Brand B itself does see them.
    expect(await forBrand(db, b.id).jobs.steps(bJobId)).toHaveLength(1);
    expect(await forBrand(db, b.id).jobs.captions(bJobId)).toHaveLength(1);
  });

  it('assets', async () => {
    const scope = forBrand(db, a.id);
    expect(await scope.assets.get(bAssetId)).toBeNull();
    expect(await scope.assets.list({ jobId: bJobId })).toEqual([]);
    expect(await scope.assets.list()).toEqual([]);
  });

  it('credit history and balance', async () => {
    const scope = forBrand(db, a.id);
    const history = await scope.credits.history();
    expect(history.every((h) => h.brandId === a.id)).toBe(true);
    expect(await scope.credits.balance()).toBe(9);
  });

  it('profile updates touch only the scoped brand', async () => {
    await forBrand(db, a.id).brand.updateProfile({ whatsapp: '+260900000001' });
    expect((await forBrand(db, b.id).brand.get())?.whatsapp).toBeNull();
  });
});

describe('asAdmin', () => {
  it('refuses owners and unknown users', async () => {
    const owner = await makeOwner(db, a.id);
    await expect(asAdmin(db, owner)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(asAdmin(db, randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('grants credits and writes the audit log in the same step', async () => {
    const admin = await asAdmin(db, await makeAdmin(db));
    const target = await makeBrand(db);
    const entry = await admin.credits.grant(target.id, 5, 'pilot store');
    expect(entry).toMatchObject({ delta: 5, reason: 'pilot_grant', balanceAfter: 5 });

    const logs = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.targetId, target.id), eq(auditLog.action, 'credit.grant')));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.actorUserId).toBe(admin.actorUserId);
  });

  it('rejecting a job refunds it, marks it failed and is audited', async () => {
    const admin = await asAdmin(db, await makeAdmin(db));
    const target = await makeBrand(db);
    await admin.credits.grant(target.id, 4, 'test');
    const { job: created } = await admin.brand(target.id).jobs.create(photoJob);

    const result = await admin.jobs.rejectAndRefund(created.id, 'wrong suit colour');
    expect(result.status).toBe('refunded');
    expect(await admin.brand(target.id).credits.balance()).toBe(4);

    const [row] = await db.select().from(job).where(eq(job.id, created.id));
    expect(row!.status).toBe('failed');
    const logs = await db.select().from(auditLog).where(eq(auditLog.targetId, created.id));
    expect(logs.map((l) => l.action)).toEqual(['job.reject']);
  });
});
