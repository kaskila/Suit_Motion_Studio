import { Pool as NeonPool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Anything that can run queries: the database or an open transaction. */
export type Executor = Db | Tx;

/**
 * How to reach Postgres.
 * - `tcp`: the normal Postgres protocol on port 5432. Servers, CI and tests.
 * - `websocket`: Neon's driver over port 443, for networks that block 5432.
 *   Supports transactions and row locks like tcp. See docs/decisions/0022.
 */
export type DbTransport = 'tcp' | 'websocket';

export type DbHandle = {
  db: Db;
  close: () => Promise<void>;
};

export function createDb(
  databaseUrl: string,
  options: { maxConnections?: number; transport?: DbTransport } = {},
): DbHandle {
  const max = options.maxConnections ?? 10;

  if (options.transport === 'websocket') {
    const pool = new NeonPool({ connectionString: databaseUrl, max });
    // Both drivers expose the same query builder. One type keeps callers simple.
    const db = drizzleNeon({ client: pool, schema, casing: 'snake_case' }) as unknown as Db;
    return { db, close: () => pool.end() };
  }

  const pool = new pg.Pool({ connectionString: databaseUrl, max });
  const db = drizzle({ client: pool, schema, casing: 'snake_case' });
  return { db, close: () => pool.end() };
}
