/**
 * Sign-in with Better Auth: email and password, sessions in our Postgres
 * (docs/decisions/0021, 0031). Store owners sign up themselves; the sign-up
 * creates their brand in the same step. Admins are made with
 * `pnpm --filter @sms/web create-admin`.
 */
import { schema } from '@sms/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { services } from './services';

export const MIN_PASSWORD_LENGTH = 10;
export const STORE_NAME_MAX = 80;

function build() {
  const { env, db, mailer, log } = services();
  return betterAuth({
    appName: 'Suit Motion Studio',
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      // Email verification waits until Resend is set up (0031).
      requireEmailVerification: false,
      sendResetPassword: async ({ user, url }) => {
        await mailer.send({
          to: [user.email],
          subject: 'Reset your Suit Motion Studio password',
          text: `Hello ${user.name},\n\nOpen this link to choose a new password. It works for one hour.\n\n${url}\n\nIf you did not ask for this, ignore this email.`,
        });
      },
    },
    user: {
      additionalFields: {
        // Set by our code only, never from a sign-up form.
        role: { type: ['owner', 'admin'], required: false, input: false, defaultValue: 'owner' },
        brandId: { type: 'string', required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // A store owner always has a brand (check user_owner_has_brand). The
          // sign-up form sends the store's name; the brand is made here.
          before: async (user, ctx) => {
            const body = (ctx?.body ?? {}) as { storeName?: unknown };
            const storeName = typeof body.storeName === 'string' ? body.storeName.trim() : '';
            if (!storeName || storeName.length > STORE_NAME_MAX) {
              log.warn('sign-up refused: no valid store name');
              return false;
            }
            const [brand] = await db.insert(schema.brand).values({ name: storeName }).returning();
            log.info('store signed up', { brandId: brand!.id });
            return { data: { ...user, role: 'owner', brandId: brand!.id } };
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof build>;
const store = globalThis as unknown as { __smsAuth?: Auth };

/** Built on first use, so `next build` does not need the settings. */
export function auth(): Auth {
  store.__smsAuth ??= build();
  return store.__smsAuth;
}
