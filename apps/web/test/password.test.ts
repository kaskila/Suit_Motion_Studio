/**
 * Changing a password while signed in, and the admin's reset for a store
 * owner, through the real Better Auth setup (docs/decisions/0038).
 */
import { randomUUID } from 'node:crypto';
import { asAdmin, createDb, findUserByEmail, schema } from '@sms/db';
import { hashPassword } from 'better-auth/crypto';
import { afterAll, describe, expect, inject, it } from 'vitest';

process.env.DATABASE_URL = inject('databaseUrl');
process.env.DATABASE_TRANSPORT = 'tcp';
process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-long-enough-1234567890';
process.env.FAKE_PROVIDERS = '1';

const { auth } = await import('../src/server/auth');
const { emailEnabled } = await import('../src/server/services');

const handle = createDb(inject('databaseUrl'), { maxConnections: 2 });
afterAll(() => handle.close());

async function signUp() {
  const email = `pw-${randomUUID().slice(0, 8)}@store.test`;
  const password = 'first-password-123';
  await auth().api.signUpEmail({
    body: { name: 'Owner', email, password, storeName: 'Password Store' } as {
      name: string;
      email: string;
      password: string;
    },
  });
  return { email, password };
}

async function signIn(email: string, password: string): Promise<Headers | null> {
  try {
    const res = await auth().api.signInEmail({ body: { email, password }, asResponse: true });
    if (!res.ok) return null;
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    return new Headers({ cookie });
  } catch {
    return null;
  }
}

async function sessionOf(headers: Headers) {
  return auth().api.getSession({ headers });
}

describe('changing your own password', () => {
  it('needs the current password, then signs out the other devices only', async () => {
    const { email, password } = await signUp();
    const here = (await signIn(email, password))!;
    const phone = (await signIn(email, password))!;

    await expect(
      auth().api.changePassword({
        body: { currentPassword: 'wrong-password-1', newPassword: 'second-password-456' },
        headers: here,
      }),
    ).rejects.toThrow();

    await auth().api.changePassword({
      body: { currentPassword: password, newPassword: 'second-password-456', revokeOtherSessions: true },
      headers: here,
    });
    expect(await signIn(email, password)).toBeNull();
    expect(await signIn(email, 'second-password-456')).not.toBeNull();
    expect(await sessionOf(phone)).toBeNull();
  });
});

describe("the admin's reset of an owner's password", () => {
  it('gives a temporary password that signs in, and ends their sessions', async () => {
    const { email, password } = await signUp();
    const before = (await signIn(email, password))!;
    const owner = (await findUserByEmail(handle.db, email))!;

    const adminId = randomUUID();
    await handle.db
      .insert(schema.user)
      .values({ id: adminId, name: 'A', email: `${adminId}@admin.test`, role: 'admin' });
    const admin = await asAdmin(handle.db, adminId);
    await admin.users.resetOwnerPassword(owner.id, await hashPassword('temporary-pass-789'));

    expect(await sessionOf(before)).toBeNull();
    expect(await signIn(email, password)).toBeNull();
    expect(await signIn(email, 'temporary-pass-789')).not.toBeNull();
  });
});

describe('email', () => {
  it('counts as set up only with both the key and the sender', () => {
    expect(emailEnabled({})).toBe(false);
    expect(emailEnabled({ RESEND_API_KEY: 'k' })).toBe(false);
    expect(emailEnabled({ RESEND_API_KEY: 'k', EMAIL_FROM: 'Studio <a@b.test>' })).toBe(true);
  });
});
