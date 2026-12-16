/**
 * Make a platform admin:
 *   pnpm --filter @sms/web create-admin --email you@example.com --name "Your Name"
 *
 * A strong password is generated and shown once, in your own terminal. Change
 * it after signing in if you like. Admins have no brand.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { loadEnv } from '@sms/config';
import { EmailTakenError, createCredentialUser, createDb } from '@sms/db';
import { hashPassword } from 'better-auth/crypto';

async function main() {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  if (!values.email || !values.name) {
    console.error('Usage: create-admin --email you@example.com --name "Your Name"');
    process.exit(2);
  }
  const env = loadEnv(['db']);
  const handle = createDb(env.DATABASE_URL, { transport: env.DATABASE_TRANSPORT, maxConnections: 1 });
  const password = randomBytes(18).toString('base64url');
  try {
    const user = await createCredentialUser(handle.db, {
      name: values.name,
      email: values.email,
      passwordHash: await hashPassword(password),
      role: 'admin',
      emailVerified: true,
    });
    console.log(`Admin created: ${user.email}`);
    console.log(`Password (shown once): ${password}`);
  } catch (e) {
    if (e instanceof EmailTakenError) {
      console.error(e.message);
      process.exitCode = 1;
    } else throw e;
  } finally {
    await handle.close();
  }
}

await main();
