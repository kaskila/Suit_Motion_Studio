'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/components/action-state';
import { askForThreeD, startJobFromForm } from '../jobs';
import { requireOwner } from '../session';

export async function startStoreJob(_state: ActionState, form: FormData): Promise<ActionState> {
  const { user, brandId } = await requireOwner();
  const result = await startJobFromForm(form, brandId, user.id, false);
  if ('error' in result) return { error: result.error };
  redirect(`/app/jobs/${result.jobId}`);
}

/** The store asks for the 3D photo of one of its delivered jobs (docs/decisions/0036). */
export async function makeStoreThreeD(jobId: string): Promise<ActionState> {
  const { brandId } = await requireOwner();
  const result = await askForThreeD(jobId, brandId);
  if (result.ok) revalidatePath(`/app/jobs/${jobId}`);
  return result;
}

const Profile = z.object({
  name: z.string().trim().min(2, 'Enter the store’s name.').max(80),
  whatsapp: z
    .string()
    .trim()
    .max(20)
    .regex(/^(\+?[0-9 ]{7,20})?$/, 'Enter the WhatsApp number with digits only, e.g. +260 97 1234567.'),
  defaultAudience: z.enum(['men', 'women']),
  primary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  locations: z.string().max(1000),
});

export async function saveStore(_state: ActionState, form: FormData): Promise<ActionState> {
  const { brand } = await requireOwner();
  const parsed = Profile.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const p = parsed.data;
  // One location per line: "Label, City".
  const locations = p.locations
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((line) => {
      const [label, ...rest] = line.split(',');
      return { label: label!.trim(), city: rest.join(',').trim() };
    });
  await brand.brand.updateProfile({
    name: p.name,
    whatsapp: p.whatsapp || null,
    defaultAudience: p.defaultAudience,
    colours: { primary: p.primary, secondary: p.secondary },
    locations,
  });
  revalidatePath('/app', 'layout');
  return { ok: 'Saved. New captions will use these details.' };
}
