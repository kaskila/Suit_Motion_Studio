/**
 * Who is asking. Every page and action checks here: the role and brand come
 * from our user table, not from the browser.
 */
import { asAdmin, forBrand, getUser, type User } from '@sms/db';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { auth } from './auth';
import { services } from './services';

/** The signed-in user, or null. Cached for one request. */
export const currentUser = cache(async (): Promise<User | null> => {
  // Read the request first: it makes every page that asks "who is this?" render per request.
  const requestHeaders = await headers();
  const session = await auth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  return (await getUser(services().db, session.user.id)) ?? null;
});

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== 'admin') redirect('/app');
  return { user, admin: await asAdmin(services().db, user.id) };
}

export async function requireOwner() {
  const user = await requireUser();
  if (user.role === 'admin') redirect('/admin');
  if (!user.brandId) redirect('/sign-in');
  return { user, brandId: user.brandId, brand: forBrand(services().db, user.brandId) };
}

/** Where a signed-in user belongs. */
export function homeFor(user: Pick<User, 'role'>): string {
  return user.role === 'admin' ? '/admin' : '/app';
}
