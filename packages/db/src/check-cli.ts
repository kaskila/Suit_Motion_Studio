/**
 * `pnpm db:check`: confirms the database in DATABASE_URL is reachable and fully
 * migrated. Prints table names and counts only, never connection details.
 */
import { loadEnv } from '@sms/config';
import { sql } from 'drizzle-orm';
import { createDb } from './client';
import { verifyLedger } from './ledger';

const env = loadEnv(['db']);
const handle = createDb(env.DATABASE_URL, { maxConnections: 1, transport: env.DATABASE_TRANSPORT });
try {
  const version = await handle.db.execute<{ v: string }>(sql`SELECT current_setting('server_version') AS v`);
  const tables = await handle.db.execute<{ name: string }>(
    sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
  );
  const migrations = await handle.db.execute<{ n: string }>(
    sql`SELECT count(*) AS n FROM drizzle.__drizzle_migrations`,
  );
  const triggers = await handle.db.execute<{ name: string }>(
    sql`SELECT tgname AS name FROM pg_trigger WHERE tgrelid = 'credit_ledger'::regclass AND NOT tgisinternal`,
  );
  const mismatches = await verifyLedger(handle.db);

  console.log(`Postgres ${version.rows[0]?.v} via ${env.DATABASE_TRANSPORT}`);
  console.log(`Migrations applied: ${migrations.rows[0]?.n}`);
  console.log(`Tables (${tables.rows.length}): ${tables.rows.map((t) => t.name).join(', ')}`);
  console.log(`Ledger triggers: ${triggers.rows.map((t) => t.name).join(', ') || 'MISSING'}`);
  console.log(`Ledger check: ${mismatches.length === 0 ? 'OK' : `${mismatches.length} mismatches`}`);
} finally {
  await handle.close();
}
