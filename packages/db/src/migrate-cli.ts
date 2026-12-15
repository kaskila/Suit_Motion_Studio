import { loadEnv } from '@sms/config';
import { createDb } from './client';
import { runMigrations } from './migrate';

const env = loadEnv(['db']);
const handle = createDb(env.DATABASE_URL, { maxConnections: 1, transport: env.DATABASE_TRANSPORT });
try {
  await runMigrations(handle.db);
  console.log('Migrations applied.');
} finally {
  await handle.close();
}
