'use server';

import { findUserByEmail } from '@sms/db';
import { isAPIError } from 'better-auth/api';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ActionState } from '@/components/action-state';
import { MIN_PASSWORD_LENGTH, STORE_NAME_MAX, auth } from '../auth';
import { services } from '../services';
import { homeFor } from '../session';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function signIn(_state: ActionState, form: FormData): Promise<ActionState> {
  const email = text(form, 'email');
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password.' };
  try {
    await auth().api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch (e) {
    if (isAPIError(e)) return { error: 'That email and password do not match an account.' };
    throw e;
  }
  const user = await findUserByEmail(services().db, email);
  redirect(user ? homeFor(user) : '/');
}

const SignUp = z.object({
  storeName: z.string().trim().min(2, 'Enter your store’s name.').max(STORE_NAME_MAX),
  name: z.string().trim().min(2, 'Enter your name.').max(80),
  email: z.email('Enter a valid email address.'),
  password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`).max(128),
});

export async function signUp(_state: ActionState, form: FormData): Promise<ActionState> {
  const parsed = SignUp.safeParse({
    storeName: text(form, 'storeName'),
    name: text(form, 'name'),
    email: text(form, 'email').toLowerCase(),
    password: String(form.get('password') ?? ''),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };
  const { storeName, name, email, password } = parsed.data;
  try {
    // storeName is read by the user-create hook in auth.ts, which makes the brand.
    await auth().api.signUpEmail({
      body: { name, email, password, storeName } as { name: string; email: string; password: string },
      headers: await headers(),
    });
  } catch (e) {
    if (isAPIError(e)) {
      const code = (e.body as { code?: string } | undefined)?.code ?? '';
      if (code.includes('EXISTS')) return { error: 'That email already has an account. Sign in instead.' };
      return { error: 'We could not create the account. Check the details and try again.' };
    }
    throw e;
  }
  redirect('/app');
}

export async function signOut(): Promise<void> {
  await auth().api.signOut({ headers: await headers() });
  redirect('/sign-in');
}

export async function requestReset(_state: ActionState, form: FormData): Promise<ActionState> {
  const email = text(form, 'email');
  if (!z.email().safeParse(email).success) return { error: 'Enter a valid email address.' };
  try {
    await auth().api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } });
  } catch (e) {
    services().log.warn('password reset request failed', { error: String(e) });
  }
  // The same answer whether or not the email has an account.
  return { ok: 'If that email has an account, a reset link is on its way. It works for one hour.' };
}

export async function resetPassword(_state: ActionState, form: FormData): Promise<ActionState> {
  const token = text(form, 'token');
  const password = String(form.get('password') ?? '');
  if (!token) return { error: 'This reset link is incomplete. Ask for a new one.' };
  if (password.length < MIN_PASSWORD_LENGTH)
    return { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  try {
    await auth().api.resetPassword({ body: { newPassword: password, token } });
  } catch (e) {
    if (isAPIError(e))
      return { error: 'This reset link has expired or was already used. Ask for a new one.' };
    throw e;
  }
  redirect('/sign-in?reset=1');
}
