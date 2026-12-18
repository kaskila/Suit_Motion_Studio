'use server';

import { randomBytes } from 'node:crypto';
import { EmailTakenError, NotFoundError } from '@sms/db';
import { resolveReview, type ReviewDecision } from '@sms/pipeline';
import { hashPassword } from 'better-auth/crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ActionState } from '@/components/action-state';
import { askForThreeD, startJobFromForm } from '../jobs';
import { pipelineDeps } from '../services';
import { requireAdmin } from '../session';

const STEP_KINDS = [
  'analyze',
  'image',
  'image_qa',
  'parallax',
  'video_1',
  'extend',
  'merge',
  'video_qa',
  'captions',
  'deliver',
] as const;
const uuid = z.uuid();
const note = z.string().trim().min(3, 'Write a short note: it goes in the ledger and audit log.').max(300);

/** A temporary password for an owner account the admin creates. Shown once. */
function temporaryPassword(): string {
  return randomBytes(12).toString('base64url');
}

export async function createBrand(_state: ActionState, form: FormData): Promise<ActionState> {
  const { admin } = await requireAdmin();
  const parsed = z
    .object({
      name: z.string().trim().min(2, 'Enter the store’s name.').max(80),
      credits: z.coerce.number().int().min(0).max(1000),
      ownerName: z.string().trim().max(80),
      ownerEmail: z.union([z.literal(''), z.email('Enter a valid owner email, or leave it empty.')]),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const p = parsed.data;
  if (p.ownerEmail && !p.ownerName) return { error: 'Enter the owner’s name too.' };

  const brand = await admin.brands.create({ name: p.name });
  if (p.credits > 0) await admin.credits.grant(brand.id, p.credits, 'pilot credits at sign-up');
  if (p.ownerEmail) {
    const password = temporaryPassword();
    try {
      await admin.users.createOwner(brand.id, {
        name: p.ownerName,
        email: p.ownerEmail,
        passwordHash: await hashPassword(password),
      });
    } catch (e) {
      if (e instanceof EmailTakenError) {
        return {
          error: `Store created, but ${p.ownerEmail} already has an account. Add another owner on the store page.`,
        };
      }
      throw e;
    }
    revalidatePath('/admin/brands');
    return {
      ok: `Created ${p.name}. Owner sign-in: ${p.ownerEmail}, temporary password ${password} (shown once: give it to them privately).`,
    };
  }
  redirect(`/admin/brands/${brand.id}`);
}

export async function addOwner(brandId: string, _state: ActionState, form: FormData): Promise<ActionState> {
  const { admin } = await requireAdmin();
  const parsed = z
    .object({ name: z.string().trim().min(2).max(80), email: z.email('Enter a valid email.') })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success || !uuid.safeParse(brandId).success)
    return { error: 'Enter the owner’s name and email.' };
  const password = temporaryPassword();
  try {
    await admin.users.createOwner(brandId, {
      name: parsed.data.name,
      email: parsed.data.email,
      passwordHash: await hashPassword(password),
    });
  } catch (e) {
    if (e instanceof EmailTakenError) return { error: `${parsed.data.email} already has an account.` };
    throw e;
  }
  revalidatePath(`/admin/brands/${brandId}`);
  return { ok: `Owner added. Temporary password: ${password} (shown once).` };
}

/**
 * Give a store owner a temporary password, shown once, for when they cannot
 * reset it by email (0038). They are signed out everywhere.
 */
export async function resetOwnerPassword(brandId: string, userId: string): Promise<ActionState> {
  const { admin } = await requireAdmin();
  if (!uuid.safeParse(brandId).success) return { error: 'Store not found.' };
  const owner = (await admin.users.ofBrand(brandId)).find((o) => o.id === userId);
  if (!owner) return { error: 'That owner is not part of this store.' };
  const password = temporaryPassword();
  try {
    await admin.users.resetOwnerPassword(userId, await hashPassword(password));
  } catch (e) {
    if (e instanceof NotFoundError) return { error: 'That owner has no password sign-in.' };
    throw e;
  }
  revalidatePath(`/admin/brands/${brandId}`);
  return {
    ok: `New temporary password for ${owner.email}: ${password} (shown once: give it to them privately). They should change it after signing in, by clicking their email at the top of the page.`,
  };
}

export async function changeCredits(
  brandId: string,
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { admin } = await requireAdmin();
  const parsed = z
    .object({
      kind: z.enum(['grant', 'adjust']),
      amount: z.coerce.number().int().min(-1000).max(1000),
      note,
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const { kind, amount } = parsed.data;
  if (amount === 0) return { error: 'Enter a number of credits other than 0.' };
  if (kind === 'grant' && amount < 0) return { error: 'Use a correction to remove credits.' };
  try {
    if (kind === 'grant') await admin.credits.grant(brandId, amount, parsed.data.note);
    else await admin.credits.adjust(brandId, amount, parsed.data.note);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'The change failed.' };
  }
  revalidatePath(`/admin/brands/${brandId}`);
  return {
    ok: `${amount > 0 ? 'Added' : 'Removed'} ${Math.abs(amount)} credit${Math.abs(amount) === 1 ? '' : 's'}.`,
  };
}

export async function updateBrandSettings(
  brandId: string,
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { admin } = await requireAdmin();
  const parsed = z
    .object({
      status: z.enum(['active', 'suspended']),
      reason: z.string().trim().max(300),
      dailyJobCap: z.coerce.number().int().min(0).max(500),
      autoDeliverFlagged: z.boolean(),
    })
    .safeParse({ ...Object.fromEntries(form), autoDeliverFlagged: form.get('autoDeliverFlagged') === 'on' });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const p = parsed.data;
  const before = await admin.brands.get(brandId);
  if (!before) return { error: 'Store not found.' };
  if (p.status !== before.status) {
    if (p.reason.length < 3) return { error: 'Give a reason for changing the store’s status.' };
    await admin.brands.setStatus(brandId, p.status, p.reason);
  }
  if (p.dailyJobCap !== before.dailyJobCap) await admin.brands.setDailyJobCap(brandId, p.dailyJobCap);
  if (p.autoDeliverFlagged !== before.autoDeliverFlagged) {
    await admin.brands.setAutoDeliverFlagged(brandId, p.autoDeliverFlagged);
  }
  revalidatePath(`/admin/brands/${brandId}`);
  return { ok: 'Saved.' };
}

export async function startAdminJob(_state: ActionState, form: FormData): Promise<ActionState> {
  const { user, admin } = await requireAdmin();
  const brandId = String(form.get('brandId') ?? '');
  if (!uuid.safeParse(brandId).success || !(await admin.brands.get(brandId)))
    return { error: 'Choose a store.' };
  const result = await startJobFromForm(form, brandId, user.id, true);
  if ('error' in result) return { error: result.error };
  await admin.audit('job.start_for_store', 'job', result.jobId, { brandId });
  redirect(`/admin/jobs/${result.jobId}`);
}

/** The admin asks for the 3D photo of a delivered job (docs/decisions/0036). */
export async function makeAdminThreeD(jobId: string): Promise<ActionState> {
  const { admin } = await requireAdmin();
  if (!uuid.safeParse(jobId).success) return { error: 'Job not found.' };
  const result = await askForThreeD(jobId, null);
  if (result.ok) {
    await admin.audit('job.make_3d', 'job', jobId, {});
    revalidatePath(`/admin/jobs/${jobId}`);
  }
  return result;
}

export async function decideJob(jobId: string, _state: ActionState, form: FormData): Promise<ActionState> {
  const { admin } = await requireAdmin();
  if (!uuid.safeParse(jobId).success) return { error: 'Job not found.' };
  const kind = String(form.get('decision') ?? '');
  let decision: ReviewDecision;
  if (kind === 'approve') decision = { kind: 'approve' };
  else if (kind === 'reject') {
    const reason = note.safeParse(form.get('reason'));
    if (!reason.success) return { error: 'Write why the job is rejected: the store sees it in the email.' };
    decision = { kind: 'reject', reason: reason.data };
  } else if (kind === 'replay') {
    const from = z.enum(STEP_KINDS).safeParse(form.get('from'));
    if (!from.success) return { error: 'Choose the step to run again from.' };
    decision = { kind: 'replay', from: from.data };
  } else return { error: 'Choose a decision.' };

  try {
    const result = await resolveReview(await pipelineDeps(), jobId, decision);
    if (!result.ok) return { error: result.message };
    await admin.audit(
      `job.${decision.kind}`,
      'job',
      jobId,
      decision.kind === 'approve' ? {} : { ...decision },
    );
    revalidatePath(`/admin/jobs/${jobId}`);
    revalidatePath('/admin/review');
    return { ok: result.message };
  } catch (e) {
    if (e instanceof NotFoundError) return { error: 'Job not found.' };
    throw e;
  }
}
