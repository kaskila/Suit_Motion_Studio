/**
 * Users with an email and password, written the way Better Auth stores them:
 * a `user` row and an `account` row with provider `credential` holding the
 * password hash. Used where no one is signed in as the new user: the first
 * admin (CLI) and an owner account an admin creates for a pilot store.
 * The web app hashes the password with Better Auth before calling this.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Executor } from './client';
import { DbError } from './errors';
import { account, user } from './schema';

export type User = typeof user.$inferSelect;

export class EmailTakenError extends DbError {}

export type NewCredentialUser = {
  name: string;
  email: string;
  passwordHash: string;
  role: User['role'];
  /** Required for owners, absent for admins (check `user_owner_has_brand`). */
  brandId?: string | null;
  emailVerified?: boolean;
};

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserByEmail(exec: Executor, email: string): Promise<User | undefined> {
  const [row] = await exec
    .select()
    .from(user)
    .where(eq(user.email, normaliseEmail(email)));
  return row;
}

export async function getUser(exec: Executor, userId: string): Promise<User | undefined> {
  const [row] = await exec.select().from(user).where(eq(user.id, userId));
  return row;
}

/** Insert the user and its password account. Run inside a transaction when other rows go with it. */
export async function createCredentialUser(exec: Executor, input: NewCredentialUser): Promise<User> {
  const email = normaliseEmail(input.email);
  if (await findUserByEmail(exec, email)) throw new EmailTakenError(`${email} already has an account`);
  const id = randomUUID();
  const [row] = await exec
    .insert(user)
    .values({
      id,
      name: input.name.trim(),
      email,
      emailVerified: input.emailVerified ?? false,
      role: input.role,
      brandId: input.brandId ?? null,
    })
    .returning();
  await exec.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: 'credential',
    userId: id,
    password: input.passwordHash,
  });
  return row!;
}
