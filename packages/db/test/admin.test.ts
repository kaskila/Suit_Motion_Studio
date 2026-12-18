import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { EmailTakenError, createCredentialUser, findUserByEmail } from '../src/accounts';
import { ForbiddenError } from '../src/errors';
import { changeCredits } from '../src/ledger';
import { asAdmin, forBrand, platformStats } from '../src/scoped';
import { account, auditLog, job, session } from '../src/schema';
import { makeAdmin, makeBrand, photoJob, useDb, videoJob } from './helpers';

const db = useDb();
let adminId: string;

beforeAll(async () => {
  adminId = await makeAdmin(db);
});

describe('credential users', () => {
  it('writes the user and a credential account, with the email lower-cased', async () => {
    const created = await createCredentialUser(db, {
      name: ' First Admin ',
      email: ' Boss@Example.TEST ',
      passwordHash: 'hash:abc',
      role: 'admin',
    });
    expect(created).toMatchObject({ name: 'First Admin', email: 'boss@example.test', role: 'admin' });
    const [acc] = await db.select().from(account).where(eq(account.userId, created.id));
    expect(acc).toMatchObject({ providerId: 'credential', accountId: created.id, password: 'hash:abc' });
    expect((await findUserByEmail(db, 'BOSS@example.test'))?.id).toBe(created.id);
  });

  it('refuses an email that is taken', async () => {
    await createCredentialUser(db, { name: 'A', email: 'dup@x.test', passwordHash: 'h', role: 'admin' });
    await expect(
      createCredentialUser(db, { name: 'B', email: 'DUP@x.test', passwordHash: 'h', role: 'admin' }),
    ).rejects.toBeInstanceOf(EmailTakenError);
  });

  it('an owner always belongs to a brand', async () => {
    await expect(
      createCredentialUser(db, { name: 'O', email: 'nobrand@x.test', passwordHash: 'h', role: 'owner' }),
    ).rejects.toThrow();
  });
});

describe('admin scope', () => {
  it('creates an owner for a brand and audits it', async () => {
    const admin = await asAdmin(db, adminId);
    const b = await admin.brands.create({ name: 'Pilot Store' });
    const owner = await admin.users.createOwner(b.id, {
      name: 'Owner',
      email: `owner-${b.id}@x.test`,
      passwordHash: 'h',
    });
    expect(owner).toMatchObject({ role: 'owner', brandId: b.id });
    expect(await admin.users.ofBrand(b.id)).toHaveLength(1);
    const log = await admin.auditLog({ targetId: b.id });
    expect(log.map((l) => l.entry.action).sort()).toEqual(['brand.create', 'user.create_owner']);
  });

  it("resets an owner's password, signs them out everywhere and audits it; never an admin's", async () => {
    const admin = await asAdmin(db, adminId);
    const b = await admin.brands.create({ name: 'Reset Store' });
    const owner = await admin.users.createOwner(b.id, {
      name: 'Owner',
      email: `reset-${b.id}@x.test`,
      passwordHash: 'old-hash',
    });
    await db.insert(session).values({
      id: `s-${owner.id}`,
      token: `t-${owner.id}`,
      userId: owner.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    expect(await admin.users.resetOwnerPassword(owner.id, 'new-hash')).toEqual({ email: owner.email });
    const [acc] = await db.select().from(account).where(eq(account.userId, owner.id));
    expect(acc!.password).toBe('new-hash');
    expect(await db.select().from(session).where(eq(session.userId, owner.id))).toEqual([]);
    const log = await admin.auditLog({ targetId: owner.id });
    expect(log.map((l) => l.entry.action)).toEqual(['user.reset_password']);
    // The hash never goes in the audit log.
    expect(JSON.stringify(log)).not.toContain('new-hash');

    await expect(admin.users.resetOwnerPassword(adminId, 'x')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lists jobs across brands with filters, and records decisions', async () => {
    const admin = await asAdmin(db, adminId);
    const b1 = await makeBrand(db);
    const b2 = await makeBrand(db);
    for (const b of [b1, b2]) await changeCredits(db, { brandId: b.id, delta: 10, reason: 'pilot_grant' });
    const { job: j1 } = await forBrand(db, b1.id).jobs.create(photoJob);
    await forBrand(db, b2.id).jobs.create(videoJob);
    await db.update(job).set({ needsReview: true, status: 'needs_review' }).where(eq(job.id, j1.id));

    const mine = await admin.jobs.list({ brandId: b1.id });
    expect(mine.map((r) => r.job.id)).toEqual([j1.id]);
    expect(mine[0]!.brandName).toBe(b1.name);
    const review = await admin.jobs.list({ needsReview: true });
    expect(review.map((r) => r.job.id)).toContain(j1.id);

    await admin.audit('job.approve', 'job', j1.id, { from: 'image_qa' });
    const [row] = await db.select().from(auditLog).where(eq(auditLog.targetId, j1.id));
    expect(row).toMatchObject({ actorUserId: adminId, action: 'job.approve' });
  });

  it('switches auto-delivery of flagged jobs, audited', async () => {
    const admin = await asAdmin(db, adminId);
    const b = await makeBrand(db);
    await admin.brands.setAutoDeliverFlagged(b.id, true);
    expect((await admin.brands.get(b.id))?.autoDeliverFlagged).toBe(true);
    expect((await admin.auditLog({ targetId: b.id }))[0]!.entry.action).toBe('brand.set_auto_deliver');
  });

  it('counts jobs, review and spent credits for the dashboard', async () => {
    const since = new Date(Date.now() - 60_000);
    const b = await makeBrand(db);
    await changeCredits(db, { brandId: b.id, delta: 10, reason: 'pilot_grant' });
    const { job: j } = await forBrand(db, b.id).jobs.create(videoJob);
    await db.update(job).set({ status: 'delivered', costUsdMicros: 640_000 }).where(eq(job.id, j.id));

    const stats = await platformStats(db, since);
    expect(stats.jobsByStatus.delivered).toBeGreaterThanOrEqual(1);
    expect(stats.costUsdMicros).toBeGreaterThanOrEqual(640_000);
    expect(stats.creditsSettled).toBeGreaterThanOrEqual(4);
  });
});
